/*
 * Originally from:
 * https://github.com/zhukov/webogram
 * Copyright (C) 2014 Igor Zhukov <igor.beatle@gmail.com>
 * https://github.com/zhukov/webogram/blob/master/LICENSE
 */

import filterUnique from '@helpers/array/filterUnique';
import indexOfAndSplice from '@helpers/array/indexOfAndSplice';
import deferredPromise, {CancellablePromise} from '@helpers/cancellablePromise';
import cleanSearchText, {ProcessSearchTextOptions, processSearchText} from '@helpers/cleanSearchText';
import cleanUsername from '@helpers/cleanUsername';
import tsNow from '@helpers/tsNow';
import isObject from '@helpers/object/isObject';
import safeReplaceObject from '@helpers/object/safeReplaceObject';
import {AccountEmojiStatuses, Chat, ContactsResolvedPeer, EmojiStatus, InputContact, InputGeoPoint, InputMedia, InputPeer, InputUser, User as MTUser, RequirementToContact, Update, UserProfilePhoto, UserStatus} from '@layer';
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
// * a top peer list is served for a day from when it was had, then asked for anew
const isTopPeerListFresh = (cachedTime: number) => cachedTime + oneDayInSeconds * 1000 > Date.now();

// The recent-peer lists kept in state: the state key holding the list, and the peers-storage key
// its entries are held under. They are restored, pushed to and pruned the same way.
const RECENT_SEARCH_LIST = {stateKey: 'recentSearch', storageKey: 'recentSearch'} as const;
const RECENTLY_CLOSED_LIST = {stateKey: 'recentlyClosedChats', storageKey: 'recentlyClosed'} as const;
const RECENT_PEER_LISTS = [RECENT_SEARCH_LIST, RECENTLY_CLOSED_LIST];

type RecentPeerList = typeof RECENT_PEER_LISTS[number];

/** How many peers each of those lists keeps — their surfaces only show the first handful. */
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

export class AppUsersManager extends AppManager {
  private storage: AppStoragesManager['storages']['users'];
  /** The users kept on disk are in: what is asked of them before then finds none */
  public loaded: Promise<unknown>;

  private users: {[userId: UserId]: User};
  private usernames: {[username: string]: PeerId};
  private contactsIndex: SearchIndex<UserId>;
  private contactsFillPromise: CancellablePromise<AppUsersManager['contactsList']>;
  private contactsList: Set<UserId>;
  private updatedContactsList: boolean;
  // * the contacts made while the list is on its way from the server (fillContacts): its answer is older than them
  private contactsAddedWhileFilling: Set<UserId>;
  // * the list is the server's, or the one kept from it - not what a failed request left to go on with
  private contactsKnown: boolean;

  private getTopPeersPromises: {[type in TopPeerType]?: Promise<MyTopPeer[]>};
  // * when the list a kept promise answered with was had: past its day, the next ask asks anew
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
  // * until when the server asked to wait, per list: nothing is asked again before that
  private topPeersFloods: TopPeerTimes;
  // * moves on every flip of `contacts.toggleTopPeers`: a list asked for before it is of the other setting
  private topPeersVersion = 0;
  // * moves on every reset of a top correspondent: a list of them asked for before it may still name the peer
  private topPeersResets = 0;
  // * and the flips reach the server in the order they were made, whichever screen made them
  private topPeersSaves = createSerializedQueue();

  private supportUserId: UserId;

  private defaultEmojiStatuses: MaybePromise<AccountEmojiStatuses>;
  private recentEmojiStatuses: MaybePromise<AccountEmojiStatuses>;

  private requirementsToContactPromises: Map<UserId, CancellablePromise<RequirementToContact>>;
  private requirementsToContactProcessing: boolean;

  // * a status set for a time is not taken off by the server when it runs out
  private emojiStatusExpiry = new EmojiStatusExpiry<UserId>({
    getServerTimeOffset: () => this.timeManager.getServerTimeOffset(),
    // * the first difference is asked for once the offset kept on disk is in, and answered by the server's clock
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

      // updateUserPhoto: (update) => {
      //   const userId = update.user_id;
      //   const user = this.users[userId];
      //   if(user) {
      //     if((user.photo as UserProfilePhoto.userProfilePhoto)?.photo_id === (update.photo as UserProfilePhoto.userProfilePhoto)?.photo_id) {
      //       return;
      //     }

      //     this.forceUserOnline(userId, update.date);

      //     if(update.photo._ === 'userProfilePhotoEmpty') {
      //       delete user.photo;
      //     } else {
      //       user.photo = safeReplaceObject(user.photo, update.photo);
      //     }

      //     this.setUserToStateIfNeeded(user);

      //     this.rootScope.dispatchEvent('user_update', userId);
      //     this.rootScope.dispatchEvent('avatar_update', userId.toPeerId());
      //   } else console.warn('No user by id:', userId);
      // },

      updateUserName: this.onUpdateUserName,

      updateUserEmojiStatus: (update) => {
        const userId = update.user_id;
        const user = this.users[userId];
        if(!user) {
          return;
        }

        this.forceUserOnline(userId);
        this.saveApiUser({
          ...user,
          emoji_status: update.emoji_status
        }, true);
      },

      updateRecentEmojiStatuses: () => {
        this.recentEmojiStatuses = undefined;
        this.getRecentEmojiStatuses();
      },

      // * a user's new number (desktop's mtpc_updateUserPhone)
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

    /* case 'updateContactLink':
    this.onContactUpdated(update.user_id, update.my_link._ === 'contactLinkContact');
    break; */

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

      // const contactsList = state.contactsList;
      // if(Array.isArray(contactsList)) {
      //   contactsList.forEach((userId) => {
      //     this.pushContact(userId);
      //   });

      //   if(contactsList.length) {
      //     this.contactsFillPromise = deferredPromise();
      //     this.contactsFillPromise.resolve(this.contactsList);
      //   }
      // }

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
        // const userId = +userId;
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
    // const contactsList = [...this.contactsList];
    // this.appStateManager.pushToState('contactsList', contactsList);

    if(fromServer) {
      this.appStateManager.pushToState('contactsListCachedTime', tsNow(true));
    }
  }

  /** Moves a peer to the front of one of the recent lists, trimming (and releasing) the overflow. */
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

  /** Drops a peer from one of the recent lists. */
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

  /**
   * Remembers a chat the user left behind — closed outright, or switched away from. Feeds the
   * "Recently closed" chip of the tip cards shown while no chat is open.
   */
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
            // * the user saved without the flag tells the list and the views (onContactUpdated)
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
      // * a custom folder's dialogs wait for it: they go on with the contacts known - the same set the next answer
      // * fills - and the next call asks again without making them wait once more
      promise.resolve(this.contactsList);
    });

    return {
      cached: this.contactsFillPromise?.isFulfilled,
      promise: this.contactsFillPromise ||= promise
    };
  }

  public resolveUsername(username: string) {
    if(username[0] === '@') {
      username = username.slice(1);
    }

    username = username.toLowerCase();
    const peerId = this.usernames[username];
    const peer = peerId && this.appPeersManager.getPeer(peerId);
    if(peer && !(peer as User | Chat.channel).pFlags.min) {
      return peer;
    }

    return this.apiManager.invokeApiSingleProcess({
      method: 'contacts.resolveUsername',
      params: {username},
      processResult: (resolvedPeer) => this.processResolvedPeer(resolvedPeer)
    });
  }

  public resolveUserByUsername(username: string) {
    return callbackify(this.resolveUsername(username), (peer) => {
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

  // One-time `t.me/contact/<token>` link to add the current user as a contact —
  // used by the My QR popup when you have no username (mirrors iOS).
  public exportContactToken() {
    return this.apiManager.invokeApiSingle('contacts.exportContactToken', {}).then((token) => this.withLocalExpiry(token));
  }

  /** A code's end, which the server gives by its own clock, as this device's clock reads it (as a status's) */
  private withLocalExpiry<T extends {expires?: number}>(token: T): T {
    return token.expires ? {...token, expires: token.expires - this.timeManager.getServerTimeOffset()} : token;
  }

  /**
   * The other end of `exportContactToken`: the user whose `t.me/contact/<token>` link was opened, now
   * a contact. A token that has expired answers with an error, as tdesktop expects.
   */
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
          // * a revoke has killed every code before it, the kept one too
          await this.appStateManager.pushToState('noPaidMessagesToken', null);
        }
      });
    }

    return this.withLocalExpiry(token);
  }

  /** The kept permanent code, and whether permanent was the mode last: only then it comes back as the mode */
  public async getKeptNoPaidMessagesToken(): Promise<State['noPaidMessagesToken']> {
    const state = await this.appStateManager.getState();
    return state.noPaidMessagesToken || null;
  }

  /** Going back to the fee or to a temporary code revokes nothing: the token stays, only the mode is not permanent */
  public setKeptNoPaidMessagesTokenPermanent(permanent: boolean) {
    this.noPaidTokenPermanent = permanent;
    return this.noPaidTokenWrites.enqueue(async() => {
      const kept = await this.getKeptNoPaidMessagesToken();
      if(kept && !!kept.permanent !== permanent) {
        await this.appStateManager.pushToState('noPaidMessagesToken', {...kept, permanent});
      }
    });
  }

  /**
   * Uses someone's code. Resolves with whether the user can be messaged for free now (their fee for us is gone);
   * rejects with the server's error (`USER_*`, `TOKEN_*` …) only: the code is taken once the server has said so.
   */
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

    // * the fee comes with the full user, asked anew as Android does; one that cannot be had now says nothing of the code
    const fullUser = await Promise.resolve(this.appProfileManager.getProfile(userId, true)).catch((): undefined => undefined);
    return !fullUser?.send_paid_messages_stars;
  }

  private indexContact(id: UserId) {
    this.contactsIndex.indexObject(id, this.getUserSearchText(id));
  }

  private pushContact(id: UserId) {
    this.contactsList.add(id);
    this.indexContact(id);
    this.peersStorage.requestPeer(id.toPeerId(), 'contact');
  }

  private popContact(id: UserId) {
    this.contactsList.delete(id);
    this.contactsIndex.indexObject(id, ''); // delete search index
    this.peersStorage.releasePeer(id.toPeerId(), 'contact');
  }

  public getUserSearchText(id: UserId) {
    const user = this.users[id];
    if(!user) {
      return '';
    }

    const arr: string[] = [
      user.first_name,
      user.last_name,
      user.phone,
      ...getPeerActiveUsernames(user),
      // user.pFlags.self ? I18n.format('SavedMessages', true) : '',
      user.pFlags.self ? 'Saved Messages' : ''
    ];

    return arr.filter(Boolean).join(' ');
  }

  public getContacts(query?: string, includeSaved = false, sortBy: 'name' | 'online' | 'none' | 'rating' = 'name') {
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
      } else if(sortBy === 'rating') {
        if(!query.trim().replace(/@/g, '')) contactsList = topPeers.map((peer) => peer.id.toUserId());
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
      if(includeSaved) {
        if(this.testSelfSearch(query)) {
          contactsList.unshift(myUserId);
        }
      }

      return contactsList;
    });
  }

  public getContactsPeerIds(
    query?: Parameters<AppUsersManager['getContacts']>[0],
    includeSaved?: Parameters<AppUsersManager['getContacts']>[1],
    sortBy?: Parameters<AppUsersManager['getContacts']>[2],
    limit?: number
  ) {
    return this.getContacts(query, includeSaved, sortBy).then((userIds) => {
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

  /**
   * Blocks the one who replied with a message of the Replies chat, deleting the reply, all their
   * replies and reporting them as asked (desktop's `BlockSenderFromRepliesBox`)
   */
  public blockFromReplies(peerId: PeerId, mid: number, options: {deleteMessage?: boolean, deleteHistory?: boolean, reportSpam?: boolean}) {
    return this.apiManager.invokeApi('contacts.blockFromReplies', {
      msg_id: getServerMessageId(mid),
      delete_message: options.deleteMessage || undefined,
      delete_history: options.deleteHistory || undefined,
      report_spam: options.reportSpam || undefined
    }).then((updates) => {
      this.apiUpdatesManager.processUpdateMessage(updates);
      this.onPeerBlocked(peerId, true);
    });
  }

  private onPeerBlocked(peerId: PeerId, block: boolean, blockMyStoriesFrom?: boolean) {
    // * the update says both lists a peer is on: the stories' one leaves the other as the profile knew it
    const storiesList = blockMyStoriesFrom !== undefined;
    const known = storiesList && peerId.isUser() && this.appProfileManager.getCachedFullUser(peerId.toUserId())?.pFlags;
    this.apiUpdatesManager.processLocalUpdate({
      _: 'updatePeerBlocked',
      peer_id: this.appPeersManager.getOutputPeer(peerId),
      pFlags: {
        blocked: (storiesList ? known?.blocked : block) || undefined,
        blocked_my_stories_from: (storiesList ? block : blockMyStoriesFrom) || undefined
      }
    });

    this.appProfileManager.refreshPeerSettingsIfNeeded(peerId);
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
        // Story blocking is independent of blocking messages from this peer.
        userFull.pFlags.blocked_my_stories_from = next.has(peerId) || undefined;
      });
    }
  }

  public testSelfSearch(query: string) {
    const user = this.getSelf();
    const index = this.createSearchIndex();
    index.indexObject(user.id, this.getUserSearchText(user.id));
    return index.search(query).has(user.id);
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

    const cleanedUsernames = usernames.map((username) => cleanUsername(username));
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
      this.modifyUsernamesCache(oldPeer, false);
      this.modifyUsernamesCache(peer, true);

      return true;
    }

    return false;
  }

  private saveUserStatus(userStatus: UserStatus) {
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

    // ! commented block can affect performance !
    // if(oldUser && !override) {
    //   console.log('saveApiUser same');
    //   return;
    // }

    user.pFlags ??= {};

    if(user.pFlags.min && oldUser !== undefined) {
      return;
    }

    if(user.linked_community_id) {
      user.linked_community_id = user.linked_community_id.toChatId();
    }

    // * exclude from state
    // defineNotNumerableProperties(user, ['initials', 'num', 'rFirstName', 'rFullName', 'rPhone', 'sortName', 'sortStatus']);

    const changedUsername = this.setUsernameToCache(user, oldUser);

    if(!oldUser ||
      oldUser.sortName === undefined ||
      oldUser.first_name !== user.first_name ||
      oldUser.last_name !== user.last_name) {
      user.sortName = user.pFlags.deleted ? '' : cleanSearchText(getUserSortName(user), false);
    } else {
      user.sortName = oldUser.sortName;
    }

    this.saveUserStatus(user.status);

    if((user as User).photo?._ === 'userProfilePhotoEmpty') {
      delete (user as User).photo;
    }

    // user.sortStatus = user.pFlags.bot ? -1 : this.getUserStatusForSort(user.status);

    // if(!user.username && user.usernames) {
    //   user.username = user.usernames.find((username) => username.pFlags.active).username;
    // }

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
        oldUser.pFlags.fake !== user.pFlags.fake;

      /* if(user.pFlags.bot && user.bot_info_version !== oldUser.bot_info_version) {

      } */

      const wasContact = !!oldUser.pFlags.contact;
      const newContact = !!user.pFlags.contact;

      // * what writing to them costs changed: a full profile kept here holds what it cost for me before
      const changedRequirement = +(oldUser.send_paid_messages_stars || 0) !== +(user.send_paid_messages_stars || 0) ||
        !!oldUser.pFlags.contact_require_premium !== !!user.pFlags.contact_require_premium;

      const storiesCallback = this.appStoriesManager.saveApiPeerStories(user, oldUser);
      // History/profile responses often repeat the same user. Keep mirroring the normalized
      // payload, but don't announce a change that would invalidate an unchanged chat screen.
      // A caller may have mutated the cached object itself, so identity alone proves nothing.
      const unchanged = oldUser !== user && deepEqual(oldUser, user);

      safeReplaceObject(oldUser, user);
      this.mirrorUser(oldUser);

      // * contact search finds a contact by what they are called now (an edited contact, new usernames)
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
    this.forceUserOnline(userId);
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

    user.status = update.status;
    this.saveUserStatus(user.status);
    this.onUserChanged(user);
  };

  /**
   * A user changed in place: the tabs' copy of them (what they read synchronously - the contacts list shows the
   * status from it), the listeners and the copy kept for the next start follow
   */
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

  /** The signed-in user's emoji status changed: the screens told if its emoji did, the gifts if the gift worn as it did */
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
    if(typeof(status) !== 'object') {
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
    // * our own User is not in the cache until the server has sent it, so go by the id too
    if(!id || user?.pFlags?.self || (!user && id === this.userId)) {
      return {_: 'inputUserSelf'};
    }

    // * a `min` user's access_hash is not accepted by most methods — name them through a message
    const fromMessage = user?.pFlags?.min && this.appPeersManager.getMessageWithPeer(id.toPeerId(false));
    if(fromMessage) {
      return {_: 'inputUserFromMessage', ...fromMessage, user_id: id};
    }

    return {
      _: 'inputUser',
      user_id: id,
      access_hash: user.access_hash
    };
  }

  public getUserInputPeer(id: UserId): InputPeer.inputPeerSelf | InputPeer.inputPeerUser | InputPeer.inputPeerUserFromMessage {
    const user = this.getUser(id);
    // ! do not use it, there are places that don't support it. need explicit peer id
    // if(user.pFlags?.self) {
    //   return {_: 'inputPeerSelf'};
    // }

    // * ...our own User, however, is not in the cache until the server has sent it, and naming
    // * ourselves beats an inputPeerUser with an undefined access_hash
    if(!user && id === this.userId) {
      return {_: 'inputPeerSelf'};
    }

    const fromMessage = user?.pFlags?.min && this.appPeersManager.getMessageWithPeer(id.toPeerId(false));
    if(fromMessage) {
      return {_: 'inputPeerUserFromMessage', ...fromMessage, user_id: id};
    }

    return {
      _: 'inputPeerUser',
      user_id: id,
      access_hash: user.access_hash
    };
  }

  public getContactMediaInput(id: UserId): InputMedia.inputMediaContact {
    const user = this.getUser(id);

    return {
      _: 'inputMediaContact',
      first_name: user.first_name,
      last_name: user.last_name,
      phone_number: user.phone,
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
      user.status.expires < timestampNow) {
      user.status = this.makeLocalStatus({_: 'userStatusOffline', was_online: user.status.expires});
      this.onUserChanged(user);
    }
  }

  public forceUserOnline(id: UserId, eventTimestamp?: number) {
    if(this.isBot(id)) {
      return;
    }

    const timestamp = tsNow(true);
    const onlineTimeFor = 60;
    if(eventTimestamp) {
      if((timestamp - eventTimestamp) >= onlineTimeFor) {
        return;
      }
    } else if(this.apiUpdatesManager.updatesState.syncLoading) {
      return;
    }

    const user = this.getUser(id);
    if(user?.status &&
      user.status._ !== 'userStatusOnline' &&
      user.status._ !== 'userStatusEmpty' &&
      !user.pFlags.support &&
      !user.pFlags.deleted) {
      user.status = this.makeLocalStatus({
        _: 'userStatusOnline',
        expires: timestamp + onlineTimeFor
      });

      this.onUserChanged(user);
    }
  }

  public importContact(first_name: string, last_name: string, phone: string) {
    return this.importContacts([{
      first_name,
      last_name,
      phones: [phone]
    }]).then((userIds) => {
      if(!userIds.length) {
        // * a plain object: an Error reaches the page through postMessage without its `type`
        throw makeError('NO_USER');
      }

      return userIds[0];
    });
  }

  public importContacts(contacts: {phones: string[], first_name: string, last_name: string}[]) {
    const inputContacts: InputContact[] = [];

    for(let i = 0; i < contacts.length; ++i) {
      for(let j = 0; j < contacts[i].phones.length; ++j) {
        inputContacts.push({
          _: 'inputPhoneContact',
          client_id: (i << 16 | j).toString(10),
          phone: contacts[i].phones[j],
          first_name: contacts[i].first_name,
          last_name: contacts[i].last_name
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

  /**
   * A list asked for once per day: a menu, a story or a search that wants it does not cost a request.
   * Told to wait, it asks nothing until the wait is over and serves the list it had meanwhile, or none;
   * every caller asking again on its own only made the wait longer. Not even a short wait is waited out:
   * the list is a nicety for every caller (menus, sharing, the contacts sort, inline bots), and none of
   * them may hang on it
   */
  public getTopPeers(type: TopPeerType): Promise<MyTopPeer[]> {
    // * a tab open for longer than the list's day asks for the next one; one on its way is shared
    const promise = this.getTopPeersPromises[type];
    const listTime = this.topPeersListTimes[type];
    if(promise && (listTime === undefined || isTopPeerListFresh(listTime))) return promise;
    delete this.topPeersListTimes[type];

    return this.getTopPeersPromises[type] = this.appStateManager.getState().then((state) => {
      const cached = state.topPeersCache[type];
      const getCachedPeers = () => cached.peers.filter((topPeer) => this.appPeersManager.getPeer(topPeer.id)); // * fix deleted peer
      // * an empty list kept before the switch was there may be a disabled one: asked again, not read as on
      const isKnown = cached?.peers?.length || cached?.disabled !== undefined;
      if(cached?.peers && isKnown && isTopPeerListFresh(cached.cachedTime)) {
        this.topPeersListTimes[type] = cached.cachedTime;
        return getCachedPeers();
      }

      // * the list from before, or none, while a fresh one cannot be had: not kept as the answer, asked
      // * again later
      const getStalePeers = (): MyTopPeer[] => {
        delete this.getTopPeersPromises[type];
        return cached?.peers ? getCachedPeers() : [];
      };

      if(this.topPeersFloods[type] > Date.now()) {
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
          // console.log(result);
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
      // * don't keep a failure for the whole session, the next caller asks again
      delete this.getTopPeersPromises[type];
      throw err;
    });
  }

  /**
   * Whether the server keeps the lists above at all — "Suggest frequent contacts" in Privacy and Security.
   * Read off the people list, which the search asks for anyway, once every flip on its way has been
   * answered. `undefined` while it is not known — the list could not be had (refused, FLOOD_WAIT) and none
   * kept says it: asked again the next time
   */
  public isTopPeersEnabled(): Promise<boolean | undefined> {
    return this.topPeersSaves.enqueue(() => this.getTopPeers('correspondents'))
    .then(() => this.appStateManager.getState())
    .then((state) => {
      const cached = state.topPeersCache.correspondents;
      // * a list kept before the switch was there says nothing of it, unless it has peers
      return cached?.disabled !== undefined ? !cached.disabled : (cached?.peers?.length ? true : undefined);
    });
  }

  /**
   * `contacts.toggleTopPeers` turns every list on or off at once. Off, each is empty until it is on
   * again; on, each is asked anew the next time it is wanted
   */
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

  /**
   * The peers the kept top peer lists name stay on disk while a list names them: a list is served for a day out of the
   * peers kept (`getTopPeers`), the one from before while a new one cannot be had. Whenever the lists change, the
   * peers none of them names any more are let go
   */
  private holdTopPeers(cache: State['topPeersCache']) {
    const peerIds = new Set<PeerId>();
    for(const type in cache) {
      cache[type as TopPeerType]?.peers?.forEach(({id}) => peerIds.add(id));
    }

    this.peersStorage.requestPeersForKey(peerIds, 'topPeer');
  }

  /** The lists changed: written, and the peers they name held for them */
  private saveTopPeersCache(cache: State['topPeersCache']) {
    this.appStateManager.pushToState('topPeersCache', cache);
    this.holdTopPeers(cache);
  }

  /**
   * Takes a peer out of the top correspondents, on the server and in the cached list
   */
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

  /**
   * `help.getSupport`: the volunteer "Ask a Question" opens a chat with. Asked once a session, as Web A
   * keeps the support chat it was given, and again once that user has left memory
   */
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
      // * the stories' list blocks nothing else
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

  /* public searchContacts(query: string, limit = 20) {
    return Promise.all([
      this.getContacts(query),
      apiManager.invokeApi('contacts.search', {
        q: query,
        limit
      })
    ]).then((results) => {
      const [myContacts, peers] = results;

      this.saveApiUsers(peers.users);
      appChatsManager.saveApiChats(peers.chats);

      // * contacts.search returns duplicates in my_results
      const myResults = new Set(myContacts.concat(peers.my_results.map((p) => appPeersManager.getPeerID(p))));

      const out = {
        my_results: [...myResults].slice(0, limit),
        results: peers.results.map((p) => appPeersManager.getPeerID(p))
      };

      return out;
    });
  } */
  // * `filter` asks the server for channels or bots only (both at once are not supported)
  public searchContacts(query: string, limit = 20, filter?: 'broadcasts' | 'bots') {
    // handle 't.me/username' as 'username'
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
        my_results: filterUnique(peers.my_results.map((p) => getPeerId(p))), // ! contacts.search returns duplicates in my_results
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
    // * an account a tab has just switched to may not have loaded itself yet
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
    /* if(!userId) {
      return this.importContacts([{
        first_name,
        last_name,
        phones: [phone]
      }]);
    } */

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

  /**
   * Share our phone number with a user who already has us in their contacts — the
   * `share_contact` peer setting. Mirrors tdesktop's `ContactStatus::setupShareHandler`.
   */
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
    return canSendToUser(this.getUser(userId))/*  && !this.appProfileManager.isCachedUserBlocked(userId) */;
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

  public getRequirementToContact(userId: UserId, onlyCached?: boolean): MaybePromise<RequirementToContact> {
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

  public updateCachedUserFullStarsAmount(userId: UserId, starsAmount: number) {
    this.appProfileManager.modifyCachedFullUser(userId, (userFull) => {
      userFull.send_paid_messages_stars = starsAmount;
    });
  }

  /**
   * The amount of stars necessary to be paid for every message if the target user had enabled it
   */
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
        // * not sure if it's needed, but just in case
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
    }

    return result;
  }
}
