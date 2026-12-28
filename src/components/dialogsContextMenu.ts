import type {Dialog} from '@appManagers/appMessagesManager';
import type {ForumTopic} from '@layer';
import type {AnyDialog} from '@lib/storages/dialogs';
import {findDialogListElement} from '@components/dialogElement';
import rootScope from '@lib/rootScope';
import {useAppSettings} from '@stores/appSettings';
import {ButtonMenuItemOptionsVerifiable} from '@components/buttonMenu';
import showDeleteDialogPopup from '@components/popups/deleteDialog';
import {i18n, LangPackKey, _i18n} from '@lib/langPack';
import {toastNew} from '@components/toast';
import showMutePopup from '@components/popups/mute';
import {TabManagers} from '@lib/managers';
import {CAN_HIDE_TOPIC, FOLDER_ID_ALL, FOLDER_ID_ARCHIVE, GENERAL_TOPIC_ID, REAL_FOLDER_ID, REAL_FOLDERS, REPLIES_PEER_ID, SERVICE_PEER_ID, VERIFICATION_CODES_BOT_ID} from '@appManagers/constants';
import showPinLimitReached from '@components/showPinLimitReached';
import createContextMenu from '@helpers/dom/createContextMenu';
import showChatPreviewPopup, {chatPreviewAnchorFromDialogRow} from '@components/popups/chatPreview';
import cancelEvent from '@helpers/dom/cancelEvent';
import IS_SHARED_WORKER_SUPPORTED from '@environment/sharedWorkerSupport';
import {isDialog, isForumTopic, isMonoforumDialog, isSavedDialog} from '@appManagers/utils/dialogs/isDialog';
import createSubmenuTrigger, {CreateSubmenuArgs} from '@components/createSubmenuTrigger';
import type AddToFolderDropdownMenu from '@components/addToFolderDropdownMenu';
import memoizeAsyncWithTTL from '@helpers/memoizeAsyncWithTTL';
import {MonoforumDialog} from '@lib/storages/monoforumDialogs';
import {openRemoveFeePopup} from '@components/chat/removeFee';
import apiManagerProxy from '@lib/apiManagerProxy';
import moveDialogsToFolder from '@components/moveDialogsToFolder';
import canRemoveCommunityPeer from '@appManagers/utils/communities/canRemovePeer';
import isCollapsedCommunity from '@appManagers/utils/communities/isCollapsedCommunity';
import type {
  CommunityLinkedPeerKind
} from '@appManagers/utils/communities/getCommunityLinkedPeerKind';
import type {
  CommunityDialog
} from '@appManagers/appCommunitiesManager';
import leaveCommunityWithConfirmation, {
  canLeaveCommunity
} from '@components/communities/leaveCommunity';
import clearHistoryWithConfirmation from '@components/clearHistory';
import canClearHistory from '@appManagers/utils/chats/canClearHistory';
import removeChatFromCommunityWithConfirmation
from '@components/communities/removeChatFromCommunity';
import {
  showCommunityMutePopup,
  unmuteCommunity
} from '@components/communities/communityMute';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import blockUserWithConfirmation, {unblockUser} from '@components/blockUser';

type CommunityChatMode = 'only' | 'expanded';

type DialogContextMenuButton = ButtonMenuItemOptionsVerifiable & {
  communityChat?: CommunityChatMode
};

export default class DialogsContextMenu {
  private buttons: DialogContextMenuButton[];

  private peerId?: PeerId;
  private filterId?: number;
  private threadId?: number;
  private monoforumParentPeerId?: PeerId;
  private dialog?: AnyDialog | MonoforumDialog;
  private topicRights?: Awaited<ReturnType<TabManagers['dialogsStorage']['getTopicRights']>>;
  private canDelete = false;
  private canRemoveFromCommunity = false;
  private communityId?: ChatId;
  private communityDialog?: CommunityDialog;
  private isCommunityDialog = false;
  private communityChatKind?: CommunityLinkedPeerKind;
  private isCommunityCollapsed = false;
  private li?: HTMLElement;
  private addToFolderMenu?: InstanceType<typeof AddToFolderDropdownMenu>;

  constructor(private managers: TabManagers, private options: {recentSearch?: boolean, useDialogFolder?: boolean} = {}) {

  }

  public attach(element: HTMLElement) {
    return createContextMenu({
      listenTo: element,
      buttons: this.getButtons(),
      onOpen: async(e, li) => {
        const managers = bindManagersToSession(this.managers);
        this.li = li;
        li.classList.add('menu-open');
        const peerId = li.dataset.peerId?.toPeerId();
        if(!peerId) {
          throw 'No peerId';
        }
        this.peerId = peerId;
        const communityId = li.dataset.communityId ?
          (+li.dataset.communityId).toChatId() :
          undefined;
        this.communityId = communityId;
        this.communityChatKind = li.dataset.communityChatKind as
          CommunityLinkedPeerKind | undefined;
        this.isCommunityDialog = !!communityId &&
          !this.communityChatKind &&
          peerId.toChatId() === communityId;
        this.communityDialog = this.isCommunityDialog && communityId ?
          apiManagerProxy.getCommunityDialog(communityId) :
          undefined;
        this.isCommunityCollapsed = !!this.communityChatKind && !!communityId &&
          isCollapsedCommunity(apiManagerProxy.getChat(communityId));
        this.threadId = Number(li.dataset.threadId) || undefined;
        this.monoforumParentPeerId = Number(li.dataset.monoforumParentPeerId) || undefined;

        if(li.dataset.isAllChats) {
          throw 'All chats dialog';
        }

        // * Android shows no context menu while rows are being selected: the press belongs to the
        // * selection, and on touch it is also what starts a reorder of the pinned block
        const selection = hotReloadGuard.appDialogsManager.getSelectionForRow(li);
        if(selection?.isSelecting && selection.canSelect(li)) {
          throw 'Selecting dialogs';
        }

        const dialog = this.dialog = this.isCommunityDialog ?
          undefined :
          this.monoforumParentPeerId ?
            await managers.monoforumDialogsStorage.getDialogByParent(this.monoforumParentPeerId, peerId):
            await managers.dialogsStorage.getAnyDialog(peerId, this.threadId);
        this.filterId = this.threadId ? undefined :
          this.options.useDialogFolder || this.options.recentSearch ?
            (dialog && isDialog(dialog) ? dialog.folder_id ?? 0 : 0) :
            hotReloadGuard.appDialogsManager.filterId;
        this.topicRights = dialog && isForumTopic(dialog) ? await managers.dialogsStorage.getTopicRights(dialog) : undefined;
        this.canDelete = await this.checkIfCanDelete();
        this.canRemoveFromCommunity = !!communityId &&
          canRemoveCommunityPeer(
            apiManagerProxy.getChat(communityId),
            apiManagerProxy.getPeer(peerId)
          );
      },
      onOpenBefore: async() => {
        this.buttons?.forEach(button => button?.onOpen?.());
        const peerId = this.peerId;
        const langPackKey: LangPackKey = this.threadId || !peerId ? 'Delete' : await this.managers.appPeersManager.getDeleteButtonText(peerId);
        const lastButton = this.buttons[this.buttons.length - 1];
        if(lastButton?.element) {
          lastButton.element.lastChild?.replaceWith(i18n(langPackKey));
        }
      },
      onClose: () => {
        this.buttons?.forEach(button => button?.onClose?.());
        this.li?.classList.remove('menu-open');

        this.li =
        this.peerId =
        this.dialog =
        this.filterId =
        this.threadId =
        this.monoforumParentPeerId =
        this.topicRights = undefined;
        this.canRemoveFromCommunity = false;
        this.communityId = undefined;
        this.communityDialog = undefined;
        this.isCommunityDialog = false;
        this.communityChatKind = undefined;
        this.isCommunityCollapsed = false;
      },
      findElement: (e) => {
        return findDialogListElement(e.target);
      }
    });
  }

  private getButtons() {
    if(this.buttons) {
      return this.buttons;
    }

    const [appSettings] = useAppSettings();
    this.buttons = [{
      icon: 'newtab',
      text: 'OpenInNewTab',
      onClick: (e: MouseEvent | TouchEvent) => {
        if(!this.li || !this.peerId) return;
        hotReloadGuard.appDialogsManager.openDialogInNewTab(this.li);
        if(this.options.recentSearch) {
          this.managers.appUsersManager.pushRecentSearch(this.peerId);
        }
        cancelEvent(e);
      },
      verify: () => IS_SHARED_WORKER_SUPPORTED &&
        !this.monoforumParentPeerId &&
        this.canOpenCommunityChat()
    }, {
      icon: 'topics',
      text: 'Community.View',
      onClick: () => {
        if(!this.peerId) return;
        hotReloadGuard.appDialogsManager.toggleForumTabByPeerId(
          this.peerId,
          true,
          false
        );
      },
      verify: () => this.isCommunityDialog
    }, {
      icon: 'eye',
      text: 'ChatList.Context.Preview',
      onClick: this.onPreviewClick,
      // a Community chat we only watch has no dialog of its own, but its history is
      // right there in the row — and shift+click already previews it
      verify: () => !!this.dialog || this.communityChatKind === 'viewable'
    }, {
      icon: 'topics',
      text: 'TopicViewAsTopics',
      onClick: () => {
        if(!this.peerId) return;
        hotReloadGuard.appImManager.toggleViewAsMessages(this.peerId, false);
      },
      // the flag outlives the forum it was set for, so ask the peer too
      verify: () => !!this.peerId && apiManagerProxy.isForum(this.peerId) &&
        !!(this.dialog && (this.dialog as Dialog).pFlags.view_forum_as_messages)
    }, {
      icon: 'topics',
      text: 'SavedViewAsChats',
      onClick: () => {
        if(!this.peerId) return;
        hotReloadGuard.appImManager.toggleViewAsMessages(this.peerId, false);
      },
      verify: () => this.peerId === rootScope.myId && !appSettings.savedAsForum && !this.threadId
    }, {
      icon: 'message',
      text: 'SavedViewAsMessages',
      onClick: () => {
        if(!this.peerId) return;
        hotReloadGuard.appImManager.toggleViewAsMessages(this.peerId, true);
      },
      verify: () => this.peerId === rootScope.myId && appSettings.savedAsForum && !this.threadId
    }, {
      icon: 'select',
      text: 'Message.Context.Select',
      onClick: () => {
        if(!this.li) return;
        hotReloadGuard.appDialogsManager.getSelectionForRow(this.li)?.toggleByElement(this.li);
      },
      verify: () => !!this.li && !!hotReloadGuard.appDialogsManager.getSelectionForRow(this.li)?.canSelect(this.li)
    }, {
      icon: 'unread',
      text: 'MarkAsUnread',
      onClick: this.onUnreadClick,
      verify: async() => !!this.dialog &&
        !!this.peerId &&
        !this.isCommunityDialog &&
        !this.threadId &&
        // * a forum shown as topics is read, never marked unread (as tdesktop's Thread::canToggleUnread)
        !(apiManagerProxy.isForum(this.peerId) && !(this.dialog as Dialog).pFlags.view_forum_as_messages) &&
        !(await this.managers.appMessagesManager.isDialogUnread(this.dialog))
    }, {
      icon: 'readchats',
      text: 'MarkAsRead',
      onClick: this.onUnreadClick,
      verify: () => this.isCommunityDialog ?
        !!(
          this.communityDialog?.unreadCount ||
          this.communityDialog?.unreadMarked
        ) :
        !!this.dialog &&
          this.managers.appMessagesManager.isDialogUnread(this.dialog)
    }, createSubmenuTrigger({
      options: {
        icon: 'folder',
        text: 'AddToFolder',
        communityChat: 'expanded',
        onClose: () => {
          this.addToFolderMenu?.controls.closeTooltip?.();
        },
        verify: () => !!this.dialog && isDialog(this.dialog) && (this.hasFilters() ?? false)
      },
      createSubmenu: this.createAddToFolderSubmenu
    }), {
      icon: 'pin',
      text: 'ChatList.Context.Pin',
      communityChat: 'expanded',
      onClick: this.onPinClick,
      verify: async() => {
        if(this.isCommunityDialog) {
          return !this.communityDialog?.pFlags.pinned;
        }
        const dialog = this.dialog;
        if(!dialog) return false;
        if(isMonoforumDialog(dialog)) return false;

        if(isSavedDialog(dialog)) {
          return !dialog.pFlags.pinned;
        }

        if(this.threadId && !this.topicRights?.canPin) {
          return false;
        }

        const peerId = isDialog(dialog) ? dialog.peerId ?? this.peerId : undefined;
        const isPinned = peerId !== undefined && this.filterId !== undefined && this.filterId > 1 ?
          !!(await this.managers.appMessagesManager.getFilter(this.filterId))?.pinnedPeerIds?.includes(peerId) :
          !!dialog.pFlags?.pinned;
        return !isPinned;
      }
    }, {
      icon: 'unpin',
      text: 'ChatList.Context.Unpin',
      communityChat: 'expanded',
      onClick: this.onPinClick,
      verify: async() => {
        if(this.isCommunityDialog) {
          return !!this.communityDialog?.pFlags.pinned;
        }
        const dialog = this.dialog;
        if(!dialog) return false;
        if(isMonoforumDialog(dialog)) return false;

        if(isSavedDialog(dialog)) {
          return !!dialog.pFlags.pinned;
        }

        if(this.threadId && !this.topicRights?.canPin) {
          return false;
        }

        const peerId = isDialog(dialog) ? dialog.peerId ?? this.peerId : undefined;
        const isPinned = peerId !== undefined && this.filterId !== undefined && this.filterId > 1 ?
          !!(await this.managers.appMessagesManager.getFilter(this.filterId))?.pinnedPeerIds?.includes(peerId) :
          !!dialog.pFlags?.pinned;
        return isPinned;
      }
    }, {
      icon: 'mute',
      text: 'ChatList.Context.Mute',
      onClick: this.onMuteClick,
      verify: async() => {
        const managers = bindManagersToSession(this.managers);
        if(this.isCommunityDialog) {
          if(!this.communityId) return false;
          // await it: the managers are async proxies, and `!promise` is always false
          return !(await managers.appCommunitiesManager
          .isCommunityMuted(this.communityId));
        }
        return !!this.dialog &&
          !!this.peerId &&
          !this.monoforumParentPeerId &&
          this.peerId !== rootScope.myId &&
          !(await managers.appNotificationsManager.isPeerLocalMuted({
            peerId: this.peerId,
            threadId: this.threadId
          }));
      }
    }, {
      icon: 'unmute',
      text: 'ChatList.Context.Unmute',
      onClick: this.onUnmuteClick,
      verify: () => {
        if(this.isCommunityDialog) {
          if(!this.communityId) return false;
          return this.managers.appCommunitiesManager
          .isCommunityMuted(this.communityId);
        }
        return !!this.dialog &&
          !!this.peerId &&
          !this.monoforumParentPeerId &&
          this.peerId !== rootScope.myId &&
          this.managers.appNotificationsManager.isPeerLocalMuted({
            peerId: this.peerId,
            threadId: this.threadId
          });
      }
    }, {
      icon: 'archive',
      text: 'Archive',
      communityChat: 'expanded',
      onClick: this.onArchiveClick,
      verify: () => !!this.dialog && isDialog(this.dialog) &&
        !this.threadId &&
        !this.monoforumParentPeerId &&
        this.dialog.folder_id !== FOLDER_ID_ARCHIVE &&
        this.peerId !== rootScope.myId &&
        this.peerId !== SERVICE_PEER_ID
    }, {
      icon: 'unarchive',
      text: 'Unarchive',
      communityChat: 'expanded',
      onClick: this.onArchiveClick,
      verify: () => !!this.dialog && isDialog(this.dialog) &&
        !this.threadId &&
        !this.monoforumParentPeerId &&
        this.dialog.folder_id === FOLDER_ID_ARCHIVE &&
        this.peerId !== rootScope.myId
    }, {
      icon: 'group',
      text: 'Community.ShowSeparately',
      onClick: () => {
        if(!this.communityId) return;
        this.managers.appCommunitiesManager.toggleCollapsedInDialogs(
          this.communityId,
          false
        ).catch((error) => {
          console.error('ungroup community error', error);
          toastNew({langPackKey: 'Error.AnError'});
        });
      },
      verify: () => this.isCommunityDialog
    }, {
      icon: 'logout',
      className: 'danger',
      text: 'Community.Leave',
      onClick: this.onLeaveCommunityClick,
      verify: () => this.isCommunityDialog && !!this.communityId && canLeaveCommunity(
        apiManagerProxy.getChat(this.communityId)
      )
    }, CAN_HIDE_TOPIC ? {
      icon: 'hide',
      text: 'Hide',
      onClick: this.onHideTopicClick,
      verify: () => {
        return !!this.topicRights?.canManage && (this.dialog as ForumTopic.forumTopic).id === GENERAL_TOPIC_ID;
      }
    } : undefined, {
      icon: 'lock',
      text: 'CloseTopic',
      onClick: this.onToggleTopicClick,
      verify: () => {
        return !!this.peerId && !apiManagerProxy.isBotforum(this.peerId) && !!this.topicRights?.canManage && !(this.dialog as ForumTopic.forumTopic).pFlags.closed;
      }
    }, {
      icon: 'lockoff',
      text: 'RestartTopic',
      onClick: this.onToggleTopicClick,
      verify: () => {
        return !!this.topicRights?.canManage && !!(this.dialog as ForumTopic.forumTopic).pFlags.closed;
      }
    }, {
      icon: 'dollar_circle',
      text: 'PaidMessages.ChargeFee',
      onClick: () => this.onToggleFeeClick(true),
      verify: () => this.verifyToggleFee(true)
    }, {
      icon: 'dollar_circle_x',
      text: 'PaidMessages.RemoveFee',
      onClick: () => this.onToggleFeeClick(false),
      verify: () => this.verifyToggleFee(false)
    }, {
      // NOT the trash: this unlinks the chat, it doesn't delete it — and the Delete item
      // right below would otherwise wear the very same icon
      icon: 'crossround',
      className: 'danger',
      text: 'Community.RemoveChat',
      communityChat: 'only',
      onClick: this.onRemoveFromCommunityClick,
      verify: () => this.canRemoveFromCommunity
    }, {
      icon: 'lock',
      text: 'BlockUser',
      onClick: () => {
        if(this.peerId) blockUserWithConfirmation({peerId: this.peerId});
      },
      verify: () => this.verifyBlock(false)
    }, {
      icon: 'lockoff',
      text: 'Unblock',
      onClick: () => {
        if(this.peerId) unblockUser(this.peerId);
      },
      verify: () => this.verifyBlock(true)
    }, {
      icon: 'crossround',
      text: 'DeleteFromRecent',
      onClick: () => {
        if(this.peerId) this.managers.appUsersManager.removeRecentSearch(this.peerId);
      },
      verify: () => !!this.options.recentSearch
    }, {
      icon: 'message_crossed',
      text: 'ClearHistory',
      onClick: this.onClearHistoryClick,
      verify: () => !!this.dialog &&
        !!this.peerId &&
        !this.threadId &&
        !this.monoforumParentPeerId &&
        canClearHistory(apiManagerProxy.getPeer(this.peerId))
    }, {
      icon: 'delete',
      className: 'danger',
      text: 'Delete',
      onClick: this.onDeleteClick,
      verify: () => this.canDelete
    }].filter(Boolean) as DialogContextMenuButton[];

    for(const button of this.buttons) {
      const verify = button.verify;
      button.verify = () => {
        if(this.communityChatKind) {
          if(button.communityChat === 'expanded' && this.isCommunityCollapsed) {
            return false;
          }
        } else if(button.communityChat === 'only') {
          return false;
        }

        return verify ? verify() : true;
      };
    }

    return this.buttons;
  }

  private createAddToFolderSubmenu = async({middleware}: CreateSubmenuArgs) => {
    const dialog = this.dialog;
    if(!dialog || !isDialog(dialog)) throw new Error('Cancelled');

    const {default: AddToFolderDropdownMenu, fetchDialogFilters} = await import('./addToFolderDropdownMenu');

    const filters = await fetchDialogFilters();

    if(!middleware()) throw new Error('Cancelled');

    const menu = new AddToFolderDropdownMenu;
    menu.feedProps({
      dialogs: [dialog],
      filters,
      currentFilter: () => hotReloadGuard.appDialogsManager.filterId,
      onNewDialogs: ([dialog]) => {
        this.dialog = dialog;
      },
      onCleanup: () => {
        this.addToFolderMenu = undefined;
      }
    });

    return this.addToFolderMenu = menu;
  };

  public hasAddToFolderOpen = () => !!this.addToFolderMenu;

  private canOpenCommunityChat = () => {
    return !this.communityChatKind ||
      this.communityChatKind === 'joined' ||
      this.communityChatKind === 'viewable';
  };

  private hasFilters = memoizeAsyncWithTTL(async() => {
    const filters = await this.managers.filtersStorage.getDialogFilters();
    return !!filters.filter(filter => !REAL_FOLDERS.has(filter.id)).length
  }, () => 1, 5_000);


  private async checkIfCanDelete() {
    const {dialog, peerId} = this;
    if(!dialog || !peerId) {
      return false;
    }

    const chat = await this.managers.appChatsManager.getChat(peerId.toChatId());
    if(chat?._ === 'channel' && chat?.pFlags?.monoforum && (chat?.pFlags?.left || chat?.pFlags?.creator)) return false;

    if(this.threadId) {
      if(isSavedDialog(dialog)) {
        return true;
      }

      return !!this.topicRights?.canDelete;
    }

    return true;
  }

  private onArchiveClick = async() => {
    const managers = bindManagersToSession(this.managers);
    const peerId = this.peerId;
    if(!peerId) return;
    const dialog = await managers.appMessagesManager.getDialogOnly(peerId);
    if(dialog) {
      moveDialogsToFolder([dialog.peerId ?? peerId], +!dialog.folder_id as REAL_FOLDER_ID, managers);
    }
  };

  private onHideTopicClick = () => {
    if(!this.peerId || !this.threadId) return;
    this.managers.appMessagesManager.editForumTopic({
      peerId: this.peerId,
      topicId: this.threadId,
      hidden: true
    });
  };

  private onToggleTopicClick = () => {
    if(!this.peerId || !this.threadId) return;
    this.managers.appMessagesManager.editForumTopic({
      peerId: this.peerId,
      topicId: this.threadId,
      closed: !(this.dialog as ForumTopic.forumTopic).pFlags.closed
    });
  };

  private onPinClick = () => {
    const {peerId, filterId, threadId, dialog} = this;
    if(this.isCommunityDialog) {
      if(!this.communityId) return;
      this.managers.appCommunitiesManager.toggleCommunityPin(
        this.communityId,
        !this.communityDialog?.pFlags.pinned
      ).catch((err: ApiError) => {
        showPinLimitReached(err, {filterId: FOLDER_ID_ALL});
      });
      return;
    }

    if(!peerId) return;
    const isSaved = !!dialog && isSavedDialog(dialog);
    this.managers.appMessagesManager.toggleDialogPin({
      peerId,
      filterId,
      topicOrSavedId: threadId
    }).catch((err: ApiError) => {
      showPinLimitReached(err, {filterId, isSaved, isTopic: !!threadId});
    });
  };

  private onUnmuteClick = () => {
    if(this.isCommunityDialog) {
      if(!this.communityId) return;
      unmuteCommunity(this.communityId, bindManagersToSession(this.managers));
      return;
    }

    if(!this.peerId) return;
    this.managers.appMessagesManager.togglePeerMute({peerId: this.peerId, mute: false, threadId: this.threadId});
  };

  private onMuteClick = () => {
    if(this.isCommunityDialog) {
      if(!this.communityId) return;
      showCommunityMutePopup(this.communityId);
      return;
    }

    if(!this.peerId) return;
    showMutePopup(this.peerId, this.threadId);
  };

  private onPreviewClick = () => {
    if(!this.peerId || !this.li) return;
    showChatPreviewPopup({
      peerId: this.monoforumParentPeerId || this.peerId,
      monoforumThreadId: this.monoforumParentPeerId ? this.peerId : undefined,
      threadId: this.threadId,
      lastMsgId: Number(this.li.dataset.mid) || undefined,
      anchor: chatPreviewAnchorFromDialogRow(this.li)
    });
  };

  private onUnreadClick = async() => {
    const managers = bindManagersToSession(this.managers);
    const {peerId, dialog} = this;
    if(this.isCommunityDialog) {
      if(!this.communityId) return;
      await managers.appCommunitiesManager.markCommunityRead(
        this.communityId
      );
      return;
    }

    if(!peerId || !dialog || (!isDialog(dialog) && !isForumTopic(dialog) && !isMonoforumDialog(dialog))) return;

    if(this.monoforumParentPeerId) {
      managers.appMessagesManager.markDialogUnread({
        peerId: this.monoforumParentPeerId,
        monoforumThreadId: peerId,
        read: !!dialog.unread_count
      });
    } else if(dialog.unread_count) {
      if(!this.threadId) {
        managers.appMessagesManager.markDialogUnread({peerId, read: true});
      } else {
        managers.appMessagesManager.readTopics({peerId, topicIds: [this.threadId]});
      }
    } else if(!this.threadId) {
      managers.appMessagesManager.markDialogUnread({peerId});
    }
  };

  private verifyToggleFee = async(requirePayment: boolean) => {
    const dialog = this.dialog;
    if(!this.monoforumParentPeerId || !dialog || dialog._ !== 'monoForumDialog') return false;

    const chat = await this.managers.appChatsManager.getChat(this.monoforumParentPeerId.toChatId());
    if(chat?._ !== 'channel' || !chat?.send_paid_messages_stars) return false;

    return requirePayment ? !!dialog.pFlags?.nopaid_messages_exception : !dialog.pFlags?.nopaid_messages_exception;
  };

  /**
   * tdesktop's chat list blocks someone who is not a contact from their row, and unblocks them there. Whether one
   * is blocked is known from their full profile, a block update or the blocked list: one not known yet reads as not
   * blocked, as in tdesktop (the menu waits for no request), and the manager looks them up for the next opening.
   */
  private verifyBlock = async(blocked: boolean) => {
    const {peerId, dialog} = this;
    if(
      !peerId ||
      !dialog ||
      !isDialog(dialog) ||
      this.threadId ||
      !peerId.isUser() ||
      peerId === rootScope.myId ||
      peerId === REPLIES_PEER_ID ||
      peerId === VERIFICATION_CODES_BOT_ID.toPeerId()
    ) {
      return false;
    }

    const user = apiManagerProxy.getUser(peerId.toUserId());
    if(!user || user.pFlags.contact || user.pFlags.deleted) {
      return false;
    }

    return await this.managers.appProfileManager.isUserKnownBlocked(peerId.toUserId()) === blocked;
  };

  private onToggleFeeClick = async(requirePayment: boolean) => {
    const peerId = this.peerId;
    const parentPeerId = this.monoforumParentPeerId;
    if(!peerId || !parentPeerId) return;

    try {
      await openRemoveFeePopup({peerId, parentPeerId, requirePayment, managers: bindManagersToSession(this.managers)})
    } catch{}
  }

  private onRemoveFromCommunityClick = () => {
    const communityId = this.communityId;
    const peerId = this.peerId;
    if(!communityId || !peerId) {
      return;
    }

    void removeChatFromCommunityWithConfirmation({
      communityId,
      peerId,
      managers: bindManagersToSession(this.managers)
    });
  };

  private onLeaveCommunityClick = () => {
    if(!this.communityId) return;
    void leaveCommunityWithConfirmation({
      communityId: this.communityId,
      managers: bindManagersToSession(this.managers)
    });
  };

  private onClearHistoryClick = () => {
    if(!this.peerId) return;
    void clearHistoryWithConfirmation({
      peerId: this.peerId,
      managers: bindManagersToSession(this.managers)
    });
  };

  private onDeleteClick = () => {
    if(!this.peerId) return;
    showDeleteDialogPopup(
      this.peerId,
      undefined,
      undefined,
      this.threadId,
      this.monoforumParentPeerId
    );
  };
}
