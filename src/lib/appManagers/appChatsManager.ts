/*
 * Originally from:
 * https://github.com/zhukov/webogram
 * Copyright (C) 2014 Igor Zhukov <igor.beatle@gmail.com>
 * https://github.com/zhukov/webogram/blob/master/LICENSE
 */

import deepEqual from '@helpers/object/deepEqual';
import isObject from '@helpers/object/isObject';
import safeReplaceObject from '@helpers/object/safeReplaceObject';
import {MessagesSetChatAvailableReactions, ChannelAdminLogEvent, ChannelParticipant, ChannelsCreateChannel, ChannelsGetAdminLog, ChannelsGetAdminedPublicChannels, ChannelsSendAsPeers, ChannelsToggleForum, Chat, ChatAdminRights, ChatBannedRights, ChatFull, ChatInvite, ChatParticipant, ChatPhoto, ChatReactions, EmojiStatus, InputChannel, InputChatPhoto, InputCheckPasswordSRP, InputFile, InputPeer, InputUser, Message, MessagesChats, Photo, MessagesChatInviteJoinResult, MessagesSponsoredMessages, MissingInvitee, Peer, SponsoredMessage, SponsoredPeer, StickerSet, Update, Updates} from '@layer';
import {AppManager} from '@appManagers/manager';
import hasRights, {hasEnoughBoosts, isSendRight} from '@appManagers/utils/chats/hasRights';
import getParticipantPeerId from '@appManagers/utils/chats/getParticipantPeerId';
import ignoreChatNotModified from '@appManagers/utils/chats/ignoreChatNotModified';
import {isMemberParticipant} from '@appManagers/utils/chats/isBannedParticipant';
import {AppStoragesManager} from '@appManagers/appStoragesManager';
import getServerMessageId from '@appManagers/utils/messageId/getServerMessageId';
import {randomLong} from '@helpers/random';
import tsNow from '@helpers/tsNow';
import getPeerActiveUsernames from '@appManagers/utils/peers/getPeerActiveUsernames';
import EmojiStatusExpiry from '@appManagers/utils/peers/emojiStatusExpiry';
import mergeMinPeer from '@appManagers/utils/peers/mergeMinPeer';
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
import isChannelInNews from '@appManagers/utils/chats/isChannelInNews';
import canManageDirectMessages from '@appManagers/utils/chats/canManageDirectMessages';
import KeyedQueue from '@appManagers/utils/keyedQueue';
import type {ForumLayout} from '@appManagers/utils/chats/getForumLayout';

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
  'invite_links' | 'create_giveaway' | 'just_admin' | 'toggle_forum';

const TEST_SPONSORED = false;
const MOVE_HOLD_TIME = 15e3;
const JUST_SEEN_TIME = 10e3;
// Default chatSizeMax in tdesktop's mtproto_config.h.
const SMALL_MEGAGROUP_SIZE = 200;

const isInNewsFeed = (chat?: Chat) => chat?._ === 'channel' && !!chat.pFlags.broadcast && (!chat.pFlags.left || !!chat.pFlags.in_news);

export type MySponsoredPeer = Omit<SponsoredPeer, 'peer'> & {peer: PeerId};

export type AdminLog = ChannelAdminLogEvent.channelAdminLogEvent;
export type AdminLogFilterFlags = NonNullable<ChannelsGetAdminLog['events_filter']>['pFlags'];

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
  public loaded: Promise<unknown>;

  private chats: {[id: ChatId]: Exclude<Chat, Chat.chatEmpty>};
  private firstSeen: Map<ChatId, number> = new Map();
  private movedMembership: Map<ChatId, {left: boolean, inNews: boolean, until: number, at: number, confirming?: boolean}> = new Map();
  private movingToNews = new Map<ChatId, boolean>();
  private savingUpdates = false;
  private savingUpdatesDate: number | undefined;
  // Serialize moves, joins and leaves per channel across all views, including their preflight reads.
  private moves = new KeyedQueue<ChatId>();
  private firstSeenClear: number | undefined;

  private recommendations: {[chatId: ChatId]: MaybePromise<MessagesChats>};
  private fullPaidMessagesStars: Map<ChatId, number> = new Map();
  // * asked once a session, a failed answer included
  private messageAuthors: Map<string, Promise<PeerId | undefined>> = new Map();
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

  public saveApiChatsOfUpdates(apiChats: any[], override?: boolean, date?: number) {
    this.savingUpdates = true;
    this.savingUpdatesDate = date;
    try {
      this.saveApiChats(apiChats, override);
    } finally {
      this.savingUpdates = false;
      this.savingUpdatesDate = undefined;
    }
  }

  public saveApiChat(chat: Chat, override?: boolean) {
    if(
      !chat ||
      chat._ === 'chatEmpty'
    ) {
      return;
    }

    // A move to News may briefly report `left` without `in_news`. Publishing that as a leave would delete the
    // dialog and widget storage.
    if(chat._ === 'channel' && this.movingToNews.has(chat.id) && chat.pFlags?.left && !chat.pFlags.in_news) {
      chat.pFlags.in_news = true;
      this.movingToNews.set(chat.id, true);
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

    const oldChat = this.chats[chat.id];
    const previousCommunityId = oldChat?._ === 'channel' ?
      oldChat.linked_community_id?.toChatId() :
      undefined;

    (chat as Chat.chat).pFlags ??= {};

    const updatedCount = this.savingUpdates && chat._ === 'channel' && chat.pFlags.megagroup && !chat.pFlags.min ?
      chat.participants_count : undefined;

    // * a closed channel stays `min` when a forward is all that named it (`forbidChannel`): not saved, it would be asked for without end
    if(chat._ === 'channel' && chat.pFlags.min && oldChat !== undefined) {
      if(oldChat._ !== 'channel') return;
      chat = mergeMinPeer(oldChat, chat);
      if(deepEqual(oldChat, chat)) return;
    }

    if(chat._ === 'channel') {
      if(chat.linked_community_id) {
        chat.linked_community_id = chat.linked_community_id.toChatId();
      }

      if(chat.pinned_msg_id) {
        chat.pinned_msg_id = this.appMessagesIdsManager.generateMessageId(chat.pinned_msg_id, chat.id);
      }
    }

    if(chat._ === 'channel' &&
        chat.participants_count === undefined &&
        oldChat !== undefined &&
        (oldChat as Chat.channel).participants_count) {
      chat.participants_count = (oldChat as Chat.channel).participants_count;
    }

    if('photo' in chat && chat.photo?._ === 'chatPhotoEmpty') {
      delete (chat as {photo?: ChatPhoto}).photo;
    }

    const changedUsername = this.appUsersManager.setUsernameToCache(chat, oldChat);

    this.emojiStatusExpiry.sync(chat.id, chat as Chat.channel);

    const peerId = chat.id.toPeerId(true);
    if(oldChat === undefined) {
      this.chats[chat.id] = chat;
      this.mirrorChat(chat);
      this.firstSeen.set(chat.id, Date.now());
      this.firstSeenClear ??= self.setTimeout(() => {
        this.firstSeen.clear();
        this.firstSeenClear = undefined;
      }, JUST_SEEN_TIME * 2);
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
        (oldChat as Chat.channel).pFlags.fake !== (chat as Chat.channel).pFlags.fake ||
        (oldChat as Chat.channel).bot_verification_icon !== (chat as Chat.channel).bot_verification_icon;

      // The hold uses local receipt time, not the server's move time. Recheck after expiry in case an update
      // from another device fell inside that interval.
      const moved = this.movedMembership.get(chat.id);
      const savingUpdatesDate = this.savingUpdatesDate;
      // Difference responses have no timestamp and may predate the move.
      const olderThanMove = moved && (savingUpdatesDate === undefined || savingUpdatesDate <= moved.at);
      const agrees = moved && !!(chat as Chat.channel).pFlags.left === moved.left &&
        !!(chat as Chat.channel).pFlags.in_news === moved.inNews;
      if(this.savingUpdates && olderThanMove && !agrees) this.confirmAfterHold(chat.id);
      // A newer update replaces the held value but not the deadline: stale responses can still arrive.
      if(moved && Date.now() <= moved.until && this.savingUpdates && savingUpdatesDate !== undefined && !olderThanMove && !agrees) {
        this.movedMembership.set(chat.id, {
          ...moved,
          left: !!(chat as Chat.channel).pFlags.left,
          inNews: !!(chat as Chat.channel).pFlags.in_news,
          at: savingUpdatesDate
        });
      } else {
        this.keepMovedMembership(chat);
      }
      const wasInChat = this.isInChat(chat.id);
      const cameToNews = !isInNewsFeed(oldChat) && isInNewsFeed(chat);
      const leftNewsAlone = this.isNewsOnlyChat(oldChat) && !isInNewsFeed(chat);

      const changedProfileSignatures = (oldChat as Chat.channel).pFlags.signature_profiles !== (chat as Chat.channel).pFlags.signature_profiles;

      const storiesCallback = this.appStoriesManager.saveApiPeerStories(chat as Chat.channel, oldChat as Chat.channel);
      // Preserve notifications for in-place mutations; a separate normalized payload can
      // prove that a repeated history/profile response did not change this peer.
      const unchanged = oldChat !== chat && deepEqual(oldChat, chat);

      safeReplaceObject(oldChat, chat);
      this.mirrorChat(oldChat);
      if(!unchanged) this.rootScope.dispatchEvent('chat_update', chat.id);

      // The count in updates already includes all their joins and departures, even across a difference.
      if(updatedCount !== undefined && updatedCount > SMALL_MEGAGROUP_SIZE) {
        this.appProfileManager.modifyCachedFullChat<ChatFull.channelFull>(chat.id, (full) => {
          if(full.participants_count === updatedCount) return false;
          full.participants_count = updatedCount;
        });
      }

      storiesCallback?.();

      const isInChat = this.isInChat(chat.id);
      if(wasInChat !== isInChat) {
        this.rootScope.dispatchEvent('chat_participation', {chatId: chat.id, left: !isInChat});
      }

      if(cameToNews) {
        this.rootScope.dispatchEvent('news_channel_added', chat.id);
      }

      if(leftNewsAlone) {
        this.confirmNewsLeft(chat.id);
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

  public forbidChannel(id: ChatId) {
    const chat = this.getChat(id) as Chat.channel | Chat.channelForbidden;
    if(chat?._ === 'channel') {
      this.saveApiChats([{
        _: 'channelForbidden',
        id,
        access_hash: chat.access_hash,
        title: chat.title,
        pFlags: chat.pFlags
      }]);
    }

    this.apiUpdatesManager.processLocalUpdate({
      _: 'updateChannel',
      channel_id: id
    });
  }

  public getChats() {
    return this.chats;
  }

  public clearGroupCall(chatId: ChatId, callId: Long) {
    this.appProfileManager.modifyCachedFullChat(chatId, (fullChat) => {
      if(fullChat._ === 'communityFull') return false;
      // The profile can share the object that saveGroupCall replaced in place, so only its id is stable.
      const {call} = fullChat;
      if(!call || !('id' in call) || String(call.id) !== String(callId)) return false;

      delete fullChat.call;
      const chat = this.chats[chatId];
      if(chat?._ === 'chat' || chat?._ === 'channel') {
        delete chat.pFlags.call_active;
        delete chat.pFlags.call_not_empty;
        this.onChatChanged(chat);
      }
    });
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

  private onChatChanged(chat: Exclude<Chat, Chat.chatEmpty>) {
    this.mirrorChat(chat);
    this.rootScope.dispatchEvent('chat_update', chat.id);
    if(this.peersStorage.isPeerNeeded(chat.id.toPeerId(true))) {
      this.storage.set({
        [chat.id]: chat
      });
    }
  }

  /** `action`: creator can still send to a left channel, so this shows the server rights; see canSendToPeer for local rights */
  public hasRights(id: ChatId, action: ChatRights, rights?: ChatAdminRights | ChatBannedRights, isThread?: boolean) {
    const defaultBansLifted = rights === undefined && isSendRight(action) && this.isRestrictionLiftedByBoosts(id, action);
    return hasRights(this.getChat(id), action, rights, isThread, defaultBansLifted);
  }

  /** Whether boosts can lift the group's restriction of `action` (supergroup only, never past a ban); read from the full chat already fetched. */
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

  public isRestrictionLiftedByBoosts(id: ChatId, action?: ChatRights) {
    if(!this.canBoostsLiftRestriction(id, action)) {
      return false;
    }

    const channelFull = this.appProfileManager.getCachedFullChat(id) as ChatFull.channelFull | undefined;
    return hasEnoughBoosts(channelFull);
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
    }).then(this.onChatUpdated.bind(this, id)).catch((err: ApiError) => {
      ignoreChatNotModified(err);
      // * the server has them already, so no update brings them: left old here, putting the old ones back would be skipped above
      chat.default_banned_rights = banned_rights;
      this.onChatChanged(chat);
    });
  }

  public updateChannelPaidMessagesPrice(id: ChatId, stars: number, directMessagesEnabled?: boolean) {
    return this.apiManager.invokeApi('channels.updatePaidMessagesPrice', {
      broadcast_messages_allowed: directMessagesEnabled,
      channel: this.getChannelInput(id),
      send_paid_messages_stars: stars
    }).then(this.onChatUpdated.bind(this, id)).catch(ignoreChatNotModified);
  }

  public isChannel(id: ChatId) {
    const chat = this.chats[id];
    return !!(chat && (chat._ === 'channel' || chat._ === 'channelForbidden'));
  }

  public isCommunity(id: ChatId) {
    const chat = this.getChat(id);
    return chat?._ === 'community' || chat?._ === 'communityForbidden';
  }

  public isMegagroup(id: ChatId) {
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
      (chat as Chat.chat).pFlags.deactivated) {
      good = false;
    }

    return good;
  }

  public canManageDirectMessages(chatId: ChatId) {
    return canManageDirectMessages(chatId, (chatId) => this.getChat(chatId));
  }

  /** Nothing when the server does not say. */
  public getMessageAuthor(chatId: ChatId, mid: number) {
    const key = `${chatId}_${mid}`;
    let promise = this.messageAuthors.get(key);
    if(!promise) {
      promise = this.apiManager.invokeApi('channels.getMessageAuthor', {
        channel: this.getChannelInput(chatId),
        id: getServerMessageId(mid) ?? 0
      }).then((user) => {
        this.appUsersManager.saveApiUser(user);
        return user._ === 'user' ? user.id.toPeerId(false) : undefined;
      }, (): PeerId | undefined => undefined);
      this.messageAuthors.set(key, promise);
    }

    return promise;
  }

  public getStarsAmount(chatId: ChatId): number | undefined {
    const chat = this.getChat(chatId);
    // * a channel's direct messages have no admin rights of their own: they are the channel's
    if(chat?._ !== 'channel' || chat.admin_rights || this.canManageDirectMessages(chatId)) return;

    const stars = +(chat.send_paid_messages_stars ?? 0);
    if(!stars) return;

    // * the channel carries the public price; the full channel carries the price for this user and has
    // * none when an admin removed the fee for them — it outranks the channel, like userFull does a user.
    // * Its last answer is kept, so an exemption does not flicker away while the full channel reloads
    const chatFull = this.appProfileManager.getCachedFullChat(chatId);
    if(chatFull?._ === 'channelFull') {
      this.fullPaidMessagesStars.set(chatId, +(chatFull.send_paid_messages_stars ?? 0) || 0);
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
    if(fromMessage && fromMessage.msg_id !== undefined) {
      return {_: 'inputChannelFromMessage', peer: fromMessage.peer, msg_id: fromMessage.msg_id, channel_id: id};
    }

    if(!chat || !('access_hash' in chat) || !chat.access_hash) {
      return {
        _: 'inputChannelEmpty'
      };
    } else {
      return {
        _: 'inputChannel',
        channel_id: id,
        access_hash: chat.access_hash || '0'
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
      !chat.pFlags ||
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

    const arr = [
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

      this.applyParticipantUpdates(messagesInvitedUsers.updates, participantUpdates);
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

  public editChannelNews(id: ChatId, news: boolean) {
    return this.moves.run(id, () => this.editChannelNewsNow(id, news));
  }

  private async editChannelNewsNow(id: ChatId, news: boolean) {
    this.beginMove(id);
    if(news) this.movingToNews.set(id, false);
    try {
      await this.editChannelNewsMove(id, news);
    } catch(err) {
      const rewritten = this.movingToNews.get(id);
      this.movingToNews.delete(id);
      if(rewritten) this.rereadChannel(id);
      throw err;
    } finally {
      this.movingToNews.delete(id);
    }
  }

  private async editChannelNewsMove(id: ChatId, news: boolean) {
    const updates = await this.apiManager.invokeApi('channels.editChannelNews', {
      channel: this.getChannelInput(id),
      news
    });
    this.onChatUpdated(id, updates);
    const isMoved = () => {
      const chat = this.chats[id] as Chat.channel;
      return chat?._ === 'channel' && (news ? isChannelInNews(chat) : !chat.pFlags.left);
    };
    const confirmed = isMoved() || (await this.getChannels([id]).then(isMoved, () => false));
    this.setChannelInNews(id, news, confirmed ? undefined : news);
  }

  public addChannelToNews(id: ChatId) {
    return this.moves.run(id, () => this.addChannelToNewsNow(id));
  }

  private async addChannelToNewsNow(id: ChatId) {
    const result = await this.joinChannelNow(id, true);
    if(result) {
      return result;
    }

    if(!this.isNewsOnly(id)) {
      await this.editChannelNewsNow(id, true);
    }
  }

  public removeChannelFromNews(id: ChatId) {
    return this.moves.run(id, () => this.removeChannelFromNewsNow(id));
  }

  private async removeChannelFromNewsNow(id: ChatId) {
    if(!this.isNewsOnlyChat(await this.readBeforeLeave(id))) {
      return;
    }

    await this.leaveChannelNow(id).catch((err: ApiError) => {
      if(err?.type !== 'USER_NOT_PARTICIPANT' && err?.type !== 'CHANNEL_PRIVATE') throw err;
    });
    this.setChannelInNews(id, false);
    this.appWidgetsManager.deletePeerWidgetStorage(id.toPeerId(true));
  }

  private setChannelInNews(id: ChatId, inNews: boolean, left?: boolean) {
    const chat = this.chats[id];
    if(chat?._ !== 'channel') {
      return;
    }

    const peerId = id.toPeerId(true);
    const restoreDialog = () => {
      if(!inNews && this.isInChat(id) && !this.appMessagesManager.getDialogOnly(peerId)) {
        this.appMessagesManager.reloadConversation(peerId);
      }
    };

    if(!!chat.pFlags.in_news === inNews && (left === undefined || !!chat.pFlags.left === left)) {
      this.rememberMove(id);
      restoreDialog();
      return;
    }

    const wasInNews = isInNewsFeed(chat);
    const wasLeft = !!chat.pFlags.left;
    setBooleanFlag(chat.pFlags, 'in_news', inNews);
    if(left !== undefined) setBooleanFlag(chat.pFlags, 'left', left);
    this.onChatChanged(chat);
    this.rememberMove(id);
    if(wasLeft !== !!chat.pFlags.left) {
      this.rootScope.dispatchEvent('chat_participation', {chatId: id, left: !!chat.pFlags.left});
    }

    if(!wasInNews && isInNewsFeed(chat)) {
      this.rootScope.dispatchEvent('news_channel_added', id);
    }

    restoreDialog();
  }

  public isNewsOnly(id: ChatId) {
    return this.isNewsOnlyChat(this.getChat(id));
  }

  // Confirm a leave before deleting widget storage. An old response can arrive after a local join.
  private confirmNewsLeft(id: ChatId) {
    const confirm = () => {
      if(!isInNewsFeed(this.chats[id])) {
        this.appWidgetsManager.deletePeerWidgetStorage(id.toPeerId(true));
      }
    };
    this.getChannels([id]).then(confirm, (err: ApiError) => err?.type === 'CHANNEL_PRIVATE' && confirm());
  }

  public isJustSeen(id: ChatId) {
    const seen = this.firstSeen.get(id);
    this.firstSeen.delete(id);
    return seen !== undefined && Date.now() - seen < JUST_SEEN_TIME;
  }

  private beginMove(id: ChatId) {
    this.movedMembership.delete(id);
  }

  private rememberMove(id: ChatId) {
    const chat = this.chats[id];
    if(chat?._ !== 'channel') return;
    this.movedMembership.set(id, {
      left: !!chat.pFlags.left,
      inNews: !!chat.pFlags.in_news,
      until: Date.now() + MOVE_HOLD_TIME,
      at: this.timeManager.getServerTime()
    });
  }

  private confirmAfterHold(id: ChatId) {
    const moved = this.movedMembership.get(id);
    if(!moved || moved.confirming) return;
    moved.confirming = true;
    self.setTimeout(() => {
      if(this.movedMembership.get(id) === moved) this.movedMembership.delete(id);
      this.rereadChannel(id);
    }, Math.max(0, moved.until - Date.now()));
  }

  private rereadChannel(id: ChatId) {
    this.getChannels([id]).then(() => {
      this.apiUpdatesManager.processLocalUpdate({_: 'updateChannel', channel_id: id});
    }, noop);
  }

  private keepMovedMembership(chat: Chat) {
    const moved = chat._ === 'channel' && this.movedMembership.get(chat.id);
    if(!moved) return;
    if(Date.now() > moved.until) {
      this.movedMembership.delete(chat.id);
      return;
    }

    const flags = (chat as Chat.channel).pFlags;
    setBooleanFlag(flags, 'left', moved.left);
    setBooleanFlag(flags, 'in_news', moved.inNews);
  }

  private isNewsOnlyChat(chat?: Chat) {
    return chat?._ === 'channel' && !!chat.pFlags.broadcast && isChannelInNews(chat);
  }

  public leaveChannel(id: ChatId) {
    return this.moves.run(id, () => this.leaveChannelNow(id));
  }

  public leaveChannelFromChats(id: ChatId) {
    return this.moves.run(id, async() => {
      const chat = await this.readBeforeLeave(id);
      if(chat?._ === 'channel' && !chat.pFlags.left) {
        await this.leaveChannelNow(id);
      }
    });
  }

  // Check the server response itself before leaving. The cache may lag behind a move to News on another device.
  private async readBeforeLeave(id: ChatId) {
    this.beginMove(id);
    const chats = await this.getChannels([id]);
    return chats.find((chat) => chat.id === id);
  }

  private leaveChannelNow(id: ChatId) {
    this.beginMove(id);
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

  public joinChannel(id: ChatId, forNews?: boolean) {
    return this.moves.run(id, () => this.joinChannelNow(id, forNews));
  }

  private joinChannelNow(id: ChatId, forNews?: boolean) {
    this.beginMove(id);
    return this.apiManager.invokeApi('channels.joinChannel', {
      channel: this.getChannelInput(id),
      for_news: forNews || undefined
    }).then((result) => {
      const processed = this.processChatInviteJoinResult(result, id.toPeerId(true));
      // A guard-bot join has no updates until its WebView reaches a decision.
      if(processed._ === 'chatInviteJoinWebView') {
        return processed;
      }

      this.onChatUpdated(id, processed);
      const chat = this.chats[id] as Chat.channel;
      if(chat?._ === 'channel' && (forNews ? !!chat.pFlags.in_news : !chat.pFlags.left)) this.rememberMove(id);
    });
  }

  /**
   * A private invite can be the first sight of a channel, leaving `saveApiChat` no earlier membership to
   * compare.
   */
  public onChannelFirstJoined(id: ChatId) {
    if(isInNewsFeed(this.chats[id])) {
      this.rootScope.dispatchEvent('news_channel_added', id);
    }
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
    return this.apiManager.invokeApi('messages.deleteChat', {
      chat_id: id
    }).then(() => {
      // * the answer is a bare Bool: nothing in it says the chat is gone
      this.dialogsStorage.dropDialogOnDeletion(id.toPeerId(true));
    });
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
    }).catch((err: ApiError) => {
      // * already so, as tdesktop takes it: a save tried again after its next step failed, or a channel public by a
      // * collectible username only, which has nothing of its own to drop
      if(err.type !== 'USERNAME_NOT_MODIFIED') throw err;
      return true;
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
    const newParticipant: ChannelParticipant = makingAdmin ? {
      _: 'channelParticipantAdmin',
      date: timestamp,
      admin_rights: rights,
      promoted_by: this.appUsersManager.getSelf().id,
      user_id: userId,
      rank,
      pFlags: {can_edit: true}
    } : {
      _: 'channelParticipant',
      date: timestamp,
      user_id: userId,
      rank: rank || undefined
    };
    const update = this.generateUpdateChannelParticipant({
      chatId: id,
      newParticipant,
      prevParticipant: participant,
      wasChannel
    });
    if(this.isCommunity(id)) {
      this.appCommunitiesManager.handleAdminEdited({
        communityId: id,
        previousParticipant: participant,
        participant: newParticipant
      });
    }
    this.applyParticipantUpdates(updates, [update]);
    this.onChatUpdatedForce(id, updates);
    return returnParticipant ? newParticipant : id;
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

  /**
   * Hands the chat over to another member. Without the password nothing changes: the server only says what stands in
   * the way, `PASSWORD_HASH_INVALID` when nothing but the password does
   */
  public async editCreator(id: ChatId, userId: UserId, password: InputCheckPasswordSRP = {_: 'inputCheckPasswordEmpty'}) {
    const updates = await this.apiManager.invokeApi('messages.editChatCreator', {
      peer: this.appPeersManager.getInputPeerById(id.toPeerId(true)),
      user_id: this.appUsersManager.getUserInput(userId),
      password
    }, {floodMaxTimeout: 0});

    this.onChatUpdatedForce(id, updates);
    if(this.isChannel(id)) {
      this.refreshParticipant(id, userId.toPeerId(false));
      this.refreshParticipant(id, this.rootScope.myId);
    }
  }

  /**
   * The updates of a channel carry no participants, so the open lists of its admins are told what the server has now.
   * The previous one is named by id only: a member already, not one who has just come
   */
  private refreshParticipant(id: ChatId, peerId: PeerId) {
    this.appProfileManager.getChannelParticipant(id, peerId).then((newParticipant) => {
      this.apiUpdatesManager.processLocalUpdate(this.generateUpdateChannelParticipant({
        chatId: id,
        prevParticipant: peerId,
        newParticipant,
        wasChannel: true
      }));
    }, noop);
  }

  /** Who becomes the owner if this account, the owner now, leaves; nobody when the server names no one */
  public async getFutureCreatorAfterLeave(id: ChatId): Promise<UserId | undefined> {
    const user = await this.apiManager.invokeApi('messages.getFutureChatCreatorAfterLeave', {
      peer: this.appPeersManager.getInputPeerById(id.toPeerId(true))
    });

    this.appUsersManager.saveApiUser(user);
    return user._ === 'user' ? user.id : undefined;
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

  private applyParticipantUpdates(updates: Updates, participants: Update.updateChannelParticipant[]) {
    // The service message in this very response knows neither the new admin rights nor the ban.
    // Checking the sender instead would also drop changes made on another device.
    for(const update of getUpdatesList(updates)) {
      if(update._ !== 'updateNewChannelMessage' || update.message._ !== 'messageService') continue;
      const {action} = update.message;
      if(action._ !== 'messageActionChatAddUser' && action._ !== 'messageActionChatDeleteUser') continue;

      // editAdmin also invites a non-member. getParticipantOrMissing gave the editor a placeholder.
      if(action._ === 'messageActionChatAddUser' && participants[0]?.new_participant?._ === 'channelParticipantAdmin') {
        delete participants[0].prev_participant;
      }
      Object.assign(update, {participantsApplied: true});
    }

    participants.forEach((update) => this.apiUpdatesManager.processLocalUpdate(update));
  }

  private generateUpdateChannelParticipant({
    chatId: id,
    prevParticipant: prevParticipant,
    newParticipant,
    wasChannel
  }: {
    chatId: ChatId,
    prevParticipant?: PeerId | ChannelParticipant | ChatParticipant,
    newParticipant?: ChannelParticipant,
    wasChannel?: boolean
  }): Update.updateChannelParticipant {
    const timestamp = tsNow(true);
    const participant = prevParticipant || newParticipant;
    const peerId = participant ? getParticipantPeerId(participant) : 0;
    return {
      _: 'updateChannelParticipant',
      channel_id: id,
      date: timestamp,
      actor_id: 0,
      qts: 0,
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
    let newParticipant: ChannelParticipant | undefined;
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

    this.applyParticipantUpdates(updates, [update]);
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

    // of overlapping saves, an answer after a newer one was applied changes nothing, per field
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
      return messagesChats.chats;
    });
  }

  public toggleSomething(
    chatId: ChatId,
    what: 'toggleJoinToSend' | 'toggleJoinRequest' | 'toggleForum' |
      'togglePreHistoryHidden' | 'toggleAntiSpam' | 'toggleViewForumAsMessages' |
      'toggleParticipantsHidden' | 'toggleAutotranslation',
    enabled: boolean,
    forceInvalidation?: boolean,
    params?: Omit<ChannelsToggleForum, 'channel' | 'enabled'>
  ) {
    return this.migrateChat(chatId).then((channelId) => {
      return this.apiManager.invokeApi(`channels.${what}`, {
        channel: this.getChannelInput(channelId),
        enabled,
        ...params
      }).then((forceInvalidation ? this.onChatUpdatedForce : this.onChatUpdated).bind(this, channelId)).catch(ignoreChatNotModified);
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
    }).then(this.onChatUpdated.bind(this, id)).catch(ignoreChatNotModified);
  }

  public toggleJoinToSend(chatId: ChatId, enabled: boolean) {
    return this.toggleSomething(chatId, 'toggleJoinToSend', enabled);
  }

  /**
   * `guardBotId` hands join requests to a guard bot (`user.pFlags.bot_guard`), which greets new
   * members in its own mini app; `clearGuardBot` gives them back to the admins.
   * `applyToInvites` brings the links already given out to the new value.
   */
  public toggleJoinRequest(chatId: ChatId, enabled: boolean, options?: {
    guardBotId?: BotId,
    clearGuardBot?: boolean,
    applyToInvites?: boolean
  }) {
    const {guardBotId, clearGuardBot, applyToInvites} = options || {};
    const guardBot: InputUser | undefined = clearGuardBot ?
      {_: 'inputUserEmpty'} :
      (guardBotId ? this.appUsersManager.getUserInput(guardBotId) : undefined);

    return this.migrateChat(chatId).then((channelId) => {
      const saveGuardBot = () => {
        if(guardBot) {
          this.appProfileManager.modifyCachedFullChat<ChatFull.channelFull>(channelId, (channelFull) => {
            const newGuardBotId = clearGuardBot ? undefined : guardBotId;
            if(String(channelFull.guard_bot_id || '') === String(newGuardBotId || '')) {
              return false;
            }

            channelFull.guard_bot_id = newGuardBotId;
          });
        }
      };

      return this.apiManager.invokeApi('channels.toggleJoinRequest', {
        channel: this.getChannelInput(channelId),
        enabled,
        apply_to_invites: applyToInvites,
        guard_bot: guardBot
      }).then((updates) => {
        saveGuardBot();
        return this.onChatUpdated(channelId, updates);
      }, (err: ApiError) => {
        ignoreChatNotModified(err);
        saveGuardBot();
      });
    });
  }

  /** `layout`: a list unless said */
  public toggleForum(chatId: ChatId, enabled: boolean, layout: ForumLayout = 'list') {
    return this.toggleSomething(chatId, 'toggleForum', enabled, false, {
      tabs: enabled && layout !== 'list',
      sidebar: enabled && layout === 'sidebar'
    });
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

  /** To unlink, the other side is 0: an admin of the chat it is asked from may have no rights in the other one */
  public async setDiscussionGroup(id: ChatId, groupId: ChatId) {
    if(this.getChat(groupId) && !this.isChannel(groupId)) {
      groupId = await this.migrateChat(groupId);
    }

    if(id && groupId) {
      const channelFull = await this.appProfileManager.getChannelFull(groupId);
      if(channelFull.pFlags.hidden_prehistory) {
        await this.togglePreHistoryHidden(groupId, false);
      }
    }

    return this.apiManager.invokeApi('channels.setDiscussionGroup', {
      broadcast: this.getChannelInput(id),
      group: this.getChannelInput(groupId)
    }).catch((err: ApiError) => {
      // already so on the server, by another device
      if(err.type !== 'LINK_NOT_MODIFIED') throw err;
    }).then(() => {
      const wasLinkedId = (this.appProfileManager.getCachedFullChat(id || groupId) as ChatFull.channelFull | undefined)?.linked_chat_id;
      const links = id && groupId ? [[id, groupId], [groupId, id]] : [[id || groupId], [wasLinkedId]];
      links.forEach(([chatId, linkedId]) => {
        if(chatId) this.appProfileManager.modifyCachedFullChat<ChatFull.channelFull>(chatId, (chatFull) => {
          chatFull.linked_chat_id = linkedId;
        });
      });
    });
  }

  public async toggleSlowMode(id: ChatId, seconds: number) {
    id = await this.migrateChat(id);
    return this.apiManager.invokeApi('channels.toggleSlowMode', {
      channel: this.getChannelInput(id),
      seconds
    }).then(this.onChatUpdated.bind(this, id)).catch(ignoreChatNotModified).then(() => {
      this.appProfileManager.modifyCachedFullChat<ChatFull.channelFull>(id, (chatFull) => {
        chatFull.slowmode_seconds = seconds || undefined;
      });
    });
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

  /** The pending counter is the server's (`updatePendingJoinRequests`, else the queue read anew), never put at zero. */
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
    const key = chatId ?? '';
    const result = this.recommendations[key];
    if(result) {
      return result;
    }

    const promise = this.recommendations[key] = forgetFailedRequest(this.apiManager.invokeApiSingleProcess({
      method: 'channels.getChannelRecommendations',
      params: {
        channel: chatId ? this.getChannelInput(chatId) : undefined
      },
      processResult: (messagesChats) => {
        this.saveApiChats(messagesChats.chats);

        if(this.recommendations[key] === promise) {
          this.recommendations[key] = messagesChats;
        }

        return messagesChats;
      }
    }), () => this.recommendations[key], () => delete this.recommendations[key]);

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

    return result;
  }

  public setBoostsToUnblockRestrictions(id: ChatId, boosts?: number) {
    return this.apiManager.invokeApi('channels.setBoostsToUnblockRestrictions', {
      channel: this.getChannelInput(id),
      boosts: boosts ?? 0
    }).then(this.onChatUpdatedForce.bind(this, id)).catch(ignoreChatNotModified).then(() => {
      this.appProfileManager.modifyCachedFullChat<ChatFull.channelFull>(id, (chatFull) => {
        chatFull.boosts_unrestrict = boosts || undefined;
      });
    });
  }

  private onUpdateChannelParticipant = (update: Update.updateChannelParticipant) => {
    this.appProfileManager.invalidateChannelParticipants(update.channel_id);
    this.rootScope.dispatchEvent('chat_participant', update);
  };

  /**
   * What somebody else does with the members of a supergroup comes to a person as a service message only
   * (`updateChannelParticipant` is for bots): the members kept here follow it, as in tdesktop's applyServiceChanges
   */
  public applyMembersMessage({peerId, fromId, action}: Message.messageService) {
    if(!peerId || !peerId.isAnyChat() || !this.isMegagroup(peerId.toChatId())) {
      return;
    }

    const chatId = peerId.toChatId();
    let joined: UserId[] = [], left: UserId | undefined;
    switch(action._) {
      case 'messageActionChatAddUser':
      case 'messageActionChatAddUsers':
      case 'messageActionChatJoined':
      case 'messageActionChatJoinedYou':
        joined = action.users ?? [];
        break;
      case 'messageActionChatJoinedByLink':
      case 'messageActionChatJoinedByRequest':
      case 'messageActionChatJoinedViaCommunity':
        if(fromId?.isUser()) joined = [fromId.toUserId()];
        break;
      case 'messageActionChatDeleteUser':
      case 'messageActionChatLeave':
        left = action.user_id;
        break;
    }

    if(!joined.length && !left) {
      return;
    }

    // * in a big group somebody comes and goes all the time: its full info is not asked for at every one of them
    const count = (this.appProfileManager.getCachedFullChat(chatId) as ChatFull.channelFull | undefined)?.participants_count;
    if(count !== undefined && count <= SMALL_MEGAGROUP_SIZE) {
      this.appProfileManager.invalidateChannelParticipants(chatId);
    } else {
      this.appProfileManager.clearChannelParticipantsCache(chatId);
    }

    const date = tsNow(true);
    for(const userId of joined) {
      this.rootScope.dispatchEvent('chat_participant', this.generateUpdateChannelParticipant({
        chatId,
        newParticipant: {_: 'channelParticipant', user_id: userId, date}
      }));
    }

    if(left) {
      this.rootScope.dispatchEvent('chat_participant', this.generateUpdateChannelParticipant({
        chatId,
        newParticipant: {_: 'channelParticipantLeft', peer: this.appPeersManager.getOutputPeer(left.toPeerId(false))}
      }));
    }
  }

  private onUpdateChatDefaultBannedRights = (update: Update.updateChatDefaultBannedRights) => {
    const chatId = this.appPeersManager.getPeerId(update.peer).toChatId();
    const chat = this.chats[chatId] as Chat.chat;
    if(chat) {
      chat.default_banned_rights = update.default_banned_rights;
      this.onChatChanged(chat);
    }
  };
}
