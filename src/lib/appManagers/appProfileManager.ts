/*
 * Originally from:
 * https://github.com/zhukov/webogram
 * Copyright (C) 2014 Igor Zhukov <igor.beatle@gmail.com>
 * https://github.com/zhukov/webogram/blob/master/LICENSE
 */

import {canSendGiftToPeer} from '@appManagers/utils/messages/getGiftMessageSendAction';
import type {MyTopPeer} from '@appManagers/appUsersManager';
import tsNow from '@helpers/tsNow';
import deepEqual from '@helpers/object/deepEqual';
import setBooleanFlag from '@helpers/object/setBooleanFlag';
import {ChannelParticipantsFilter, ChannelsChannelParticipants, ChannelParticipant, Chat, ChatFull, ChatParticipants, ChatPhoto, ExportedChatInvite, InputChannel, InputFile, InputPhoto, SendMessageAction, Update, UserFull, Photo, PhotoSize, Updates, ChatParticipant, PeerSettings, SendAsPeer, InputGroupCall, Birthday, TextWithEntities, UsersUserFull, MessagesChatFull, ProfileTab, Document, InputCollectible, ReportReason, WallPaper, ShareTheme, ShareThemeBackdropOption, ShareThemeBackdrops, UserProfilePhoto, BotProfileWidget} from '@layer';
import SearchIndex from '@lib/searchIndex';
import {AppManager} from '@appManagers/manager';
import getServerMessageId from '@appManagers/utils/messageId/getServerMessageId';
import ignoreChatNotModified from '@appManagers/utils/chats/ignoreChatNotModified';
import getPhotoInput from '@appManagers/utils/photos/getPhotoInput';
import {applyChatParticipantRank} from '@appManagers/utils/chats/memberTag';
import getParticipantPeerId from '@appManagers/utils/chats/getParticipantPeerId';
import findPermanentInvite from '@appManagers/utils/chats/findPermanentInvite';
import filterParticipantsByQuery from '@appManagers/utils/chats/filterParticipantsByQuery';
import ctx from '@environment/ctx';
import {ReferenceContext} from '@lib/storages/references';
import assumeType from '@helpers/assumeType';
import makeError from '@helpers/makeError';
import callbackify from '@helpers/callbackify';
import noop from '@helpers/noop';
import createSerializedQueue, {SerializedQueue} from '@helpers/createSerializedQueue';
import getPeerActiveUsernames from '@appManagers/utils/peers/getPeerActiveUsernames';
import isSuspiciousPeer, {endSuspiciousPeerSettings} from '@appManagers/utils/peers/isSuspiciousPeer';
import getParticipantsCount from '@appManagers/utils/chats/getParticipantsCount';
import callbackifyAll from '@helpers/callbackifyAll';
import indexOfAndSplice from '@helpers/array/indexOfAndSplice';
import {CHANNEL_CUTOFF_RETRY_LIMIT, FOLDER_ID_ALL, PEER_FULL_TTL} from '@appManagers/constants';
import {isParticipantAdmin} from '@lib/appManagers/utils/chats/isParticipantAdmin';
import type {State} from '@config/state';
import safeReplaceObject from '@helpers/object/safeReplaceObject';
import MTProtoMessagePort from '@lib/mainWorker/mainMessagePort';

export type UserTyping = Partial<{userId: UserId, action: SendMessageAction, timeout: number}>;
export type AppChatFull = ChatFull.chatFull | ChatFull.channelFull;

type GetChannelParticipantsOptions = {
  id: ChatId,
  filter?: ChannelParticipantsFilter,
  limit?: number,
  offset?: number,
  forMessagesSearch?: boolean
};

const defaultGetChannelParticipantsOptions: Required<Pick<GetChannelParticipantsOptions, 'filter' | 'limit' | 'offset'>> = {
  filter: {_: 'channelParticipantsRecent'},
  limit: 200,
  offset: 0
};

type ShareThemeSaves = {confirmed: ShareTheme | undefined, confirmedId: number, latest: number, pending: number, rolledBack: boolean};

export class AppProfileManager extends AppManager {
  private usersFull: {[id: UserId]: UserFull.userFull} = {};
  private usersBlocked: Map<UserId, boolean> = new Map();
  private chatsFull: {[id: ChatId]: ChatFull} = {};
  private fullExpiration: {[peerId: PeerId]: number} = {};
  private userChangeClock = 0;
  private userChangedAt: Map<UserId, number> = new Map();
  private botCommandsByPeer: State['botCommands'] = {};
  private typingsInPeer: {[key: string]: UserTyping[]};
  private peerSettings: {[peerId: PeerId]: PeerSettings} = {};
  private peerSettingsLoading: Map<PeerId, boolean> = new Map();
  private chatWallPaperRevisions: {[peerId: PeerId]: number} = {};
  private shareThemeSaves: Map<PeerId, ShareThemeSaves> = new Map();
  // * and the saves themselves, one after another by peer: an older one the network retried must not land after a newer
  private shareThemeWrites: Map<PeerId, SerializedQueue> = new Map();

  protected after() {
    this.apiUpdatesManager.addMultipleEventsListeners({
      updateChatParticipants: this.onUpdateChatParticipants,

      updateChatParticipantAdd: this.onUpdateChatParticipantAdd,

      updateChatParticipantDelete: this.onUpdateChatParticipantDelete,

      updateChatParticipantAdmin: this.onUpdateChatParticipantAdmin,

      updateChatParticipantRank: this.onUpdateChatParticipantRank,

      updateUserTyping: this.onUpdateUserTyping,
      updateChatUserTyping: this.onUpdateUserTyping,
      updateChannelUserTyping: this.onUpdateUserTyping,

      updatePeerBlocked: this.onUpdatePeerBlocked,

      updatePeerSettings: this.onUpdatePeerSettings,

      updatePeerHistoryTTL: this.onUpdatePeerHistoryTTL,

      updatePeerWallpaper: this.onUpdatePeerWallpaper,

      updateBotCommands: this.onUpdateBotCommands,

      updateBotProfileWidget: this.onUpdateBotProfileWidget,

      updateBotProfileWidgetData: this.onUpdateBotProfileWidgetData,

      updateUser: this.onUpdateUser,

      updateBotMenuButton: this.onUpdateBotMenuButton
    });

    this.rootScope.addEventListener('user_update', (userId) => this.markUserChanged(userId));
    this.rootScope.addEventListener('user_full_update', (userId) => this.markUserChanged(userId));

    this.rootScope.addEventListener('chat_update', (chatId) => {
      const fullChat = this.chatsFull[chatId];
      const chat = this.appChatsManager.getChat(chatId);
      if(
        !fullChat ||
        !chat ||
        fullChat._ === 'communityFull' ||
        chat._ === 'community' ||
        chat._ === 'communityForbidden'
      ) {
        return;
      }

      let updated = false;
      if(!!fullChat.call !== !!(chat as Chat.chat).pFlags?.call_active) {
        updated = true;
      }

      const {photo} = chat as Chat.chat;
      if(photo) {
        const hasChatPhoto = photo._ !== 'chatPhotoEmpty';
        const hasFullChatPhoto = !!(fullChat.chat_photo && fullChat.chat_photo._ !== 'photoEmpty');
        if(
          hasChatPhoto !== hasFullChatPhoto || (
            hasChatPhoto &&
            photo.photo_id !== fullChat.chat_photo?.id
          )
        ) {
          updated = true;
        }
      }

      if(updated) {
        this.refreshFullPeer(chatId.toPeerId(true));
      }
    });

    this.rootScope.addEventListener('channel_update', (chatId) => {
      this.refreshFullPeer(chatId.toPeerId(true));
    });

    this.rootScope.addEventListener('chat_full_update', (chatId) => {
      this.rootScope.dispatchEvent('peer_full_update', chatId.toPeerId(true));
    });

    this.rootScope.addEventListener('user_full_update', (userId) => {
      this.rootScope.dispatchEvent('peer_full_update', userId.toPeerId(false));
    });

    this.rootScope.addEventListener('invalidate_participants', (chatId) => {
      this.invalidateChannelParticipants(chatId);
    });

    this.rootScope.addEventListener('peer_pinned_messages', ({peerId}) => {
      this.refreshFullPeerIfNeeded(peerId);
    });

    this.typingsInPeer = {};

    return this.appStateManager.getState().then((state) => {
      this.botCommandsByPeer = state.botCommands;
    });
  }

  /**
   * `settingsAskedAt`: the notification settings clock's tick the full peer was asked for at, so that the settings it
   * holds do not overwrite what changed since (a mute, a Reset All)
   */
  private saveFullPeer<T extends UserFull.userFull | ChatFull>(peerId: PeerId, fullPeer: T, settingsAskedAt?: number): T {
    this.replaceCachedBotCommands(peerId, fullPeer);

    const isUser = peerId.isUser();

    if(isUser) {
      const userFull = fullPeer as UserFull.userFull;
      if(userFull.profile_photo) {
        userFull.profile_photo = this.appPhotosManager.savePhoto(userFull.profile_photo, {type: 'profilePhoto', peerId});
      }
      // The public (fallback) and personal photos are cached too: the avatar viewer looks photos up by id
      if(userFull.fallback_photo) {
        userFull.fallback_photo = this.appPhotosManager.savePhoto(userFull.fallback_photo, {type: 'profilePhoto', peerId});
      }
      if(userFull.personal_photo) {
        userFull.personal_photo = this.appPhotosManager.savePhoto(userFull.personal_photo, {type: 'profilePhoto', peerId});
      }
      if(userFull.wallpaper) {
        userFull.wallpaper = this.appThemesManager.saveWallPaper(userFull.wallpaper);
      }
      if(userFull.theme) {
        userFull.theme = this.appThemesManager.saveChatTheme(userFull.theme);
      }

      const referenceContext: ReferenceContext = {type: 'userFull', userId: peerId.toUserId()};

      const botInfo = userFull.bot_info;
      if(botInfo) {
        if(botInfo.description_document) {
          botInfo.description_document = this.appDocsManager.saveDoc(botInfo.description_document, referenceContext);
        }
        if(botInfo.description_photo) {
          botInfo.description_photo = this.appPhotosManager.savePhoto(botInfo.description_photo, referenceContext);
        }
      }

      if(userFull.business_intro) {
        userFull.business_intro = this.appBusinessManager.saveBusinessIntro(peerId.toUserId(), userFull.business_intro);
      }

      if(userFull.personal_channel_message) {
        userFull.personal_channel_message = this.appMessagesIdsManager.generateMessageId(
          userFull.personal_channel_message,
          userFull.personal_channel_id
        );
      }

      if(userFull.saved_music) {
        userFull.saved_music = this.appDocsManager.saveDoc(userFull.saved_music, referenceContext);
      }

      this.appSavedMusicManager.applyTopSavedMusic(
        peerId.toUserId(),
        userFull.saved_music as Document.document
      );
    } else {
      const fullChat = fullPeer as ChatFull;
      if(fullChat._ === 'communityFull') {
        this.appCommunitiesManager.prepareFullCommunity(fullChat);
      }
      if(fullChat.chat_photo?.id) {
        fullChat.chat_photo = this.appPhotosManager.savePhoto(fullChat.chat_photo, {type: 'profilePhoto', peerId});
      }

      if(fullChat._ === 'channelFull' && fullChat.wallpaper) {
        fullChat.wallpaper = this.appThemesManager.saveWallPaper(fullChat.wallpaper);
      }

      if('call' in fullChat && fullChat.call) {
        this.appGroupCallsManager.saveGroupCall(fullChat.call as InputGroupCall.inputGroupCall, peerId);
      }
    }

    const shareTheme = (fullPeer as UserFull.userFull | ChatFull.channelFull).share_theme;
    if(shareTheme?._ === 'shareThemeGift' && shareTheme.stargift._ === 'starGiftUnique') {
      this.appGiftsManager.wrapGift(shareTheme.stargift);
    }

    if('pinned_msg_id' in fullPeer && fullPeer.pinned_msg_id) {
      fullPeer.pinned_msg_id = this.appMessagesIdsManager.generateMessageId(
        fullPeer.pinned_msg_id,
        fullPeer._ === 'channelFull' ? peerId.toChatId() : undefined
      );
      if(
        fullPeer._ === 'channelFull' &&
        this.appMessagesManager.isMessageIdUnavailableByChannelCutoff(peerId, fullPeer.pinned_msg_id)
      ) {
        delete fullPeer.pinned_msg_id;
      } else {
        this.appMessagesManager.showChangedPinnedMessage(peerId, fullPeer.pinned_msg_id);
      }
    }

    if('notify_settings' in fullPeer && fullPeer.notify_settings) {
      this.appNotificationsManager.savePeerSettings({
        peerId,
        settings: fullPeer.notify_settings,
        askedAt: settingsAskedAt
      });
    }

    this.fullExpiration[peerId] = Date.now() + PEER_FULL_TTL;

    if(isUser) {
      const userId = peerId.toUserId();
      this.usersFull[userId] = fullPeer as UserFull.userFull;
      this.appWalletManager.saveWalletAddress(userId, (fullPeer as UserFull.userFull).wallet_card?.address);
      this.rootScope.dispatchEvent('user_full_update', userId);
    } else {
      const chatId = peerId.toChatId();
      let fullChat = fullPeer as ChatFull;
      const oldFullChat = this.chatsFull[chatId];
      if(fullChat._ === 'communityFull' && oldFullChat?._ === 'communityFull') {
        safeReplaceObject(oldFullChat, fullChat);
        fullChat = oldFullChat;
        fullPeer = fullChat as T;
      } else {
        this.chatsFull[chatId] = fullChat;
      }

      if(fullChat._ === 'communityFull') {
        this.appCommunitiesManager.handleFullCommunityUpdate(fullChat);
        this.mirrorCommunityFull(chatId);
      }
      this.rootScope.dispatchEvent('chat_full_update', chatId);
    }

    return fullPeer;
  }

  private saveFullPeerResult(peerId: PeerId, result: UsersUserFull, settingsAskedAt: number): UserFull.userFull;
  private saveFullPeerResult(peerId: PeerId, result: MessagesChatFull, settingsAskedAt: number): ChatFull;
  private saveFullPeerResult(peerId: PeerId, result: UsersUserFull | MessagesChatFull, settingsAskedAt: number): UserFull.userFull | ChatFull {
    this.appPeersManager.saveApiPeers(result);
    const fullPeer = 'full_user' in result && result.full_user ? result.full_user : (result as MessagesChatFull).full_chat;
    return this.saveFullPeer(peerId, fullPeer, settingsAskedAt);
  }

  public getProfile(id: UserId, override?: boolean) {
    const peerId = id.toPeerId(false);
    if(this.usersFull[id] && !override && Date.now() < this.fullExpiration[peerId]) {
      return this.usersFull[id];
    }

    const settingsAskedAt = this.appNotificationsManager.getSettingsClock();
    const changeAskedAt = this.userChangeClock;
    return this.apiManager.invokeApiSingleProcess({
      method: 'users.getFullUser',
      params: {
        id: this.appUsersManager.getUserInput(id)
      },
      options: {overwrite: override},
      processResult: (usersUserFull): MaybePromise<UserFull> => {
        // * asked before a change of the user made here was done, it would put back what the change replaced (a deleted
        // * photo, the old name): asked for again instead, its callers get that answer
        if((this.userChangedAt.get(id) ?? 0) > changeAskedAt) {
          return this.getProfile(id, true);
        }

        return this.saveFullPeerResult(peerId, usersUserFull, settingsAskedAt) as UserFull;
      }
    });
  }

  public async hasBussinesIntro(id: UserId, override?: true) {
    const profile = await this.getProfile(id, override);

    const intro = profile?.business_intro;

    return intro && (intro.title || intro.description || intro.sticker);
  }

  public getProfileByPeerId(peerId: PeerId, override?: boolean) {
    if(this.appPeersManager.isAnyChat(peerId)) return this.getChatFull(peerId.toChatId(), override);
    else return this.getProfile(peerId.toUserId(), override);
  }

  public setMainProfileTab(peerId: PeerId, tab: ProfileTab) {
    if(peerId.isUser() && peerId !== this.rootScope.myId) {
      return Promise.resolve(false);
    }

    const promise = peerId.isUser() ?
      this.apiManager.invokeApi('account.setMainProfileTab', {tab}) :
      this.apiManager.invokeApi('channels.setMainProfileTab', {
        channel: this.appChatsManager.getChannelInput(peerId.toChatId()),
        tab
      });

    return promise.then((result) => {
      if(result) {
        this.modifyCachedFullPeer(peerId, (fullPeer) => {
          (fullPeer as UserFull.userFull | ChatFull.channelFull).main_tab = tab;
        });
      }

      return result;
    });
  }

  public getShareThemeBackdrops(overwrite?: boolean): Promise<ShareThemeBackdropOption[]> {
    return this.apiManager.invokeApiHashable({
      method: 'messages.getShareThemeBackdrops',
      processResult: (result) => (result as ShareThemeBackdrops.shareThemeBackdrops).backdrops,
      overwrite
    });
  }

  /** The theme of the full peer in the cache, if the full peer is there: `undefined` without it, the default one has no field. */
  public getCachedShareTheme(peerId: PeerId): ShareTheme | undefined {
    const fullPeer = this.getCachedProfileByPeerId(peerId) as UserFull.userFull | ChatFull.channelFull;
    if(!fullPeer) {
      return;
    }

    return fullPeer.share_theme || {_: 'shareThemeDefault'};
  }

  /**
   * Saves the share theme of the own profile or of a public channel. The cached full peer takes the theme at once
   * (`peer_full_update`); if the request fails while it is still the latest choice, the full peer gets back the theme
   * the server last took.
   * @param shown what the full peer holds in place of `theme`, when `theme` is an input constructor
   * (`inputShareThemeGift` is sent, `shareThemeGift` is shown).
   */
  public async setShareTheme(peerId: PeerId, theme: ShareTheme, shown?: ShareTheme) {
    const local = shown || (theme._ !== 'inputShareThemeGift' ? theme : undefined);
    let save: ShareThemeSaves | undefined;
    let id = 0;
    if(local && this.getCachedProfileByPeerId(peerId)) {
      let existingSave = this.shareThemeSaves.get(peerId);
      this.modifyCachedFullPeer(peerId, (fullPeer) => {
        const target = fullPeer as UserFull.userFull | ChatFull.channelFull;
        if(!existingSave) this.shareThemeSaves.set(peerId, existingSave = {confirmed: target.share_theme, confirmedId: 0, latest: 0, pending: 0, rolledBack: false});
        target.share_theme = local;
      });
      save = existingSave;
      if(save) {
        id = ++save.latest;
        ++save.pending;
        save.rolledBack = false;
      }
    }

    let writes = this.shareThemeWrites.get(peerId);
    if(!writes) this.shareThemeWrites.set(peerId, writes = createSerializedQueue());
    try {
      const result = await writes.enqueue(() => this.apiManager.invokeApi('messages.setShareTheme', {
        peer: peerId === this.rootScope.myId ? this.appPeersManager.getInputPeerSelf() : this.appPeersManager.getInputPeerById(peerId),
        theme
      }));
      // * an answer to an older choice coming after a newer one's does not take its place
      if(save && id > save.confirmedId) {
        // * the latest choice failed and went back to what the server had then: it has this one since
        if(save.rolledBack) this.replaceCachedShareTheme(peerId, save.confirmed, local);
        save.confirmed = local;
        save.confirmedId = id;
      }

      return result;
    } catch(err) {
      if(save && id === save.latest) {
        this.replaceCachedShareTheme(peerId, local, save.confirmed);
        save.rolledBack = true;
      }

      throw err;
    } finally {
      if(save && !--save.pending && this.shareThemeSaves.get(peerId) === save) {
        this.shareThemeSaves.delete(peerId);
      }
    }
  }

  /** The full peer's share theme becomes `to` if it still is `from`: something else may have written it meanwhile, which is not ours to undo */
  private replaceCachedShareTheme(peerId: PeerId, from: ShareTheme | undefined, to: ShareTheme | undefined) {
    this.modifyCachedFullPeer(peerId, (fullPeer) => {
      const target = fullPeer as UserFull.userFull | ChatFull.channelFull;
      if(target.share_theme !== from) {
        return false;
      }

      if(to) target.share_theme = to;
      else delete target.share_theme;
    });
  }

  public getCachedFullChat(chatId: ChatId): ChatFull {
    return this.chatsFull[chatId];
  }

  public getCachedFullChats() {
    return this.chatsFull;
  }

  private mirrorCommunityFull(communityId: ChatId) {
    const fullChat = this.chatsFull[communityId];
    MTProtoMessagePort.getInstance<false>().invokeVoid('mirror', {
      name: 'communityFull',
      key: '' + communityId,
      value: fullChat?._ === 'communityFull' ? structuredClone(fullChat) : undefined,
      accountNumber: this.getAccountNumber()
    });
  }

  public getCommunityFullMirror(): {[communityId: ChatId]: ChatFull.communityFull} {
    const communitiesFull: {[communityId: ChatId]: ChatFull.communityFull} = {};
    for(const chatId in this.chatsFull) {
      const fullChat = this.chatsFull[chatId];
      if(fullChat._ === 'communityFull') {
        communitiesFull[chatId.toChatId()] = fullChat;
      }
    }

    return structuredClone(communitiesFull);
  }

  public expireCachedFullChat(chatId: ChatId) {
    this.fullExpiration[chatId.toPeerId(true)] = 0;
  }

  public deleteCachedFullChat(chatId: ChatId, dispatchUpdate = false) {
    chatId = chatId.toChatId();
    const fullChat = this.chatsFull[chatId];
    if(!fullChat) {
      return;
    }

    delete this.chatsFull[chatId];
    delete this.fullExpiration[chatId.toPeerId(true)];
    if(fullChat._ === 'communityFull') {
      this.mirrorCommunityFull(chatId);
    }
    if(dispatchUpdate) {
      this.rootScope.dispatchEvent('chat_full_update', chatId);
    }
  }

  public clearCachedCommunityFulls() {
    for(const chatId in this.chatsFull) {
      if(this.chatsFull[chatId]._ === 'communityFull') {
        this.deleteCachedFullChat(chatId.toChatId());
      }
    }
  }

  public getCachedFullUser(userId: UserId) {
    return this.usersFull[userId];
  }

  /** Waits for nothing, unlike `isUserBlocked`: an unknown one reads as not blocked, as in tdesktop, and the profile loads in the background */
  public isUserKnownBlocked(userId: UserId) {
    const blocked = this.getKnownBlocked(userId);
    if(blocked === undefined) {
      Promise.resolve().then(() => this.getProfile(userId)).catch(noop);
    }

    return !!blocked;
  }

  private getKnownBlocked(userId: UserId) {
    const userFull = this.usersFull[userId];
    return userFull ? !!userFull.pFlags.blocked : this.usersBlocked.get(userId);
  }

  /** A page of the blocked list (`contacts.getBlocked`): a block update or the full profile may have its own, newer word */
  public saveBlockedPeers(peerIds: PeerId[]) {
    for(const peerId of peerIds) {
      const userId = peerId.isUser() && peerId.toUserId();
      if(userId && !this.usersFull[userId] && !this.usersBlocked.has(userId)) {
        this.usersBlocked.set(userId, true);
      }
    }
  }

  public getCachedProfileByPeerId(peerId: PeerId) {
    return peerId.isUser() ? this.getCachedFullUser(peerId.toUserId()) : this.getCachedFullChat(peerId.toChatId());
  }

  public clearBotCommands() {
    this.botCommandsByPeer = {};
    this.appStateManager.pushToState('botCommands', this.botCommandsByPeer);
  }

  public getCachedBotCommands(peerId: PeerId) {
    return this.botCommandsByPeer[peerId];
  }

  public modifyCachedFullChat<T extends ChatFull = ChatFull>(chatId: ChatId, modify: (fullChat: T) => boolean | void) {
    this.modifyCachedFullPeer(chatId.toPeerId(true), modify as any);
  }

  public modifyCachedFullUser(userId: UserId, modify: (fullUser: UserFull) => boolean | void) {
    this.modifyCachedFullPeer(userId.toPeerId(false), modify as any);
  }

  public modifyCachedFullPeer(peerId: PeerId, modify: (fullPeer: UserFull | ChatFull) => boolean | void) {
    const fullPeer = this.getCachedProfileByPeerId(peerId);
    if(!fullPeer) {
      if(peerId.isUser()) this.markUserChanged(peerId.toUserId());
    } else {
      if(modify(fullPeer) === false) {
        return;
      }

      if(peerId.isUser()) {
        this.rootScope.dispatchEvent('user_full_update', peerId.toUserId());
      } else {
        const chatId = peerId.toChatId();
        if(fullPeer._ === 'communityFull') {
          this.mirrorCommunityFull(chatId);
        }
        this.rootScope.dispatchEvent('chat_full_update', chatId);
      }
    }
  }

  private applyBotCommands(
    peerId: PeerId,
    fullPeer: UserFull | ChatFull,
    botId: Update.updateBotCommands['bot_id'],
    commands: Update.updateBotCommands['commands']
  ) {
    const apply = (botInfo: UserFull.userFull['bot_info'], fallbackBotId?: UserId) => {
      if(!botInfo) {
        return false;
      }

      const infoBotId = botInfo.user_id ?? fallbackBotId;
      if(infoBotId === undefined || String(infoBotId) !== String(botId)) {
        return false;
      }

      botInfo.commands = commands;
      return true;
    };

    if(fullPeer._ === 'userFull') {
      return apply(fullPeer.bot_info, peerId.toUserId());
    }

    return 'bot_info' in fullPeer && !!fullPeer.bot_info?.some((botInfo) => apply(botInfo));
  }

  /**
   * The kept commands only stand in until the full peer comes: a command sent before that must be known as ephemeral.
   * The server's answer replaces them, as an update missed while offline is never sent again
   */
  private replaceCachedBotCommands(peerId: PeerId, fullPeer: UserFull | ChatFull) {
    const keptCommands = this.botCommandsByPeer[peerId];
    if(!keptCommands) {
      return;
    }

    const botInfos = fullPeer._ === 'userFull' ?
      [fullPeer.bot_info] :
      ('bot_info' in fullPeer && fullPeer.bot_info) || [];
    const commandsByBot: State['botCommands'][PeerId] = {};
    for(const botInfo of botInfos) {
      const botId = botInfo?.user_id ?? (peerId.isUser() ? peerId.toUserId() : undefined);
      if(botId !== undefined && botInfo?.commands) {
        commandsByBot[String(botId)] = botInfo.commands;
      }
    }

    // the state keeps the commands of all chats in one value, sent to every tab and written whole
    if(deepEqual(keptCommands, commandsByBot)) {
      return;
    }

    if(Object.keys(commandsByBot).length) this.botCommandsByPeer[peerId] = commandsByBot;
    else delete this.botCommandsByPeer[peerId];
    this.appStateManager.pushToState('botCommands', this.botCommandsByPeer);
  }

  public isUserBlocked(userId: UserId) {
    return callbackify(this.getProfile(userId), (userFull) => {
      return !!userFull.pFlags.blocked;
    });
  }

  /** Without waiting: while an expired profile is asked anew, what is known meanwhile is read - nothing only when nothing is known */
  public isCachedUserBlocked(userId: UserId) {
    const result = this.isUserBlocked(userId);
    return result instanceof Promise ? this.getKnownBlocked(userId) : result;
  }

  public async getFullPhoto(peerId: PeerId) {
    const profile = await this.getProfileByPeerId(peerId);
    switch(profile._) {
      case 'userFull': {
        // The visible avatar can be the public or personal photo even when `profile_photo` is empty.
        const candidates = [
          profile.profile_photo,
          profile.fallback_photo,
          profile.personal_photo
        ].filter((photo) => photo?._ === 'photo') as Photo.photo[];
        const shownId = this.appPeersManager.getPeerPhoto(peerId)?.photo_id;
        return (shownId && candidates.find((photo) => photo.id === shownId)) || candidates[0];
      }
      case 'channelFull':
      case 'chatFull':
      case 'communityFull':
        return profile.chat_photo;
    }
  }

  public getChatFull(id: ChatId, override?: boolean): MaybePromise<ChatFull> {
    if(this.appChatsManager.isCommunity(id)) {
      const peerId = id.toPeerId(true);
      const fullCommunity = this.chatsFull[id];
      if(
        fullCommunity?._ === 'communityFull' &&
        !override &&
        Date.now() < this.fullExpiration[peerId]
      ) {
        return fullCommunity;
      }

      const requestState = this.appCommunitiesManager.captureFullCommunityRequest(id);
      const settingsAskedAt = this.appNotificationsManager.getSettingsClock();
      return this.apiManager.invokeApiSingleProcess({
        method: 'channels.getFullChannel',
        params: {
          channel: this.appChatsManager.getChannelInput(id)
        },
        options: {overwrite: override},
        processResult: (result) => {
          if(result.full_chat._ !== 'communityFull') {
            throw makeError('CHANNEL_INVALID');
          }
          if(!this.appCommunitiesManager.isFullCommunityRequestCurrent(requestState)) {
            return result.full_chat;
          }

          return this.saveFullPeerResult(peerId, result, settingsAskedAt) as ChatFull.communityFull;
        }
      });
    }

    if(this.appChatsManager.isChannel(id)) {
      return this.getChannelFull(id, override);
    }

    const peerId = id.toPeerId(true);
    const fullChat = this.chatsFull[id] as ChatFull.chatFull;
    if(fullChat && !override && Date.now() < this.fullExpiration[peerId]) {
      const chat = this.appChatsManager.getChat(id) as Chat.chat;
      if(
        chat.pFlags.left ||
        chat.pFlags.deactivated ||
        chat.version === (fullChat.participants as ChatParticipants.chatParticipants).version
      ) {
        return fullChat;
      }
    }

    const settingsAskedAt = this.appNotificationsManager.getSettingsClock();
    return this.apiManager.invokeApiSingleProcess({
      method: 'messages.getFullChat',
      params: {
        chat_id: id
      },
      options: {overwrite: override},
      processResult: (result) => {
        return this.saveFullPeerResult(peerId, result, settingsAskedAt) as ChatFull.chatFull;
      }
    });
  }

  public async getChatInviteLink(id: ChatId, force?: boolean) {
    const chatFull = await this.getChatFull(id);
    if(chatFull._ === 'communityFull') {
      throw makeError('CHANNEL_INVALID');
    }
    if(!force &&
      chatFull.exported_invite &&
      chatFull.exported_invite._ == 'chatInviteExported') {
      return chatFull.exported_invite.link;
    }

    if(!force) {
      // * the full chat may come without the permanent link there is, and making one would revoke that
      const {invites} = await this.appChatInvitesManager.getExportedChatInvites({chatId: id});
      const permanentInvite = findPermanentInvite(invites);
      if(permanentInvite) {
        this.setCachedChatInvite(id, permanentInvite);
        return permanentInvite.link;
      }

      // * another ask may have made one while the list was on its way
      const cachedFull = await this.getChatFull(id);
      const madeInvite = cachedFull._ !== 'communityFull' && cachedFull.exported_invite;
      if(madeInvite && madeInvite._ === 'chatInviteExported') {
        return madeInvite.link;
      }
    }

    // * the permanent link made anew: without the flag the server only adds one more link and the old one keeps working.
    // * Overlapping asks share one request, or the second would revoke the link the first hands out
    return this.apiManager.invokeApiSingle('messages.exportChatInvite', {
      peer: this.appPeersManager.getInputPeerById(id.toPeerId(true)),
      legacy_revoke_permanent: true
    }).then((exportedInvite) => {
      this.setCachedChatInvite(id, exportedInvite);
      return (exportedInvite as ExportedChatInvite.chatInviteExported).link;
    });
  }

  /**
   * The chat's own invite link, as its cached full chat hands it out from now on; with `replacing`, only in place of
   * that link (another admin's link revoked leaves the chat's own alone)
   */
  public setCachedChatInvite(id: ChatId, exportedInvite: ExportedChatInvite, replacing?: string) {
    this.modifyCachedFullChat(id, (cachedFullChat) => {
      if(
        cachedFullChat._ === 'communityFull' ||
        (replacing && (cachedFullChat.exported_invite as ExportedChatInvite.chatInviteExported)?.link !== replacing)
      ) {
        return false;
      }

      cachedFullChat.exported_invite = exportedInvite;
    });
  }

  private filterParticipantsByQuery<T extends Array<ChannelParticipant | ChatParticipant>>(participants: T, q: string): T {
    return filterParticipantsByQuery(participants, q, {
      appPeersManager: this.appPeersManager,
      appUsersManager: this.appUsersManager
    });
  }

  public getParticipants(options: GetChannelParticipantsOptions) {
    const {id} = options;
    const filter = options.filter ?? defaultGetChannelParticipantsOptions.filter;
    if(this.appChatsManager.isChannel(id) || this.appChatsManager.isCommunity(id)) {
      return this.getChannelParticipants(options);
    }

    return callbackify(this.getChatFull(id), (chatFull) => {
      const chatParticipants = (chatFull as ChatFull.chatFull).participants;
      if(chatParticipants._ !== 'chatParticipants') {
        throw makeError('CHAT_PRIVATE');
      }

      let {participants} = chatParticipants;
      if(filter._ === 'channelParticipantsAdmins') {
        participants = participants.filter((participant) => {
          return isParticipantAdmin(participant);
        });
      }

      const query = (filter as ChannelParticipantsFilter.channelParticipantsAdmins).q;
      if(query?.trim()) {
        participants = this.filterParticipantsByQuery(participants, query);
      }

      return {
        ...chatParticipants,
        participants
      };
    });
  }

  public getParticipant(id: ChatId, peerId: PeerId) {
    if(this.appChatsManager.isChannel(id) || this.appChatsManager.isCommunity(id)) {
      return this.getChannelParticipant(id, peerId);
    }

    return Promise.resolve(this.getParticipants({id})).then((chatParticipants) => {
      assumeType<ChatParticipants.chatParticipants>(chatParticipants);
      const found = chatParticipants.participants.find((chatParticipant) => {
        if(getParticipantPeerId(chatParticipant) === peerId) {
          return chatParticipant;
        }
      });

      if(!found) {
        throw makeError('USER_NOT_PARTICIPANT');
      }

      return found;
    });
  }

  public async getParticipantOrMissing(id: ChatId, peerId: PeerId): Promise<{
    participant: ChannelParticipant | ChatParticipant,
    missing: boolean
  }> {
    try {
      return {participant: await this.getParticipant(id, peerId), missing: false};
    } catch(err) {
      if((err as ApiError)?.type !== 'USER_NOT_PARTICIPANT') {
        throw err;
      }

      const userId = peerId.toUserId();
      const date = tsNow(true);
      return {
        participant: this.appChatsManager.isChannel(id) || this.appChatsManager.isCommunity(id) ?
          {_: 'channelParticipant', user_id: userId, date} :
          {_: 'chatParticipant', user_id: userId, inviter_id: this.rootScope.myId.toUserId(), date},
        missing: true
      };
    }
  }

  public getChannelParticipants(options: GetChannelParticipantsOptions) {
    const {id} = options;
    const filter = options.filter ?? defaultGetChannelParticipantsOptions.filter;
    const limit = options.limit ?? defaultGetChannelParticipantsOptions.limit;
    const offset = options.offset ?? defaultGetChannelParticipantsOptions.offset;
    if(!this.appChatsManager.hasRights(id, 'view_participants')) {
      throw makeError('CHAT_ADMIN_REQUIRED');
    }

    if(this.appPeersManager.isMonoforum(id?.toPeerId(true))) {
      return {
        _: 'channels.channelParticipants',
        chats: [],
        count: 0,
        participants: [],
        users: []
      } as ChannelsChannelParticipants.channelsChannelParticipants;
    }

    const MANUALLY_FILTER: Set<ChannelParticipantsFilter['_']> = new Set([
      'channelParticipantsAdmins'
    ]);

    const result = this.apiManager.invokeApiCacheable('channels.getParticipants', {
      channel: this.appChatsManager.getChannelInput(id),
      filter,
      offset,
      limit,
      hash: '0'
    }, {cacheSeconds: 60, syncIfHasResult: true});

    let sendAsPeersResult: MaybePromise<SendAsPeer[] | undefined>;
    if(options.forMessagesSearch) {
      try {
        sendAsPeersResult = this.appChatsManager.getSendAs(id);
        if(sendAsPeersResult instanceof Promise) {
          sendAsPeersResult = sendAsPeersResult.catch(() => undefined);
        }
      } catch(err) {

      }
    }

    return callbackifyAll([result, sendAsPeersResult], ([result, sendAsPeers]) => {
      this.appPeersManager.saveApiPeers(result as ChannelsChannelParticipants.channelsChannelParticipants);

      const q = (filter as ChannelParticipantsFilter.channelParticipantsAdmins).q;
      if(sendAsPeers) {
        const sendAsParticipants: ChannelParticipant.channelParticipant[] = sendAsPeers.map((sendAsPeer) => {
          return {
            _: 'channelParticipant',
            date: 0,
            user_id: 0,
            peer: sendAsPeer.peer
          };
        });

        const peerId = id.toPeerId(true);
        const channelParticipant: ChannelParticipant.channelParticipant = {
          _: 'channelParticipant',
          date: 0,
          user_id: 0,
          peer: this.appPeersManager.getOutputPeer(peerId)
        };

        const myPeerId = this.appPeersManager.peerId;
        const myParticipant: ChannelParticipant.channelParticipant = {
          _: 'channelParticipant',
          date: 0,
          user_id: myPeerId.toUserId()
        };

        sendAsParticipants.unshift(channelParticipant, myParticipant);

        const participants = (result as ChannelsChannelParticipants.channelsChannelParticipants).participants.slice();
        const sendAsFiltered = this.filterParticipantsByQuery(sendAsParticipants, q ?? '');
        if(
          (sendAsFiltered.includes(channelParticipant) || !q?.trim()) &&
          !participants.some((p) => getParticipantPeerId(p) === peerId)
        ) {
          indexOfAndSplice(sendAsFiltered, channelParticipant);
          participants.unshift(channelParticipant);
        }

        for(const participant of sendAsFiltered) {
          const peerId = getParticipantPeerId(participant);
          if(!participants.some((p) => getParticipantPeerId(p) === peerId) ||
            !participants.some((p) => getParticipantPeerId(p) === myPeerId)) {
            participants.unshift(myParticipant);
            break;
          }
        }

        return {
          ...result,
          participants
        } as ChannelsChannelParticipants.channelsChannelParticipants;
      }

      if(MANUALLY_FILTER.has(filter._) && q?.trim()) {
        return {
          ...result,
          participants: this.filterParticipantsByQuery(
            (result as ChannelsChannelParticipants.channelsChannelParticipants).participants,
            q
          )
        } as ChannelsChannelParticipants.channelsChannelParticipants;
      }

      return result as ChannelsChannelParticipants.channelsChannelParticipants;
    });
  }

  public getChannelParticipant(id: ChatId, peerId: PeerId) {
    return this.apiManager.invokeApiSingle('channels.getParticipant', {
      channel: this.appChatsManager.getChannelInput(id),
      participant: this.appPeersManager.getInputPeerById(peerId)
    }).then((channelParticipant) => {
      this.appUsersManager.saveApiUsers(channelParticipant.users);
      return channelParticipant.participant;
    });
  }

  public getChannelFull(
    id: ChatId,
    override?: boolean,
    cutoffAttempt = 0
  ): MaybePromise<ChatFull.channelFull> {
    const peerId = id.toPeerId(true);
    if(this.chatsFull[id] !== undefined && !override && Date.now() < this.fullExpiration[peerId]) {
      const fullChat = this.chatsFull[id] as ChatFull.channelFull;
      // appMessagesManager's cutoff is wiped by a too-long difference, this cache is not: re-apply it non-authoritatively
      // (restores a forgotten cutoff, never lowers one an update has raised)
      this.appMessagesManager.applyChannelAvailableMinId(id, fullChat.available_min_id ?? 0);
      return fullChat;
    }

    const chat = this.appChatsManager.getChat(id);
    if(chat._ === 'channelForbidden') {
      throw makeError('CHANNEL_PRIVATE') as any;
    }

    const cutoffGeneration = this.appMessagesManager.getChannelAvailableMinIdRequestGeneration(peerId);
    const settingsAskedAt = this.appNotificationsManager.getSettingsClock();
    return this.apiManager.invokeApiSingleProcess({
      method: 'channels.getFullChannel',
      params: {
        channel: this.appChatsManager.getChannelInput(id)
      },
      options: {overwrite: override},
      processResult: (result) => {
        if(
          cutoffGeneration !==
            this.appMessagesManager.getChannelAvailableMinIdRequestGeneration(peerId) &&
          cutoffAttempt < CHANNEL_CUTOFF_RETRY_LIMIT
        ) {
          return this.getChannelFull(id, true, cutoffAttempt + 1);
        }
        const fullChat = result.full_chat as ChatFull.channelFull;
        this.appMessagesManager.applyChannelAvailableMinId(
          id,
          fullChat.available_min_id ?? 0,
          true
        );
        const saved = this.saveFullPeerResult(peerId, result, settingsAskedAt) as ChatFull.channelFull;
        // * the group this supergroup was made from, which its history goes on into: the service message says so with the top of the history only (tdesktop ApplyMigration)
        if(fullChat.migrated_from_chat_id) {
          this.appMessagesManager.migrateChecks(fullChat.migrated_from_chat_id.toPeerId(true), peerId);
        }

        return saved;
      },
      processError: (error) => {
        switch(error.type) {
          case 'CHANNEL_PRIVATE':
            this.appChatsManager.forbidChannel(id);
            break;
        }

        throw error;
      }
    });
  }

  public getMentions(
    chatId: ChatId,
    query: string,
    fromStart: boolean,
    threadId?: number,
    global?: boolean,
    includeGuestBots?: boolean
  ): Promise<PeerId[]> {
    const processUserIds = (topPeers: MyTopPeer[]) => {
      const startsWithAt = query.charAt(0) === '@';
      if(startsWithAt) query = query.slice(1);

      const hasQuery = !!query.trim();
      if(!hasQuery) {
        return Array.from(new Set(topPeers.map((peer) => peer.id)));
      }

      const index = new SearchIndex<PeerId>({
        ignoreCase: true
      });

      const ratingMap: Map<PeerId, number> = new Map();
      topPeers.forEach((peer) => {
        index.indexObject(peer.id, this.appUsersManager.getUserSearchText(peer.id));
        ratingMap.set(peer.id, peer.rating);
      });

      const peerIds = Array.from(index.search(query));
      peerIds.sort((a, b) => (ratingMap.get(b) ?? 0) - (ratingMap.get(a) ?? 0));
      return peerIds;
    };

    let promise: Promise<PeerId[]> | undefined;
    if(this.appChatsManager.isChannel(chatId)) {
      promise = Promise.resolve(this.getChannelParticipants({
        id: chatId,
        filter: {
          _: 'channelParticipantsMentions',
          q: query,
          top_msg_id: threadId !== undefined ? getServerMessageId(threadId) : undefined
        },
        limit: 50,
        offset: 0
      })).then((cP) => {
        return cP.participants.map((p) => getParticipantPeerId(p));
      });
    } else if(chatId) {
      promise = Promise.resolve(this.getChatFull(chatId)).then((chatFull) => {
        return ((chatFull as ChatFull.chatFull).participants as ChatParticipants.chatParticipants).participants.map((p) => p.user_id.toPeerId());
      });
    }

    return Promise.all([
      global || !fromStart ? [] as MyTopPeer[] : this.appUsersManager.getTopPeers('bots_inline').catch(() => [] as MyTopPeer[]),
      promise,
      global && this.appUsersManager.getContactsPeerIds(query, false, 'rating', 30),
      includeGuestBots ? this.appUsersManager.getTopPeers('bots_guestchat').catch(() => [] as MyTopPeer[]) : [] as MyTopPeer[]
    ]).then(([botsInlineTopPeers, chatMembers, searchResults, guestChatBots]) => {
      if(searchResults) {
        searchResults = searchResults.filter((peerId) => {
          const peer = this.appPeersManager.getPeer(peerId);
          return !!getPeerActiveUsernames(peer)[0];
        });
      }

      guestChatBots = guestChatBots.filter((topPeer) => {
        const user = this.appUsersManager.getUser(topPeer.id);
        return !!(user && user.pFlags.bot && user.pFlags.bot_guestchat);
      });

      const convertPeerIds = (peerIds?: PeerId[] | false) => peerIds ? peerIds.map((peerId) => ({id: peerId, rating: 0})) : [];
      const peers = botsInlineTopPeers.concat(
        guestChatBots,
        convertPeerIds(chatMembers),
        convertPeerIds(searchResults)
      );

      return processUserIds(peers);
    });
  }

  public clearChannelParticipantsCache(id: ChatId) {
    this.apiManager.clearCache('channels.getParticipants', (params) => (params.channel as InputChannel.inputChannel).channel_id === id);
  }

  public invalidateChannelParticipants(id: ChatId) {
    this.clearChannelParticipantsCache(id);

    if(!this.getCachedFullChat(id)) {
      return;
    }

    this.refreshFullPeer(id.toPeerId(true));
  }

  public refreshFullPeer(peerId: PeerId) {
    if(peerId.isUser()) {
      const userId = peerId.toUserId();
      delete this.usersFull[userId];
      this.rootScope.dispatchEvent('user_full_update', userId);
    } else {
      const chatId = peerId.toChatId();
      delete this.chatsFull[chatId];
      this.rootScope.dispatchEvent('chat_full_update', chatId);
    }

    // ! эта строчка будет создавать race condition:
    // ! запрос вернёт chat с установленным флагом call_not_empty, хотя сам апдейт уже будет применён
    return this.getProfileByPeerId(peerId, true);
  }

  public refreshFullPeerIfNeeded(peerId: PeerId) {
    const full = peerId.isUser() ? this.usersFull[peerId.toUserId()] : this.chatsFull[peerId.toChatId()];
    if(full) {
      this.refreshFullPeer(peerId);
    }
  }

  public updateProfile(first_name?: string, last_name?: string, about?: string) {
    return this.apiManager.invokeApi('account.updateProfile', {
      first_name,
      last_name,
      about
    }).then((user) => {
      this.appUsersManager.saveApiUser(user);

      this.modifyCachedFullUser(user.id, (userFull) => {
        if(about !== undefined) userFull.about = about;
      });
    });
  }

  public getAdminedPersonalChannels() {
    return this.appChatsManager.getAdminedPublicChannels({
      for_personal: true
    }).then((chats) => chats.map((chat) => chat.id));
  }

  public updatePersonalChannel(channelId?: ChatId) {
    const channel: InputChannel = channelId ?
      this.appChatsManager.getChannelInput(channelId) :
      {_: 'inputChannelEmpty'};

    return this.apiManager.invokeApi('account.updatePersonalChannel', {
      channel
    }).then(() => {
      const myId = this.rootScope.myId;

      if(!channelId) {
        this.modifyCachedFullUser(myId.toUserId(), (userFull) => {
          delete userFull.personal_channel_id;
          delete userFull.personal_channel_message;
          return true;
        });
        return;
      }

      const dialog = this.dialogsStorage.getDialogOnly(channelId.toPeerId(true));
      if(dialog) {
        this.modifyCachedFullUser(myId.toUserId(), (userFull) => {
          userFull.personal_channel_id = channelId;
          userFull.personal_channel_message = dialog.top_message;
          return true;
        });
      } else {
        this.refreshFullPeer(myId);
      }
    });
  }

  public setBotInfo(botId: BotId, name?: string, about?: string) {
    return this.apiManager.invokeApi('bots.setBotInfo', {
      lang_code: '',
      bot: this.appUsersManager.getUserInput(botId),
      name,
      about
    }).then(() => {
      const user = this.appUsersManager.getUser(botId);
      if(name !== undefined) {
        this.appUsersManager.saveApiUser({
          ...user,
          first_name: name
        });
      }

      if(about !== undefined) {
        this.modifyCachedFullUser(botId, (userFull) => {
          userFull.about = about;
        });
      }

      // the server may still have others for this account's language
      Promise.resolve(this.getProfile(botId, true)).catch(noop);
    });
  }

  public getCollectibleInfo(collectible: InputCollectible) {
    return this.apiManager.invokeApiSingle('fragment.getCollectibleInfo', {collectible});
  }

  public getBotInfo(botId: BotId) {
    return this.apiManager.invokeApiSingle('bots.getBotInfo', {
      bot: this.appUsersManager.getUserInput(botId),
      lang_code: ''
    });
  }

  public uploadProfilePhoto(
    opts: InputFile | {
      file?: InputFile;
      video?: InputFile;
      videoStartTs?: number;
      fallback?: boolean;
      botId?: BotId;
    },
    legacyBotId?: BotId
  ) {
    const isLegacy = !opts || (opts as any)._ === 'inputFile' || (opts as any)._ === 'inputFileBig';
    const {file, video, videoStartTs, fallback, botId} = isLegacy ?
      {file: opts as InputFile, video: undefined, videoStartTs: undefined, fallback: false, botId: legacyBotId} :
      (opts as {file?: InputFile; video?: InputFile; videoStartTs?: number; fallback?: boolean; botId?: BotId});

    return this.apiManager.invokeApi('photos.uploadProfilePhoto', {
      file,
      video,
      video_start_ts: videoStartTs,
      bot: botId ? this.appUsersManager.getUserInput(botId) : undefined,
      fallback: fallback || undefined
    }).then((updateResult) => {
      const photo = updateResult.photo as Photo.photo;
      const hasVideo = !!video || !!photo.video_sizes?.length;
      // * the public photo is not the one the user wears: the server sends no user for it, nor is one made up here
      if(!updateResult.users.length && !fallback) {
        const strippedThumb = photo.sizes.find((size) => size._ === 'photoStrippedSize') as PhotoSize.photoStrippedSize;
        updateResult.users.push({
          ...(botId ? this.appUsersManager.getUser(botId) : this.appUsersManager.getSelf()),
          photo: {
            _: 'userProfilePhoto',
            dc_id: photo.dc_id,
            photo_id: photo.id,
            stripped_thumb: strippedThumb?.bytes,
            pFlags: hasVideo ? {has_video: true} : {}
          }
        });
      }
      this.appUsersManager.saveApiUsers(updateResult.users);

      const peerId = botId ? botId.toPeerId() : this.appPeersManager.peerId;
      this.appPhotosManager.savePhoto(updateResult.photo, {
        type: 'profilePhoto',
        peerId
      });

      const userId = peerId.toUserId();
      // * before its own updateUser: the profile that asks for is the changed one
      this.markUserChanged(userId);
      this.apiUpdatesManager.processLocalUpdate({
        _: 'updateUser',
        user_id: userId
      });

      if(fallback) {
        delete this.usersFull[userId];
        this.rootScope.dispatchEvent('peer_photos_update', {peerId});
      }
    });
  }

  public uploadContactProfilePhoto(opts: {
    userId: UserId;
    file?: InputFile;
    video?: InputFile;
    videoStartTs?: number;
    suggest?: boolean;
    save?: boolean;
  }) {
    return this.apiManager.invokeApi('photos.uploadContactProfilePhoto', {
      user_id: this.appUsersManager.getUserInput(opts.userId),
      file: opts.file,
      video: opts.video,
      video_start_ts: opts.videoStartTs,
      suggest: opts.suggest || undefined,
      save: opts.save || undefined
    }).then((updateResult) => {
      const photo = updateResult.photo as Photo.photo;
      if(photo?._ === 'photo') {
        this.appPhotosManager.savePhoto(photo, {
          type: 'profilePhoto',
          peerId: opts.userId.toPeerId()
        });
      }
      this.appUsersManager.saveApiUsers(updateResult.users);
      delete this.usersFull[opts.userId];
      this.markUserChanged(opts.userId);
      this.apiUpdatesManager.processLocalUpdate({
        _: 'updateUser',
        user_id: opts.userId
      });
      return updateResult;
    });
  }

  public updateProfilePhoto(photoId: Photo.photo['id'], fallback?: boolean) {
    const photo = this.appPhotosManager.getPhoto(photoId);
    return this.setProfilePhoto({id: getPhotoInput(photo), fallback});
  }

  public reportProfilePhoto(peerId: PeerId, photoId: Photo.photo['id'], reason: ReportReason, message = '') {
    return this.apiManager.invokeApi('account.reportProfilePhoto', {
      peer: this.appPeersManager.getInputPeerById(peerId),
      photo_id: getPhotoInput(this.appPhotosManager.getPhoto(photoId)),
      reason,
      message
    });
  }

  public clearFallbackProfilePhoto() {
    return this.setProfilePhoto({id: {_: 'inputPhotoEmpty'}, fallback: true});
  }

  // A bot has no photo archive of its own, so photos.deletePhotos (self-only)
  // can't touch its avatar — setting an empty photo is the only way to remove it.
  public clearBotProfilePhoto(botId: BotId) {
    return this.setProfilePhoto({id: {_: 'inputPhotoEmpty'}, botId});
  }

  private setProfilePhoto({id, fallback, botId}: {id: InputPhoto, fallback?: boolean, botId?: BotId}) {
    const userId = botId || this.rootScope.myId.toUserId();
    const mainPhotoId = this.getMainPhotoId(userId);
    return this.apiManager.invokeApi('photos.updateProfilePhoto', {
      id,
      fallback: fallback || undefined,
      bot: botId ? this.appUsersManager.getUserInput(botId) : undefined
    }).then(() => {
      delete this.usersFull[userId];
      return this.refreshUserPhotos(userId, mainPhotoId);
    });
  }

  public deletePhotos(photoIds: string[]) {
    const userId = this.rootScope.myId.toUserId();
    const mainPhotoId = this.getMainPhotoId(userId);
    return this.apiManager.invokeApiSingle('photos.deletePhotos', {
      id: photoIds.map((photoId) => {
        const photo = this.appPhotosManager.getPhoto(photoId);
        return getPhotoInput(photo);
      })
    }).then((deletedList) => {
      return this.refreshUserPhotos(userId, mainPhotoId).then(() => deletedList);
    });
  }

  private getMainPhotoId(userId: UserId) {
    return (this.appUsersManager.getUser(userId)?.photo as UserProfilePhoto.userProfilePhoto)?.photo_id;
  }

  /**
   * Asks for the user anew once their photos changed. A new main photo is told by `avatar_update`; any other
   * change — one of the others deleted, the public one set or removed — by `peer_photos_update` here, for what
   * lists them all (the profile's photos).
   * @param mainPhotoId the main photo before the change
   */
  private refreshUserPhotos(userId: UserId, mainPhotoId: Photo.photo['id']) {
    this.markUserChanged(userId);
    this.apiManager.clearCache('photos.getUserPhotos', () => true);
    return this.appUsersManager.getApiUsers([userId]).then((users) => {
      if(this.getMainPhotoId(userId) === mainPhotoId) {
        this.rootScope.dispatchEvent('peer_photos_update', {peerId: userId.toPeerId()});
      }

      return users;
    });
  }

  private verifyParticipantForOnlineCount(participant: {user_id: UserId}) {
    const user = this.appUsersManager.getUser(participant.user_id);
    return !!(user && user.status && user.status._ === 'userStatusOnline');
  }

  private reduceParticipantsForOnlineCount(participants: {user_id: UserId}[]) {
    return participants.reduce((acc, participant) => {
      return acc + +this.verifyParticipantForOnlineCount(participant);
    }, 0);
  }

  public getOnlines(id: ChatId): MaybePromise<number> {
    const minOnline = 1;
    if(this.appChatsManager.isBroadcast(id)) {
      return minOnline;
    }

    return callbackify(this.getChatFull(id), (chatFull) => {
      if(getParticipantsCount(chatFull) < 2) {
        return minOnline;
      }

      if(this.appChatsManager.isMegagroup(id)) {
        const participantsCount = (chatFull as ChatFull.channelFull).participants_count;
        if(participantsCount !== undefined && participantsCount <= 100) {
          const channelParticipantsResult = this.getChannelParticipants({
            id,
            filter: {_: 'channelParticipantsRecent'},
            limit: 100
          });
          return callbackify(channelParticipantsResult, (channelParticipants) => {
            return this.reduceParticipantsForOnlineCount(channelParticipants.participants as ChannelParticipant.channelParticipant[]);
          });
        }

        const chatOnlinesResult = this.apiManager.invokeApiCacheable('messages.getOnlines', {
          peer: this.appChatsManager.getChannelInputPeer(id)
        }, {cacheSeconds: 60, syncIfHasResult: true});

        return callbackify(chatOnlinesResult, (chatOnlines) => {
          const onlines = chatOnlines.onlines ?? minOnline;
          return onlines;
        });
      }

      const _participants = (chatFull as ChatFull.chatFull).participants as ChatParticipants.chatParticipants;
      if(_participants?.participants) {
        return this.reduceParticipantsForOnlineCount(_participants.participants);
      } else {
        return minOnline;
      }
    });
  }

  private getTypingsKey(peerId: PeerId, threadId?: number) {
    return peerId + (threadId ? `_${threadId}` : '');
  }

  public getPeerTypings(peerId: PeerId, threadId?: number) {
    return this.typingsInPeer[this.getTypingsKey(peerId, threadId)];
  }

  public canGiftPremium(userId: UserId) {
    const user = this.appUsersManager.getUser(userId);
    if(
      user?.pFlags?.premium ||
      !canSendGiftToPeer(user, this.rootScope.myId) ||
      this.getCachedFullUser(userId)?.disallowed_gifts?.pFlags.disallow_premium_gifts
    ) {
      return false;
    }

    return callbackify(
      this.appPaymentsManager.getPremiumGiftCodeOptions(),
      (premiumGiftCodeOptions) => {
        const user = this.appUsersManager.getUser(userId);
        return premiumGiftCodeOptions.some((p) => p.users === 1) && !user?.pFlags?.premium;
      }
    );
  }

  public canViewStatistics(peerId: PeerId) {
    if(peerId.isUser()) return false;

    const chatId = peerId.toChatId();
    const chatFull = this.getCachedFullChat(chatId);
    if(!chatFull) return false;

    return !!(
      (chatFull as ChatFull.channelFull).stats_dc &&
      (chatFull as ChatFull.channelFull).pFlags.can_view_stats
    );
  }

  public refreshPeerSettings(peerId: PeerId) {
    delete this.peerSettings[peerId];
    return callbackify(this.getPeerSettings(peerId, true), (peerSettings) => {
      this.apiUpdatesManager.processLocalUpdate({
        _: 'updatePeerSettings',
        peer: this.appPeersManager.getOutputPeer(peerId),
        settings: peerSettings
      });
    });
  }

  public refreshPeerSettingsIfNeeded(peerId: PeerId) {
    if(this.peerSettings[peerId]) {
      return this.refreshPeerSettings(peerId);
    }
  }

  public modifyCachedPeerSettings(peerId: PeerId, modify: (settings: PeerSettings) => void) {
    const settings = this.peerSettings[peerId];
    if(!settings) return false;

    modify(settings);
    this.apiUpdatesManager.processLocalUpdate({
      _: 'updatePeerSettings',
      peer: this.appPeersManager.getOutputPeer(peerId),
      settings
    });
    return true;
  }

  /**
   * A message the account sent a suspicious user (`isSuspiciousPeer`), once the server has it, ends
   * that state, as on iOS: only the report and block offers go, so an Add Contact one stays, and
   * their links show as links again.
   */
  public endSuspiciousPeer(peerId: PeerId) {
    // An in-flight settings response predates the acknowledged send and can still mark this peer suspicious.
    if(this.peerSettingsLoading.has(peerId)) {
      this.peerSettingsLoading.set(peerId, true);
    }

    if(!isSuspiciousPeer(peerId, this.peerSettings[peerId])) return;
    this.modifyCachedPeerSettings(peerId, endSuspiciousPeerSettings);
  }

  public getPeerSettings(peerId: PeerId, overwrite?: boolean) {
    if(this.appPeersManager.isMonoforum(peerId)) return this.peerSettings[peerId] ??= {
      _: 'peerSettings',
      pFlags: {}
    };

    if(this.peerSettings[peerId]) return this.peerSettings[peerId];
    if(!this.peerSettingsLoading.has(peerId)) {
      this.peerSettingsLoading.set(peerId, false);
    }

    const promise = this.apiManager.invokeApiSingleProcess({
      method: 'messages.getPeerSettings',
      params: {
        peer: this.appPeersManager.getInputPeerById(peerId)
      },
      options: overwrite ? {overwrite: true} : undefined,
      processResult: (messagesPeerSettings) => {
        this.appChatsManager.saveApiChats(messagesPeerSettings.chats, true);
        this.appUsersManager.saveApiUsers(messagesPeerSettings.users);

        const {settings} = messagesPeerSettings;
        if(this.peerSettingsLoading.get(peerId)) {
          endSuspiciousPeerSettings(settings);
        }

        this.syncDialogSpamMark(peerId, settings);
        return this.peerSettings[peerId] = settings;
      }
    });

    promise.finally(() => this.peerSettingsLoading.delete(peerId)).catch(noop);
    return promise;
  }

  /** Auto-archiving an unknown sender mutes them too: accepting the chat has to hand notifications back (tdesktop `ContactStatus::setupUnarchiveHandler`) */
  public unarchiveFromSettingsBar(peerId: PeerId) {
    // Clear the bar optimistically. `editPeerFolders` fetches the peer settings again after the server answers.
    this.modifyCachedPeerSettings(peerId, (settings) => {
      delete settings.pFlags.autoarchived;
      delete settings.pFlags.block_contact;
      delete settings.pFlags.report_spam;
    });

    this.appMessagesManager.editPeerFolders([peerId], FOLDER_ID_ALL);

    return this.appNotificationsManager.updateNotifySettings({
      _: 'inputNotifyPeer',
      peer: this.appPeersManager.getInputPeerById(peerId)
    }, {
      // An empty `inputPeerNotifySettings` clears the peer override and restores inherited notifications.
      _: 'inputPeerNotifySettings'
    });
  }

  // the bar goes once the report is taken, the chat stays (tdesktop); a `false` leaves it (Telegram for iOS)
  public async reportBotInviter(peerId: PeerId) {
    const done = await this.appMessagesManager.reportSpam(peerId);
    if(done) this.modifyCachedPeerSettings(peerId, (settings) => {
      settings.pFlags = {};
      delete settings.bot_inviter_id;
      delete settings.bot_owner_id;
    });

    return done;
  }

  public hidePeerSettingsBar(peerId: PeerId) {
    return this.apiManager.invokeApiSingleProcess({
      method: 'messages.hidePeerSettingsBar',
      params: {
        peer: this.appPeersManager.getInputPeerById(peerId)
      },
      processResult: () => {
        this.refreshPeerSettingsIfNeeded(peerId);
      }
    });
  }

  private onUpdateChatParticipants = (update: Update.updateChatParticipants) => this.modifyCachedFullChat(update.participants.chat_id, (chatFull) => {
    const participants = update.participants;
    (chatFull as ChatFull.chatFull).participants = participants;
  });

  private onUpdateChatParticipantAdd = (update: Update.updateChatParticipantAdd) => this.modifyCachedFullChat(update.chat_id, (chatFull) => {
    const _participants = (chatFull as ChatFull.chatFull).participants as ChatParticipants.chatParticipants;
    if(_participants?._ !== 'chatParticipants') {
      return false;
    }

    const participants = _participants.participants;
    for(let i = 0, length = participants.length; i < length; ++i) {
      if(participants[i].user_id === update.user_id) {
        return false;
      }
    }

    participants.push({
      _: 'chatParticipant',
      user_id: update.user_id,
      inviter_id: update.inviter_id,
      date: tsNow(true)
    });

    _participants.version = update.version;
  });

  private onUpdateChatParticipantDelete = (update: Update.updateChatParticipantDelete) => this.modifyCachedFullChat(update.chat_id, (chatFull) => {
    const _participants = (chatFull as ChatFull.chatFull).participants as ChatParticipants.chatParticipants;
    if(_participants?._ !== 'chatParticipants') {
      return false;
    }

    const participants = _participants.participants;
    for(let i = 0, length = participants.length; i < length; i++) {
      if(participants[i].user_id === update.user_id) {
        participants.splice(i, 1);
        _participants.version = update.version;
        return;
      }
    }

    return false;
  });

  private onUpdateChatParticipantAdmin = (update: Update.updateChatParticipantAdmin) => this.modifyCachedFullChat(update.chat_id, (chatFull) => {
    const _participants = (chatFull as ChatFull.chatFull).participants as ChatParticipants.chatParticipants;
    if(_participants?._ !== 'chatParticipants') {
      return false;
    }

    const participants = _participants.participants;
    for(let i = 0, length = participants.length; i < length; i++) {
      const participant = participants[i] as ChatParticipant.chatParticipant;
      if(participant.user_id === update.user_id) {
        // * the update says only who is an admin: who added the member and when stay (the administrators list shows
        // * that inviter as the one who promoted, the tag is theirs to edit), and so does the member tag
        participants[i] = {
          _: update.is_admin ? 'chatParticipantAdmin' : 'chatParticipant',
          user_id: update.user_id,
          inviter_id: participant.inviter_id,
          date: participant.date,
          rank: participant.rank
        };
        return;
      }
    }

    return false;
  });

  private onUpdateChatParticipantRank = (update: Update.updateChatParticipantRank) => {
    this.applyParticipantRank(update.chat_id, update.user_id, update.rank, update.version);
  };

  public applyParticipantRank(chatId: ChatId, userId: UserId, rank: string, version?: number) {
    if(this.appChatsManager.isChannel(chatId)) {
      this.clearChannelParticipantsCache(chatId);
    } else {
      let result: ReturnType<typeof applyChatParticipantRank> | undefined;
      this.modifyCachedFullChat(chatId, (chatFull) => {
        const chatParticipants = (chatFull as ChatFull.chatFull).participants;
        if(chatParticipants?._ !== 'chatParticipants') {
          return false;
        }

        result = applyChatParticipantRank(chatParticipants, userId, rank, version);
        return result === 'applied';
      });

      // * an update older than the list says nothing about the tag now
      if(result === 'old') {
        return;
      }

      if(result === 'gap') {
        this.refreshFullPeer(chatId.toPeerId(true));
      }
    }

    this.rootScope.dispatchEvent('chat_participant_rank', {chatId, userId, rank});
  }

  private onUpdateUserTyping = (update: Update.updateUserTyping | Update.updateChatUserTyping | Update.updateChannelUserTyping) => {
    const fromId = (update as Update.updateUserTyping).user_id ?
      (update as Update.updateUserTyping).user_id.toPeerId() :
      this.appPeersManager.getPeerId((update as Update.updateChatUserTyping).from_id);
    if(this.appPeersManager.peerId === fromId || update.action._ === 'speakingInGroupCallAction') {
      return;
    }

    const topMsgId = (update as Update.updateChannelUserTyping).top_msg_id;
    const threadId = topMsgId ? this.appMessagesIdsManager.generateMessageId(topMsgId, (update as Update.updateChannelUserTyping).channel_id) : undefined;
    const peerId = this.appPeersManager.getPeerId(update);
    const key = this.getTypingsKey(peerId, threadId);
    const action = update.action;

    if(
      action._ === 'sendMessageTextDraftAction' ||
      action._ === 'sendMessageRichMessageDraftAction' ||
      // layer 229: a bot's acknowledgement that a stream is over carries the stream's random id: draft bookkeeping, not the typing list
      action._ === 'sendMessageStopDraftAction'
    ) {
      this.appMessagesManager.handleStreamedMessageTypingUpdate(update);
      return;
    }

    let typings = this.typingsInPeer[key];
    let typing = typings?.find((t) => t.userId === fromId);

    if(action._ === 'sendMessageCancelAction' && !typing) {
      return;
    }

    typings ??= this.typingsInPeer[key] = [];

    if((action as SendMessageAction.sendMessageEmojiInteraction).msg_id) {
      (action as SendMessageAction.sendMessageEmojiInteraction).msg_id = this.appMessagesIdsManager.generateMessageId((action as SendMessageAction.sendMessageEmojiInteraction).msg_id, (update as Update.updateChannelUserTyping).channel_id);
    }

    const cancelAction = (target: UserTyping) => {
      delete target.timeout;
      const idx = typings.indexOf(target);
      if(idx !== -1) {
        typings.splice(idx, 1);
      }

      this.rootScope.dispatchEvent('peer_typings', {peerId, threadId, typings});

      if(!typings.length) {
        delete this.typingsInPeer[key];
      }
    };

    if(typing?.timeout !== undefined) {
      clearTimeout(typing.timeout);
    }

    if(action._ === 'sendMessageCancelAction') {
      if(typing) cancelAction(typing);
      return;
    }

    if(!typing) {
      typing = {
        userId: fromId
      };

      typings.push(typing);
    }

    const activeTyping = typing;
    activeTyping.action = action;

    const hasUser = this.appUsersManager.hasUser(fromId);
    if(!hasUser) {
      if(update._ === 'updateChatUserTyping') {
        if(update.chat_id && this.appChatsManager.hasChat(update.chat_id) && !this.appChatsManager.isChannel(update.chat_id)) {
          Promise.resolve(this.getChatFull(update.chat_id)).then(() => {
            if(activeTyping.timeout !== undefined && this.appUsersManager.hasUser(fromId)) {
              this.rootScope.dispatchEvent('peer_typings', {peerId, threadId, typings});
            }
          });
        }
      }
    } else {
      this.appUsersManager.forceUserOnline(fromId);
    }

    activeTyping.timeout = ctx.setTimeout(() => cancelAction(activeTyping), 6000);
    if(hasUser) {
      this.rootScope.dispatchEvent('peer_typings', {peerId, threadId, typings});
    }
  };

  /**
   * A user's full profile loaded here, asked anew: the one here stays as it is until the new one comes (desktop's
   * updateFullForced, for a user it loaded fully). One not loaded is left to whoever asks for it
   */
  public reloadCachedFullUser(userId: UserId) {
    if(!this.usersFull[userId]) {
      return;
    }

    Promise.resolve(this.getProfile(userId, true)).catch(noop);
  }

  /**
   * The user changed here: a full user asked for before it and answered after it is not saved over it (`getProfile`).
   * A change of the user (`user_update`, which a save that changes nothing does not send) or of their full profile
   * here (`user_full_update`) tells it by itself; what changes on the server alone (photos) tells it itself
   */
  public markUserChanged(userId: UserId) {
    this.userChangedAt.set(userId, ++this.userChangeClock);
  }

  private onUpdateUser = (update: Update.updateUser) => {
    this.reloadCachedFullUser(update.user_id);
  };

  private onUpdatePeerBlocked = (update: Update.updatePeerBlocked) => {
    const peerId = this.appPeersManager.getPeerId(update.peer_id);
    if(this.appPeersManager.isUser(peerId)) {
      const userId = peerId.toUserId();
      this.usersBlocked.set(userId, !!update.pFlags.blocked);
      const userFull = this.usersFull[userId];
      if(userFull) {
        if(update.pFlags.blocked) {
          userFull.pFlags.blocked = true;
        } else {
          delete userFull.pFlags.blocked;
        }

        if(update.pFlags.blocked_my_stories_from) {
          userFull.pFlags.blocked_my_stories_from = true;
        } else {
          delete userFull.pFlags.blocked_my_stories_from;
        }
      }

      this.rootScope.dispatchEvent('user_full_update', userId);
    }

    this.rootScope.dispatchEvent('peer_block', {
      peerId,
      blocked: update.pFlags.blocked,
      blockedMyStoriesFrom: update.pFlags.blocked_my_stories_from
    });

    // * the block/add bar above the chat goes with the block and comes back without it, wherever it was made
    Promise.resolve(this.refreshPeerSettingsIfNeeded(peerId)).catch(noop);
  };

  private onUpdatePeerSettings = (update: Update.updatePeerSettings) => {
    const peerId = this.appPeersManager.getPeerId(update.peer);
    this.peerSettings[peerId] = update.settings;
    this.syncDialogSpamMark(peerId, update.settings, true);
    this.rootScope.dispatchEvent('peer_settings', {peerId, settings: update.settings});
  };

  /**
   * A chat's spam mark is its dialog's `spam`; the peer settings' `spam` brings the bar about it. A mark that comes
   * with the settings is put on the dialog at once. Settings without one say nothing of the dialog's — a bar closed
   * with ✕ keeps the mark — so an update of them that finds the dialog marked asks the server for the dialog.
   */
  private syncDialogSpamMark(peerId: PeerId, settings: PeerSettings, isUpdate?: boolean) {
    if(!peerId.isUser()) {
      return;
    }

    if(settings?.pFlags.spam) {
      // * an archived chat outside the loaded pages has no dialog here yet: the server's comes with the mark
      if(this.appMessagesManager.getDialogOnly(peerId)) this.setDialogSpamMark(peerId, true);
      else this.appMessagesManager.reloadConversation(peerId);
    } else if(isUpdate && this.appMessagesManager.getDialogOnly(peerId)?.pFlags.spam) {
      this.appMessagesManager.reloadConversation(peerId);
    }
  }

  private setDialogSpamMark(peerId: PeerId, spam: boolean) {
    const dialog = this.appMessagesManager.getDialogOnly(peerId);
    if(!dialog || !!dialog.pFlags.spam === spam) {
      return;
    }

    setBooleanFlag(dialog.pFlags, 'spam', spam);
    this.appMessagesManager.scheduleHandleNewDialogs(peerId, dialog);
  }

  /**
   * Not Spam: the server takes the mark off, puts the chat back in the main list and its notifications back to the
   * defaults, and says so with `updatePeerSettings`, `updateFolderPeers` and `updateNotifySettings`; the bar becomes
   * the ordinary one. Taken off here at once, as Android does. The method is idempotent: false is a mark already gone.
   */
  public reportNotSpam(peerId: PeerId) {
    return this.apiManager.invokeApi('messages.reportNotSpam', {
      peer: this.appPeersManager.getInputPeerById(peerId)
    }).then(() => {
      this.setDialogSpamMark(peerId, false);
      this.modifyCachedPeerSettings(peerId, (settings) => {
        delete settings.pFlags.spam;
        delete settings.pFlags.autoarchived;
      });
      // * asked again whether cached or not, as Android does; its failure is not Not Spam's
      Promise.resolve(this.refreshPeerSettings(peerId)).catch(noop);
    });
  }

  private onUpdatePeerHistoryTTL = (update: Update.updatePeerHistoryTTL) => {
    const peerId = this.appPeersManager.getPeerId(update.peer);

    this.modifyCachedFullPeer(peerId, (peerFull) => {
      if('ttl_period' in peerFull) {
        peerFull.ttl_period = update.ttl_period;
      }
    });

    const dialog = this.dialogsStorage.getDialogOnly(peerId);
    if(dialog) {
      dialog.ttl_period = update.ttl_period;
      this.dialogsStorage.setDialogToState(dialog);
    }

    this.rootScope.dispatchEvent('auto_delete_period_update', {peerId, period: update.ttl_period ?? 0});
  };

  /**
   * The chat's own wallpaper, or none. `overridden`, a private chat's: set by the other side for both — what lets
   * this side put its own back.
   */
  public setCachedChatWallPaper(peerId: PeerId, wallPaper: WallPaper | undefined, overridden?: boolean) {
    this.chatWallPaperRevisions[peerId] = this.getChatWallPaperRevision(peerId) + 1;
    this.modifyCachedFullPeer(peerId, (peerFull) => {
      const fullWithWallPaper = peerFull as UserFull.userFull;
      if(wallPaper) {
        fullWithWallPaper.wallpaper = this.appThemesManager.saveWallPaper(wallPaper);
      } else {
        delete fullWithWallPaper.wallpaper;
      }

      if(peerId.isUser()) {
        setBooleanFlag(fullWithWallPaper.pFlags, 'wallpaper_overridden', !!overridden);
      }
    });
  }

  public getChatWallPaperRevision(peerId: PeerId) {
    return this.chatWallPaperRevisions[peerId] ?? 0;
  }

  private onUpdatePeerWallpaper = (update: Update.updatePeerWallpaper) => {
    const peerId = this.appPeersManager.getPeerId(update.peer);
    this.setCachedChatWallPaper(peerId, update.wallpaper, update.pFlags.wallpaper_overridden);
  };

  // a Start, a block, an unblock or "Delete and Stop" gives the page another widget, or none (a plain profile again)
  private onUpdateBotProfileWidget = (update: Update.updateBotProfileWidget) => {
    this.modifyBotProfileWidget(update.bot_id, () => update.widget);
  };

  // the bot's chat state for this user, handed to the running page (it does not restart)
  private onUpdateBotProfileWidgetData = (update: Update.updateBotProfileWidgetData) => {
    this.modifyBotProfileWidget(update.bot_id, (widget) => widget && {...widget, chat_data: update.chat_data});
  };

  public modifyBotProfileWidget(botId: BotId, modify: (widget: BotProfileWidget | undefined) => BotProfileWidget | undefined) {
    this.modifyCachedFullUser(botId, (userFull) => {
      const widget = modify(userFull.bot_profile_widget);
      if(widget === userFull.bot_profile_widget) return false;
      if(widget) userFull.bot_profile_widget = widget;
      else delete userFull.bot_profile_widget;
    });
  }

  private onUpdateBotCommands = (update: Update.updateBotCommands) => {
    const peerId = this.appPeersManager.getPeerId(update.peer);
    const commandsByBot = this.botCommandsByPeer[peerId] ??= {};
    commandsByBot[String(update.bot_id)] = update.commands;
    this.appStateManager.pushToState('botCommands', this.botCommandsByPeer);

    this.modifyCachedFullPeer(peerId, (fullPeer) => {
      return this.applyBotCommands(peerId, fullPeer, update.bot_id, update.commands);
    });
  };

  private onUpdateBotMenuButton = (update: Update.updateBotMenuButton) => {
    this.modifyCachedFullUser(update.bot_id, (userFull) => {
      if(!userFull.bot_info) {
        return false;
      }

      userFull.bot_info.menu_button = update.button;
    });
  };

  public setMyBirthday(date: Birthday | null) {
    return this.apiManager.invokeApiSingleProcess({
      method: 'account.updateBirthday',
      params: {
        birthday: date ?? undefined
      },
      processResult: (result) => {
        this.modifyCachedFullUser(this.rootScope.myId, (userFull) => {
          userFull.birthday = date ?? undefined;
          return true;
        });
      }
    });
  }

  public suggestUserBirthday(userId: UserId, date: Birthday) {
    return this.apiManager.invokeApiSingleProcess({
      method: 'users.suggestBirthday',
      params: {
        id: this.appUsersManager.getUserInput(userId),
        birthday: date
      },
      processResult: (updates) => {
        if(!updates) return

        this.apiUpdatesManager.processUpdateMessage(updates);
      }
    });
  }

  public updateUserNote(userId: UserId, note: TextWithEntities) {
    return this.apiManager.invokeApiSingleProcess({
      method: 'contacts.updateContactNote',
      params: {
        id: this.appUsersManager.getUserInput(userId),
        note: note
      },
      processResult: (result) => {
        if(!result) return

        this.modifyCachedFullUser(userId, (userFull) => {
          userFull.note = note.text === '' ? undefined : note;
          return true;
        });
      }
    });
  }

  public toggleNoForwards(peerId: PeerId, enabled: boolean, requestMsgId?: number) {
    return this.apiManager.invokeApi('messages.toggleNoForwards', {
      peer: this.appPeersManager.getInputPeerById(peerId),
      enabled,
      request_msg_id: requestMsgId ? getServerMessageId(requestMsgId) : undefined
    }).then((updates) => {
      if(peerId.isAnyChat()) {
        this.appChatsManager.onChatUpdated(peerId.toChatId(), updates);
      } else {
        this.apiUpdatesManager.processUpdateMessage(updates);
      }
    }).catch(ignoreChatNotModified);
  }
}
