/*
 * Originally from:
 * https://github.com/zhukov/webogram
 * Copyright (C) 2014 Igor Zhukov <igor.beatle@gmail.com>
 * https://github.com/zhukov/webogram/blob/master/LICENSE
 */

import deepEqual from '@helpers/object/deepEqual';
import isObject from '@helpers/object/isObject';
import safeReplaceObject from '@helpers/object/safeReplaceObject';
import {MessagesSetChatAvailableReactions, ChannelAdminLogEvent, ChannelParticipant, ChannelsCreateChannel, ChannelsGetAdminLog, ChannelsGetAdminedPublicChannels, ChannelsSendAsPeers, Chat, ChatAdminRights, ChatBannedRights, ChatFull, ChatInvite, ChatParticipant, ChatPhoto, ChatReactions, EmojiStatus, InputChannel, InputChatPhoto, InputFile, InputPeer, InputUser, MessagesChats, Photo, MessagesChatInviteJoinResult, MessagesSponsoredMessages, MissingInvitee, Peer, SponsoredMessage, SponsoredPeer, StickerSet, Update, Updates} from '@layer';
import {AppManager} from '@appManagers/manager';
import hasRights, {isSendRight} from '@appManagers/utils/chats/hasRights';
import getParticipantPeerId from '@appManagers/utils/chats/getParticipantPeerId';
import {isMemberParticipant} from '@appManagers/utils/chats/isBannedParticipant';
import {AppStoragesManager} from '@appManagers/appStoragesManager';
import getServerMessageId from '@appManagers/utils/messageId/getServerMessageId';
import {randomLong} from '@helpers/random';
import tsNow from '@helpers/tsNow';
import getPeerActiveUsernames from '@appManagers/utils/peers/getPeerActiveUsernames';
import EmojiStatusExpiry from '@appManagers/utils/peers/emojiStatusExpiry';
import MTProtoMessagePort from '@lib/mainWorker/mainMessagePort';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import {getUpdatesList} from '@lib/calls/helpers/groupCallUpdates';
import noop from '@helpers/noop';
import callbackify from '@helpers/callbackify';
import {SlicedCachedFetcher} from '@appManagers/utils/chats/slicedCachedFetcher';
import {CHAT_LEGACY_ADMIN_RIGHTS} from '@lib/appManagers/utils/chats/constants';
import getPhotoInput from '@appManagers/utils/photos/getPhotoInput';
import {getStickerSetInputById} from '@lib/appManagers/utils/stickers/getStickerSetInput';
import forgetFailedRequest from '@helpers/forgetFailedRequest';
import setBooleanFlag from '@helpers/object/setBooleanFlag';

export type Channel = Chat.channel;
export type ChatAvailableReactionsOptions = {
  reactionsLimit?: number, // sent as `reactions_limit` when defined; omitted keeps the server's value
  paidEnabled?: boolean // sent as `paid_enabled` when defined, `false` included
};
export type ChatPhotoUpload = {
  file: InputFile,
  video?: InputFile,
  videoStartTs?: number
};
export type ChatInviteJoinWebView = {
  _: 'chatInviteJoinWebView',
  botId: BotId,
  queryId: Long,
  peerId?: PeerId
};
export type ChatRights = keyof ChatBannedRights['pFlags'] | keyof ChatAdminRights['pFlags'] |
  'change_type' | 'change_permissions' | 'delete_chat' | 'view_participants' |
  'invite_links' | 'create_giveaway' | 'just_admin' | 'toggle_forum'/*  | 'view_statistics' */;

const TEST_SPONSORED = false;

export type MySponsoredPeer = Omit<SponsoredPeer, 'peer'> & {peer: PeerId};

export type AdminLog = ChannelAdminLogEvent.channelAdminLogEvent;
export type AdminLogFilterFlags = ChannelsGetAdminLog['events_filter']['pFlags'];

type FetchAdminLogsArgs = {
  channelId: ChatId;
  offsetId?: AdminLog['id'];
  flags?: AdminLogFilterFlags;
  admins?: UserId[];
  search?: string;
  limit: number;
};

type GetAdminLogsArgs = FetchAdminLogsArgs & {
  backLimit?: number;
};

type GetAdminLogsFetcherKeyArgs = Pick<FetchAdminLogsArgs, 'channelId' | 'flags' | 'admins' | 'search'>;


export class AppChatsManager extends AppManager {
  private storage: AppStoragesManager['storages']['chats'];
  /** The chats kept on disk are in: what is asked of them before then finds none */
  public loaded: Promise<unknown>;

  private chats: {[id: ChatId]: Exclude<Chat, Chat.chatEmpty>};
  // private usernames: any;
  // private channelAccess: any;
  // private megagroups: {[id: number]: true};

  private recommendations: {[chatId: ChatId]: MaybePromise<MessagesChats>};
  // * the paid messages price the full channel last named for this user (0 — exempt)
  private fullPaidMessagesStars: Map<ChatId, number> = new Map();
  // * the admin behind a message posted as the channel, by `${chatId}_${mid}`: asked once a session,
  // * an answer that did not come included (desktop's `LookupMessageAuthor`)
  private messageAuthors: Map<string, Promise<PeerId>> = new Map();
  // * the saves of a chat's allowed reactions sent and the newest one applied, see `setChatAvailableReactions`
  private reactionsSaves: {[chatId: ChatId]: {sent: number, applied: {reactions: number, limit: number, paid: number}, values: ChatAvailableReactionsOptions & {reactions?: ChatReactions}}} = {};

  // * a status set for a time is not taken off by the server when it runs out
  private emojiStatusExpiry = new EmojiStatusExpiry<ChatId>({
    getServerTimeOffset: () => this.timeManager.getServerTimeOffset(),
    // * the first difference is asked for once the offset kept on disk is in, and answered by the server's clock
    isClockChecked: () => !this.apiUpdatesManager.isInitialSync(),
    whenClockChecked: () => this.apiUpdatesManager.whenInitialSynced(),
    listen: (event, callback) => this.rootScope.addEventListener(event, callback),
    onExpire: (chatId) => this.onEmojiStatusExpired(chatId)
  });

  protected after() {
    this.clear(true);

    this.apiUpdatesManager.addMultipleEventsListeners({
      updateChannelParticipant: this.onUpdateChannelParticipant,

      updateChatDefaultBannedRights: this.onUpdateChatDefaultBannedRights
    });

    return this.loaded = Promise.all([
      this.appStateManager.getState(),
      this.appStoragesManager.loadStorage('chats')
    ]).then(([state, {results: chats, storage}]) => {
      this.storage = storage;

      this.saveApiChats(chats);

      this.peersStorage.addEventListener('peerNeeded', (peerId) => {
        if(peerId.isUser() || this.storage.getFromCache(peerId.toChatId())) {
          return;
        }

        this.storage.set({
          [peerId.toChatId()]: this.getChat(peerId.toChatId())
        });
      });

      this.peersStorage.addEventListener('peerUnneeded', (peerId) => {
        if(peerId.isUser() || !this.storage.getFromCache(peerId.toChatId())) {
          return;
        }

        this.storage.delete(peerId.toChatId());
      });

      this.rootScope.addEventListener('premium_toggle', () => {
        this.recommendations = {};
      });
    });
  }

  public clear = (init = false) => {
    if(!init) {
      for(const chatId in this.chats) {
        if(!chatId) continue;
        if(!this.peersStorage.isPeerNeeded(chatId.toPeerId(true))) {
          const chat = this.chats[chatId];
          if(chat._ !== 'community' && chat._ !== 'communityForbidden') {
            this.appUsersManager.modifyUsernamesCache(chat, false);
          }

          this.storage.delete(chatId);
          delete this.chats[chatId];
          this.emojiStatusExpiry.untrack(chatId.toChatId());
          this.mirrorChat(chatId.toChatId());
        }
      }
    } else {
      this.chats = {};
      this.emojiStatusExpiry.clear();
    }

    this.recommendations = {};
    this.fullPaidMessagesStars.clear();
  };

  public saveApiChats(apiChats: any[], override?: boolean) {
    if(!apiChats || (apiChats as any).saved) return;
    (apiChats as any).saved = true;
    apiChats.forEach((chat) => this.saveApiChat(chat, override));
  }

  public saveApiChat(chat: Chat, override?: boolean) {
    if(
      !chat ||
      chat._ === 'chatEmpty'
    ) {
      return;
    }

    if(chat._ === 'community' || chat._ === 'communityForbidden') {
      const id = chat.id = chat.id.toChatId();
      const oldCommunity = this.chats[id];
      const oldPhotoId = oldCommunity?._ === 'community' &&
        oldCommunity.photo?._ === 'chatPhoto' ?
        oldCommunity.photo.photo_id :
        undefined;
      const oldTitle = oldCommunity?.title;
      let communityToSave = chat;

      if(chat._ === 'community') {
        chat.pFlags ??= {};
        if(chat.pFlags.min && oldCommunity?._ === 'community') {
          communityToSave = {
            ...oldCommunity,
            ...chat,
            access_hash: chat.access_hash ?? oldCommunity.access_hash,
            admin_rights: chat.admin_rights ?? oldCommunity.admin_rights,
            default_banned_rights: chat.default_banned_rights ?? oldCommunity.default_banned_rights,
            pFlags: {
              ...oldCommunity.pFlags,
              ...chat.pFlags
            }
          };
        }
      }

      if(oldCommunity) {
        safeReplaceObject(oldCommunity, communityToSave);
        communityToSave = oldCommunity as typeof communityToSave;
      } else {
        this.chats[id] = communityToSave;
      }

      this.mirrorChat(communityToSave);
      this.appCommunitiesManager.handleCommunityUpdate(id);
      const newPhotoId = communityToSave._ === 'community' &&
        communityToSave.photo?._ === 'chatPhoto' ?
        communityToSave.photo.photo_id :
        undefined;
      if(oldCommunity && String(oldPhotoId || '') !== String(newPhotoId || '')) {
        this.rootScope.dispatchEvent('avatar_update', {
          peerId: id.toPeerId(true)
        });
      }
      if(oldCommunity && oldTitle !== communityToSave.title) {
        this.rootScope.dispatchEvent('peer_title_edit', {
          peerId: id.toPeerId(true)
        });
      }

      if(this.peersStorage.isPeerNeeded(id.toPeerId(true))) {
        this.storage.set({
          [id]: communityToSave
        });
      }
      return;
    }
    /* if(chat._ !== 'chat' && chat._ !== 'channel') {
      return;
    } */

    // * exclude from state
    // defineNotNumerableProperties(chat, ['rTitle', 'initials']);

    const oldChat = this.chats[chat.id];
    const previousCommunityId = oldChat?._ === 'channel' ?
      oldChat.linked_community_id?.toChatId() :
      undefined;

    /* if(oldChat && !override) {
      return;
    } */

    (chat as Chat.chat).pFlags ??= {};

    if((chat as Chat.channel).pFlags.min && oldChat !== undefined) {
      return;
    }

    if(chat._ === 'channel') {
      if(chat.linked_community_id) {
        chat.linked_community_id = chat.linked_community_id.toChatId();
      }
    }

    if(chat._ === 'channel' &&
        chat.participants_count === undefined &&
        oldChat !== undefined &&
        (oldChat as Chat.channel).participants_count) {
      chat.participants_count = (oldChat as Chat.channel).participants_count;
    }

    if((chat as Chat.channel).photo?._ === 'chatPhotoEmpty') {
      delete (chat as Chat.channel).photo;
    }

    const changedUsername = this.appUsersManager.setUsernameToCache(chat, oldChat);

    /* if(chat.username) {
      let searchUsername = searchIndexManager.cleanUsername(chat.username);
      this.usernames[searchUsername] = chat.id;
    } */

    this.emojiStatusExpiry.sync(chat.id, chat as Chat.channel);

    const peerId = chat.id.toPeerId(true);
    if(oldChat === undefined) {
      this.chats[chat.id] = chat;
      this.mirrorChat(chat);
    } else {
      const oldPhotoId = ((oldChat as Chat.chat).photo as ChatPhoto.chatPhoto)?.photo_id;
      const newPhotoId = ((chat as Chat.chat).photo as ChatPhoto.chatPhoto)?.photo_id;
      const toggledForum = (oldChat as Chat.channel).pFlags.forum !== (chat as Chat.channel).pFlags.forum;
      const changedPhoto = oldPhotoId !== newPhotoId || toggledForum;
      const changedEmojiStatus = ((oldChat as Chat.channel).emoji_status as EmojiStatus.emojiStatus)?.document_id !==
        ((chat as Chat.channel).emoji_status as EmojiStatus.emojiStatus)?.document_id;

      const changedTitle = oldChat.title !== chat.title || changedUsername;

      const changedAnyBadge = changedEmojiStatus ||
        (oldChat as Chat.channel).pFlags.verified !== (chat as Chat.channel).pFlags.verified ||
        (oldChat as Chat.channel).pFlags.scam !== (chat as Chat.channel).pFlags.scam ||
        (oldChat as Chat.channel).pFlags.fake !== (chat as Chat.channel).pFlags.fake;

      const changedParticipation = (oldChat as Chat.channel).pFlags.left !== (chat as Chat.channel).pFlags.left;

      const changedProfileSignatures = (oldChat as Chat.channel).pFlags.signature_profiles !== (chat as Chat.channel).pFlags.signature_profiles;

      const storiesCallback = this.appStoriesManager.saveApiPeerStories(chat as Chat.channel, oldChat as Chat.channel);
      // Preserve notifications for in-place mutations; a separate normalized payload can
      // prove that a repeated history/profile response did not change this peer.
      const unchanged = oldChat !== chat && deepEqual(oldChat, chat);

      safeReplaceObject(oldChat, chat);
      this.mirrorChat(oldChat);
      if(!unchanged) this.rootScope.dispatchEvent('chat_update', chat.id);

      storiesCallback?.();

      if(changedParticipation) {
        this.rootScope.dispatchEvent('chat_participation', {chatId: chat.id, left: !!(chat as Chat.channel).pFlags.left});
      }

      if(changedPhoto) {
        this.rootScope.dispatchEvent('avatar_update', {peerId});
      }

      if(changedTitle || changedAnyBadge) {
        this.rootScope.dispatchEvent('peer_title_edit', {peerId});
      }

      if(toggledForum) {
        this.rootScope.dispatchEvent('chat_toggle_forum', {chatId: chat.id, enabled: !!(chat as Chat.channel).pFlags.forum});
      }

      if(changedProfileSignatures) {
        this.apiUpdatesManager.processLocalUpdate({
          _: 'updateChannelReload',
          channel_id: chat.id
        });
      }
    }

    if(this.peersStorage.isPeerNeeded(peerId)) {
      this.storage.set({
        [chat.id]: chat
      });
    }

    const communityId = chat._ === 'channel' ? chat.linked_community_id?.toChatId() : undefined;
    if(String(previousCommunityId || '') !== String(communityId || '')) {
      this.appCommunitiesManager.handlePeerLinkedCommunityUpdate({
        peerId,
        previousCommunityId,
        communityId
      });
    }
  }

  private onEmojiStatusExpired(chatId: ChatId) {
    const chat = this.chats[chatId] as Chat.channel;
    if(!chat?.emoji_status) {
      return;
    }

    delete chat.emoji_status;
    this.onChatChanged(chat);
    this.rootScope.dispatchEvent('peer_title_edit', {peerId: chatId.toPeerId(true)});
  }

  private mirrorChat(chat: Exclude<Chat, Chat.chatEmpty> | ChatId) {
    const isChat = typeof(chat) === 'object';
    const chatId = isChat ? chat.id : chat;
    MTProtoMessagePort.getInstance<false>().invokeVoid('mirror', {
      name: 'peers',
      key: '' + chatId.toPeerId(true),
      value: isChat ? chat : undefined,
      accountNumber: this.getAccountNumber()
    });
  }

  public getChat(id: ChatId) {
    return this.chats[id];
  }

  public getChats() {
    return this.chats;
  }

  public setLinkedCommunityId(chatId: ChatId, communityId?: ChatId) {
    const chat = this.chats[chatId];
    communityId = communityId?.toChatId();
    if(chat?._ !== 'channel' || String(chat.linked_community_id || '') === String(communityId || '')) {
      return false;
    }

    const previousCommunityId = chat.linked_community_id?.toChatId();
    if(communityId) {
      chat.linked_community_id = communityId;
    } else {
      delete chat.linked_community_id;
    }

    this.onChatChanged(chat);
    this.appCommunitiesManager.handlePeerLinkedCommunityUpdate({
      peerId: chatId.toPeerId(true),
      previousCommunityId,
      communityId
    });
    return true;
  }

  /**
   * A chat changed in place: the tabs' copy of it (what they read synchronously), the listeners and the copy kept
   * for the next start follow
   */
  private onChatChanged(chat: Exclude<Chat, Chat.chatEmpty>) {
    this.mirrorChat(chat);
    this.rootScope.dispatchEvent('chat_update', chat.id);
    if(this.peersStorage.isPeerNeeded(chat.id.toPeerId(true))) {
      this.storage.set({
        [chat.id]: chat
      });
    }
  }

  /**
   * Check the user's ability to do an action in chat
   * @param id
   * @param action creator can still send messages to left channel. so this function shows server rights. see canSendToPeer for local rights in messages manager.
   * @param rights do not provide this parameter when checking rights for self
   * @param isThread
   * @returns
   */
  public hasRights(id: ChatId, action: ChatRights, rights?: ChatAdminRights | ChatBannedRights, isThread?: boolean) {
    // * what the member sends is let past the group's own restrictions once their boosts are enough, wherever it
    // * is asked (tdesktop's unrestrictedByBoosts in amRestricted)
    const defaultBansLifted = rights === undefined && isSendRight(action) && this.isRestrictionLiftedByBoosts(id, action);
    return hasRights(this.getChat(id), action, rights, isThread, defaultBansLifted);
  }

  /**
   * Whether boosts can let the member past the group's own restriction of `action` (no `action`: slow mode's
   * wait), as iOS and Android have it: a supergroup that asks for boosts to lift them — not a broadcast group,
   * where only admins write — and never past a ban of the member's own. Read from the full chat already fetched
   */
  public canBoostsLiftRestriction(id: ChatId, action?: ChatRights) {
    const chat = this.getChat(id) as Chat.channel;
    if(
      chat?._ !== 'channel' ||
      !chat.pFlags.megagroup ||
      chat.pFlags.gigagroup ||
      (action && chat.banned_rights?.pFlags[action as keyof ChatBannedRights['pFlags']])
    ) {
      return false;
    }

    const channelFull = this.appProfileManager.getCachedFullChat(id) as ChatFull.channelFull;
    return !!channelFull?.boosts_unrestrict;
  }

  // * a member who has given the group as many boosts as it asks for is let past what boosts can lift
  public isRestrictionLiftedByBoosts(id: ChatId, action?: ChatRights) {
    if(!this.canBoostsLiftRestriction(id, action)) {
      return false;
    }

    const channelFull = this.appProfileManager.getCachedFullChat(id) as ChatFull.channelFull;
    return (channelFull.boosts_applied || 0) >= channelFull.boosts_unrestrict;
  }

  public editChatDefaultBannedRights(id: ChatId, banned_rights: ChatBannedRights) {
    const chat = this.getChat(id) as Chat.chat;
    if(chat.default_banned_rights) {
      if(chat.default_banned_rights.until_date === banned_rights.until_date && deepEqual(chat.default_banned_rights.pFlags, banned_rights.pFlags)) {
        return Promise.resolve();
      }
    }

    return this.apiManager.invokeApi('messages.editChatDefaultBannedRights', {
      peer: this.appPeersManager.getInputPeerById(id.toPeerId(true)),
      banned_rights
    }).then(this.onChatUpdated.bind(this, id));
  }

  public updateChannelPaidMessagesPrice(id: ChatId, stars: number, directMessagesEnabled?: boolean) {
    return this.apiManager.invokeApi('channels.updatePaidMessagesPrice', {
      broadcast_messages_allowed: directMessagesEnabled,
      channel: this.getChannelInput(id),
      send_paid_messages_stars: stars
    }).then(this.onChatUpdated.bind(this, id));
  }

  /* public resolveUsername(username: string) {
    return this.usernames[username] || 0;
  } */

  /* public saveChannelAccess(id: ChatId, accessHash: string) {
    this.channelAccess[id] = accessHash;
  } */

  /* public saveIsMegagroup(id: ChatId) {
    this.megagroups[id] = true;
  } */

  public isChannel(id: ChatId) {
    const chat = this.chats[id];
    return !!(chat && (chat._ === 'channel' || chat._ === 'channelForbidden')/*  || this.channelAccess[id] */);
  }

  public isCommunity(id: ChatId) {
    const chat = this.getChat(id);
    return chat?._ === 'community' || chat?._ === 'communityForbidden';
  }

  public isMegagroup(id: ChatId) {
    /* if(this.megagroups[id]) {
      return true;
    } */

    const chat: Chat = this.chats[id];
    return !!(chat as Chat.channel)?.pFlags?.megagroup;
  }

  public isForum(id: ChatId) {
    const chat = this.chats[id];
    return !!(chat as Chat.channel)?.pFlags?.forum;
  }

  public isBroadcast(id: ChatId) {
    return this.isChannel(id) && !this.isMegagroup(id);
  }

  public isBroadcastGroup(id: ChatId) {
    const chat: Chat = this.chats[id];
    return !!(chat as Chat.channel)?.pFlags?.gigagroup;
  }

  public isMonoforum(id: ChatId) {
    const chat: Chat = this.chats[id];
    // * a channel we lost access to keeps the flag too (`channelForbidden.monoforum`)
    return !!((chat?._ === 'channel' || chat?._ === 'channelForbidden') && chat.pFlags?.monoforum);
  }

  public isInChat(id: ChatId) {
    let good = true;
    const chat: Chat = this.getChat(id);
    if(!chat ||
      chat._ === 'channelForbidden' ||
      chat._ === 'chatForbidden' ||
      chat._ === 'communityForbidden' ||
      (chat as any as Chat.chatEmpty)._ === 'chatEmpty' ||
      (chat as Chat.chat).pFlags.left ||
      // || (chat as any).pFlags.kicked
      (chat as Chat.chat).pFlags.deactivated) {
      good = false;
    }

    return good;
  }

  public canManageDirectMessages(chatId: ChatId) {
    let chat = this.getChat(chatId);
    if(chat?._ !== 'channel') return false;

    if(chat?.pFlags?.monoforum && chat?.linked_monoforum_id) chat = this.getChat(chat.linked_monoforum_id);
    if(chat?._ !== 'channel') return false;

    return !!(chat.admin_rights?.pFlags?.manage_direct_messages);
  }

  /**
   * Who of the admins wrote a message of the channel's direct messages posted as the channel, for
   * an admin to see (`channels.getMessageAuthor`); nothing when the server does not say
   */
  public getMessageAuthor(chatId: ChatId, mid: number) {
    const key = `${chatId}_${mid}`;
    let promise = this.messageAuthors.get(key);
    if(!promise) {
      promise = this.apiManager.invokeApi('channels.getMessageAuthor', {
        channel: this.getChannelInput(chatId),
        id: getServerMessageId(mid)
      }).then((user) => {
        this.appUsersManager.saveApiUser(user);
        return user._ === 'user' ? user.id.toPeerId(false) : undefined;
      }, (): PeerId => undefined);
      this.messageAuthors.set(key, promise);
    }

    return promise;
  }

  /**
   * The amount of stars necessary to be paid for every message if the target chat had enabled it
   */
  public getStarsAmount(chatId: ChatId): number | undefined {
    const chat = this.getChat(chatId);
    if(chat?._ !== 'channel' || chat.admin_rights) return;

    const stars = +chat.send_paid_messages_stars;
    if(!stars) return;

    // * the channel carries the public price; the full channel carries the price for this user and has
    // * none when an admin removed the fee for them — it outranks the channel, like userFull does a user.
    // * Its last answer is kept, so an exemption does not flicker away while the full channel reloads
    const chatFull = this.appProfileManager.getCachedFullChat(chatId);
    if(chatFull?._ === 'channelFull') {
      this.fullPaidMessagesStars.set(chatId, +chatFull.send_paid_messages_stars || 0);
    }

    return this.fullPaidMessagesStars.get(chatId) === 0 ? undefined : stars;
  }

  public isPublic(id: ChatId) {
    const chat: Chat = this.getChat(id);
    return !!getPeerActiveUsernames(chat)[0];
  }

  public getChannelInput(id: ChatId): InputChannel {
    const chat = this.getChat(id);
    // * a `min` channel's access_hash is not accepted by most methods — name it through a message
    const fromMessage = (chat as Chat.channel)?.pFlags?.min && this.appPeersManager.getMessageWithPeer(id.toPeerId(true));
    if(fromMessage) {
      return {_: 'inputChannelFromMessage', ...fromMessage, channel_id: id};
    }

    if(!chat || !('access_hash' in chat) || !chat.access_hash) {
      return {
        _: 'inputChannelEmpty'
      };
    } else {
      return {
        _: 'inputChannel',
        channel_id: id,
        access_hash: chat.access_hash/*  || this.channelAccess[id] */ || '0'
      };
    }
  }

  public getInputPeer(id: ChatId) {
    return this.isChannel(id) || this.isCommunity(id) ?
      this.getChannelInputPeer(id) :
      this.getChatInputPeer(id);
  }

  public getChatInputPeer(id: ChatId): InputPeer.inputPeerChat {
    return {
      _: 'inputPeerChat',
      chat_id: id
    };
  }

  public getChannelInputPeer(id: ChatId): InputPeer.inputPeerChannel | InputPeer.inputPeerChannelFromMessage {
    const channel = this.getChannelInput(id);
    if(channel._ === 'inputChannelFromMessage') {
      return {_: 'inputPeerChannelFromMessage', peer: channel.peer, msg_id: channel.msg_id, channel_id: id};
    }

    return {
      _: 'inputPeerChannel',
      channel_id: id,
      access_hash: channel._ === 'inputChannel' ? channel.access_hash : 0
    };
  }

  public hasChat(id: ChatId, allowMin?: true) {
    const chat = this.chats[id];
    return isObject(chat) && (
      allowMin ||
      !('pFlags' in chat) ||
      !('min' in chat.pFlags) ||
      !chat.pFlags.min
    );
  }

  public getChatString(id: ChatId, forceChannel = false) {
    const chat = this.getChat(id);
    if(forceChannel || this.isChannel(id) || this.isCommunity(id)) {
      return (this.isMegagroup(id) ? 's' : 'c') + id + '_' +
        (chat && 'access_hash' in chat ? chat.access_hash : 0);
    }
    return 'g' + id;
  }

  public getChatSearchText(id: ChatId) {
    const chat = this.chats[id];
    if(!chat) {
      return '';
    }

    const arr: string[] = [
      chat.title,
      ...getPeerActiveUsernames(chat)
    ];

    return arr.filter(Boolean).join(' ');
  }

  public getAdminedPublicChannels(params: ChannelsGetAdminedPublicChannels) {
    return this.apiManager.invokeApiSingleProcess({
      method: 'channels.getAdminedPublicChannels',
      params,
      processResult: (result) => {
        this.saveApiChats(result.chats);
        return result.chats;
      }
    });
  }

  public createChannel(options: ChannelsCreateChannel): Promise<ChatId> {
    return this.apiManager.invokeApi('channels.createChannel', options).then((updates) => {
      this.apiUpdatesManager.processUpdateMessage(updates);

      const channelId = (updates as any).chats[0].id;
      return channelId;
    });
  }

  public inviteToChannel(id: ChatId, userIds: UserId[]) {
    const input = this.getChannelInput(id);
    const usersInputs = userIds.map((u) => this.appUsersManager.getUserInput(u));

    return this.apiManager.invokeApi('channels.inviteToChannel', {
      channel: input,
      users: usersInputs
    }).then((messagesInvitedUsers) => {
      const timestamp = tsNow(true);
      const participantUpdates: Update.updateChannelParticipant[] = userIds
      .filter((userId) => !messagesInvitedUsers.missing_invitees.some((missingInvitee) => missingInvitee.user_id === userId))
      .map((userId) => {
        return this.generateUpdateChannelParticipant({
          chatId: id,
          newParticipant: {
            _: 'channelParticipant',
            date: timestamp,
            user_id: userId
          }
        });
      });

      participantUpdates.forEach((update) => {
        this.apiUpdatesManager.processLocalUpdate(update);
      });

      this.onChatUpdatedForce(id, messagesInvitedUsers.updates);
      return messagesInvitedUsers.missing_invitees;
    });
  }

  public createChat(title: string, userIds: UserId[]) {
    return this.apiManager.invokeApi('messages.createChat', {
      users: userIds.map((u) => this.appUsersManager.getUserInput(u)),
      title
    }).then((invitedUsers) => {
      this.apiUpdatesManager.processUpdateMessage(invitedUsers.updates);

      const chatId = (invitedUsers.updates as Updates.updates).chats[0].id;
      return {chatId, missingInvitees: invitedUsers.missing_invitees};
    });
  }

  public onChatUpdated = (chatId: ChatId, updates?: Updates, forceInvalidation?: boolean) => {
    // console.log('onChatUpdated', chatId, updates);

    this.apiUpdatesManager.processUpdateMessage(updates);
    // * can have no updates on editAdmin
    if(
      (forceInvalidation || (updates as Updates.updates)?.updates?.length) &&
      (this.isChannel(chatId) || this.isCommunity(chatId))
    ) {
      this.rootScope.dispatchEvent('invalidate_participants', chatId);
    }
  };

  private onChatUpdatedForce = (chatId: ChatId, updates?: Updates) => {
    return this.onChatUpdated(chatId, updates, true);
  }

  public leaveChannel(id: ChatId) {
    return this.apiManager.invokeApi('channels.leaveChannel', {
      channel: this.getChannelInput(id)
    }).then(this.onChatUpdated.bind(this, id));
  }

  // Layer 228 splits guard-bot joins into an initial query and a separate WebView request.
  // Cache the bot before the UI asks for confirmation, matching the official clients.
  public processChatInviteJoinResult(
    result: MessagesChatInviteJoinResult,
    peerId?: PeerId
  ): Updates | ChatInviteJoinWebView {
    if(result._ === 'messages.chatInviteJoinResultWebView') {
      this.appUsersManager.saveApiUsers(result.users);
      return {
        _: 'chatInviteJoinWebView',
        botId: result.bot_id,
        queryId: result.query_id,
        peerId
      };
    }

    return result.updates;
  }

  public joinChannel(id: ChatId) {
    return this.apiManager.invokeApi('channels.joinChannel', {
      channel: this.getChannelInput(id)
    }).then((result) => {
      const processed = this.processChatInviteJoinResult(result, id.toPeerId(true));
      // A guard-bot join has no updates until its WebView reaches a decision.
      if(processed._ === 'chatInviteJoinWebView') {
        return processed;
      }

      this.onChatUpdated(id, processed);
    });
  }

  public addToChat(id: ChatId, userId: UserId | UserId[]) {
    if(this.isChannel(id)) return this.inviteToChannel(id, [userId].flat());
    else return this.addChatUser(id, userId);
  }

  public addChatUser(id: ChatId, userId: UserId | UserId[], fwdLimit = 100): Promise<MissingInvitee[]> {
    if(Array.isArray(userId)) {
      return Promise.all(userId.map((u) => this.addChatUser(id, u, fwdLimit)))
      .then((missingInvitees) => {
        return missingInvitees.flat();
      });
    }

    return this.apiManager.invokeApi('messages.addChatUser', {
      chat_id: id,
      user_id: this.appUsersManager.getUserInput(userId),
      fwd_limit: fwdLimit
    }).then((messagesInvitedUsers) => {
      this.onChatUpdated(id, messagesInvitedUsers.updates);
      return messagesInvitedUsers.missing_invitees;
    }, (err: ApiError) => {
      if(err.type === 'USER_NOT_MUTUAL_CONTACT') { // * fix case when user has left the legacy group and we can't invite them back
        return [{
          _: 'missingInvitee',
          pFlags: {},
          user_id: userId
        }] as MissingInvitee[];
      }

      throw err;
    });
  }

  public deleteChatUser(id: ChatId, userId: UserId) {
    return this.apiManager.invokeApi('messages.deleteChatUser', {
      chat_id: id,
      user_id: this.appUsersManager.getUserInput(userId)
    }).then(this.onChatUpdated.bind(this, id));
  }

  public leaveChat(id: ChatId) {
    return this.deleteChatUser(id, this.appUsersManager.getSelf().id);
  }

  public leave(id: ChatId) {
    return this.isChannel(id) || this.isCommunity(id) ?
      this.leaveChannel(id) :
      this.leaveChat(id);
  }

  public delete(id: ChatId) {
    return this.isChannel(id) || this.isCommunity(id) ?
      this.deleteChannel(id) :
      this.deleteChat(id);
  }

  public deleteChannel(id: ChatId) {
    return this.apiManager.invokeApi('channels.deleteChannel', {
      channel: this.getChannelInput(id)
    }).then(this.onChatUpdated.bind(this, id));
  }

  public deleteChat(id: ChatId) {
    // return this.leaveChat(id).then(() => {
    return this.apiManager.invokeApi('messages.deleteChat', {
      chat_id: id
    });
    // });
  }

  public convertToGigagroup(id: ChatId) {
    return this.apiManager.invokeApi('channels.convertToGigagroup', {
      channel: this.getChannelInput(id)
    }).then(this.onChatUpdated.bind(this, id));
  }

  public async migrateChat(id: ChatId): Promise<ChatId> {
    const chat: Chat = this.getChat(id);
    if(chat._ === 'channel' || chat._ === 'community') return chat.id;
    else {
      const migratedTo = (chat as Chat.chat).migrated_to;
      if(migratedTo) {
        return (migratedTo as InputChannel.inputChannel).channel_id;
      }
    }

    return this.apiManager.invokeApi('messages.migrateChat', {
      chat_id: id
    }).then((updates) => {
      this.onChatUpdated(id, updates);
      const update: Update.updateChannel = (updates as Updates.updates).updates.find((u) => u._ === 'updateChannel') as any;
      return update.channel_id;
    });
  }

  public updateUsername(id: ChatId, username: string, doNotRefresh?: boolean) {
    const promise = this.apiManager.invokeApi('channels.updateUsername', {
      channel: this.getChannelInput(id),
      username
    });

    return this.refreshChatAfterRequest(id, promise, doNotRefresh);
  }

  public editAdmin(
    id: ChatId,
    participant: PeerId | ChannelParticipant | ChatParticipant,
    rights: ChatAdminRights,
    rank?: string
  ): Promise<ChatId>;
  public editAdmin(
    id: ChatId,
    participant: PeerId | ChannelParticipant | ChatParticipant,
    rights: ChatAdminRights,
    rank: string,
    returnParticipant: true
  ): Promise<ChannelParticipant>;
  public async editAdmin(
    id: ChatId,
    participant: PeerId | ChannelParticipant | ChatParticipant,
    rights: ChatAdminRights,
    rank: string = '',
    returnParticipant = false
  ): Promise<ChatId | ChannelParticipant> {
    const wasChannel = this.isChannel(id) || this.isCommunity(id);
    const peerId = getParticipantPeerId(participant);
    const userId = peerId.toUserId();
    const makingAdmin = Object.keys(rights.pFlags).length > 0;
    // * a tag no longer needs a supergroup: a basic group keeps it apart from the rights (as desktop does)
    const canStickToLegacy = !makingAdmin || deepEqual(rights, CHAT_LEGACY_ADMIN_RIGHTS);

    if(!wasChannel && canStickToLegacy) {
      const editChatAdmin = () => this.apiManager.invokeApi('messages.editChatAdmin', {
        chat_id: id,
        user_id: this.appUsersManager.getUserInput(userId),
        is_admin: makingAdmin
      });

      try {
        await editChatAdmin();
      } catch(err) {
        if(!makingAdmin || (err as ApiError)?.type !== 'USER_NOT_PARTICIPANT') {
          throw err;
        }

        const missingInvitees = await this.addChatUser(id, userId);
        if(missingInvitees.length) {
          throw err;
        }

        await editChatAdmin();
      }

      this.apiUpdatesManager.processLocalUpdate({
        _: 'updateChatParticipantAdmin',
        chat_id: id,
        user_id: userId,
        is_admin: makingAdmin,
        version: 0
      });

      const prevRank = typeof(participant) === 'object' ? (participant as ChatParticipant.chatParticipant).rank : undefined;
      if(makingAdmin && rank !== (prevRank || '')) {
        await this.editParticipantRank(id, peerId, rank);
      }

      return id;
    }

    id = await this.migrateChat(id);
    const updates = await this.apiManager.invokeApi('channels.editAdmin', {
      channel: this.getChannelInput(id),
      user_id: this.appUsersManager.getUserInput(userId),
      admin_rights: rights,
      rank
    });

    const timestamp = tsNow(true);
    const update = this.generateUpdateChannelParticipant({
      chatId: id,
      newParticipant: makingAdmin ? {
        _: 'channelParticipantAdmin',
        date: timestamp,
        admin_rights: rights,
        promoted_by: this.appUsersManager.getSelf().id,
        user_id: userId,
        rank,
        pFlags: {}
      } : {
        _: 'channelParticipant',
        date: timestamp,
        user_id: userId
      },
      prevParticipant: participant,
      wasChannel
    });
    if(this.isCommunity(id)) {
      this.appCommunitiesManager.handleAdminEdited({
        communityId: id,
        previousParticipant: participant,
        participant: update.new_participant
      });
    }
    this.apiUpdatesManager.processLocalUpdate(update);

    this.onChatUpdatedForce(id, updates);
    return returnParticipant ? update.new_participant : id;
  }

  /**
   * Sets a member tag, or removes it with an empty string. Not optimistic: the caches change once the server accepts
   */
  public async editParticipantRank(id: ChatId, peerId: PeerId, rank: string) {
    const updates = await this.apiManager.invokeApi('messages.editChatParticipantRank', {
      peer: this.appPeersManager.getInputPeerById(id.toPeerId(true)),
      participant: this.appPeersManager.getInputPeerById(peerId),
      rank
    });

    this.apiUpdatesManager.processUpdateMessage(updates);
    // * the answer for a supergroup may carry no update of the tag
    this.appProfileManager.applyParticipantRank(id, peerId.toUserId(), rank);
  }

  public editPhoto(id: ChatId, upload?: ChatPhotoUpload) {
    const inputChatPhoto: InputChatPhoto = upload ? {
      _: 'inputChatUploadedPhoto',
      file: upload.file,
      video: upload.video,
      video_start_ts: upload.videoStartTs
    } : {
      _: 'inputChatPhotoEmpty'
    };

    return this.setChatPhoto(id, inputChatPhoto);
  }

  /** One of the chat's earlier photos made its photo again ("Set as Main") */
  public setExistingPhoto(id: ChatId, photoId: Photo.photo['id']) {
    return this.setChatPhoto(id, {
      _: 'inputChatPhoto',
      id: getPhotoInput(this.appPhotosManager.getPhoto(photoId))
    });
  }

  private setChatPhoto(id: ChatId, inputChatPhoto: InputChatPhoto) {
    let promise: Promise<Updates>;
    if(this.isChannel(id) || this.isCommunity(id)) {
      promise = this.apiManager.invokeApi('channels.editPhoto', {
        channel: this.getChannelInput(id),
        photo: inputChatPhoto
      });
    } else {
      promise = this.apiManager.invokeApi('messages.editChatPhoto', {
        chat_id: id,
        photo: inputChatPhoto
      });
    }

    return promise.then(this.onChatUpdated.bind(this, id));
  }

  public editTitle(id: ChatId, title: string) {
    let promise: any;

    if(this.isChannel(id) || this.isCommunity(id)) {
      promise = this.apiManager.invokeApi('channels.editTitle', {
        channel: this.getChannelInput(id),
        title
      });
    } else {
      promise = this.apiManager.invokeApi('messages.editChatTitle', {
        chat_id: id,
        title
      });
    }

    // * the title is already the one asked for (e.g. saved by an earlier try of a screen that failed halfway)
    return promise.then(this.onChatUpdated.bind(this, id), (err: ApiError) => {
      // * the title the server has already: as in tdesktop, both replies say so
      if(err.type !== 'CHAT_NOT_MODIFIED' && err.type !== 'CHAT_TITLE_NOT_MODIFIED') {
        throw err;
      }
    });
  }

  public editAbout(id: ChatId, about: string) {
    const peerId = id.toPeerId(true);
    const apply = () => {
      this.appProfileManager.modifyCachedFullChat(id, (chatFull) => {
        chatFull.about = about;
      });
    };

    return this.apiManager.invokeApi('messages.editChatAbout', {
      peer: this.appPeersManager.getInputPeerById(peerId),
      about
    }).then(apply, (err: ApiError) => {
      if(err.type !== 'CHAT_ABOUT_NOT_MODIFIED' && err.type !== 'CHAT_NOT_MODIFIED') {
        throw err;
      }

      apply();
    });
  }

  private generateUpdateChannelParticipant({
    chatId: id,
    prevParticipant: prevParticipant,
    newParticipant,
    wasChannel
  }: {
    chatId: ChatId,
    prevParticipant?: PeerId | ChannelParticipant | ChatParticipant,
    newParticipant: ChannelParticipant,
    wasChannel?: boolean
  }): Update.updateChannelParticipant {
    const timestamp = tsNow(true);
    const peerId = getParticipantPeerId(prevParticipant || newParticipant);
    return {
      _: 'updateChannelParticipant',
      channel_id: id,
      date: timestamp,
      actor_id: undefined,
      qts: undefined,
      user_id: peerId,
      prev_participant: wasChannel ? prevParticipant as ChannelParticipant : undefined,
      new_participant: newParticipant,
      pFlags: {}
    };
  }

  public async editBanned(
    id: ChatId,
    participant: PeerId | ChannelParticipant | ChatParticipant,
    bannedRights: ChatBannedRights
  ) {
    const peerId = getParticipantPeerId(participant);
    const wasChannel = this.isChannel(id);

    id = await this.migrateChat(id);
    const updates = await this.apiManager.invokeApi('channels.editBanned', {
      channel: this.getChannelInput(id),
      participant: this.appPeersManager.getInputPeerById(peerId),
      banned_rights: bannedRights
    });

    const timestamp = tsNow(true);
    // * a restriction, or lifting one, leaves the member's tag where it was
    const rank = isObject(participant) ? (participant as ChannelParticipant.channelParticipant).rank : undefined;
    // * a member let off their restrictions stays one (desktop's applyEditBanned); one who was removed, or one
    // * the caller knew nothing of, is no member
    const wasMember = isObject(participant) && isMemberParticipant(participant as ChannelParticipant);
    let newParticipant: ChannelParticipant;
    if(Object.keys(bannedRights.pFlags).length) {
      newParticipant = {
        _: 'channelParticipantBanned',
        date: timestamp,
        banned_rights: bannedRights,
        kicked_by: this.appUsersManager.getSelf().id,
        peer: this.appPeersManager.getOutputPeer(peerId),
        rank,
        pFlags: bannedRights.pFlags.view_messages ? {left: true} : {}
      };
    } else if(wasMember) {
      newParticipant = {
        _: 'channelParticipant',
        date: (participant as ChannelParticipant.channelParticipant).date ?? timestamp,
        user_id: peerId.isUser() ? peerId.toUserId() : 0,
        peer: peerId.isUser() ? undefined : this.appPeersManager.getOutputPeer(peerId),
        rank
      };
    }

    const update = this.generateUpdateChannelParticipant({
      chatId: id,
      wasChannel,
      prevParticipant: participant,
      newParticipant
    });

    this.apiUpdatesManager.processLocalUpdate(update);

    this.onChatUpdated(id, updates);
  }

  public clearChannelParticipantBannedRights(id: ChatId, participant: PeerId | ChannelParticipant) {
    return this.editBanned(id, participant, {
      _: 'chatBannedRights',
      until_date: 0,
      pFlags: {}
    });
  }

  public kickFromChannel(id: ChatId, participant: PeerId | ChannelParticipant) {
    return this.editBanned(id, participant, {
      _: 'chatBannedRights',
      until_date: 0,
      pFlags: {
        view_messages: true
      }
    });
  }

  public kickFromChat(id: ChatId, participant: PeerId | ChannelParticipant | ChatParticipant) {
    if(this.isChannel(id)) return this.kickFromChannel(id, participant as ChannelParticipant);
    else return this.deleteChatUser(
      id,
      isObject(participant) ? getParticipantPeerId(participant) : (participant as PeerId).toUserId()
    );
  }

  public resolveChannel(id: ChatId | InputChannel) {
    return this.apiManager.invokeApiSingle('channels.getChannels', {
      id: [isObject(id) ? id : {
        _: 'inputChannel',
        channel_id: id,
        access_hash: '0'
      }]
    }).then((messagesChats) => {
      this.saveApiChats(messagesChats.chats);
    });
  }

  /**
   * Saves the chat's allowed reactions. The cache changes only after the server accepted the request.
   * `CHAT_NOT_MODIFIED` is a success; `REACTION_INVALID` refreshes the full chat and the reactions
   * catalog before rejecting; any other error is rejected as is.
   */
  public async setChatAvailableReactions(id: ChatId, reactions: ChatReactions, options: ChatAvailableReactionsOptions = {}) {
    const {reactionsLimit, paidEnabled} = options;
    const params: MessagesSetChatAvailableReactions = {
      peer: this.getInputPeer(id),
      available_reactions: reactions
    };
    if(reactionsLimit !== undefined) {
      params.reactions_limit = reactionsLimit;
    }
    if(paidEnabled !== undefined) {
      params.paid_enabled = paidEnabled;
    }

    // * of saves overlapping in flight (an autosave and the flush on leaving), an answer that comes after a newer
    // * one was applied changes nothing
    // * the generation is kept per field: an answer applies each field it carries unless a newer save
    // * that carried the same field was applied already
    const saves = this.reactionsSaves[id] ??= {sent: 0, applied: {reactions: 0, limit: 0, paid: 0}, values: {}};
    const generation = ++saves.sent;
    const apply = () => {
      const fresh = (field: 'reactions' | 'limit' | 'paid', carried: boolean) => {
        if(!carried || generation < saves.applied[field]) {
          return false;
        }

        saves.applied[field] = generation;
        return true;
      };

      const freshReactions = fresh('reactions', true);
      const freshLimit = fresh('limit', reactionsLimit !== undefined);
      const freshPaid = fresh('paid', paidEnabled !== undefined);
      if(freshReactions) saves.values.reactions = reactions;
      if(freshLimit) saves.values.reactionsLimit = reactionsLimit;
      if(freshPaid) saves.values.paidEnabled = paidEnabled;

      this.applyChatAvailableReactions(id, freshReactions ? reactions : undefined, {
        reactionsLimit: freshLimit ? reactionsLimit : undefined,
        paidEnabled: freshPaid ? paidEnabled : undefined
      });
    };

    let updates: Updates;
    try {
      updates = await this.apiManager.invokeApi('messages.setChatAvailableReactions', params);
    } catch(err) {
      if((err as ApiError).type === 'CHAT_NOT_MODIFIED') {
        apply();
        return;
      }

      if((err as ApiError).type === 'REACTION_INVALID') {
        const appliedBefore = {...saves.applied};
        await Promise.allSettled([
          this.appProfileManager.getChatFull(id, true),
          this.appReactionsManager.resetAvailableReactions()
        ]);

        // * the refresh may hold a snapshot older than a save applied while it was in flight:
        // * replay only the fields such a save advanced
        const advanced = (field: 'reactions' | 'limit' | 'paid') => saves.applied[field] !== appliedBefore[field];
        if(advanced('reactions') || advanced('limit') || advanced('paid')) {
          this.applyChatAvailableReactions(id, advanced('reactions') ? saves.values.reactions : undefined, {
            reactionsLimit: advanced('limit') ? saves.values.reactionsLimit : undefined,
            paidEnabled: advanced('paid') ? saves.values.paidEnabled : undefined
          });
        }
      }

      throw err;
    }

    this.onChatUpdated(id, updates);
    apply();
  }

  private applyChatAvailableReactions(id: ChatId, reactions: ChatReactions | undefined, options: ChatAvailableReactionsOptions) {
    this.appProfileManager.modifyCachedFullChat(id, (chatFull) => {
      if(chatFull._ === 'communityFull') {
        return false;
      }

      if(reactions) {
        chatFull.available_reactions = reactions;
      }

      if(options.reactionsLimit !== undefined) {
        chatFull.reactions_limit = options.reactionsLimit;
      }

      if(options.paidEnabled !== undefined && chatFull._ === 'channelFull') {
        setBooleanFlag(chatFull.pFlags, 'paid_reactions_available', options.paidEnabled);
      }
    });
  }

  public getSendAs(channelId: ChatId, forPaidReactions: boolean = false) {
    const onResult = (sendAsPeers: ChannelsSendAsPeers) => {
      this.appUsersManager.saveApiUsers(sendAsPeers.users);
      this.saveApiChats(sendAsPeers.chats);

      return sendAsPeers.peers;
    };

    const inputPeer = this.getChannelInputPeer(channelId);
    const result = this.apiManager.invokeApiCacheable('channels.getSendAs', {
      for_paid_reactions: forPaidReactions,
      peer: inputPeer
    }, {cacheSeconds: 60, syncIfHasResult: true});
    return callbackify(result, onResult);
  }

  public checkUsername(chatId: ChatId, username: string) {
    return this.apiManager.invokeApi('channels.checkUsername', {
      channel: this.getChannelInput(chatId),
      username
    });
  }

  public deactivateAllUsernames(chatId: ChatId, doNotRefresh?: boolean) {
    const promise = this.apiManager.invokeApi('channels.deactivateAllUsernames', {
      channel: this.getChannelInput(chatId)
    });

    return this.refreshChatAfterRequest(chatId, promise, doNotRefresh);
  }

  public makeChannelPrivate(chatId: ChatId) {
    const promises: Promise<boolean>[] = [
      this.updateUsername(chatId, '', true),
      this.deactivateAllUsernames(chatId, true)
    ];

    const promise = Promise.all(promises).then(() => true);
    return this.refreshChatAfterRequest(chatId, promise);
  }

  public refreshChatAfterRequest<T extends Promise<any>>(chatId: ChatId, promise: T, doNotRefresh?: boolean): T {
    if(doNotRefresh) {
      return promise;
    }

    return promise.then((value) => {
      return this.getChannels([chatId]).then(() => value);
    }) as T;
  }

  public getChannels(chatIds: ChatId[]) {
    return this.apiManager.invokeApi('channels.getChannels', {
      id: chatIds.map((chatId) => this.getChannelInput(chatId))
    }).then((messagesChats) => {
      this.saveApiChats(messagesChats.chats);
    });
  }

  public toggleSomething(
    chatId: ChatId,
    what: 'toggleJoinToSend' | 'toggleJoinRequest' | 'toggleForum' |
      'togglePreHistoryHidden' | 'toggleAntiSpam' | 'toggleViewForumAsMessages' |
      'toggleParticipantsHidden' | 'toggleAutotranslation',
    enabled: boolean,
    forceInvalidation?: boolean
  ) {
    return this.migrateChat(chatId).then((channelId) => {
      return this.apiManager.invokeApi(`channels.${what}`, {
        channel: this.getChannelInput(channelId),
        enabled
      }).then((forceInvalidation ? this.onChatUpdatedForce : this.onChatUpdated).bind(this, channelId));
    });
  }

  public toggleParticipantsHidden(id: ChatId, enabled: boolean) {
    return this.toggleSomething(id, 'toggleParticipantsHidden', enabled, true);
  }

  public togglePreHistoryHidden(id: ChatId, enabled: boolean) {
    return this.toggleSomething(id, 'togglePreHistoryHidden', enabled, true);
  }

  public toggleSignatures(id: ChatId, enabled: boolean, profiles: boolean) {
    return this.apiManager.invokeApi('channels.toggleSignatures', {
      channel: this.getChannelInput(id),
      signatures_enabled: enabled,
      profiles_enabled: profiles
    }).then(this.onChatUpdated.bind(this, id));
  }

  public toggleJoinToSend(chatId: ChatId, enabled: boolean) {
    return this.toggleSomething(chatId, 'toggleJoinToSend', enabled);
  }

  /**
   * `guardBotId` hands join requests to a guard bot (`user.pFlags.bot_guard`), which greets new
   * members in its own mini app; `clearGuardBot` gives them back to the admins.
   */
  public toggleJoinRequest(chatId: ChatId, enabled: boolean, options?: {
    guardBotId?: BotId,
    clearGuardBot?: boolean
  }) {
    const {guardBotId, clearGuardBot} = options || {};
    const guardBot: InputUser = clearGuardBot ?
      {_: 'inputUserEmpty'} :
      (guardBotId ? this.appUsersManager.getUserInput(guardBotId) : undefined);

    return this.migrateChat(chatId).then((channelId) => {
      return this.apiManager.invokeApi('channels.toggleJoinRequest', {
        channel: this.getChannelInput(channelId),
        enabled,
        guard_bot: guardBot
      }).then((updates) => {
        if(guardBot) {
          this.appProfileManager.modifyCachedFullChat<ChatFull.channelFull>(channelId, (channelFull) => {
            const newGuardBotId = clearGuardBot ? undefined : guardBotId;
            if(String(channelFull.guard_bot_id || '') === String(newGuardBotId || '')) {
              return false;
            }

            channelFull.guard_bot_id = newGuardBotId;
          });
        }

        return this.onChatUpdated(channelId, updates);
      });
    });
  }

  public toggleForum(chatId: ChatId, enabled: boolean) {
    return this.toggleSomething(chatId, 'toggleForum', enabled);
  }

  public toggleAntiSpam(id: ChatId, enabled: boolean) {
    return this.toggleSomething(id, 'toggleAntiSpam', enabled);
  }

  public toggleViewForumAsMessages(chatId: ChatId, enabled: boolean) {
    this.apiUpdatesManager.processLocalUpdate({
      _: 'updateChannelViewForumAsMessages',
      channel_id: chatId,
      enabled
    });

    return this.toggleSomething(chatId, 'toggleViewForumAsMessages', enabled);
  }

  public toggleAutotranslation(chatId: ChatId, enabled: boolean) {
    return this.toggleSomething(chatId, 'toggleAutotranslation', enabled);
  }

  /**
   * Sets (or removes, when `stickerSet` is omitted) the group's sticker set or custom emoji pack.
   */
  public async setGroupStickerSet(chatId: ChatId, stickerSet?: StickerSet.stickerSet, isEmoji?: boolean) {
    await this.apiManager.invokeApi(isEmoji ? 'channels.setEmojiStickers' : 'channels.setStickers', {
      channel: this.getChannelInput(chatId),
      stickerset: stickerSet ? getStickerSetInputById(stickerSet) : {_: 'inputStickerSetEmpty'}
    });

    this.appProfileManager.modifyCachedFullChat<ChatFull.channelFull>(chatId, (channelFull) => {
      if(isEmoji) channelFull.emojiset = stickerSet;
      else channelFull.stickerset = stickerSet;
    });
  }

  public getGroupsForDiscussion() {
    return this.apiManager.invokeApi('channels.getGroupsForDiscussion').then((messagesChats) => {
      this.saveApiChats(messagesChats.chats);
      return messagesChats.chats;
    });
  }

  public async setDiscussionGroup(id: ChatId, groupId: ChatId) {
    if(this.getChat(groupId) && !this.isChannel(groupId)) {
      groupId = await this.migrateChat(groupId);
    }

    if(groupId) {
      const channelFull = await this.appProfileManager.getChannelFull(groupId);
      if(channelFull.pFlags.hidden_prehistory) {
        await this.togglePreHistoryHidden(groupId, false);
      }
    }

    return this.apiManager.invokeApi('channels.setDiscussionGroup', {
      broadcast: this.getChannelInput(id),
      group: this.getChannelInput(groupId)
    }).then(() => {
      const channelFull = this.appProfileManager.getCachedFullChat(id) as ChatFull.channelFull;
      const newOrWasGroupId = groupId || channelFull.linked_chat_id;
      const groupChannelFull = this.appProfileManager.getCachedFullChat(newOrWasGroupId) as ChatFull.channelFull;
      if(channelFull) {
        channelFull.linked_chat_id = groupId;
      }

      if(groupChannelFull) {
        groupChannelFull.linked_chat_id = id;
      }

      if(channelFull) this.rootScope.dispatchEvent('chat_full_update', id);
      if(groupChannelFull) this.rootScope.dispatchEvent('chat_full_update', newOrWasGroupId);
    });
  }

  public async toggleSlowMode(id: ChatId, seconds: number) {
    id = await this.migrateChat(id);
    return this.apiManager.invokeApi('channels.toggleSlowMode', {
      channel: this.getChannelInput(id),
      seconds
    }).then(this.onChatUpdated.bind(this, id));
  }

  public hideChatJoinRequest(chatId: ChatId, userId: UserId, approved: boolean) {
    return this.apiManager.invokeApi('messages.hideChatJoinRequest', {
      peer: this.appChatsManager.getInputPeer(chatId),
      user_id: this.appUsersManager.getUserInput(userId),
      approved
    }).then((updates) => {
      return this.onChatUpdated(chatId, updates, true);
    });
  }

  /**
   * Approves or dismisses every pending join request at once, or only those that came through
   * `link`. The pending counter is the server's: its `updatePendingJoinRequests` when the answer carries
   * one, else the queue read anew - never put at zero, which a request that came meanwhile contradicts.
   */
  public hideAllChatJoinRequests(chatId: ChatId, approved: boolean, link?: string) {
    return this.apiManager.invokeApi('messages.hideAllChatJoinRequests', {
      peer: this.appChatsManager.getInputPeer(chatId),
      approved,
      link
    }).then((updates) => {
      this.onChatUpdated(chatId, updates, true);
      const peerId = chatId.toPeerId(true);
      const counted = getUpdatesList(updates).some((update) => {
        return update._ === 'updatePendingJoinRequests' && getPeerId(update.peer) === peerId;
      });

      if(!counted) {
        // * not waited for: the requests are answered already
        this.appChatInvitesManager.reloadPendingJoinRequests(chatId).catch(noop);
      }
    });
  }

  public updateEmojiStatus(chatId: ChatId, emojiStatus: EmojiStatus) {
    return this.apiManager.invokeApiSingleProcess({
      method: 'channels.updateEmojiStatus',
      params: {
        channel: this.getChannelInput(chatId),
        emoji_status: emojiStatus
      },
      processResult: (updates) => {
        this.apiUpdatesManager.processUpdateMessage(updates);
      }
    });
  }

  public getChannelRecommendations(chatId?: ChatId) {
    const result = this.recommendations[chatId];
    if(result) {
      return result;
    }

    const promise = this.recommendations[chatId] = forgetFailedRequest(this.apiManager.invokeApiSingleProcess({
      method: 'channels.getChannelRecommendations',
      params: {
        channel: chatId ? this.getChannelInput(chatId) : undefined
      },
      processResult: (messagesChats) => {
        this.saveApiChats(messagesChats.chats);

        if(this.recommendations[chatId] === promise) {
          this.recommendations[chatId] = messagesChats;
        }

        return messagesChats;
      }
    }), () => this.recommendations[chatId], () => delete this.recommendations[chatId]);

    return promise;
  }

  public getInactiveChannels() {
    return this.apiManager.invokeApiSingleProcess({
      method: 'channels.getInactiveChannels',
      processResult: (inactiveChats) => {
        this.appPeersManager.saveApiPeers(inactiveChats);

        return inactiveChats.chats.map(({id}, idx) => {
          return {
            id,
            date: inactiveChats.dates[idx]
          };
        });
      }
    });
  }

  public getSponsoredPeers(q: string) {
    return this.apiManager.invokeApiSingleProcess({
      method: 'contacts.getSponsoredPeers',
      params: {q},
      processResult: (result) => {
        if(result._ === 'contacts.sponsoredPeersEmpty') return []
        this.appUsersManager.saveApiUsers(result.users);
        this.appChatsManager.saveApiChats(result.chats);
        return result.peers.map((peer) => ({
          ...peer,
          peer: getPeerId(peer.peer)
        }));
      }
    })
  }

  private adminLogsFetcherMap = new Map<ChatId, SlicedCachedFetcher<AdminLog>>;

  public fetchAdminLogs({channelId, offsetId, search, flags, admins, limit}: FetchAdminLogsArgs) {
    return this.apiManager.invokeApiSingleProcess({
      method: 'channels.getAdminLog',
      params: {
        channel: this.getChannelInput(channelId),
        q: search || '',
        min_id: 0,
        max_id: offsetId || 0,
        limit,
        events_filter: flags ? {
          _: 'channelAdminLogEventsFilter',
          pFlags: flags
        } : undefined,
        admins: admins?.map(id => this.appUsersManager.getUserInput(id))
      },
      processResult: (result) => {
        this.appUsersManager.saveApiUsers(result.users);
        this.appChatsManager.saveApiChats(result.chats);
        return result.events;
      }
    })
  }

  private getAdminLogsFetcherKey({channelId, search, flags, admins}: GetAdminLogsFetcherKeyArgs) {
    flags = Object.fromEntries(
      Object.entries(flags || {})
      .sort(([a], [b]) => a.localeCompare(b))
      .filter(([, value]) => value)
    );

    if(!Object.keys(flags).length) flags = undefined;

    return JSON.stringify({
      channelId,
      search: search || undefined,
      flags,
      // can be empty array, there are also logs from non-admins
      admins
    });
  }

  public async getAdminLogs({channelId, search, flags, admins, offsetId, limit, backLimit}: GetAdminLogsArgs) {
    const key = this.getAdminLogsFetcherKey({channelId, search, flags, admins});

    const cachedFetcher = this.adminLogsFetcherMap.get(key) || new SlicedCachedFetcher;
    if(!this.adminLogsFetcherMap.has(key)) this.adminLogsFetcherMap.set(key, cachedFetcher);

    const result = await cachedFetcher.getItems({
      offsetId,
      limit,
      backLimit,
      fetchItems: ({offsetId, limit}) => this.fetchAdminLogs({channelId, search, flags, admins, offsetId, limit}),
      getId: (log) => log.id
    });

    // const slices = cachedFetcher.cachedSlices.map(s => [...s])

    // MTProtoMessagePort.getInstance<false>().invoke('log', {m: 'my-debug', result, slices})
    // console.log('my-debug', {channelId, offsetId, limit, backLimit, result, slices})

    return result;
  }

  public setBoostsToUnblockRestrictions(id: ChatId, boosts?: number) {
    return this.apiManager.invokeApi('channels.setBoostsToUnblockRestrictions', {
      channel: this.getChannelInput(id),
      boosts: boosts ?? 0
    }).then(this.onChatUpdatedForce.bind(this, id));
  }

  private onUpdateChannelParticipant = (update: Update.updateChannelParticipant) => {
    this.appProfileManager.invalidateChannelParticipants(update.channel_id);
    this.rootScope.dispatchEvent('chat_participant', update);
  };

  private onUpdateChatDefaultBannedRights = (update: Update.updateChatDefaultBannedRights) => {
    const chatId = this.appPeersManager.getPeerId(update.peer).toChatId();
    const chat = this.chats[chatId] as Chat.chat;
    if(chat) {
      chat.default_banned_rights = update.default_banned_rights;
      this.onChatChanged(chat);
    }
  };
}
