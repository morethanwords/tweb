import Modes from '@config/modes';
import {ChatInvite, DataJSON, InputUser, StarsSubscriptionPricing, Update, Updates} from '@layer';
import type {AppChatFull} from '@appManagers/appProfileManager';
import {AppManager} from '@appManagers/manager';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import {STARS_MONTHLY_PERIOD} from '@appManagers/utils/payments/starsSubscription';

function starsSubscriptionPricing(amount: number): StarsSubscriptionPricing {
  return {
    _: 'starsSubscriptionPricing',
    amount,
    period: Modes.test ? 60 : STARS_MONTHLY_PERIOD
  };
}

const RECENT_REQUESTERS_LIMIT = 3;

export default class AppChatInvitesManager extends AppManager {
  private pendingJoinRequestsRevisions = new Map<PeerId, number>();

  protected after() {
    this.apiUpdatesManager.addMultipleEventsListeners({
      updatePendingJoinRequests: this.onUpdatePendingJoinRequests,
      updateJoinChatWebViewDecision: (update) => {
        this.rootScope.dispatchEvent('join_chat_webview_decision', update);
      }
    });
  }

  private onUpdatePendingJoinRequests = async(
    update: Update.updatePendingJoinRequests
  ) => {
    const peerId = getPeerId(update.peer);
    this.pendingJoinRequestsRevisions.set(peerId, (this.pendingJoinRequestsRevisions.get(peerId) ?? 0) + 1);
    if(this.appCommunitiesManager.handlePendingJoinRequestsUpdate(update)) {
      return;
    }

    // The event below reaches only the chat open now: any other one is opened by its cached full chat
    this.appProfileManager.modifyCachedFullChat<AppChatFull>(peerId.toChatId(), (chatFull) => {
      chatFull.requests_pending = update.requests_pending;
      chatFull.recent_requesters = update.recent_requesters;
    });

    const state = await this.appStateManager.getState();
    delete state.hideChatJoinRequests[peerId];
    this.appStateManager.pushToState('hideChatJoinRequests', state.hideChatJoinRequests);
    this.rootScope.dispatchEvent('chat_requests', {
      chatId: peerId.toChatId(),
      recentRequesters: update.recent_requesters,
      requestsPending: update.requests_pending
    });
  };

  public saveChatInvite(hash: string, chatInvite: ChatInvite): ChatInvite {
    if(!chatInvite) {
      return chatInvite;
    }

    if((chatInvite as ChatInvite.chatInvitePeek).chat) {
      this.appChatsManager.saveApiChat((chatInvite as ChatInvite.chatInvitePeek).chat, true);
    }

    if(chatInvite._ === 'chatInvite' && chatInvite.photo) {
      chatInvite.photo = this.appPhotosManager.savePhoto(
        chatInvite.photo,
        {type: 'chatInvite', hash}
      ) || chatInvite.photo;
    }

    return chatInvite;
  }

  public exportChatInvite({
    chatId,
    expireDate,
    usageLimit,
    requestNeeded,
    title,
    stars
  }: {
    chatId: ChatId,
    expireDate?: number,
    usageLimit?: number,
    requestNeeded?: boolean,
    title?: string,
    stars?: number
  }) {
    return this.apiManager.invokeApi('messages.exportChatInvite', {
      peer: this.appChatsManager.getInputPeer(chatId),
      expire_date: expireDate,
      usage_limit: usageLimit,
      request_needed: requestNeeded,
      title,
      subscription_pricing: stars ? starsSubscriptionPricing(stars) : undefined
    });
  }

  public checkChatInvite(hash: string) {
    return this.apiManager.invokeApi('messages.checkChatInvite', {hash}).then((chatInvite) => {
      return this.appChatInvitesManager.saveChatInvite(hash, chatInvite);
    });
  }

  public importChatInvite(hash: string) {
    return this.apiManager.invokeApi('messages.importChatInvite', {hash})
    .then((result) => {
      const processed = this.appChatsManager.processChatInviteJoinResult(result);
      if(processed._ === 'chatInviteJoinWebView') {
        return processed;
      }

      // `updatesTooLong` omits chats but still triggers gap recovery.
      const chat = (processed as Updates.updates).chats?.[0];
      const isNew = chat && !this.appChatsManager.getChat(chat.id);
      this.apiUpdatesManager.processUpdateMessage(processed);
      if(isNew) this.appChatsManager.onChannelFirstJoined(chat.id);
      return chat.id;
    });
  }

  public requestChatJoinWebView(queryId: Long, themeParams?: DataJSON) {
    return this.apiManager.invokeApi('messages.requestChatJoinWebView', {
      query_id: queryId,
      theme_params: themeParams ?? this.apiManager.getThemeParams(),
      platform: 'web'
    });
  }

  /** `offsetDate` and `offsetLink` are sent together or not at all. */
  public getExportedChatInvites({
    chatId,
    revoked,
    adminId,
    limit = 50,
    offsetDate,
    offsetLink
  }: {
    chatId: ChatId,
    revoked?: boolean,
    adminId?: UserId,
    limit?: number,
    offsetDate?: number,
    offsetLink?: string
  }) {
    const hasOffset = offsetLink !== undefined;
    return this.apiManager.invokeApi('messages.getExportedChatInvites', {
      peer: this.appChatsManager.getInputPeer(chatId),
      admin_id: adminId ? this.appUsersManager.getUserInput(adminId) : {_: 'inputUserSelf'},
      limit,
      revoked,
      offset_date: hasOffset ? offsetDate ?? 0 : undefined,
      offset_link: offsetLink
    }).then((exportedChatInvites) => {
      this.appUsersManager.saveApiUsers(exportedChatInvites.users);
      return exportedChatInvites;
    });
  }

  public editExportedChatInvite({
    chatId,
    link,
    expireDate,
    usageLimit,
    requestNeeded,
    title,
    revoked
  }: {
    chatId: ChatId,
    link: string,
    expireDate?: number,
    usageLimit?: number,
    requestNeeded?: boolean,
    title?: string,
    revoked?: boolean
  }) {
    return this.apiManager.invokeApi('messages.editExportedChatInvite', {
      peer: this.appChatsManager.getInputPeer(chatId),
      revoked,
      link,
      expire_date: expireDate,
      usage_limit: usageLimit,
      request_needed: requestNeeded,
      title
    }).then((exportedChatInvite) => {
      this.appUsersManager.saveApiUsers(exportedChatInvite.users);

      // the revoked link is replaced by the new one for everything that hands out the chat link
      if(exportedChatInvite._ === 'messages.exportedChatInviteReplaced') {
        this.appProfileManager.setCachedChatInvite(chatId, exportedChatInvite.new_invite, link);
      }

      return exportedChatInvite;
    });
  }

  public deleteRevokedExportedChatInvites(chatId: ChatId, adminId?: UserId) {
    return this.apiManager.invokeApi('messages.deleteRevokedExportedChatInvites', {
      peer: this.appChatsManager.getInputPeer(chatId),
      admin_id: adminId ? this.appUsersManager.getUserInput(adminId) : {_: 'inputUserSelf'}
    });
  }

  public deleteExportedChatInvite(chatId: ChatId, link: string) {
    return this.apiManager.invokeApi('messages.deleteExportedChatInvite', {
      peer: this.appChatsManager.getInputPeer(chatId),
      link
    });
  }

  public getAdminsWithInvites(chatId: ChatId) {
    return this.apiManager.invokeApi('messages.getAdminsWithInvites', {
      peer: this.appChatsManager.getInputPeer(chatId)
    }).then((chatAdminsWithInvites) => {
      this.appUsersManager.saveApiUsers(chatAdminsWithInvites.users);
      return chatAdminsWithInvites;
    });
  }

  public getChatInviteImporters({
    chatId,
    limit = 50,
    offsetDate = 0,
    offsetUserId,
    link,
    q,
    requested
  }: {
    chatId: ChatId,
    limit?: number,
    offsetDate?: number,
    offsetUserId?: UserId,
    link?: string,
    q?: string,
    requested?: boolean
  }) {
    const offsetUser: InputUser = offsetUserId ? this.appUsersManager.getUserInput(offsetUserId) : {_: 'inputUserEmpty'};
    return this.apiManager.invokeApi('messages.getChatInviteImporters', {
      peer: this.appChatsManager.getInputPeer(chatId),
      limit,
      offset_date: offsetDate,
      offset_user: offsetUser,
      link,
      q,
      requested
    }).then((chatInviteImporters) => {
      this.appUsersManager.saveApiUsers(chatInviteImporters.users);
      return chatInviteImporters;
    });
  }

  /** Shows a chat's join-request queue as the server has it now; one that comes while the queue is read is newer and stays. */
  public async reloadPendingJoinRequests(chatId: ChatId) {
    const peerId = chatId.toPeerId(true);
    const revision = this.pendingJoinRequestsRevisions.get(peerId);
    const {count, importers} = await this.getChatInviteImporters({chatId, requested: true, limit: RECENT_REQUESTERS_LIMIT});
    if(this.pendingJoinRequestsRevisions.get(peerId) !== revision) {
      return;
    }

    this.apiUpdatesManager.processLocalUpdate({
      _: 'updatePendingJoinRequests',
      peer: this.appPeersManager.getOutputPeer(peerId),
      requests_pending: count,
      recent_requesters: importers.map((importer) => importer.user_id)
    });
  }
}
