/*
 * Originally from:
 * https://github.com/zhukov/webogram
 * Copyright (C) 2014 Igor Zhukov <igor.beatle@gmail.com>
 * https://github.com/zhukov/webogram/blob/master/LICENSE
 */

import filterUnique from '@helpers/array/filterUnique';
import indexOfAndSplice from '@helpers/array/indexOfAndSplice';
import deferredPromise, {CancellablePromise} from '@helpers/cancellablePromise';
import cleanSearchText, {latinizeString, ProcessSearchTextOptions} from '@helpers/cleanSearchText';
import cleanUsername from '@helpers/cleanUsername';
import tsNow from '@helpers/tsNow';
import isObject from '@helpers/object/isObject';
import safeReplaceObject from '@helpers/object/safeReplaceObject';
import {AccountEmojiStatuses, Chat, ContactsResolvedPeer, EmojiStatus, InputContact, InputGeoPoint, InputMedia, InputPeer, InputUser, User as MTUser, RequirementToContact, TextWithEntities, Update, UserProfilePhoto, UserStatus} from '@layer';
import parseEntities from '@lib/richTextProcessor/parseEntities';
import wrapUrl from '@lib/richTextProcessor/wrapUrl';
import SearchIndex from '@lib/searchIndex';
import {AppManager} from '@appManagers/manager';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import getServerMessageId from '@appManagers/utils/messageId/getServerMessageId';
import canSendToUser from '@appManagers/utils/users/canSendToUser';
import getUserStatusForSort from '@appManagers/utils/users/getUserStatusForSort';
import {getUserSortName} from '@appManagers/utils/users/sortContacts';
import {AppStoragesManager} from '@appManagers/appStoragesManager';
import deepEqual from '@helpers/object/deepEqual';
import getPeerActiveUsernames from '@appManagers/utils/peers/getPeerActiveUsernames';
import EmojiStatusExpiry from '@appManagers/utils/peers/emojiStatusExpiry';
import mergeMinPeer from '@appManagers/utils/peers/mergeMinPeer';
import getWornGiftSlug from '@appManagers/utils/gifts/getWornGiftSlug';
import callbackify from '@helpers/callbackify';
import forgetFailedRequest from '@helpers/forgetFailedRequest';
import forgetSettledRequest from '@helpers/forgetSettledRequest';
import {NULL_PEER_ID, TEST_NO_STORIES} from '@appManagers/constants';
import MTProtoMessagePort from '@lib/mainWorker/mainMessagePort';
import pause from '@helpers/schedulers/pause';
import createSerializedQueue from '@helpers/createSerializedQueue';
import makeError from '@helpers/makeError';
import type {State} from '@config/state';
import {oneDayInSeconds} from '@lib/constants';

export type User = MTUser.user;
const TOP_PEER_TYPES = ['correspondents', 'bots_inline', 'bots_app', 'bots_guestchat'] as const;
export type TopPeerType = typeof TOP_PEER_TYPES[number];
export type MyTopPeer = {id: PeerId, rating: number};
type TopPeerTimes = {[type in TopPeerType]?: number};
const isTopPeerListFresh = (cachedTime: number) => cachedTime + oneDayInSeconds * 1000 > Date.now();

const RECENT_SEARCH_LIST = {stateKey: 'recentSearch', storageKey: 'recentSearch'} as const;
const RECENTLY_CLOSED_LIST = {stateKey: 'recentlyClosedChats', storageKey: 'recentlyClosed'} as const;
const RECENT_PEER_LISTS = [RECENT_SEARCH_LIST, RECENTLY_CLOSED_LIST];

type RecentPeerList = typeof RECENT_PEER_LISTS[number];

const RECENT_PEERS_LIMIT = 20;

const SEARCH_OPTIONS: ProcessSearchTextOptions = {
  clearBadChars: true,
  ignoreCase: true,
  latinize: true,
  includeTag: true
};

type GetPaidMessagesRevenueArgs = {
  userId: UserId;
  parentPeerId?: PeerId;
};

// a hidden last seen stays hidden once the online we inferred from the user's activity runs out (tdesktop
// OnlineTextCommon, tdlib local_was_online)
type ForcedOnlineStatus = UserStatus.userStatusOnline & {hiddenStatus?: UserStatus.userStatusRecently};

export class AppUsersManager extends AppManager {
  private storage: AppStoragesManager['storages']['users'];
  public loaded: Promise<unknown>;

  private users: {[userId: UserId]: User};
  private usernames: {[username: string]: PeerId};
  private contactsIndex: SearchIndex<UserId>;
  private contactsFillPromise: CancellablePromise<AppUsersManager['contactsList']> | undefined;
  private contactsList: Set<UserId>;
  private updatedContactsList: boolean;
  private contactsAddedWhileFilling: Set<UserId> | undefined;
  private contactsKnown: boolean;

  private getTopPeersPromises: {[type in TopPeerType]?: Promise<MyTopPeer[]>};
  private topPeersListTimes: TopPeerTimes;
  // * the asks for a no-paid-messages code in the order they were sent, and the newest whose answer decided what is
  // * kept: an older answer that comes later neither brings back a code a newer one replaced nor keeps a revoked one.
  // * Every change of what is kept waits for the one before it, and looks at the order only when its turn comes.
  private noPaidTokenAsks = 0;
  private noPaidTokenKeptAsk = 0;
  // * whether the permanent code is the mode, as last chosen on the screen: a code that comes after the screen has gone
  // * is kept in the mode chosen, as Android writes the mode when it is chosen
  private noPaidTokenPermanent: boolean;
  private noPaidTokenWrites = createSerializedQueue();
  private topPeersFloods: TopPeerTimes;
  private topPeersVersion = 0;
  private topPeersResets = 0;
  private topPeersSaves = createSerializedQueue();

  private supportUserId: UserId;

  private defaultEmojiStatuses: MaybePromise<AccountEmojiStatuses> | undefined;
  private recentEmojiStatuses: MaybePromise<AccountEmojiStatuses> | undefined;

  private requirementsToContactPromises: Map<UserId, CancellablePromise<RequirementToContact>>;
  private requirementsToContactProcessing: boolean;

  // * a status set for a time is not taken off by the server when it runs out
  private emojiStatusExpiry = new EmojiStatusExpiry<UserId>({
    getServerTimeOffset: () => this.timeManager.getServerTimeOffset(),
    isClockChecked: () => !this.apiUpdatesManager.isInitialSync(),
    whenClockChecked: () => this.apiUpdatesManager.whenInitialSynced(),
    listen: (event, callback) => this.rootScope.addEventListener(event, callback),
    onExpire: (userId) => this.onEmojiStatusExpired(userId)
  });

  protected after() {
    this.clear(true);

    setInterval(this.updateUsersStatuses, 60000);

    this.rootScope.addEventListener('state_synchronized', this.updateUsersStatuses);

    this.rootScope.addEventListener('peer_deleted', (peerId) => {
      RECENT_PEER_LISTS.forEach((list) => this.removeRecentPeer(peerId, list));
    });

    this.apiUpdatesManager.addMultipleEventsListeners({
      updateUserStatus: this.onUpdateUserStatus,

      updateUserName: this.onUpdateUserName,

      updateUserEmojiStatus: (update) => {
        const user = this.users[update.user_id];
        if(!user) {
          return;
        }

        this.saveApiUser({
          ...user,
          emoji_status: update.emoji_status
        }, true);
      },

      updateRecentEmojiStatuses: () => {
        this.recentEmojiStatuses = undefined;
        this.getRecentEmojiStatuses();
      },

      updateUserPhone: (update) => {
        const user = this.users[update.user_id];
        if(!user || user.phone === update.phone) {
          return;
        }

        this.saveApiUser({
          ...user,
          phone: update.phone
        }, true);
      }
    });

    return this.loaded = Promise.all([
      this.appStateManager.getState(),
      this.appStoragesManager.loadStorage('users')
    ]).then(([state, {results: users, storage}]) => {
      this.storage = storage;

      this.saveApiUsers(users);
      for(let i = 0, length = users.length; i < length; ++i) {
        const user = users[i];
        if(!user) {
          continue;
        }

        if(state.contactsListCachedTime && (user.pFlags.contact || user.pFlags.mutual_contact)) {
          this.pushContact(user.id);

          if(!this.contactsFillPromise) {
            this.contactsFillPromise = deferredPromise();
            this.contactsFillPromise.resolve(this.contactsList);
            this.contactsKnown = true;
          }
        }
      }

      RECENT_PEER_LISTS.forEach(({stateKey, storageKey}) => {
        const list = state[stateKey] || [];
        for(let i = 0, length = list.length; i < length; ++i) {
          this.peersStorage.requestPeer(list[i], storageKey);
        }
      });

      this.holdTopPeers(state.topPeersCache);

      this.peersStorage.addEventListener('peerNeeded', (peerId) => {
        if(!this.appPeersManager.isUser(peerId)) {
          return;
        }

        const userId = peerId.toUserId();
        if(!this.storage.getFromCache(userId)) {
          this.storage.set({
            [userId]: this.getUser(userId)
          });
        }
      });

      this.peersStorage.addEventListener('peerUnneeded', (peerId) => {
        if(!this.appPeersManager.isUser(peerId)) {
          return;
        }

        // * not only when this session wrote it (the cache): the recent lists and the contacts above ask for their users
        // * before this listens, so the ones read back from the disk at the start were never cached, and stayed there
        this.storage.delete(peerId.toUserId());
      });
    });
  }

  public clear = (init = false) => {
    if(!init) {
      for(const userId in this.users) {
        if(!userId) continue;
        const peerId = userId.toPeerId();
        if(!this.peersStorage.isPeerNeeded(peerId)) {
          const user = this.users[userId];
          this.modifyUsernamesCache(user, false);

          this.storage.delete(userId);
          delete this.users[userId];
          this.emojiStatusExpiry.untrack(userId.toUserId());
        }
      }
    } else {
      this.users = {};
      this.usernames = {};
      this.emojiStatusExpiry.clear();
      this.requirementsToContactPromises = new Map();
      this.requirementsToContactProcessing = false;
    }

    this.getTopPeersPromises = {};
    this.topPeersListTimes = {};
    this.topPeersFloods = {};
    this.contactsIndex = this.createSearchIndex();
    this.contactsFillPromise = undefined;
    this.contactsList = new Set();
    this.updatedContactsList = false;
    this.contactsAddedWhileFilling = undefined;
    this.contactsKnown = false;
  };

  public indexMyself() {
    this.indexContact(this.getSelf().id);
  }

  public get userId() {
    return this.rootScope.myId.toUserId();
  }

  private onContactsModified(fromServer?: boolean) {
    if(fromServer) {
      this.appStateManager.pushToState('contactsListCachedTime', tsNow(true));
    }
  }

  private pushRecentPeer(peerId: PeerId, {stateKey, storageKey}: RecentPeerList) {
    return this.appStateManager.getState().then((state) => {
      const list = state[stateKey] || [];
      if(list[0] === peerId) {
        return;
      }

      indexOfAndSplice(list, peerId);
      list.unshift(peerId);
      list.splice(RECENT_PEERS_LIMIT).forEach((dropped) => {
        this.peersStorage.releasePeer(dropped, storageKey);
      });

      this.appStateManager.pushToState(stateKey, list);
      for(const kept of list) {
        this.peersStorage.requestPeer(kept, storageKey);
      }
    });
  }

  private removeRecentPeer(peerId: PeerId, {stateKey, storageKey}: RecentPeerList) {
    return this.appStateManager.getState().then((state) => {
      const list = state[stateKey];
      if(!list || indexOfAndSplice(list, peerId) === undefined) return;

      this.peersStorage.releasePeer(peerId, storageKey);
      this.appStateManager.pushToState(stateKey, list);
    });
  }

  public pushRecentSearch(peerId: PeerId) {
    return this.pushRecentPeer(peerId, RECENT_SEARCH_LIST);
  }

  public removeRecentSearch(peerId: PeerId) {
    return this.removeRecentPeer(peerId, RECENT_SEARCH_LIST);
  }

  public pushRecentlyClosedChat(peerId: PeerId) {
    return this.pushRecentPeer(peerId, RECENTLY_CLOSED_LIST);
  }

  public clearRecentSearch() {
    return this.appStateManager.getState().then((state) => {
      const recentSearch = state.recentSearch || [];
      for(const peerId of recentSearch) {
        this.peersStorage.releasePeer(peerId, 'recentSearch');
      }

      recentSearch.length = 0;
      this.appStateManager.pushToState('recentSearch', recentSearch);
    });
  }

  public fillContacts() {
    if(this.contactsFillPromise && this.updatedContactsList) {
      return {
        cached: this.contactsFillPromise.isFulfilled,
        promise: this.contactsFillPromise
      };
    }

    this.updatedContactsList = true;

    // * the list as it is when asked: by the answer only those may have stopped being contacts - one added while it is
    // * on its way is newer than it, and stays
    const asked = new Set(this.contactsList);
    const added = this.contactsAddedWhileFilling = new Set();
    const answered = () => {
      if(this.contactsAddedWhileFilling === added) this.contactsAddedWhileFilling = undefined;
    };
    const promise = deferredPromise<Set<UserId>>();
    this.apiManager.invokeApi('contacts.getContacts').then((result) => {
      answered();
      if(result._ === 'contacts.contacts') {
        this.contactsList.clear();

        this.saveApiUsers(result.users);

        result.contacts.forEach((contact) => {
          this.pushContact(contact.user_id);
          asked.delete(contact.user_id);
        });

        added.forEach((userId) => this.pushContact(userId));

        // * one who stopped being a contact while this client was away is still one in the users kept from the last
        // * time (and so in the list made of them): the server's list says otherwise, and the views showing it hear so
        for(const userId of asked) {
          if(userId === this.userId || added.has(userId)) continue;
          const user = this.users[userId];
          if(user?.pFlags.contact) {
            this.saveApiUser({...user, pFlags: {...user.pFlags, contact: undefined, mutual_contact: undefined}});
          } else {
            this.onContactUpdated(userId, false, true);
          }
        }

        this.onContactsModified(true);

        this.contactsFillPromise = promise;
        this.contactsKnown = true;
      }

      promise.resolve(this.contactsList);
    }, () => {
      answered();
      this.updatedContactsList = false;
      promise.resolve(this.contactsList);
    });

    return {
      cached: this.contactsFillPromise?.isFulfilled,
      promise: this.contactsFillPromise ||= promise
    };
  }

  /** With `referer`, an affiliate's code, the server is asked about a known bot too: the code counts by being sent (tdesktop, Android) */
  public resolveUsername(username: string, referer?: string) {
    if(username[0] === '@') {
      username = username.slice(1);
    }

    username = username.toLowerCase();
    const peerId = this.usernames[username];
    const peer = peerId && this.appPeersManager.getPeer(peerId);
    if(!referer && peer && !(peer as User | Chat.channel).pFlags.min) {
      return peer;
    }

    return this.requestUsername(username, referer);
  }

  private requestUsername(username: string, referer?: string) {
    return this.apiManager.invokeApiSingleProcess({
      method: 'contacts.resolveUsername',
      params: {username, referer},
      processResult: (resolvedPeer) => this.processResolvedPeer(resolvedPeer)
    });
  }

  /** With `fresh` only the server's answer counts, never the one known: for what must not reach the name's previous owner */
  public resolveUserByUsername(username: string, fresh?: boolean) {
    return callbackify(fresh ? this.requestUsername(cleanUsername(username)) : this.resolveUsername(username), (peer) => {
      return peer?._ === 'user' ? peer : undefined;
    });
  }

  private processResolvedPeer(resolvedPeer: ContactsResolvedPeer.contactsResolvedPeer) {
    this.saveApiUsers(resolvedPeer.users);
    this.appChatsManager.saveApiChats(resolvedPeer.chats);

    return this.appPeersManager.getPeer(getPeerId(resolvedPeer.peer));
  }

  public resolvePhone(phone: string) {
    return this.apiManager.invokeApi('contacts.resolvePhone', {phone}).then((resolvedPeer) => {
      return this.processResolvedPeer(resolvedPeer) as User;
    });
  }

  public exportContactToken() {
    return this.apiManager.invokeApiSingle('contacts.exportContactToken', {}).then((token) => this.withLocalExpiry(token));
  }

  private withLocalExpiry<T extends {expires?: number}>(token: T): T {
    return token.expires ? {...token, expires: token.expires - this.timeManager.getServerTimeOffset()} : token;
  }

  public importContactToken(token: string) {
    return this.apiManager.invokeApiSingleProcess({
      method: 'contacts.importContactToken',
      params: {token},
      processResult: (user) => {
        this.saveApiUser(user);
        return this.getUser(user.id);
      }
    });
  }

  /**
   * The code that lets non-contacts message the own profile for free. The newest permanent one is kept in the state,
   * to be shown at once on the next open, and a revoke drops it; whether it is the mode is the screen's to say
   * (`setKeptNoPaidMessagesTokenPermanent`). Only the answer to a newer ask than the one that decided it touches it.
   */
  public async exportNoPaidMessagesToken(options: {revoke?: boolean, temporary?: boolean} = {}) {
    const ask = ++this.noPaidTokenAsks;
    const token = await this.apiManager.invokeApi('contacts.exportNoPaidMessagesToken', {
      revoke: options.revoke ? true : undefined,
      temporary: options.temporary ? true : undefined
    });

    if(!token.expires || options.revoke) {
      await this.noPaidTokenWrites.enqueue(async() => {
        if(ask <= this.noPaidTokenKeptAsk) return;
        this.noPaidTokenKeptAsk = ask;
        if(!token.expires) {
          const kept = await this.getKeptNoPaidMessagesToken();
          const permanent = this.noPaidTokenPermanent ?? !!kept?.permanent;
          await this.appStateManager.pushToState('noPaidMessagesToken', {token: token.token, url: token.url, permanent});
        } else {
          await this.appStateManager.pushToState('noPaidMessagesToken', null);
        }
      });
    }

    return this.withLocalExpiry(token);
  }

  public async getKeptNoPaidMessagesToken(): Promise<State['noPaidMessagesToken']> {
    const state = await this.appStateManager.getState();
    return state.noPaidMessagesToken || null;
  }

  public setKeptNoPaidMessagesTokenPermanent(permanent: boolean) {
    this.noPaidTokenPermanent = permanent;
    return this.noPaidTokenWrites.enqueue(async() => {
      const kept = await this.getKeptNoPaidMessagesToken();
      if(kept && !!kept.permanent !== permanent) {
        await this.appStateManager.pushToState('noPaidMessagesToken', {...kept, permanent});
      }
    });
  }

  public async importNoPaidMessagesToken(userId: UserId, token: string) {
    await this.apiManager.invokeApiSingleProcess({
      method: 'contacts.importNoPaidMessagesToken',
      params: {
        user_id: this.getUserInput(userId),
        token
      },
      processResult: (user) => {
        this.saveApiUser(user);
        return user;
      }
    });

    const fullUser = await Promise.resolve(this.appProfileManager.getProfile(userId, true)).catch((): undefined => undefined);
    return !fullUser?.send_paid_messages_stars;
  }

  private indexContact(id: UserId) {
    let text = this.getUserSearchText(id);
    const name = this.users[id]?.sortName;
    if(name?.includes('кс')) {
      // TDLib indexes both Aleks and Alex. A mixed-script «алеx» would also match «алеч» via the keyboard layout.
      text += ' ' + latinizeString(name.replace(/кс/g, 'x'));
    }
    this.contactsIndex.indexObject(id, text);
  }

  private pushContact(id: UserId) {
    this.contactsList.add(id);
    this.indexContact(id);
    this.peersStorage.requestPeer(id.toPeerId(), 'contact');
  }

  private popContact(id: UserId) {
    this.contactsList.delete(id);
    this.contactsIndex.indexObject(id, '');
    this.peersStorage.releasePeer(id.toPeerId(), 'contact');
  }

  public getUserSearchText(id: UserId) {
    const user = this.users[id];
    if(!user) {
      return '';
    }

    const arr: (string | undefined)[] = [
      user.first_name,
      user.last_name,
      user.phone,
      ...getPeerActiveUsernames(user),
      user.pFlags.self ? 'Saved Messages' : ''
    ];

    return arr.filter(Boolean).join(' ');
  }

  /** `savedMessagesTitle` is in the interface's language, which only the tab knows; without it Saved Messages is left out */
  public getContacts(query?: string, savedMessagesTitle: false | string = false, sortBy: 'name' | 'online' | 'none' | 'rating' = 'name') {
    const contactListPromise = this.fillContacts().promise;
    return Promise.all([
      contactListPromise,
      sortBy === 'rating' && this.getTopPeers('correspondents')
    ]).then(([_contactsList, topPeers]) => {
      let contactsList = [..._contactsList];
      if(query) {
        const results = this.contactsIndex.search(query);
        const filteredContactsList = [...contactsList].filter((id) => results.has(id));

        contactsList = filteredContactsList;
      }

      if(sortBy === 'name') {
        contactsList.sort((userId1, userId2) => {
          const sortName1 = (this.users[userId1] || {}).sortName || '';
          const sortName2 = (this.users[userId2] || {}).sortName || '';
          return sortName1.localeCompare(sortName2);
        });
      } else if(sortBy === 'online') {
        contactsList.sort((userId1, userId2) => {
          const status1 = this.getUserStatusForSort(this.getUser(userId1).status);
          const status2 = this.getUserStatusForSort(this.getUser(userId2).status);
          return status2 - status1;
        });
      } else if(sortBy === 'rating' && topPeers) {
        if(!query?.trim().replace(/@/g, '')) contactsList = topPeers.map((peer) => peer.id.toUserId());
        else {
          const ratingMap = new Map<UserId, number>(topPeers.map((peer) => [peer.id.toUserId(), peer.rating]));
          contactsList.sort((userId1, userId2) => {
            const rating1 = ratingMap.get(userId1) || 0;
            const rating2 = ratingMap.get(userId2) || 0;
            return rating2 - rating1;
          });
        }
      }

      const myUserId = this.userId;
      indexOfAndSplice(contactsList, myUserId);
      if(savedMessagesTitle) {
        if(this.testSelfSearch(query, savedMessagesTitle)) {
          contactsList.unshift(myUserId);
        }
      }

      return contactsList;
    });
  }

  public getContactsPeerIds(
    query?: Parameters<AppUsersManager['getContacts']>[0],
    savedMessagesTitle?: Parameters<AppUsersManager['getContacts']>[1],
    sortBy?: Parameters<AppUsersManager['getContacts']>[2],
    limit?: number
  ) {
    return this.getContacts(query, savedMessagesTitle, sortBy).then((userIds) => {
      const peerIds = userIds.map((userId) => userId.toPeerId(false));
      if(limit) {
        return peerIds.slice(0, limit);
      }

      return peerIds;
    });
  }

  public toggleBlock(peerId: PeerId, block: boolean, blockMyStoriesFrom?: boolean) {
    return this.apiManager.invokeApiSingle(block ? 'contacts.block' : 'contacts.unblock', {
      id: this.appPeersManager.getInputPeerById(peerId),
      my_stories_from: blockMyStoriesFrom === undefined ? undefined : true
    }).then(() => {
      this.onPeerBlocked(peerId, block, blockMyStoriesFrom);
    });
  }

  public blockFromReplies(peerId: PeerId, mid: number, options: {deleteMessage?: boolean, deleteHistory?: boolean, reportSpam?: boolean}) {
    return this.apiManager.invokeApi('contacts.blockFromReplies', {
      msg_id: getServerMessageId(mid) ?? 0,
      delete_message: options.deleteMessage || undefined,
      delete_history: options.deleteHistory || undefined,
      report_spam: options.reportSpam || undefined
    }).then((updates) => {
      this.apiUpdatesManager.processUpdateMessage(updates);
      this.onPeerBlocked(peerId, true);
    });
  }

  private onPeerBlocked(peerId: PeerId, block: boolean, blockMyStoriesFrom?: boolean) {
    const storiesList = blockMyStoriesFrom !== undefined;
    const known = storiesList && peerId.isUser() ? this.appProfileManager.getCachedFullUser(peerId.toUserId())?.pFlags : undefined;
    this.apiUpdatesManager.processLocalUpdate({
      _: 'updatePeerBlocked',
      peer_id: this.appPeersManager.getOutputPeer(peerId),
      pFlags: {
        blocked: (storiesList ? known?.blocked : block) || undefined,
        blocked_my_stories_from: (storiesList ? block : blockMyStoriesFrom) || undefined
      }
    });
  }

  public async getCloseFriends() {
    const contacts = await this.getContacts();
    return contacts.filter((id) => this.getUser(id)?.pFlags.close_friend).map((id) => id.toPeerId());
  }

  public async updateCloseFriends(added: PeerId[], removed: PeerId[]) {
    if(!added.length && !removed.length) return;
    const current = await this.getCloseFriends();
    // * the list is replaced as a whole: built from contacts that could not be loaded, it would drop the close friends
    if(!this.contactsKnown) {
      throw new Error('CLOSE_FRIENDS_NOT_UPDATED');
    }

    const next = new Set(current.filter((peerId) => !removed.includes(peerId)));
    added.forEach((peerId) => next.add(peerId));
    const result = await this.apiManager.invokeApi('contacts.editCloseFriends', {
      id: [...next].map((peerId) => peerId.toUserId())
    });
    if(!result) throw new Error('CLOSE_FRIENDS_NOT_UPDATED');

    for(const peerId of new Set([...current, ...next])) {
      const user = this.getUser(peerId.toUserId());
      if(!user || !!user.pFlags.close_friend === next.has(peerId)) continue;
      this.saveApiUser({...user, pFlags: {...user.pFlags, close_friend: next.has(peerId) || undefined}});
    }
  }

  public async getStoryBlockedPeerIds() {
    const peerIds: PeerId[] = [];
    let count = Infinity;
    while(peerIds.length < count) {
      const page = await this.getBlocked(peerIds.length, 100, true);
      if(!page.peerIds.length) {
        if(peerIds.length < page.count) throw new Error('STORY_BLOCKLIST_INCOMPLETE');
        break;
      }
      peerIds.push(...page.peerIds);
      count = page.count;
    }
    return peerIds;
  }

  public async updateStoryBlockedPeers(added: PeerId[], removed: PeerId[]) {
    if(!added.length && !removed.length) return;
    const current = await this.getStoryBlockedPeerIds();
    const next = new Set(current.filter((peerId) => !removed.includes(peerId)));
    added.forEach((peerId) => next.add(peerId));
    const result = await this.apiManager.invokeApi('contacts.setBlocked', {
      my_stories_from: true,
      id: [...next].map((peerId) => this.appPeersManager.getInputPeerById(peerId)),
      limit: Math.max(current.length, next.size)
    });
    if(!result) throw new Error('STORY_BLOCKLIST_NOT_UPDATED');

    for(const peerId of new Set([...added, ...removed])) {
      if(!peerId.isUser()) continue;
      this.appProfileManager.modifyCachedFullUser(peerId.toUserId(), (userFull) => {
        userFull.pFlags.blocked_my_stories_from = next.has(peerId) || undefined;
      });
    }
  }

  public testSelfSearch(query: string | undefined, savedMessagesTitle: string) {
    const user = this.getSelf();
    const index = this.createSearchIndex();
    index.indexObjectArray(user.id, [this.getUserSearchText(user.id), savedMessagesTitle]);
    return index.search(query || '').has(user.id);
  }

  public createSearchIndex() {
    return new SearchIndex<UserId>(SEARCH_OPTIONS);
  }

  public saveApiUsers(apiUsers: MTUser[], override?: boolean) {
    if(!apiUsers || (apiUsers as any).saved) return;
    (apiUsers as any).saved = true;
    apiUsers.forEach((user) => this.saveApiUser(user, override));
  }

  public modifyUsernamesCache(peer: Parameters<typeof getPeerActiveUsernames>[0], save: boolean) {
    const usernames = getPeerActiveUsernames(peer);
    if(!usernames.length) {
      return;
    }

    const cleanedUsernames = usernames
    .filter((username): username is string => !!username)
    .map((username) => cleanUsername(username));
    if(save) {
      cleanedUsernames.forEach((searchUsername) => {
        this.usernames[searchUsername] = peer.id.toPeerId(peer._ !== 'user');
      });
    } else {
      cleanedUsernames.forEach((searchUsername) => {
        delete this.usernames[searchUsername];
      });
    }
  }

  public setUsernameToCache(peer: Parameters<typeof getPeerActiveUsernames>[0], oldPeer?: typeof peer) {
    if(
      !oldPeer ||
      (oldPeer as MTUser.user).username !== (peer as MTUser.user).username ||
      !deepEqual((oldPeer as MTUser.user).usernames, (peer as MTUser.user).usernames)
    ) {
      if(oldPeer) {
        this.modifyUsernamesCache(oldPeer, false);
      }
      this.modifyUsernamesCache(peer, true);

      return true;
    }

    return false;
  }

  private saveUserStatus(userStatus?: UserStatus) {
    if(!userStatus) {
      return;
    }

    const saved = (userStatus as any).saved;
    if((userStatus as UserStatus.userStatusOnline).expires && !saved) {
      (userStatus as UserStatus.userStatusOnline).expires -= this.timeManager.getServerTimeOffset();
    }

    if((userStatus as UserStatus.userStatusOffline).was_online && !saved) {
      (userStatus as UserStatus.userStatusOffline).was_online -= this.timeManager.getServerTimeOffset();
    }

    (userStatus as any).saved = true;
  }

  /**
   * A status made here is already in this device's time, as a saved one is: marked so that saving the user whole again
   * does not move it by the server's offset a second time
   */
  private makeLocalStatus<T extends UserStatus>(status: T): T {
    (status as any).saved = true;
    return status;
  }

  public saveApiUser(user: MTUser, override?: boolean) {
    if(!user || user._ === 'userEmpty') return;

    const userId = user.id;
    const oldUser = this.users[userId];
    const previousCommunityId = oldUser?.linked_community_id?.toChatId();

    user.pFlags ??= {};

    if(user.pFlags.min && oldUser !== undefined) {
      if(user.pFlags.deleted) return;
      user = mergeMinPeer(oldUser, user);
      if(deepEqual(oldUser, user)) return;
    }

    if(user.linked_community_id) {
      user.linked_community_id = user.linked_community_id.toChatId();
    }

    const changedUsername = this.setUsernameToCache(user, oldUser);

    if(!oldUser ||
      oldUser.sortName === undefined ||
      oldUser.first_name !== user.first_name ||
      oldUser.last_name !== user.last_name) {
      user.sortName = user.pFlags.deleted ? '' : cleanSearchText(getUserSortName(user), false);
    } else {
      user.sortName = oldUser.sortName;
    }

    // A profile can repeat "recently" while the sender is still online from a message (tdesktop LastseenFromMTP).
    if(user.status?._ === 'userStatusRecently' && oldUser?.status?._ === 'userStatusOnline') {
      const online: ForcedOnlineStatus = {...oldUser.status};
      if(online.hiddenStatus && online.expires > tsNow(true)) {
        online.hiddenStatus = user.status;
        user.status = online;
      }
    }
    this.saveUserStatus(user.status);

    if((user as User).photo?._ === 'userProfilePhotoEmpty') {
      delete (user as User).photo;
    }

    this.emojiStatusExpiry.sync(userId, user);

    const peerId = userId.toPeerId(false);
    if(oldUser === undefined) {
      this.users[userId] = user;
      this.mirrorUser(user);

      // * one first seen as a contact (made by phone, added on another device) joins the contacts list it is not
      // * in yet, as desktop's setIsContact does when the status was not known; before the list is, its fill brings them
      if(user.pFlags.contact && this.contactsKnown) {
        this.onContactUpdated(userId, true, this.contactsList.has(userId));
      }
    } else {
      const changedTitle = user.first_name !== oldUser.first_name ||
        user.last_name !== oldUser.last_name ||
        changedUsername;
      const changedPhone = user.phone !== oldUser.phone;

      const oldPhotoId = (oldUser.photo as UserProfilePhoto.userProfilePhoto)?.photo_id;
      const newPhotoId = (user.photo as UserProfilePhoto.userProfilePhoto)?.photo_id;
      const changedPhoto = oldPhotoId !== newPhotoId;
      const changedEmojiStatus = (oldUser.emoji_status as EmojiStatus.emojiStatus)?.document_id !==
        (user.emoji_status as EmojiStatus.emojiStatus)?.document_id;
      // * the gift worn as the status, by the status as kept (one that came after its end is not worn); by its slug, as
      // * gifts of one model show the same emoji
      const oldWornGift = getWornGiftSlug(oldUser.emoji_status), wornGift = getWornGiftSlug(user.emoji_status);

      const changedPremium = oldUser.pFlags.premium !== user.pFlags.premium;
      const changedAnyBadge = changedPremium ||
        changedEmojiStatus ||
        oldUser.pFlags.verified !== user.pFlags.verified ||
        oldUser.pFlags.scam !== user.pFlags.scam ||
        oldUser.pFlags.fake !== user.pFlags.fake ||
        oldUser.bot_verification_icon !== user.bot_verification_icon;

      const wasContact = !!oldUser.pFlags.contact;
      const newContact = !!user.pFlags.contact;

      const changedRequirement = +(oldUser.send_paid_messages_stars || 0) !== +(user.send_paid_messages_stars || 0) ||
        !!oldUser.pFlags.contact_require_premium !== !!user.pFlags.contact_require_premium;

      const storiesCallback = this.appStoriesManager.saveApiPeerStories(user, oldUser);
      // History/profile responses often repeat the same user. Keep mirroring the normalized
      // payload, but don't announce a change that would invalidate an unchanged chat screen.
      // A caller may have mutated the cached object itself, so identity alone proves nothing.
      const unchanged = oldUser !== user && deepEqual(oldUser, user);

      safeReplaceObject(oldUser, user);
      this.mirrorUser(oldUser);

      if((changedTitle || changedPhone) && this.contactsList.has(userId)) {
        this.indexContact(userId);
      }

      if(!unchanged) this.rootScope.dispatchEvent('user_update', userId);

      if(wasContact !== newContact) {
        this.onContactUpdated(userId, newContact, wasContact);
      }

      // * it is asked anew and stays as it was until then, as desktop asks again once a price shows up
      // * (MessageMoneyRestrictionsKnown dropped): the price shown and the send are not the old one's
      if(changedRequirement) {
        this.appProfileManager.reloadCachedFullUser(userId);
      }

      storiesCallback?.();

      if(changedPhoto) {
        this.rootScope.dispatchEvent('avatar_update', {peerId});
      }

      if(changedTitle || changedAnyBadge) {
        this.rootScope.dispatchEvent('peer_title_edit', {peerId});
      }

      if(user.pFlags.self) {
        this.onSelfEmojiStatusChanged(changedEmojiStatus, oldWornGift, wornGift);
      }
    }

    this.checkPremium(user, oldUser);
    this.setUserToStateIfNeeded(user);

    const communityId = user.linked_community_id?.toChatId();
    if(String(previousCommunityId || '') !== String(communityId || '')) {
      this.appCommunitiesManager.handlePeerLinkedCommunityUpdate({
        peerId,
        previousCommunityId,
        communityId
      });
    }
  }

  private onUpdateUserName = (update: Update.updateUserName) => {
    const userId = update.user_id;
    const user = this.users[userId];
    if(!user) {
      return;
    }

    // * a contact is shown by the name I saved them under: the name they gave themselves does not replace it, only
    // * their usernames change (desktop, Android and Web A alike)
    const keepName = user.pFlags.contact && !user.pFlags.self;
    this.saveApiUser({
      ...user,
      first_name: keepName ? user.first_name : update.first_name,
      last_name: keepName ? user.last_name : update.last_name,
      username: undefined,
      usernames: update.usernames
    }, true);
  };

  private onUpdateUserStatus = (update: Update.updateUserStatus) => {
    const user = this.users[update.user_id];
    if(!user) {
      return;
    }

    this.saveUserStatus(update.status);
    if(deepEqual(user.status, update.status)) {
      return;
    }

    user.status = update.status;
    this.onUserChanged(user);
  };

  /** What the server tells of others' last seen depends on who may see mine, and no updates follow a change of that */
  public reloadContactsStatuses() {
    return this.apiManager.invokeApiSingleProcess({
      method: 'contacts.getStatuses',
      processResult: (statuses) => {
        for(const {user_id, status} of statuses) {
          if(user_id.toUserId() === this.userId) continue;
          this.onUpdateUserStatus({_: 'updateUserStatus', user_id, status});
        }
      },
      // the ones asked for before my rules changed again are of no use
      options: {overwrite: true}
    });
  }

  private onUserChanged(user: User) {
    this.mirrorUser(user);
    this.rootScope.dispatchEvent('user_update', user.id);
    this.setUserToStateIfNeeded(user);
  }

  private mirrorUser(user: User) {
    MTProtoMessagePort.getInstance<false>().invokeVoid('mirror', {
      name: 'peers',
      key: '' + user.id,
      value: user,
      accountNumber: this.getAccountNumber()
    });
  }

  private checkPremium(user: User, oldUser: User) {
    if(user.pFlags.self) {
      const isPremium = !!user.pFlags.premium;
      if(this.rootScope.premium !== isPremium) {
        this.rootScope.dispatchEvent('premium_toggle_private', {isNew: !oldUser, isPremium});
      }
    }
  }

  private onEmojiStatusExpired(userId: UserId) {
    const user = this.users[userId];
    if(!user?.emoji_status) {
      return;
    }

    const wornGift = getWornGiftSlug(user.emoji_status);
    delete user.emoji_status;
    this.onUserChanged(user);
    this.rootScope.dispatchEvent('peer_title_edit', {peerId: userId.toPeerId(false)});
    if(user.pFlags.self) {
      this.onSelfEmojiStatusChanged(true, wornGift, undefined);
    }
  }

  private onSelfEmojiStatusChanged(changedEmoji: boolean, fromWornGift: string | undefined, toWornGift: string | undefined) {
    if(changedEmoji) {
      this.rootScope.dispatchEvent('emoji_status_change');
    }

    if(fromWornGift !== toWornGift) {
      this.appGiftsManager.onSelfWornGiftChanged(fromWornGift, toWornGift);
    }
  }

  private setUserToStateIfNeeded(user: User) {
    if(this.peersStorage.isPeerNeeded(user.id.toPeerId())) {
      this.storage.set({
        [user.id]: user
      });
    }
  }

  public isUserOnlineVisible(id: UserId) {
    return this.getUserStatusForSort(id) > 3;
  }

  public getUserStatusForSort(status: User['status'] | UserId) {
    if(status !== undefined && typeof(status) !== 'object') {
      const user = this.getUser(status);
      status = user?.status;
    }

    return getUserStatusForSort(status);
  }

  public getUser(id: User | UserId) {
    if(isObject<User>(id)) {
      return id;
    }

    return this.users[id];
  }

  public getUsers() {
    return this.users;
  }

  public setLinkedCommunityId(userId: UserId, communityId?: ChatId) {
    const user = this.users[userId];
    communityId = communityId?.toChatId();
    if(!user || String(user.linked_community_id || '') === String(communityId || '')) {
      return false;
    }

    const previousCommunityId = user.linked_community_id?.toChatId();
    if(communityId) {
      user.linked_community_id = communityId;
    } else {
      delete user.linked_community_id;
    }

    this.onUserChanged(user);
    this.appCommunitiesManager.handlePeerLinkedCommunityUpdate({
      peerId: userId.toPeerId(false),
      previousCommunityId,
      communityId
    });
    return true;
  }

  public getUserStatus(id: UserId) {
    return this.isRegularUser(id) && !this.users[id].pFlags.self && this.users[id].status;
  }

  public getApiUsers(userIds: (UserId | InputUser)[]) {
    return this.apiManager.invokeApi('users.getUsers', {
      id: userIds.map((userId) => isObject(userId) ? userId : this.getUserInput(userId))
    }).then((users) => {
      this.saveApiUsers(users);
      return users;
    });
  }

  public getSelf() {
    return this.getUser(this.userId);
  }

  public isBot(id: UserId) {
    return this.users[id] && !!this.users[id].pFlags.bot;
  }

  public isBotforum(id: UserId) {
    return this.users[id] && !!this.users[id].pFlags.bot_forum_view;
  }

  public canManageBotforumTopics(id: UserId) {
    return this.users[id] && !!this.users[id].pFlags.bot_forum_can_manage_topics;
  }

  public isAttachMenuBot(id: UserId) {
    return this.isBot(id) && !!this.users[id].pFlags.bot_attach_menu;
  }

  public isContact(id: UserId) {
    return this.contactsList.has(id) || !!(this.users[id] && this.users[id].pFlags.contact);
  }

  public isRegularUser(id: UserId) {
    const user = this.users[id];
    return user && !this.isBot(id) && !user.pFlags.deleted && !user.pFlags.support;
  }

  public isNonContactUser(id: UserId) {
    return this.isRegularUser(id) && !this.isContact(id) && id !== this.userId;
  }

  public isPremium(id: UserId) {
    const user = this.users[id];
    return !!user?.pFlags?.premium;
  }

  public isDeleted(id: UserId) {
    const user = this.users[id];
    return !!user?.pFlags?.deleted;
  }

  public hasUser(id: UserId, allowMin?: boolean) {
    const user = this.users[id];
    return isObject(user) && (allowMin || !user.pFlags.min);
  }

  public canEdit(id: UserId) {
    return this.userId === id || this.isContact(id) || !!this.users[id]?.pFlags?.bot_can_edit;
  }

  public getUserString(id: UserId) {
    const user = this.getUser(id);
    return 'u' + id + (user.access_hash ? '_' + user.access_hash : '');
  }

  public getUserId(userId: Parameters<typeof getPeerId>[0]) {
    const peerId = getPeerId(userId);
    if(peerId) {
      return peerId.toUserId();
    }

    return (isObject<InputUser>(userId) && userId._ === 'inputUserSelf' && this.getSelf().id) || NULL_PEER_ID;
  }

  public getUserInput(id: UserId): InputUser {
    const user = this.getUser(id);
    if(!id || user?.pFlags?.self || (!user && id === this.userId)) {
      return {_: 'inputUserSelf'};
    }

    // Most methods reject a min user's access hash, so use the message that introduced them when available.
    const fromMessage = user?.pFlags?.min && this.appPeersManager.getMessageWithPeer(id.toPeerId(false));
    if(fromMessage && fromMessage.msg_id !== undefined) {
      return {_: 'inputUserFromMessage', peer: fromMessage.peer, msg_id: fromMessage.msg_id, user_id: id};
    }

    return {
      _: 'inputUser',
      user_id: id,
      access_hash: user.access_hash!
    };
  }

  public getUserInputPeer(id: UserId): InputPeer.inputPeerSelf | InputPeer.inputPeerUser | InputPeer.inputPeerUserFromMessage {
    const user = this.getUser(id);

    if(!user && id === this.userId) {
      return {_: 'inputPeerSelf'};
    }

    const fromMessage = user?.pFlags?.min && this.appPeersManager.getMessageWithPeer(id.toPeerId(false));
    if(fromMessage && fromMessage.msg_id !== undefined) {
      return {_: 'inputPeerUserFromMessage', peer: fromMessage.peer, msg_id: fromMessage.msg_id, user_id: id};
    }

    return {
      _: 'inputPeerUser',
      user_id: id,
      access_hash: user.access_hash!
    };
  }

  public getContactMediaInput(id: UserId): InputMedia.inputMediaContact {
    const user = this.getUser(id);

    return {
      _: 'inputMediaContact',
      first_name: user.first_name || '',
      last_name: user.last_name || '',
      phone_number: user.phone || '',
      vcard: '',
      user_id: id
    };
  }

  private updateUsersStatuses = () => {
    const timestampNow = tsNow(true);
    for(const i in this.users) {
      const user = this.users[i];
      this.updateUserStatus(user, timestampNow);
    }
  };

  private updateUserStatus(user: MTUser.user, timestampNow = tsNow(true)) {
    if(user.status &&
      user.status._ === 'userStatusOnline' &&
      user.status.expires <= timestampNow) {
      user.status = (user.status as ForcedOnlineStatus).hiddenStatus ||
        this.makeLocalStatus({_: 'userStatusOffline', was_online: user.status.expires});
      this.onUserChanged(user);
    }
  }

  public forceUserOnline(id: UserId, eventTimestamp?: number) {
    if(this.isBot(id)) {
      return;
    }

    const timestamp = tsNow(true);
    // * Like tdesktop's kSetOnlineAfterActivity, count from the message date. saveMessage already moved it to local time.
    const expires = (eventTimestamp || timestamp) + 30;
    if(eventTimestamp) {
      if(expires <= timestamp) {
        return;
      }
    } else if(this.apiUpdatesManager.updatesState.syncLoading) {
      return;
    }

    const user = this.getUser(id);
    // * the last one may be over, with the check for it up to a minute away
    if(user) this.updateUserStatus(user, timestamp);
    if(user?.status &&
      user.status._ !== 'userStatusOnline' &&
      user.status._ !== 'userStatusEmpty' &&
      !user.pFlags.support &&
      !user.pFlags.deleted) {
      const status: ForcedOnlineStatus = this.makeLocalStatus({
        _: 'userStatusOnline',
        expires
      });

      if(user.status._ !== 'userStatusOffline') {
        status.hiddenStatus = {_: 'userStatusRecently', pFlags: {...user.status.pFlags}};
      }

      user.status = status;
      this.onUserChanged(user);
      setTimeout(() => {
        const current = this.users[id];
        if(current) this.updateUserStatus(current);
      }, (expires - timestamp) * 1000);
    }
  }

  public importContact(first_name: string, last_name: string, phone: string, note?: TextWithEntities) {
    return this.importContacts([{
      first_name,
      last_name,
      phones: [phone],
      note
    }]).then((userIds) => {
      if(!userIds.length) {
        // * a plain object: an Error reaches the page through postMessage without its `type`
        throw makeError('NO_USER');
      }

      if(note) {
        this.appProfileManager.modifyCachedFullUser(userIds[0], (userFull) => {
          userFull.note = note;
        });
      }

      return userIds[0];
    });
  }

  public importContacts(contacts: {phones: string[], first_name: string, last_name: string, note?: TextWithEntities}[]) {
    const inputContacts: InputContact[] = [];

    for(let i = 0; i < contacts.length; ++i) {
      for(let j = 0; j < contacts[i].phones.length; ++j) {
        inputContacts.push({
          _: 'inputPhoneContact',
          client_id: (i << 16 | j).toString(10),
          phone: contacts[i].phones[j],
          first_name: contacts[i].first_name,
          last_name: contacts[i].last_name,
          note: contacts[i].note
        });
      }
    }

    return this.apiManager.invokeApi('contacts.importContacts', {
      contacts: inputContacts
    }).then((importedContactsResult) => {
      this.saveApiUsers(importedContactsResult.users);

      const userIds = importedContactsResult.imported.map((importedContact) => {
        this.onContactUpdated(importedContact.user_id, true);
        return importedContact.user_id;
      });

      return userIds;
    });
  }

  /** Told to wait, it asks nothing until the wait is over and serves the list it had meanwhile, or none: no caller may hang on it, not even for a short wait */
  public getTopPeers(type: TopPeerType): Promise<MyTopPeer[]> {
    const promise = this.getTopPeersPromises[type];
    const listTime = this.topPeersListTimes[type];
    if(promise && (listTime === undefined || isTopPeerListFresh(listTime))) return promise;
    delete this.topPeersListTimes[type];

    return this.getTopPeersPromises[type] = this.appStateManager.getState().then((state) => {
      const cached = state.topPeersCache[type];
      const getCachedPeers = (peers: MyTopPeer[]) => peers.filter((topPeer) => this.appPeersManager.getPeer(topPeer.id));
      // An empty cache entry from before the top-peers switch could mean the feature was disabled. Fetch it again.
      const isKnown = cached?.peers?.length || cached?.disabled !== undefined;
      if(cached?.peers && isKnown && isTopPeerListFresh(cached.cachedTime)) {
        this.topPeersListTimes[type] = cached.cachedTime;
        return getCachedPeers(cached.peers);
      }

      const getStalePeers = (): MyTopPeer[] => {
        delete this.getTopPeersPromises[type];
        return cached?.peers ? getCachedPeers(cached.peers) : [];
      };

      const floodUntil = this.topPeersFloods[type];
      if(floodUntil && floodUntil > Date.now()) {
        return getStalePeers();
      }

      // * the switch flipped while the list was on its way: that list is of the other setting, neither
      // * kept nor handed out — the caller gets the one of the current setting. So with a correspondent
      // * taken out meanwhile: the list may still name them
      const version = this.topPeersVersion;
      const resets = this.topPeersResets;
      const isSuperseded = () => version !== this.topPeersVersion ||
        (type === 'correspondents' && resets !== this.topPeersResets);
      return this.apiManager.invokeApi('contacts.getTopPeers', {
        [type]: true,
        offset: 0,
        limit: 30,
        hash: '0'
      }, {floodMaxTimeout: 0}).then((result) => {
        if(isSuperseded()) return this.getTopPeers(type);

        let topPeers: MyTopPeer[] = [];
        if(result._ === 'contacts.topPeers') {
          this.saveApiUsers(result.users);
          this.appChatsManager.saveApiChats(result.chats);

          if(result.categories.length) {
            topPeers = result.categories[0].peers.map((topPeer) => ({id: getPeerId(topPeer.peer), rating: topPeer.rating}));
          }
        }

        state.topPeersCache[type] = {
          peers: topPeers,
          cachedTime: Date.now(),
          disabled: result._ === 'contacts.topPeersDisabled'
        };
        this.saveTopPeersCache(state.topPeersCache);
        this.topPeersListTimes[type] = state.topPeersCache[type].cachedTime;

        return topPeers;
      }, (error: ApiError) => {
        const wait = error?.code === 420 && error.type?.match(/^FLOOD_WAIT_(\d+)$/);
        if(wait) {
          this.topPeersFloods[type] = Date.now() + +wait[1] * 1000;
        }

        return isSuperseded() ? this.getTopPeers(type) : getStalePeers();
      });
    }).catch((err) => {
      delete this.getTopPeersPromises[type];
      throw err;
    });
  }

  public isTopPeersEnabled(): Promise<boolean | undefined> {
    return this.topPeersSaves.enqueue(() => this.getTopPeers('correspondents'))
    .then(() => this.appStateManager.getState())
    .then((state) => {
      const cached = state.topPeersCache.correspondents;
      return cached?.disabled !== undefined ? !cached.disabled : (cached?.peers?.length ? true : undefined);
    });
  }

  public toggleTopPeers(enabled: boolean) {
    return this.topPeersSaves.enqueue(() => this.apiManager.invokeApi('contacts.toggleTopPeers', {enabled}).then(() => {
      ++this.topPeersVersion;
      this.getTopPeersPromises = {};
      return this.appStateManager.getState().then((state) => {
        const cache = state.topPeersCache;
        for(const type of TOP_PEER_TYPES) {
          if(enabled) delete cache[type];
          else cache[type] = {peers: [], cachedTime: Date.now(), disabled: true};
        }

        this.saveTopPeersCache(cache);
      });
    }));
  }

  private holdTopPeers(cache: State['topPeersCache']) {
    const peerIds = new Set<PeerId>();
    for(const type in cache) {
      cache[type as TopPeerType]?.peers?.forEach(({id}) => peerIds.add(id));
    }

    this.peersStorage.requestPeersForKey(peerIds, 'topPeer');
  }

  private saveTopPeersCache(cache: State['topPeersCache']) {
    this.appStateManager.pushToState('topPeersCache', cache);
    this.holdTopPeers(cache);
  }

  public resetTopPeerRating(peerId: PeerId) {
    const type: TopPeerType = 'correspondents';
    return this.apiManager.invokeApi('contacts.resetTopPeerRating', {
      category: {_: 'topPeerCategoryCorrespondents'},
      peer: this.appPeersManager.getInputPeerById(peerId)
    }).then(() => {
      ++this.topPeersResets;
      delete this.getTopPeersPromises[type];
      return this.appStateManager.getState().then((state) => {
        const cached = state.topPeersCache[type];
        if(!cached?.peers) return;
        cached.peers = cached.peers.filter((topPeer) => topPeer.id !== peerId);
        this.saveTopPeersCache(state.topPeersCache);
      });
    });
  }

  /** A message sent raises the correspondent before the server's next list, as tdesktop does (TopPeers::increment) */
  public async raiseTopPeer(peerId: PeerId, date: number) {
    if(!peerId.isUser() || peerId === this.rootScope.myId || this.isBot(peerId.toUserId())) return;

    const type: TopPeerType = 'correspondents';
    const [state, config] = await Promise.all([this.appStateManager.getState(), this.apiManager.getConfig()]);
    const cached = state.topPeersCache[type];
    const sinceList = cached ? date - cached.cachedTime / 1000 : 0;
    // * an empty list kept without `disabled` does not say whether the lists are off: the server is asked first
    if(!cached?.peers || (cached.disabled ?? !cached.peers.length) || sinceList <= 0) return;

    const peers = cached.peers.filter((topPeer) => topPeer.id !== peerId);
    const old = cached.peers.find((topPeer) => topPeer.id === peerId);
    peers.push({id: peerId, rating: (old?.rating ?? 0) + Math.exp(sinceList / config.rating_e_decay)});
    cached.peers = peers.sort((a, b) => b.rating - a.rating);
    // * a list on its way stays: it is newer than this one
    if(this.topPeersListTimes[type] !== undefined) delete this.getTopPeersPromises[type];
    this.saveTopPeersCache(state.topPeersCache);
  }

  public getSupportUserId(): Promise<UserId> {
    const userId = this.supportUserId;
    if(userId && this.users[userId]) {
      return Promise.resolve(userId);
    }

    return this.apiManager.invokeApiSingleProcess({
      method: 'help.getSupport',
      processResult: (support) => {
        this.saveApiUser(support.user);
        return this.supportUserId = support.user.id as UserId;
      }
    });
  }

  public getBlocked(offset = 0, limit = 0, myStoriesFrom?: boolean) {
    return this.apiManager.invokeApiSingle('contacts.getBlocked', {offset, limit, my_stories_from: myStoriesFrom}).then((contactsBlocked) => {
      this.saveApiUsers(contactsBlocked.users);
      this.appChatsManager.saveApiChats(contactsBlocked.chats);
      const count = contactsBlocked._ === 'contacts.blocked' ? contactsBlocked.blocked.length : contactsBlocked.count;

      const peerIds = contactsBlocked.blocked.map((blocked) => this.appPeersManager.getPeerId(blocked.peer_id));
      if(!myStoriesFrom) this.appProfileManager.saveBlockedPeers(peerIds);

      return {count, peerIds};
    });
  }

  public getLocated(
    lat: number,
    long: number,
    accuracy_radius: number,
    background: boolean = false,
    self_expires: number = 0
  ) {
    const geo_point: InputGeoPoint = {
      _: 'inputGeoPoint',
      lat,
      long,
      accuracy_radius
    };

    return this.apiManager.invokeApi('contacts.getLocated', {
      geo_point,
      background
    }).then((updates) => {
      this.apiUpdatesManager.processUpdateMessage(updates);
      return updates;
    });
  }

  // * `filter` asks the server for channels or bots only (both at once are not supported)
  public searchContacts(query: string, limit = 20, filter?: 'broadcasts' | 'bots') {
    const entities = parseEntities(query);
    if(entities.length && entities[0].length === query.trim().length && entities[0]._ === 'messageEntityUrl') {
      try {
        const url = new URL(wrapUrl(query).url);
        const path = url.pathname.slice(1);
        if(path) {
          query = path;
        }
      } catch(err) {}
    }

    return this.apiManager.invokeApiCacheable('contacts.search', {
      q: query,
      limit,
      ...(filter && {[filter]: true})
    }, {cacheSeconds: 60}).then((peers) => {
      this.saveApiUsers(peers.users);
      this.appChatsManager.saveApiChats(peers.chats);

      const out = {
        // contacts.search can return the same peer more than once in my_results.
        my_results: filterUnique(peers.my_results.map((p) => getPeerId(p))),
        results: peers.results.map((p) => getPeerId(p))
      };

      return out;
    });
  }

  private onContactUpdated(userId: UserId, isContact: boolean, curIsContact = this.isContact(userId)) {
    if(isContact) this.contactsAddedWhileFilling?.add(userId);
    else this.contactsAddedWhileFilling?.delete(userId);

    if(isContact !== curIsContact) {
      if(isContact) {
        this.pushContact(userId);
      } else {
        this.popContact(userId);
      }

      this.onContactsModified();

      this.rootScope.dispatchEvent('contacts_update', userId);
    }
  }

  public updateUsername(username: string) {
    return this.apiManager.invokeApi('account.updateUsername', {
      username
    }).then((user) => {
      this.saveApiUser(user);
    });
  }

  public setUserStatus(userId: UserId, offline: boolean) {
    if(this.isBot(userId)) {
      return;
    }

    const user = this.users[userId];
    if(user) {
      const status: UserStatus = this.makeLocalStatus(offline ? {
        _: 'userStatusOffline',
        was_online: tsNow(true)
      } : {
        _: 'userStatusOnline',
        expires: tsNow(true) + 50
      });

      user.status = status;
      this.onUserChanged(user);
    }
  }

  public updateMyOnlineStatus(offline: boolean) {
    const self = this.getSelf();
    self && this.setUserStatus(self.id, offline);
    return this.apiManager.invokeApiSingle('account.updateStatus', {offline});
  }

  public addContact(
    userId: UserId,
    first_name: string,
    last_name: string,
    phone: string,
    addPhonePrivacyException?: boolean
  ) {
    return this.apiManager.invokeApi('contacts.addContact', {
      id: this.getUserInput(userId),
      first_name,
      last_name,
      phone,
      add_phone_privacy_exception: addPhonePrivacyException
    }).then((updates) => {
      this.apiUpdatesManager.processUpdateMessage(updates, {override: true});

      this.appProfileManager.refreshPeerSettingsIfNeeded(userId.toPeerId(false));

      this.onContactUpdated(userId, true);
    });
  }

  public acceptContact(userId: UserId) {
    return this.apiManager.invokeApi('contacts.acceptContact', {
      id: this.getUserInput(userId)
    }).then((updates) => {
      this.apiUpdatesManager.processUpdateMessage(updates, {override: true});

      this.appProfileManager.refreshPeerSettingsIfNeeded(userId.toPeerId(false));
    });
  }

  public deleteContacts(userIds: UserId[]) {
    return this.apiManager.invokeApi('contacts.deleteContacts', {
      id: userIds.map((userId) => this.getUserInput(userId))
    }).then((updates) => {
      this.apiUpdatesManager.processUpdateMessage(updates, {override: true});

      userIds.forEach((userId) => {
        this.onContactUpdated(userId, false);
      });
    });
  }

  public checkUsername(username: string) {
    return this.apiManager.invokeApi('account.checkUsername', {username});
  }

  public canSendToUser(userId: UserId) {
    return canSendToUser(this.getUser(userId));
  }

  public getCommonChats(userId: UserId, limit = 100, maxId?: ChatId) {
    return this.apiManager.invokeApiSingleProcess({
      method: 'messages.getCommonChats',
      params: {
        user_id: this.getUserInput(userId),
        limit,
        max_id: maxId ?? 0
      },
      processResult: (messagesChats) => {
        this.appChatsManager.saveApiChats(messagesChats.chats);
        return messagesChats;
      }
    });
  }

  public updateEmojiStatus(emojiStatus: EmojiStatus) {
    return this.apiManager.invokeApi('account.updateEmojiStatus', {
      emoji_status: emojiStatus
    }).then(() => {
      this.apiUpdatesManager.processLocalUpdate({
        _: 'updateUserEmojiStatus',
        user_id: this.getSelf().id,
        emoji_status: emojiStatus
      });
    });
  }

  public getDefaultEmojiStatuses() {
    return this.defaultEmojiStatuses ??= forgetFailedRequest(this.apiManager.invokeApiSingleProcess({
      method: 'account.getDefaultEmojiStatuses',
      processResult: (emojiStatuses) => this.defaultEmojiStatuses = emojiStatuses
    }), () => this.defaultEmojiStatuses, () => this.defaultEmojiStatuses = undefined);
  }

  public getRecentEmojiStatuses() {
    return this.recentEmojiStatuses ??= forgetFailedRequest(this.apiManager.invokeApiSingleProcess({
      method: 'account.getRecentEmojiStatuses',
      processResult: (emojiStatuses) => this.recentEmojiStatuses = emojiStatuses
    }), () => this.recentEmojiStatuses, () => this.recentEmojiStatuses = undefined);
  }

  public getRequirementToContact(userId: UserId, onlyCached?: boolean): MaybePromise<RequirementToContact> | undefined {
    const user = this.getUser(userId);
    const empty: RequirementToContact = {_: 'requirementToContactEmpty'};
    if(!user) {
      return empty;
    }

    if(user.pFlags.self) {
      return empty;
    }

    if(!user.send_paid_messages_stars && (!user.pFlags.contact_require_premium || this.rootScope.premium)) {
      return empty;
    }

    const userFull = this.appProfileManager.getCachedFullUser(userId);
    if(userFull) {
      if(userFull.pFlags.contact_require_premium && !this.rootScope.premium) {
        return {_: 'requirementToContactPremium'};
      } else if(userFull.send_paid_messages_stars) {
        return {_: 'requirementToContactPaidMessages', stars_amount: userFull.send_paid_messages_stars};
      } else {
        return empty;
      }
    }

    const historyStorage = this.appMessagesManager.getHistoryStorage(userId.toPeerId(false));
    if(historyStorage.count && !user.send_paid_messages_stars) {
      return empty;
    }

    if(onlyCached) {
      return;
    }

    return this.fetchRequirementToContact(userId);
  }

  private fetchRequirementToContact(userId: UserId) {
    let promise = this.requirementsToContactPromises.get(userId);
    if(!promise) {
      this.requirementsToContactPromises.set(userId, promise = deferredPromise());
      forgetSettledRequest(this.requirementsToContactPromises, userId, promise);
    }

    this.getRequirementsToContact();
    return promise;
  }

  public updateCachedUserFullStarsAmount(userId: UserId, starsAmount?: number) {
    this.appProfileManager.modifyCachedFullUser(userId, (userFull) => {
      userFull.send_paid_messages_stars = starsAmount;
    });
  }

  public getStarsAmount(userId: UserId, forceFetch = false, onlyCached = false): MaybePromise<number | undefined> {
    const requirementResult = forceFetch ? this.fetchRequirementToContact(userId) : this.getRequirementToContact(userId, onlyCached);
    return callbackify(requirementResult, (requirement) => {
      const starsAmount = requirement?._ === 'requirementToContactPaidMessages' ? Number(requirement.stars_amount) : undefined;
      return starsAmount;
    });
  }

  private getRequirementsToContact() {
    if(this.requirementsToContactProcessing) {
      return;
    }

    this.requirementsToContactProcessing = true;
    const promises = this.requirementsToContactPromises;
    let batch: [UserId, CancellablePromise<RequirementToContact>][];
    // * every user asked about gets an answer: one the server did not give (a refusal, a shorter list) reads as
    // * no requirement, as desktop's finish({}) has it - a send that costs after all is caught by its own refusal.
    // * Never asked again in a loop
    const settle = (result: RequirementToContact[]) => {
      batch.forEach(([, promise], index) => {
        let requirement = result[index];
        if(!requirement || (requirement._ === 'requirementToContactPremium' && this.rootScope.premium)) {
          requirement = {_: 'requirementToContactEmpty'};
        }

        promise.resolve(requirement);
      });
    };

    pause(0).then(() => {
      batch = [...promises];
      return this.apiManager.invokeApi('users.getRequirementsToContact', {
        id: batch.map(([userId]) => this.getUserInput(userId))
      });
    }).then(settle, () => settle([])).finally(() => {
      if(this.requirementsToContactPromises !== promises) {
        return;
      }

      this.requirementsToContactProcessing = false;
      if(promises.size) {
        this.getRequirementsToContact();
      }
    });
  }

  public async getPaidMessagesRevenue({userId, parentPeerId}: GetPaidMessagesRevenueArgs) {
    const revenue = await this.apiManager.invokeApi('account.getPaidMessagesRevenue', {
      user_id: this.getUserInput(userId),
      parent_peer: parentPeerId ? this.appPeersManager.getInputPeerById(parentPeerId) : undefined
    });
    return +revenue.stars_amount;
  }

  public async toggleNoPaidMessagesException({
    userId,
    refundCharged,
    requirePayment,
    parentPeerId
  }: {
    userId: UserId,
    refundCharged?: boolean,
    requirePayment?: boolean,
    parentPeerId?: PeerId
  }) {
    const result = await this.apiManager.invokeApi('account.toggleNoPaidMessagesException', {
      user_id: this.getUserInput(userId),
      refund_charged: refundCharged,
      require_payment: requirePayment,
      parent_peer: parentPeerId ? this.appPeersManager.getInputPeerById(parentPeerId) : undefined
    });

    if(parentPeerId) {
      this.apiUpdatesManager.processLocalUpdate({
        _: 'updateMonoForumNoPaidException',
        channel_id: parentPeerId.toChatId(),
        pFlags: !requirePayment ? {
          exception: true
        } : {},
        saved_peer_id: this.appPeersManager.getOutputPeer(userId.toPeerId())
      });
    } else if(!requirePayment) {
      // * the chat's Remove Fee bar reads it from here each time the chat opens
      this.appProfileManager.modifyCachedFullUser(userId, ({settings}) => {
        if(!settings?.charge_paid_message_stars) return false;
        delete settings.charge_paid_message_stars;
      });
    }

    return result;
  }
}
