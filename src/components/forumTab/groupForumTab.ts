import {Chat} from '@layer';
import {AppImManager} from '@lib/appImManager';
import tabId from '@config/tabId';
import apiManagerProxy from '@lib/apiManagerProxy';
import rootScope from '@lib/rootScope';
import {AutonomousForumTopicList} from '@components/autonomousDialogList/forumTopics';
import ButtonMenuToggle from '@components/buttonMenuToggle';
import {ChatType} from '@components/chat/chatType';
import showDeleteDialogPopup from '@components/popups/deleteDialog';
import AppSharedMediaTab from '@components/sidebarRight/tabs/sharedMediaTab';
import ForumTopicsSelection from '@components/forumTopicsSelection';
import SortedDialogList from '@components/sortedDialogList';
import wrapPeerTitle from '@components/wrappers/peerTitle';
import {ForumTab} from '@components/forumTab/forumTab';
import getGroupForumMembershipAction
from '@components/forumTab/getGroupForumMembershipAction';
import joinChat from '@components/chat/joinChat';
import {toastNew} from '@components/toast';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import {isForumTopic} from '@appManagers/utils/dialogs/isDialog';
import hasOwnAdminRight from '@appManagers/utils/chats/hasOwnAdminRight';


export class GroupForumTab extends ForumTab {
  protected selection: ForumTopicsSelection;

  syncInit(): void {
    super.syncInit();

    this.container.classList.add('topic-dialogs-override');

    const autonomousList = new AutonomousForumTopicList({peerId: this.peerId, appDialogsManager: hotReloadGuard.appDialogsManager});
    autonomousList.scrollable = this.scrollable;
    autonomousList.sortedList = new SortedDialogList({
      itemSize: 64,
      noAvatar: true,
      appDialogsManager: hotReloadGuard.appDialogsManager,
      scrollable: this.scrollable,
      managers: this.managers,
      log: this.log,
      requestItemForIdx: autonomousList.requestItemForIdx,
      onListShrinked: autonomousList.onListShrinked,
      indexKey: 'index_0',
      virtualFilterId: this.peerId
    });

    const list = autonomousList.sortedList.list;
    this.xd = autonomousList;

    this.selection = new ForumTopicsSelection({
      managers: this.managers,
      getHeader: () => this.header,
      getFilterId: () => this.peerId,
      getSortedList: () => autonomousList.sortedList,
      getDialogKey: (element) => autonomousList.getDialogKeyFromElement(element),
      listContainer: this.scrollable.container
    });
    this.listenerSetter.add(rootScope)('dialog_drop', (dialog) => {
      if(isForumTopic(dialog) && dialog.peerId === this.peerId) this.selection.deselectKey(dialog.id);
    });

    hotReloadGuard.appDialogsManager.setListClickListener({list, onFound: null, withContext: true, selection: this.selection});
    this.scrollable.append(list);
    autonomousList.bindScrollable();

    autonomousList.attachPinnedReorder(undefined, () => {
      const chat = apiManagerProxy.getChat(this.peerId.toChatId());
      return !!chat && hasOwnAdminRight(chat, 'manage_topics');
    });

    const getMembershipAction = () => {
      return getGroupForumMembershipAction(
        apiManagerProxy.getChat(this.peerId.toChatId())
      );
    };

    let joining = false;
    const join = async() => {
      if(joining) {
        return;
      }

      joining = true;
      try {
        await joinChat({
          peerId: this.peerId,
          managers: this.managers,
          appImManager: hotReloadGuard.appImManager
        });
      } catch(error) {
        console.error('join forum error', error);
        toastNew({langPackKey: 'Error.AnError'});
      } finally {
        joining = false;
      }
    };

    const btnMenu = ButtonMenuToggle({
      listenerSetter: this.listenerSetter,
      direction: 'bottom-left',
      buttons: [{
        icon: 'add',
        text: 'ForumTopic.Context.New',
        onClick: () => {
          hotReloadGuard.appSidebarLeft.createTab(hotReloadGuard.tabs.AppEditTopicTab).open({peerId: this.peerId});
        },
        separatorDown: true,
        verify: () => this.managers.appChatsManager.hasRights(this.peerId.toChatId(), 'manage_topics')
      }, {
        icon: 'info',
        text: 'ForumTopic.Context.Info',
        onClick: () => {
          AppSharedMediaTab.open(hotReloadGuard.appSidebarLeft, this.peerId);
        }
      }, {
        icon: 'message',
        text: 'ForumTopic.Context.ShowAsMessages',
        onClick: this.viewAsMessages,
        verify: () => {
          const chat = hotReloadGuard.appImManager.chat;
          return !chat || !hotReloadGuard.appImManager.isSamePeer(chat, this.getOptionsForMessages());
        }
      }, {
        icon: 'adduser',
        text: 'ForumTopic.Context.AddMember',
        onClick: () => {},
        verify: () => false && this.managers.appChatsManager.hasRights(this.peerId.toChatId(), 'invite_users')
      }, {
        icon: 'logout',
        danger: true,
        text: 'LeaveMegaMenu',
        onClick: () => {
          showDeleteDialogPopup(this.peerId, undefined, (promise) => {
            this._close();
          });
        },
        separator: true,
        verify: () => getMembershipAction() === 'leave'
      }, {
        icon: 'adduser',
        text: 'JoinByPeekGroupTitle',
        onClick: join,
        separator: true,
        verify: () => !joining && getMembershipAction() === 'join'
      }, {
        icon: 'adduser',
        text: 'ForumTopic.Context.ApplyToJoin',
        onClick: join,
        separator: true,
        verify: () => !joining && getMembershipAction() === 'request'
      }]
    });

    this.resetListAfterGap(false);

    this.listenerSetter.add(rootScope)('chat_update', (chatId) => {
      if(this.peerId !== chatId.toPeerId(true)) {
        return;
      }

      const chat = apiManagerProxy.getChat(chatId);
      if(!(chat as Chat.channel).pFlags.forum) {
        this._close();
      }
    });

    this.header.append(btnMenu);
  }

  async asyncInit(): Promise<void> {
    const managers = bindManagersToSession(this.managers);
    await super.asyncInit();

    const middleware = this.middlewareHelper.get();
    const peerId = this.peerId;

    managers.apiUpdatesManager.subscribeToChannelUpdates(this.peerId.toChatId(), tabId);
    middleware.onDestroy(() => {
      this.managers.apiUpdatesManager.unsubscribeFromChannelUpdates(this.peerId.toChatId(), tabId);
    });

    const peerTitlePromise = wrapPeerTitle({
      peerId,
      dialog: true,
      wrapOptions: {middleware}
    });

    const setStatusPromise = hotReloadGuard.appImManager.setPeerStatus({
      peerId,
      element: this.subtitle,
      needClear: true,
      useWhitespace: false,
      middleware,
      noTyping: true
    });

    return Promise.all([
      peerTitlePromise,
      setStatusPromise
    ]).then(([
      peerTitle,
      setStatus
    ]) => {
      if(!middleware()) {
        return;
      }

      this.title.append(peerTitle);
      setStatus?.();
    });
  }

  public getOptionsForMessages(): Parameters<AppImManager['isSamePeer']>[0] {
    return {
      peerId: this.peerId,
      type: ChatType.Chat
    };
  }

  public viewAsMessages = async() => {
    const chat = hotReloadGuard.appImManager.chat;
    const peerId = this.peerId;
    this._close();
    await this.managers.appChatsManager.toggleViewForumAsMessages(peerId.toChatId(), true);
    hotReloadGuard.appImManager[chat?.peerId === peerId ? 'setPeer' : 'setInnerPeer'](this.getOptionsForMessages());
  };
}
