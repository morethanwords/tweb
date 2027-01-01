import type {MyDialogFilter} from '@lib/storages/filters';
import type {Dialog, ForumTopic, MyMessage, RequestHistoryOptions, SavedDialog} from '@appManagers/appMessagesManager';
import type {MyDocument} from '@appManagers/appDocsManager';
import type {State, StateSettings} from '@config/state';
import type {AnyDialog} from '@lib/storages/dialogs';
import type {CustomEmojiRendererElement} from '@customEmoji/renderer';
import PopupElementTsx from '@components/popups/indexTsx';
import DialogsContextMenu from '@components/dialogsContextMenu';
import DialogsSelection from '@components/dialogsSelection';
import type {DialogsSelectionBase} from '@components/dialogsSelectionBase';
import DotRenderer from '@components/dotRenderer';
import {setChatListForumOpen, useChatListNarrow, useFolderTagsShown} from '@stores/folderTags';
import {horizontalMenuObjArgs} from '@components/horizontalMenu';
import Scrollable from '@components/scrollable';
import {ScrollableContextValue} from '@components/scrollable2';
import {IS_MOBILE_SAFARI} from '@environment/userAgent';
import {logger, LogTypes} from '@lib/logger';
import rootScope from '@lib/rootScope';
import canOpenFolder from '@lib/canOpenFolder';
import appImManager, {AppImManager} from '@lib/appImManager';
import {APP_TABS} from '@lib/appColumns';
import Button from '@components/button';
import SetTransition from '@components/singleTransition';
import {MyDraftMessage} from '@appManagers/appDraftsManager';
import {MOUNT_CLASS_TO} from '@config/debug';
import Modes from '@config/modes';
import {changeTitleEmojiColor} from '@components/peerTitle';
import I18n, {FormatterArguments, i18n, LangPackKey, _i18n} from '@lib/langPack';
import findUpClassName from '@helpers/dom/findUpClassName';
import findUpTag from '@helpers/dom/findUpTag';
import lottieLoader from '@lib/lottie/lottieLoader';
import warmFirstInteractions from '@lib/warmFirstInteractions';
import wrapPhoto from '@components/wrappers/photo';
import {AppArchivedTab, AppEditFolderTab} from '@components/solidJsTabs/tabs';
import appSidebarLeft from '@components/sidebarLeft';
import {attachClickEvent, simulateClickEvent} from '@helpers/dom/clickEvent';
import positionElementByIndex from '@helpers/dom/positionElementByIndex';
import whichChild from '@helpers/dom/whichChild';
import attachTabList from '@helpers/dom/tabList';
import {getAnimatedOptions} from '@helpers/dom/crossfadeContent';
import liteMode from '@helpers/liteMode';
import highlightText from '@helpers/dom/textHighlight';
import ConnectionStatusComponent from '@components/connectionStatus';
import {renderImageFromUrlPromise} from '@helpers/dom/renderImageFromUrl';
import {doubleRaf, fastRafPromise} from '@helpers/schedulers';
import IS_TOUCH_SUPPORTED from '@environment/touchSupport';
import handleTabSwipe from '@helpers/dom/handleTabSwipe';
import {ChatlistContacts, createChatlistContacts} from '@components/sidebarLeft/chatlistContacts';
import {setSendingStatus} from '@components/sendingStatus';
import {FOLDER_ID_ALL, FOLDER_ID_ARCHIVE, NULL_PEER_ID, REAL_FOLDERS} from '@appManagers/constants';
import {ChatlistsChatlistUpdates, DialogFilter, Message, MessageMedia, MessageReplyHeader, Photo} from '@layer';
import mediaSizes from '@helpers/mediaSizes';
import appNavigationController, {NavigationItem} from '@components/appNavigationController';
import appMediaPlaybackController from '@components/appMediaPlaybackController';
import {AppManagers, TabManagers} from '@lib/managers';
import appSidebarRight from '@components/sidebarRight';
import choosePhotoSize from '@appManagers/utils/photos/choosePhotoSize';
import renderDialogSubtitleParts from '@components/wrappers/dialogSubtitle';
import wrapMessageForReply from '@components/wrappers/messageForReply';
import getMessageForReplyContent from '@components/wrappers/messageForReplyContent';
import wrapPeerTitle from '@components/wrappers/peerTitle';
import isMessageRestricted, {isMessageSensitive} from '@appManagers/utils/messages/isMessageRestricted';
import getMediaFromMessage from '@appManagers/utils/messages/getMediaFromMessage';
import getGroupedText from '@appManagers/utils/messages/getGroupedText';
import getMessageSenderPeerIdOrName from '@appManagers/utils/messages/getMessageSenderPeerIdOrName';
import wrapStickerEmoji from '@components/wrappers/stickerEmoji';
import getProxiedManagers from '@lib/getProxiedManagers';
import deferredPromise, {CancellablePromise} from '@helpers/cancellablePromise';
import middlewarePromise from '@helpers/middlewarePromise';
import appDownloadManager from '@lib/appDownloadManager';
import groupCallsController from '@lib/calls/groupCallsController';
import callsController from '@lib/calls/callsController';
import conferenceInvitesController from '@lib/calls/conferenceInvitesController';
import cancelEvent from '@helpers/dom/cancelEvent';
import noop from '@helpers/noop';
import pause from '@helpers/schedulers/pause';
import apiManagerProxy from '@lib/apiManagerProxy';
import indexOfAndSplice from '@helpers/array/indexOfAndSplice';
import {getMiddleware, MiddlewareHelper} from '@helpers/middleware';
import getMessageThreadId from '@appManagers/utils/messages/getMessageThreadId';
import formatNumber from '@helpers/number/formatNumber';
import {onFolderLayoutSettled} from '@lib/bootSnapshot';
import {LIST_HELD_CLASS} from '@lib/bootSnapshot/pageMarks';
import AppSharedMediaTab from '@components/sidebarRight/tabs/sharedMediaTab';
import {dispatchHeavyAnimationEvent} from '@hooks/useHeavyAnimationCheck';
import shake from '@helpers/dom/shake';
import getServerMessageId from '@appManagers/utils/messageId/getServerMessageId';
import {AppChatFoldersTab} from '@components/solidJsTabs/tabs';
import eachTimeout from '@helpers/eachTimeout';
import showSharedFolderInvitePopup from '@components/popups/sharedFolderInvite';
import showChatPreviewPopup, {chatPreviewAnchorFromDialogRow} from '@components/popups/chatPreview';
import showLimitPopup from '@components/popups/limit';
import StoriesList from '@components/stories/list';
import {render} from 'solid-js/web';
import Icon from '@components/icon';
import {isDialog, isForumTopic, isMonoforumDialog, isSavedDialog} from '@appManagers/utils/dialogs/isDialog';
import isFolderListKnown from '@appManagers/utils/dialogs/isFolderListKnown';
import {ChatType} from '@components/chat/chatType';
import rtmpCallsController from '@lib/calls/rtmpCallsController';
import IS_LIVE_STREAM_SUPPORTED from '@environment/liveStreamSupport';
import createFolderContextMenu from '@helpers/dom/createFolderContextMenu';
import {useAppSettings} from '@stores/appSettings';
import {unwrap} from 'solid-js/store';
import wrapMediaSpoiler from '@components/wrappers/mediaSpoiler';
import type {MonoforumDialog} from '@lib/storages/monoforumDialogs';
import {renderPendingSuggestion} from '@components/sidebarLeft/pendingSuggestion';
import {renderNewAuthorization} from '@components/sidebarLeft/newAuthorization';
import {renderUnreadOnlyBar} from '@components/sidebarLeft/unreadOnlyBar';
import useChatListUnreadOnly from '@stores/chatListUnreadOnly';
import {useHasFolders} from '@stores/foldersSidebar';
import {useAppState} from '@stores/appState';
import {getServerTimeOffset} from '@stores/serverTime';
import {BADGE_TRANSITION_TIME} from '@components/autonomousDialogList/constants';
import {AutonomousDialogList} from '@components/autonomousDialogList/dialogs';
import {PossibleDialog, setDialogTyping} from '@components/autonomousDialogList/base';
import {ForumTab} from '@components/forumTab/forumTab';
import findForumTabByPeerId from '@components/forumTab/findForumTabByPeerId';
import shouldOpenForumAsNavigationTab from '@components/forumTab/communityOpenMode';
import isCommunityChat from '@appManagers/utils/communities/isCommunity';
import canManageDirectMessages from '@appManagers/utils/chats/canManageDirectMessages';
import {getCommunityPeerSubtitle} from '@components/communities/communityPeerStatus';
import {fillForumTabRegister} from '@components/forumTab/fillRegister';
import LazyLoadQueue from '@components/lazyLoadQueue';
import {fastSmoothScrollToStart} from '@helpers/fastSmoothScroll';
import ArchiveDialog, {archiveDialogTagName} from '@components/archiveDialog';
import {createArchiveDialogContextMenu} from '@components/archiveDialogContextMenu';
import {children, createEffect, createRoot, createSignal, on, onCleanup, untrack} from 'solid-js';
import useFolders from '@stores/folders';
import FoldersTabs from '@components/foldersTabs';
import clamp from '@helpers/number/clamp';
import debounce from '@helpers/schedulers/debounce';
import confirmationPopup from '@components/confirmationPopup';
import ListenerSetter from '@helpers/listenerSetter';
import type {PopupPeerHandle} from '@components/popups/peer';
import {toastNew} from '@components/toast';
import {
  renderChatlistTopNotification,
  type ChatlistTopNotificationController
} from '@components/sidebarLeft/chatlistTopNotification';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {hotHost, HotHost} from '@helpers/hotModule';
import {DialogElement, findDialogListElement, getDialogElementChat, setPromiseMiddleware, disposeTextHighlight, setDialogSubtitle, isRenderedSubtitleIntact, getFolderTitleTextColor} from '@components/dialogElement';
import setDialogTime from '@components/setDialogTime';
import type {DialogDom, DialogElementOptions} from '@components/dialogElement';
import createStyleRule from '@helpers/dom/createStyleRule';
import forgetSettledRequest from '@helpers/forgetSettledRequest';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import {getManagersSession, isSessionLeaving} from '@lib/accounts/getCurrentAccount';
import getFolderTabsOrder from '@appManagers/utils/dialogs/getFolderTabsOrder';

const MIN_DIALOGS_WITHOUT_CONTACTS = 10;

type FilterRendered = {
  id: number,
  container: HTMLElement,
  scrollable: Scrollable,
  lastEmptyChatlistCheck?: number,
  topNotification?: ChatlistTopNotificationController,
  topNotificationContainer?: HTMLElement,
  topNotificationData?: {
    _: 'chatlistUpdates',
    chatlistUpdates: ChatlistsChatlistUpdates
  }
};

type GetDialogOptions = {
  threadOrSavedId?: number;
  monoforumParentPeerId?: number;
};

type InitDialogAdditionalOptions = {
  isBatch?: boolean,
  dialog?: AnyDialog,
  lastMessage?: MyMessage,
  onInitPromise?: (promise: Promise<unknown>) => void
};

const TEST_TOP_NOTIFICATION = true ? undefined : (): ChatlistsChatlistUpdates => ({
  _: 'chatlists.chatlistUpdates',
  chats: [],
  users: [],
  missing_peers: [{
    _: 'peerUser',
    user_id: rootScope.myId.toUserId()
  }]
});


const SELECTION_BY_LIST: WeakMap<HTMLElement, DialogsSelectionBase> = new WeakMap();

const PLAYBACK_CHOICES: (keyof StateSettings['playbackParams'])[][] = [
  ['volume', 'boost', 'muted'],
  ['playbackRate', 'playbackRates'],
  ['loop', 'round']
];

export class AppDialogsManager {
  public chatsContainer = document.getElementById('chatlist-container') as HTMLDivElement;

  public selection = new DialogsSelection({
    managers: rootScope.managers,
    // the bar stands in for the header of whichever sidebar tab the list on screen lives in
    getHeader: () => {
      const tab = findUpClassName(this.xd?.sortedList?.list, 'sidebar-slider-item') ||
        appSidebarLeft.sidebarEl.querySelector('.item-main');
      return tab?.querySelector('.sidebar-header')!;
    },
    getFilterId: () => this.filterId,
    getSortedList: () => this.xd?.sortedList,
    getDialogKey: (element) => this.xd?.getDialogKeyFromElement(element),
    isListNarrow: () => this.isChatListNarrow(),
    // the archive is a tab of its own beside the main one, so the drag is listened for over both
    listContainer: this.chatsContainer?.closest<HTMLElement>('.sidebar-slider')!
  });

  private log = logger('DIALOGS', LogTypes.Log | LogTypes.Error | LogTypes.Warn | LogTypes.Debug);

  public contextMenu: DialogsContextMenu;

  public filterId: number;
  public folders: {[k in 'menu' | 'container' | 'menuScrollContainer' | 'menuGradient']: HTMLElement} = {
    menu: undefined!,
    menuScrollContainer: undefined!,
    menuGradient: undefined!,
    container: document.getElementById('folders-container')!
  };
  private filtersRendered: {
    [filterId: string]: FilterRendered
  } = {};
  private showFiltersPromise: Promise<void> | undefined;

  private lastActiveElements: Set<HTMLElement> = new Set();

  private contactsPlaceholder: ChatlistContacts | undefined;

  private initedListeners = false;

  public onListLengthChange: () => void;
  private allChatsIntlElement: I18n.IntlElement;

  private emptyDialogsPlaceholderSubtitle: I18n.IntlElement;
  private updateContactsLengthPromise: Promise<number> | undefined;

  private filtersNavigationItem: NavigationItem | undefined;

  private managers: TabManagers;

  /** handed to `pickFolder` through the tabs' slider, which calls it at once: the start it is of, and whether it only marks the tab of the list on screen */
  private startPick: {start: AppDialogsManager['startAttempt'], marking?: boolean} | undefined;
  /** the folder whose list the start shows before its tab is there (`onStateLoaded`); the first folder is always within the limit of folders, so nothing is asked for it */
  private startFolderId: number | undefined;
  private filterIdBeforeStart: number;
  /** holds the chat list unseen until the folders' tabs are over it or, when the first folder is not known yet, until its list is open (`onStateLoaded`, `onTabChange`); `shown` settles as it is lifted, the held skeleton stays up until then (`placeholderUntilShown`) */
  private listGate: {folderId?: number, shown: CancellablePromise<void>} | undefined;
  private foldersSlider: ReturnType<typeof horizontalMenuObjArgs>;
  public isFirstDialogsLoad: boolean;

  private stateMiddlewareHelper: MiddlewareHelper;
  /**
   * The start of the chat list under way (`onStateLoaded`); one start replaces another (state cleared, account switch,
   * session ending). Every wait of a start changes the UI after it only while `isStartCurrent(start)`, else does nothing
   * at all: the gate, open folder and tab are the newer start's. The first page is its list's own: the pick clears the
   * list (`clear`), which calls off a page on its way. A folder removed while a start waits is gone from the tabs (the
   * store listens before it reads them, `hydrateFilters`) and from the lists: the pick takes the folder at its place then
   */
  private startAttempt: {middleware: ReturnType<MiddlewareHelper['get']>, managers: AppManagers} | undefined;

  private forumsTabs: Map<PeerId, ForumTab>;
  private forumsSlider: HTMLElement;
  private forumTabByPeerIdPromises = new Map<PeerId, Promise<void>>();
  private openForumTab: ForumTab | undefined;
  private forumNavigationItem: NavigationItem | undefined;

  public xd: AutonomousDialogList;
  public xds: {[filterId: number]: AutonomousDialogList} = {};
  private listRefillAnimations: Animation[] = [];
  private listRefillGeneration = 0;
  private unreadOnlyBarShown = createSignal(false);
  private unreadOnlyBarContainer: HTMLElement;
  private listCover: HTMLElement;

  public cancelChatlistUpdatesFetching: (() => void) | undefined;
  public fetchChatlistUpdates: (() => void) | undefined;

  private storiesListContainer: HTMLDivElement;
  private bottomPart: HTMLDivElement;
  private disposeStories: (() => void) | undefined;
  public resizeStoriesList: (() => void) | undefined;

  private suggestionContainer: HTMLElement;
  private authorizationContainer: HTMLElement;
  private foldersOverlay: HTMLElement;

  private lazyLoadQueue: LazyLoadQueue;

  public start() {
    const managers = this.managers = getProxiedManagers();

    this.contextMenu = new DialogsContextMenu(managers);
    this.stateMiddlewareHelper = getMiddleware();
    this.lazyLoadQueue = new LazyLoadQueue(5, true);

    this.onListLengthChange = () => void this._onListLengthChange();

    const bottomPart = this.bottomPart = document.createElement('div');
    bottomPart.classList.add('connection-status-bottom');
    bottomPart.append(this.folders.container);

    // Single absolute overlay above the chatlist hosting every panel there; the panels flow naturally inside, so a new
    // panel above the tabs stacks instead of overlapping (see _leftSidebar.scss)
    this.foldersOverlay = document.createElement('div');
    this.foldersOverlay.classList.add('chatlist-overlay');
    bottomPart.prepend(this.foldersOverlay);

    this.listCover = document.createElement('div');
    this.listCover.classList.add('chatlist-cover');

    // .folders-scrollable reads var(--chatlist-overlay-height) for its padding-top. Given to the scrollables alone: set on
    // the container, it restyled the whole chat list on every frame a plate in the overlay grew or shrank (createStyleRule)
    const overlayHeightRule = createStyleRule(bottomPart, '#folders-container .folders-scrollable');
    new ResizeObserver((entries) => {
      const height = entries[0].borderBoxSize?.[0]?.blockSize ?? entries[0].contentRect.height;
      overlayHeightRule.set('--chatlist-overlay-height', height + 'px');
    }).observe(this.foldersOverlay);

    const storiesListContainer = this.storiesListContainer = document.createElement('div');
    storiesListContainer.classList.add('stories-list');

    fillForumTabRegister();

    this.forumsTabs = new Map();
    this.forumsSlider = document.createElement('div');
    this.forumsSlider.classList.add('topics-slider');

    this.chatsContainer.parentElement?.parentElement?.append(this.forumsSlider);

    if(IS_TOUCH_SUPPORTED) {
      handleTabSwipe({
        element: this.folders.container,
        onSwipe: (xDiff) => {
          const folders = useFolders();
          const prevIndex = folders.selectedFolderIndex();
          const newIndex = clamp(
            xDiff < 0 ? prevIndex + 1 : prevIndex - 1,
            0,
            folders.folderItems.length - 1
          );
          folders.onClick()?.(newIndex);
        },
        verifyTouchTarget: () => {
          return !this.forumTab;
        }
      });
    }

    this.allChatsIntlElement = new I18n.IntlElement({
      key: 'FilterAllChatsShort'
    });

    rootScope.addEventListener('state_cleared', () => {
      this.setUnreadOnly(false);
      const clearCurrent = REAL_FOLDERS.has(this.filterId);
      this.xd.loadedDialogsAtLeastOnce = false;
      this.isFirstDialogsLoad = true;
      this.showFiltersPromise = undefined;

      if(clearCurrent) this.refillList();

      this.onStateLoaded(useAppState()[0]);
    });

    this.renderFoldersTabs();

    const unreadOnlyBarContainer = this.unreadOnlyBarContainer = document.createElement('div');
    this.foldersOverlay.append(unreadOnlyBarContainer);
    renderUnreadOnlyBar(unreadOnlyBarContainer, {
      shown: this.unreadOnlyBarShown[0],
      onShowAll: () => this.showAllChatsFrom(unreadOnlyBarContainer)
    });

    const [appState] = useAppState();
    const [appSettings, setAppSettings] = useAppSettings();
    appMediaPlaybackController.setPlaybackParams(unwrap(appSettings.playbackParams));
    // Persist the normalized params back: `setPlaybackParams` clamps a stale volume > 1 and moves the excess into the
    // voice-only `boost`, rewriting a corrupted stored value (e.g. 1.04) instead of waiting for a change.
    setAppSettings('playbackParams', appMediaPlaybackController.getPlaybackParams());
    appMediaPlaybackController.addEventListener('playbackParams', (params, changed) => {
      // only what was changed here, with what makes one choice with it: the player does not follow the rest, which
      // another tab may have changed since
      PLAYBACK_CHOICES.find((keys) => keys.includes(changed))!.forEach((key) => {
        // every save is told to all the tabs, and the volume is dragged
        if(key === changed || params[key] !== appSettings.playbackParams[key]) setAppSettings('playbackParams', key, params[key]);
      });
    });

    mediaSizes.addEventListener('resize', () => {
      this.changeFiltersAllChatsKey();
    });

    this.chatsContainer.append(bottomPart);

    setTimeout(() => {
      lottieLoader.loadLottieWorkers();
    }, 200);

    PopupElementTsx.MANAGERS = rootScope.managers = managers;
    appDownloadManager.construct(managers);
    appDownloadManager.showPollCancelConfirmation = (randomId: string) => this.showPollCancelConfirmation(randomId);
    appSidebarLeft.construct(managers);
    appSidebarRight.construct(managers);
    groupCallsController.construct(managers);
    callsController.construct(managers);
    conferenceInvitesController.construct(managers);
    appImManager.construct(managers);
    if(IS_LIVE_STREAM_SUPPORTED) rtmpCallsController.construct(managers);
    new ConnectionStatusComponent().construct(managers, this.chatsContainer, appSidebarLeft.title);

    this.xd = this.xds[this.filterId];

    appSidebarLeft.onCollapsedChange();
    this.onStateLoaded(appState);
  }

  /** The lists of this account go (every folder but All, whose list is emptied) with the forum tabs, the stories and the selection made in them; the switch drops the navigation entries they pushed */
  public closeForAccountSwitch() {
    this.stateMiddlewareHelper.clean();
    this.startAttempt = undefined;
    this.selection.cancelSelection();
    this.cancelChatlistUpdatesFetching?.();
    this.cancelChatlistUpdatesFetching =
      this.fetchChatlistUpdates =
      undefined;

    this.forumsTabs.forEach((forumTab) => forumTab.onCloseAfterTimeout());
    this.forumsTabs.clear();
    this.forumTabByPeerIdPromises.clear();
    if(this.forumTab) {
      this.forumTab = undefined;
      appSidebarLeft.sidebarEl.classList.remove('is-forum-visible');
      this.onSomeDrawerToggle?.();
      this.onChatListNarrowChange();
    }

    this.forumNavigationItem =
      this.filtersNavigationItem =
      undefined;

    this.disposeStories?.();
    this.disposeStories =
      this.resizeStoriesList =
      undefined;

    this.contactsPlaceholder && this.removeContactsPlaceholder();
    this.updateContactsLengthPromise = undefined;
    this.lastActiveElements.clear();

    for(const id in this.filtersRendered) {
      +id !== FOLDER_ID_ALL && this.destroyFilter(+id);
    }

    // the start of this account's list may be cut short before it showed it (`onStateLoaded`): the next account's starts
    // with nothing held unseen, and no tab merely marked
    this.listGate && this.liftListGate(this.listGate);
    this.startPick = undefined;
    this.startFolderId = undefined;

    useFolders().resetForAccountSwitch();
    this.filterId = FOLDER_ID_ALL;
    this.xd = this.xds[FOLDER_ID_ALL];
    this.xd.clear();
  }

  /** All goes too, with what it keeps besides its rows: nothing of the account stays behind the lock screen */
  public closeForLock() {
    this.closeForAccountSwitch();
    this.destroyFilter(FOLDER_ID_ALL);
  }

  public openAfterAccountSwitch() {
    // All is made anew rather than refilled: its list keeps more of the account than its rows (the archive above them,
    // the communities projected into it) and fetches it as it is made
    this.filtersRendered[FOLDER_ID_ALL] && this.destroyFilter(FOLDER_ID_ALL);
    this.addAllChatsFilter();
    this.xd = this.xds[FOLDER_ID_ALL];

    appSidebarLeft.onCollapsedChange();
    this.isFirstDialogsLoad = true;
    this.showFiltersPromise = undefined;
    this.onStateLoaded(useAppState()[0]);
    // an account without folders adds none, and nothing else would hide the previous one's tabs
    this.onFiltersLengthChange();
  }

  private addAllChatsFilter() {
    this.addFilter({
      id: FOLDER_ID_ALL,
      title: {_: 'textWithEntities', text: '', entities: []},
      localId: FOLDER_ID_ALL
    });
  }

  private destroyFilter(filterId: number) {
    const elements = this.filtersRendered[filterId];
    elements.topNotification?.dispose();
    elements.container.remove();

    this.xds[filterId].destroy();
    delete this.xds[filterId];
    delete this.filtersRendered[filterId];
  }

  private renderFoldersTabs() {
    createRoot((dispose) => {
      let scrollableContext: ScrollableContextValue;
      const element = FoldersTabs({
        scrollableProps: {
          class: 'folders-tabs-scrollable hide',
          ref: (ref) => {
            this.folders.menuScrollContainer = ref;
          },
          scrollableProps: {
            contextRef: (ref) => scrollableContext = ref
          }
        },
        menuProps: {
          id: 'folders-tabs',
          ref: (ref) => {
            this.folders.menu = ref;
            this.onRef(scrollableContext);
          }
        },
        gradientProps: {
          className: 'folders-tabs-gradient',
          color: 'surface',
          smaller: true,
          ref: (ref) => {
            this.folders.menuGradient = ref;
            ref.classList.add('hide');
          }
        }
      });

      const elements = children(() => element).toArray() as HTMLElement[];
      if(this.unreadOnlyBarContainer) this.unreadOnlyBarContainer.before(...elements);
      else this.foldersOverlay.append(...elements);

      if(import.meta.hot) {
        const host: HotHost = {whole: true, rerender: () => {
          const {filterId, folders: {menuScrollContainer, menuGradient}} = this;
          dispose();
          elements.forEach((element) => element.remove());
          this.renderFoldersTabs();
          this.folders.menuScrollContainer.classList.toggle('hide', menuScrollContainer.classList.contains('hide'));
          this.folders.menuGradient.classList.toggle('hide', menuGradient.classList.contains('hide'));
          this.setFilterId(filterId);
          // marks its tab alone: a click on it would close what is open over the list
          this.pickForStart(undefined, useFolders().selectedFolderIndex(), true);
        }};
        elements.forEach((element) => hotHost(import.meta.hot, element, host));
      }
    });
  }

  private onRef(scrollableContext: ScrollableContextValue) {
    this.setFilterId(FOLDER_ID_ALL);
    // a hot update makes the tabs anew over the lists there are, in the order they are in
    if(!this.filtersRendered[FOLDER_ID_ALL]) this.addAllChatsFilter();

    const {setOnClick} = useFolders();
    const selectFolderByIndex = (index: number) => this.pickFolder(index);

    this.foldersOverlay.append(this.folders.menuScrollContainer);
    const listenerSetter = new ListenerSetter();
    onCleanup(() => listenerSetter.removeAll());
    const selectTab = horizontalMenuObjArgs({
      listenerSetter,
      tabs: this.folders.menu,
      content: this.folders.container,
      onClick: selectFolderByIndex,
      onTransitionEnd: () => {
        for(const folderId in this.xds) {
          if(+folderId !== this.filterId) {
            this.xds[folderId].clear();
          }
        }
      },
      scrollableX: scrollableContext,
      onChange: ({element, active}) => {
        const renderer = element?.querySelector<CustomEmojiRendererElement>('custom-emoji-renderer-element');
        renderer?.setTextColor(getFolderTitleTextColor(active));
      }
    });

    this.foldersSlider = selectTab;
    setOnClick(() => selectTab);

    createFolderContextMenu({
      appSidebarLeft,
      appDialogsManager: this,
      AppChatFoldersTab,
      AppEditFolderTab,
      managers: this.managers,
      className: 'menu-horizontal-div-item',
      listenTo: this.folders.menu
    });
  }

  private async pickFolder(index: number) {
    const {setSelectedFolderId, getFolderIndex, onClick, folderItems} = useFolders();
    const hadTab = !!folderItems[index];
    // the folder at that place: its tab, or, before the tabs come, for the start's own pick its first folder, if it is
    // still there (any other pick then is of All: the open folder removed, the folder limit lowered)
    const folderAt = () => folderItems[index]?.filter.id ?? (
      !index && this.filterId === -1 && this.startFolderId !== undefined && this.filtersRendered[this.startFolderId] ? this.startFolderId : FOLDER_ID_ALL
    );
    let id = folderAt();
    const wasFilterId = this.filterId;
    const startPick = this.startPick;
    this.startPick = undefined;
    const isMarking = !!startPick?.marking;
    if(isMarking && wasFilterId === id) {
      return;
    }

    // the start's own pick of the first folder is within the limit; one that cannot open shows a list held unseen until
    // the first folder's is open as it is. A pick of a start (the start's own, or one made while the start has no folder
    // open) is of that start: one replaced while it waited changes nothing (`startAttempt`)
    const start = startPick ? startPick.start : wasFilterId === -1 ? this.startAttempt : undefined;
    // the open folder was removed: its list is gone, and another takes its place whatever is open over it, with nothing
    // closed or asked (as tdesktop, `checkOpenedFilter`)
    const isOpenFolderGone = wasFilterId !== -1 && !REAL_FOLDERS.has(wasFilterId) && getFolderIndex(wasFilterId) === -1;
    // awaited all the same: the list goes on the same event as the tab, before or after it
    const canOpen = await (isOpenFolderGone || this.canOpenFolder(id, isMarking));
    if(start && !this.isStartCurrent(start)) {
      return false;
    }

    // the start's pick that waited (a tab of the sidebar asked about its unsaved edits) while the folders' tabs came: the
    // folder now at its place is the one opened (the start's gate waits for it) and its tab is marked, as the start marks
    // it for a pick that did not wait (`onStateLoaded`)
    const tabCameMeanwhile = !hadTab && !!start && this.filterId === -1 && !!folderItems[index];
    if(!hadTab) {
      id = folderAt();
    }

    if(!canOpen || !this.xds[id]) {
      if(start && this.filterId === -1) {
        // declined (a tab of the sidebar with unsaved edits kept open): the folder on screen stays the open one, and its list
        // is seen: the start's gate waits for no folder to open
        const filterIdBeforeStart = this.filterIdBeforeStart;
        if(this.xds[filterIdBeforeStart]) this.filterId = filterIdBeforeStart;
        this.listGate && this.liftListGate(this.listGate);
      } else {
        this.liftFolderGate();
      }

      return false;
    }

    if(!IS_MOBILE_SAFARI) {
      if(index) {
        if(!this.filtersNavigationItem) {
          this.filtersNavigationItem = {
            type: 'filters',
            onPop: () => {
              onClick()?.(0);
              this.filtersNavigationItem = undefined;
            }
          };

          appNavigationController.spliceItems(1, 0, this.filtersNavigationItem);
        }
      } else if(this.filtersNavigationItem) {
        appNavigationController.removeItem(this.filtersNavigationItem);
        this.filtersNavigationItem = undefined;
      }
    }

    if(wasFilterId === id) {
      this.xds[id].savedScrollTop = undefined;
      fastSmoothScrollToStart(this.xds[id].scrollable.container, 'y');
      return;
    }

    if(this.xd && this.xd === this.xds[wasFilterId] && wasFilterId !== FOLDER_ID_ARCHIVE && !useChatListUnreadOnly()[0]()) {
      this.xd.savedScrollTop ??= this.xd.scrollable.container.scrollTop;
    }
    const filter = folderItems[index]?.filter;
    if(filter?._ === 'dialogFilter' && filter.pFlags.exclude_read) this.xds[id].savedScrollTop = undefined;
    setSelectedFolderId(id);

    this.xds[id].clear();
    const promise = this.setFilterIdAndChangeTab(id);
    // no tab to pick yet (the list comes before the folders' tabs, `onStateLoaded`): the slider is handed the list itself,
    // so that it is the one to put it away when another is picked
    if(!folderItems[index] || tabCameMeanwhile) {
      this.showFolderWithoutTab(id);
    }

    // the slider may have taken the place of the removed list for the one it goes to: it is told of no list on screen
    if(tabCameMeanwhile || isOpenFolderGone) {
      this.pickForStart(start, index, true);
    }
    if(wasFilterId !== -1 && !isMarking) {
      return promise;
    }
  }

  /**
   * The start's pick of the folder at `index` (`pickFolder`), of `start`: changes nothing once another start took its
   * place. `marking`: its list is on screen already and only its tab is marked (the slider marks a tab only when told of
   * no list on screen, and then takes the list for the one it put there), so the list the slider knows is on screen
   * stays the one the next pick puts away
   */
  private pickForStart(start: AppDialogsManager['startAttempt'], index: number, marking?: boolean) {
    const {onClick, folderItems} = useFolders();
    if(
      marking &&
      untrack(() => folderItems[index]?.id) === this.filterId &&
      !this.folders.menu?.children[index]?.classList.contains('active')
    ) {
      this.foldersSlider.setFrom(undefined!);
    }

    this.startPick = {start, marking};
    try {
      untrack(onClick)?.(index, false);
    } finally {
      this.startPick = undefined;
    }
  }

  private isStartCurrent(start: AppDialogsManager['startAttempt']) {
    return !!start && this.startAttempt === start && start.middleware() && !isSessionLeaving(getManagersSession(start.managers));
  }

  private showFolderWithoutTab(filterId: number) {
    this.foldersSlider.showInstantly(this.filtersRendered[filterId]?.container);
  }

  /** A chat read while only unread ones are shown stays until the list is built again */
  public async setUnreadOnly(value: boolean, filterId = this.filterId) {
    const [unreadOnly, setUnreadOnly] = useChatListUnreadOnly();
    if(unreadOnly() === value && filterId === this.filterId) {
      return;
    }

    // nothing changes for a folder that cannot be opened. Opening one closes what is open in the left sidebar first, and
    // the archive closed gives the list back to the folder it was opened from (maybe this very one), so whether a folder
    // is opened is asked again after
    if(filterId !== this.filterId && !await this.canOpenFolder(filterId)) {
      return;
    }

    const opensFolder = filterId !== this.filterId;
    if(unreadOnly() === value && !opensFolder) {
      return;
    }

    const generation = ++this.listRefillGeneration;
    setUnreadOnly(value);
    // the selection belongs to the list as it was when it was made, and the list is built again: a chat it holds may be
    // out of sight now, and still acted on
    this.selection.cancelSelection();

    for(const id in this.xds) {
      if(+id !== FOLDER_ID_ARCHIVE && this.xds[id] !== this.xd) {
        this.xds[id].clear();
      }
    }

    if(!opensFolder && this.filterId !== FOLDER_ID_ARCHIVE) {
      void this.refillListFaded(this.xd, value, generation);
      return;
    }

    if(opensFolder) {
      // the list leaving for the folder keeps its place under the bar that comes, until it is opened again (`onTabChange`)
      const leaving = this.xd.scrollable.container;
      leaving.style.paddingTop = getComputedStyle(leaving).paddingTop;
      const {getFolderIndex, onClick} = useFolders();
      onClick()?.(getFolderIndex(filterId));
    }

    const [isBarShown, setBarShown] = this.unreadOnlyBarShown;
    const barComes = value && !isBarShown() && liteMode.isAvailable('animations');
    setBarShown(value);
    this.endListRefill();
    if(barComes) {
      this.fadeForRefill([[this.unreadOnlyBarContainer, 1]], 200);
    }
  }

  /** A tab that needs confirmation (a global search, stacked tabs) still asks, and declined, the folder stays closed. The start's own pick of the first folder (`withinLimit`) looks up no limit */
  private canOpenFolder(filterId: number, withinLimit?: boolean) {
    return canOpenFolder({
      withinLimit: withinLimit || this.filterId === -1 || REAL_FOLDERS.has(filterId),
      isFilterIdAvailable: () => rootScope.managers.filtersStorage.isFilterIdAvailable(filterId).then((available) => available ?? true),
      onOverLimit: () => showLimitPopup('folders'),
      closeOthers: () => appSidebarLeft.closeEverythingInsideNaturally()
    });
  }

  /**
   * Builds the open list again behind a fade through the column's colour laid over the rows (`.chatlist-cover`), not
   * the rows' own opacity: an opacity animation on the list makes the browser lift all of it into a layer of its own
   * first, and a long list started its fade late and then jumped. The bar over the list changes in between, at its full
   * height, so the rows are never seen moving down or up for it.
   */
  private async refillListFaded(xd: AutonomousDialogList, unreadOnly: boolean, generation: number) {
    const [isBarShown, setBarShown] = this.unreadOnlyBarShown;
    const bar = this.unreadOnlyBarContainer;
    const cover = this.listCover;
    if(!liteMode.isAvailable('animations')) {
      this.endListRefill();
      setBarShown(unreadOnly);
      await this.rebuildList(xd, generation);
      return;
    }

    if(!cover.isConnected) {
      this.bottomPart.append(cover);
    }

    const fadingOut = this.fadeForRefill(isBarShown() ? [[cover, 1], [bar, unreadOnly ? 1 : 0]] : [[cover, 1]], 150);
    try {
      await Promise.all(fadingOut.map((animation) => animation.finished));
    } catch{
      return;
    }

    if(unreadOnly && !isBarShown()) {
      this.fadeForRefill([[cover, 1], [bar, 0]], 0);
    }

    setBarShown(unreadOnly);
    if(this.xd !== xd) {
      this.endListRefill();
      return;
    }

    await this.rebuildList(xd, generation);
    if(generation !== this.listRefillGeneration) {
      return;
    }

    // the new rows are painted first: a fade started under their rendering is seen half done
    await doubleRaf();
    if(generation !== this.listRefillGeneration) {
      return;
    }

    const fadingIn = this.fadeForRefill(unreadOnly ? [[cover, 0], [bar, 1]] : [[cover, 0]], 200);
    try {
      await Promise.all(fadingIn.map((animation) => animation.finished));
    } catch{
      return;
    }

    if(generation === this.listRefillGeneration) {
      this.endListRefill();
    }
  }

  private rebuildList(xd: AutonomousDialogList, generation: number) {
    const loading = xd.fullReset();
    if(loading == null) {
      return;
    }

    return xd.placeholderWhenLate({
      loading,
      isValid: () => generation === this.listRefillGeneration,
      prepare: () => xd.loadedDialogsAtLeastOnce = false
    });
  }

  private endListRefill() {
    this.listCover.remove();
    this.fadeForRefill([], 0);
  }

  /** A fade to nothing holds at its end: the cover and the bar rest at full opacity */
  private fadeForRefill(targets: [HTMLElement, number][], duration: number) {
    const fading = new Set(this.listRefillAnimations.map((animation) => (animation.effect as KeyframeEffect).target));
    const from = targets.map(([element, to]) => fading.has(element) ? +getComputedStyle(element).opacity : 1 - to);
    this.listRefillAnimations.forEach((animation) => animation.cancel());
    return this.listRefillAnimations = targets.map(([element, to], idx) => element.animate(
      [{opacity: from[idx]}, {opacity: to}],
      {...getAnimatedOptions(duration), fill: to ? 'none' : 'forwards'}
    ));
  }

  private showAllChatsFrom(control: HTMLElement) {
    const hadFocus = Modes.a11y && control.contains(document.activeElement);
    this.setUnreadOnly(false);
    if(!hadFocus) {
      return;
    }

    const folders = document.querySelectorAll<HTMLElement>('#folders-tabs .menu-horizontal-div-item.active, .folders-sidebar__folder-item--selected');
    (Array.from(folders).find((element) => element.offsetParent) || this.xd.scrollable.container).focus();
  }

  private _renderStories() {
    this.chatsContainer.parentElement?.before(this.storiesListContainer);
    return StoriesList({
      foldInto: document.querySelector<HTMLElement>('.item-main .input-search input')!,
      setScrolledOn: this.chatsContainer,
      getScrollable: () => this.xd.scrollable.container,
      listenWheelOn: this.bottomPart,
      // * reckoned from where the field starts in its row (list.tsx)
      offsetX: -57,
      resizeCallback: (callback) => {
        this.resizeStoriesList = callback;
      },
      onExpand: () => {
        const container = this.xd.scrollable.container;
        container.classList.add('scrolled-start');
        fastSmoothScrollToStart(container, 'y');
      }
    });
  }

  private renderStories() {
    this.disposeStories = render(() => this._renderStories(), this.storiesListContainer);
  }

  public get chatList() {
    return this.xd.sortedList.list;
  }

  public get forumTab() {
    return this.openForumTab;
  }

  public set forumTab(forumTab: ForumTab | undefined) {
    this.openForumTab = forumTab;
    setChatListForumOpen(!!forumTab);
  }

  /** Down to its avatars: rows carry their unread count on the avatar, have no room for folder tags and cannot be selected (they could not be told apart, nor open the lane a selected row makes for its checkbox) */
  public isChatListNarrow() {
    return untrack(useChatListNarrow());
  }

  public onChatListNarrowChange() {
    if(this.selection.isSelecting && this.isChatListNarrow()) {
      this.selection.cancelSelection();
    }
  }

  // A folder reload emits changes one by one. Coalesce them before refreshing all row tags.
  private scheduleFolderTagsRefresh = debounce(() => this.refreshFolderTags(), 0, false, true);

  private refreshFolderTags() {
    if(!untrack(useFolderTagsShown())) {
      return;
    }

    const managers = bindManagersToSession(this.managers);
    const refresh = (peerId: PeerId, elements: DialogElement[]) => {
      managers.appMessagesManager.getDialogOnly(peerId).then((dialog) => {
        if(!dialog) return;
        elements.forEach((element) => element.folderTags?.setDialog(dialog));
      }, noop);
    };

    const elementsByPeerId = new Map<PeerId, DialogElement[]>();
    for(const filterId in this.xds) {
      const xd = this.xds[filterId];
      const sortedList = xd.sortedList;
      if(!sortedList) continue;
      xd.noteRowsChange('folderTags', (peerId, element) => {
        element.folderTags && refresh(peerId, [element]);
      });

      for(const [peerId, element] of sortedList.getAllDialogElementsMap()) {
        if(!element.folderTags) continue;
        let elements = elementsByPeerId.get(peerId);
        if(!elements) elementsByPeerId.set(peerId, elements = []);
        elements.push(element);
      }
    }

    elementsByPeerId.forEach((elements, peerId) => refresh(peerId, elements));
  }

  /** The selection a row belongs to, or nothing when its list has none (a picker, a panel) */
  public getSelectionForRow(row: HTMLElement) {
    const list = row?.parentElement;
    return list ? SELECTION_BY_LIST.get(list) : undefined;
  }

  public setFilterId(filterId: number) {
    // the selection belongs to the list it was made in, and every action it offers is about that list (pinning,
    // archiving), so it does not survive a move to another one
    if(filterId !== this.filterId) {
      this.selection.cancelSelection();
    }

    this.filterId = filterId;
  }

  public async setFilterIdAndChangeTab(filterId: number) {
    this.setFilterId(filterId);
    return this.onTabChange();
  }

  private initListeners() {
    rootScope.addEventListener('folder_unread', (folder) => {
      if(folder.id < 0 && this.xd) {
        const managers = bindManagersToSession(this.managers);
        const xd = this.xd;
        xd.changeRows('folderUnread', (id, dialogElement) => {
          xd.paintUnreadFrom(managers.dialogsStorage.getDialogOnly(id), dialogElement);
        }, folder.id);
      }
    });

    rootScope.addEventListener('contacts_update', (userId) => {
      this.processContact(userId.toPeerId());
    });

    appImManager.addEventListener('peer_changed', ({peerId, threadId, monoforumThreadId, isForum}) => {
      const options: Parameters<AppImManager['isSamePeer']>[0] = {
        peerId,
        monoforumThreadId,
        threadId: isForum || rootScope.myId ? threadId : undefined
      };

      for(const element of this.lastActiveElements) {
        if(!appImManager.isSamePeer(getDialogElementChat(element), options)) {
          this.setDialogActive(element, false);
        }
      }

      // * a forum opened from a tab (the archive) is a tab of the column itself, not one beside the chats
      const forumXds = [this.forumTab, ...appSidebarLeft.getHistory()].map((tab) => tab instanceof ForumTab ? tab.xd : undefined);
      const dialogElements = [
        this.xd?.getDialogElement(peerId),
        ...forumXds.map((xd) => xd?.getDialogElement(threadId || monoforumThreadId || peerId))
      ].filter(Boolean);

      const isActive = (element: HTMLElement) => {
        const optionsForElement = getDialogElementChat(element);
        return appImManager.isSamePeer(optionsForElement, options) ||
          (apiManagerProxy.isBotforum(optionsForElement.peerId) && optionsForElement.peerId === options.peerId);
      };

      dialogElements.forEach(dialogElement => {
        const element = dialogElement?.dom?.listEl;
        if(element && isActive(element)) {
          this.setDialogActive(element, true);
        }
      });

      [this.xd, ...forumXds].forEach((xd) => xd?.noteRowsChange('active', (key, dialogElement) => {
        const element = dialogElement.dom?.listEl;
        element && this.setDialogActive(element, isActive(element));
      }));
    });

    // a folder found by an ask after the start (one made elsewhere that this client had no word of, or every folder when
    // the start's ask was refused) comes as a new one rather than an update: its list is made all the same
    (['filter_update', 'filter_new'] as const).forEach((type) => {
      rootScope.addEventListener(type, (filter) => {
        if(REAL_FOLDERS.has(filter.id)) {
          return;
        }

        if(!this.filtersRendered[filter.id]) {
          this.addFilter(filter);
        }
      });
    });

    // the folders a chat is in are read off its dialog, which a row only gets anew with an update of the chat: a folder
    // that changes what it holds, or its place (which renames its index), leaves every row with the tags of before
    (['filter_update', 'filter_new', 'filter_delete', 'filter_order'] as const).forEach((type) => {
      rootScope.addEventListener(type, this.scheduleFolderTagsRefresh);
    });

    createRoot(() => {
      const shown = useFolderTagsShown();
      createEffect(on(shown, (shown) => {
        shown && this.scheduleFolderTagsRefresh();
      }, {defer: true}));
    });

    rootScope.addEventListener('filter_delete', (filter) => {
      if(!this.filtersRendered[filter.id]) return;

      this.destroyFilter(filter.id);
      this.onFiltersLengthChange();
    });

    rootScope.addEventListener('filter_order', async(order) => {
      order = order.slice();
      indexOfAndSplice(order, FOLDER_ID_ARCHIVE);

      const r = await Promise.all(order.map(async(filterId) => {
        const [indexKey, filter] = await Promise.all([
          this.managers.dialogsStorage.getDialogIndexKeyByFilterId(filterId),
          this.managers.filtersStorage.getFilter(filterId)
        ]);

        return {indexKey, filter};
      }));

      order.forEach((filterId, idx) => {
        const {indexKey, filter} = r[idx];
        const renderedFilter = this.filtersRendered[filterId];
        if(!renderedFilter || !filter || !indexKey) {
          return;
        }

        this.xds[filterId].setIndexKey(indexKey);

        positionElementByIndex(renderedFilter.container, this.folders.container, filter.localId ?? 0);
      });
    });
  }

  public getTextColor(active: boolean) {
    return active ? 'white' : 'secondary-text-color';
  }

  public getPrimaryColor(active: boolean) {
    return active ? 'white' : 'primary-color';
  }

  public setDialogActiveStatus(listEl: HTMLElement, active: boolean) {
    listEl.classList.toggle('active', active);

    const customEmojiRenderers = listEl.querySelectorAll<CustomEmojiRendererElement>('.custom-emoji-renderer');
    customEmojiRenderers.forEach((customEmojiRenderer) => {
      customEmojiRenderer.setTextColor(this.getTextColor(active));
    });

    const dom = (listEl as any).dialogDom as DialogDom;
    if(dom?.titleWrapOptions) {
      dom.titleWrapOptions.textColor = this.getTextColor(active);
    }

    changeTitleEmojiColor(listEl, this.getPrimaryColor(active));

    // the subtitle's text spoilers are painted on a canvas — CSS can't recolor them
    DotRenderer.setInlineSpoilersTextColor(listEl, active ? '#ffffff' : this.getTextColor(active));
  }

  public setDialogActive(listEl: HTMLElement, active: boolean) {
    this.setDialogActiveStatus(listEl, active);
    const rawPeerId = listEl.dataset.peerId;
    listEl.classList.toggle(
      'is-forum-open',
      !!this.forumTab &&
        !!rawPeerId &&
        this.forumTab.peerId === rawPeerId.toPeerId() &&
        !listEl.dataset.threadId &&
        !listEl.dataset.isAllChats);
    if(active) {
      this.lastActiveElements.add(listEl);
    } else {
      this.lastActiveElements.delete(listEl);
    }
  }

  private async onStateLoaded(state: State) {
    const managers = bindManagersToSession(this.managers);
    this.stateMiddlewareHelper.clean();
    const middleware = this.stateMiddlewareHelper.get();
    const start: AppDialogsManager['startAttempt'] = this.startAttempt = {middleware, managers};
    const filtersArr = state.filtersArr ?? [];
    const haveFilters = filtersArr.length > REAL_FOLDERS.size;

    this.disposeStories?.();
    this.disposeStories =
      this.resizeStoriesList =
      undefined;

    const {hydrateFilters} = useFolders();

    const addFilters = (filters: MyDialogFilter[]) => {
      for(const filter of filters) {
        this.addFilter(filter);
      }

      return untrack(() => hydrateFilters(filters));
    };

    // the list of All is shown from what the worker keeps, at once: it waits neither for the folders' tabs (what is in each
    // folder is read for them meanwhile) nor, when no folders are kept, for the server's word on them
    const filtersPromise = haveFilters ?
      addFilters(filtersArr) :
      managers.filtersStorage.getDialogFiltersToStart().then((filters) => {
        // read for a start since replaced: the folders and their tabs are the newer start's to add
        if(this.isStartCurrent(start)) {
          return addFilters(filters);
        }
      });

    // the tabs of the folders kept come over the list before a row of it is seen (their coming moves it down). Folders not
    // known (the first start, or the kept ones dropped by the daily refresh) are the server's word, and so is which comes
    // first: no list is seen until that one's is open, All's would be clickable, and go. Known when the list came from the
    // server (`filtersStorage.markServerListKnown`) or when it has folders of its own, kept in the server's order
    const foldersUnknown = !haveFilters && !isFolderListKnown(filtersArr);
    this.listGate && this.liftListGate(this.listGate);
    const gate: AppDialogsManager['listGate'] = (haveFilters || foldersUnknown) ? (this.listGate = {shown: deferredPromise()}) : undefined;
    if(gate) {
      this.folders.container.classList.add(LIST_HELD_CLASS);
    }

    if(haveFilters && gate) {
      filtersPromise.catch(noop).then(() => this.liftListGate(gate));
    }

    // Install the peer listener before opening the first list. Its rows can be clicked before the folder tabs arrive.
    if(!this.initedListeners) {
      this.initListeners();
      this.initedListeners = true;
    }

    this.isFirstDialogsLoad = true;
    // the first folder's list - All's, or that of a folder put before it - is the one shown, at once: its tab is not
    // there to be picked yet, so the list goes on screen by itself, and the tab is marked once it comes
    const firstFolder = haveFilters ? getFolderTabsOrder(filtersArr)[0] : undefined;
    const startFolderId = this.startFolderId = firstFolder && this.filtersRendered[firstFolder.id] ? firstFolder.id : FOLDER_ID_ALL;
    gate && this.xds[startFolderId].placeholderUntilShown(gate.shown, () => this.listGate === gate);
    this.filterIdBeforeStart = this.filterId;
    this.filterId = -1;
    this.pickForStart(start, 0);

    this.renderStories();

    const wrapPromiseWithMiddleware = middlewarePromise(middleware);
    try {
      await wrapPromiseWithMiddleware(filtersPromise);
    } catch(err) {}

    if(!this.isStartCurrent(start)) {
      return;
    }

    // the strip is shown or hidden as laid out: the snapshot painted at the start stops waiting for one the page does not show
    Promise.resolve(this.showFiltersPromise).then(() => this.isStartCurrent(start) && onFolderLayoutSettled());

    // the tabs are there now: the first is picked, as it was before the list came first. The one whose list is shown is
    // only marked as the open one: its list is on screen already, so the slider, to mark it, is told of no list on screen
    const {selectedFolderId, folderItems, getFolderIndex} = useFolders();
    const openedFolderId = this.filtersRendered[startFolderId] ? startFolderId : FOLDER_ID_ALL;
    this.startFolderId = undefined;
    if(foldersUnknown && gate) {
      gate.folderId = untrack(() => folderItems[0]?.id) ?? FOLDER_ID_ALL;
      if(this.filterId === gate.folderId) {
        this.liftListGate(gate);
      }
    }

    if(this.filterId === openedFolderId && untrack(selectedFolderId) === openedFolderId) {
      this.pickForStart(start, 0, true);
    } else if(this.filterId !== -1 && !this.xds[this.filterId]) {
      // the folder whose list the start opened was removed before its tab came: the store had no tab to go back to All from
      // (`deleteFolder`), and the list went with the folder: All is opened, by its tab (a place with no tab, if All has
      // none, opens it as well: `pickFolder`). Nothing to slide from: the list shown is gone
      const allIndex = untrack(() => getFolderIndex(FOLDER_ID_ALL));
      this.foldersSlider.setFrom(undefined!);
      this.pickForStart(start, allIndex === -1 ? untrack(() => folderItems.length) : allIndex);
    }

    managers.filtersStorage.syncDialogFilters();

    haveFilters && this.showFiltersPromise && await wrapPromiseWithMiddleware(this.showFiltersPromise);
    if(!this.isStartCurrent(start)) {
      return;
    }

    managers.appNotificationsManager.getNotifyPeerTypeSettings();

    managers.appMessagesManager.fillConversations();

    if(!this.suggestionContainer) {
      this.suggestionContainer = document.createElement('div');
      this.foldersOverlay.prepend(this.suggestionContainer);
      renderPendingSuggestion(this.suggestionContainer);
    }

    if(!this.authorizationContainer) {
      this.authorizationContainer = document.createElement('div');
      this.foldersOverlay.prepend(this.authorizationContainer);
      renderNewAuthorization(this.authorizationContainer);
    }
  }

  private liftListGate(gate: NonNullable<AppDialogsManager['listGate']>) {
    if(this.listGate === gate) {
      this.listGate = undefined;
      this.folders.container.classList.remove(LIST_HELD_CLASS);
      gate.shown.resolve();
    }
  }

  private liftFolderGate() {
    if(this.listGate && this.listGate.folderId !== undefined) {
      this.liftListGate(this.listGate);
    }
  }

  public onTabChange = () => {
    const {filterId} = this;
    this.liftFolderGate();

    this.xd = this.xds[filterId];
    this.xd.onScreen();
    this.xd.reset();
    this.xd.scrollable.container.style.paddingTop = '';

    this.cancelChatlistUpdatesFetching?.();
    this.cancelChatlistUpdatesFetching = undefined;
    this.fetchChatlistUpdates = undefined;

    const promise = this.xd.onChatsScroll();

    if(!REAL_FOLDERS.has(filterId)) {
      Promise.all([
        this.managers.filtersStorage.getFilter(filterId),
        this.managers.apiManager.getAppConfig()
      ]).then(([filter, appConfig]) => {
        if(TEST_TOP_NOTIFICATION ? false : filter?._ !== 'dialogFilterChatlist' || this.filterId !== filterId) {
          return;
        }

        const updatePeriod = (appConfig.chatlist_update_period ?? 3600) * 1000;
        const filterRendered = this.filtersRendered[filterId];
        let updatedTime = filterRendered.topNotification && !TEST_TOP_NOTIFICATION ?
          (filter as DialogFilter.dialogFilterChatlist).updatedTime || 0 :
          filterRendered.lastEmptyChatlistCheck ?? 0;
        let fetching = false;

        const fetchChatlistUpdates = this.fetchChatlistUpdates = () => {
          const requestTime = updatedTime = Date.now();

          if(fetching) {
            return;
          }

          fetching = true;
          const promise = TEST_TOP_NOTIFICATION ?
            Promise.resolve(TEST_TOP_NOTIFICATION()) :
            this.managers.filtersStorage.getChatlistUpdates(filterId);
          promise.catch(() => undefined)
          .then((chatlistUpdates) => {
            if(this.filtersRendered[filterId] !== filterRendered) {
              return;
            }

            const length = chatlistUpdates ? chatlistUpdates.missing_peers.length : 0;
            filterRendered.lastEmptyChatlistCheck = chatlistUpdates && !length ? requestTime : undefined;
            if(this.filterId !== filterId) {
              return;
            }

            if(chatlistUpdates && length) {
              const topNotification = this.createTopNotification(filterRendered);
              filterRendered.topNotificationData = {
                _: 'chatlistUpdates',
                chatlistUpdates
              };

              const tt = i18n('ChatsNew', [length]);
              tt.classList.add('primary');
              const t = i18n('ChatList.SharedFolder.Title', [tt]);
              topNotification.setTitle(t);
              topNotification.setSubtitle(i18n('ChatList.SharedFolder.Subtitle'));
            }

            this.toggleTopNotification(filterRendered, !!length);
          }).finally(() => {
            fetching = false;
          });
        };

        this.cancelChatlistUpdatesFetching = eachTimeout(fetchChatlistUpdates, () => {
          const elapsedTime = Date.now() - updatedTime;
          return updatePeriod - elapsedTime;
        }, false);
      });
    }

    return promise;
  };

  public l(filter: Parameters<AppDialogsManager['addFilter']>[0]) {
    const xd = this.xds[filter.id] = new AutonomousDialogList({filterId: filter.id, appDialogsManager: this});
    const {scrollable, list} = xd.generateScrollable(filter);
    this.setListClickListener({list, onFound: null, withContext: true, withArchiveContext: filter.id === FOLDER_ID_ALL});

    return {ul: list, xd, scrollable};
  }

  private createTopNotification(filterRendered: FilterRendered) {
    if(filterRendered.topNotification) return filterRendered.topNotification;

    const topNotificationContainer = filterRendered.topNotificationContainer = document.createElement('div');
    topNotificationContainer.classList.add('chatlist-top-notification-container');
    return filterRendered.topNotification = renderChatlistTopNotification(topNotificationContainer, {
      onClick: async() => {
        const data = filterRendered.topNotificationData;
        if(data?._ === 'chatlistUpdates') {
          showSharedFolderInvitePopup({
            chatlistInvite: {
              ...data.chatlistUpdates,
              already_peers: [],
              _: 'chatlists.chatlistInviteAlready',
              filter_id: filterRendered.id
            },
            updating: true
          });
        }
      },
      contextMenu: {
        buttons: [{
          icon: 'hide',
          text: 'HideAboveTheList',
          onClick: () => {
            this.managers.filtersStorage.hideChatlistUpdates(filterRendered.id).then(() => {
              if(this.filterId === filterRendered.id) {
                this.fetchChatlistUpdates?.();
              }
            });
          },
          verify: () => filterRendered.topNotificationData?._ === 'chatlistUpdates'
        }]
      }
    });
  }

  private toggleTopNotification(filterRendered: FilterRendered, forwards: boolean) {
    const topNotificationContainer = filterRendered.topNotificationContainer;
    if((!forwards && !filterRendered.topNotification) || !topNotificationContainer) {
      return;
    }

    let isMounted = true;
    if(forwards) {
      isMounted = !!topNotificationContainer.parentElement;
      if(!isMounted) {
        filterRendered.scrollable.prepend(topNotificationContainer);
      }
    }

    SetTransition({
      element: topNotificationContainer,
      className: 'is-visible',
      duration: 250,
      forwards,
      useRafs: isMounted ? 0 : 2,
      onTransitionEnd: forwards ? undefined : () => {
        filterRendered.topNotification?.dispose();
        filterRendered.topNotificationContainer?.remove();
        filterRendered.topNotification =
          filterRendered.topNotificationContainer =
          filterRendered.topNotificationData = undefined;
      }
    });
  }

  private addFilter(filter: Pick<MyDialogFilter, 'title' | 'id' | 'localId'>) {
    const {id} = filter;
    if(id === FOLDER_ID_ARCHIVE) {
      return;
    }

    const renderedFilter = this.filtersRendered[id];
    if(renderedFilter) {
      positionElementByIndex(renderedFilter.container, this.folders.container, filter.localId ?? 0);
      return;
    }

    const {ul, scrollable} = this.l(filter);
    scrollable.container.classList.add('tabs-tab', 'chatlist-parts', 'folders-scrollable');
    scrollable.attachBorderListeners();

    const top = document.createElement('div');
    top.classList.add('chatlist-top');

    const bottom = document.createElement('div');
    bottom.classList.add('chatlist-bottom');

    top.append(ul);
    scrollable.append(top, bottom);

    const div = scrollable.container;
    positionElementByIndex(scrollable.container, this.folders.container, filter.localId ?? 0);

    this.filtersRendered[id] = {
      id,
      container: div,
      scrollable
    };

    // the list itself is wired once: a hot update of it makes the folder's anew
    if(import.meta.hot) hotHost(import.meta.hot, div, {rerender: async() => {
      // it may have moved since, and its index with it
      const current = await this.managers.filtersStorage.getFilter(id) ?? filter;
      if(this.filtersRendered[id]?.container !== div) return;
      const index = whichChild(div), isShown = this.foldersSlider.getFrom() === div;
      if(id === FOLDER_ID_ALL && this.contactsPlaceholder) this.removeContactsPlaceholder();
      this.destroyFilter(id);
      this.addFilter(current);
      const {container} = this.filtersRendered[id];
      positionElementByIndex(container, this.folders.container, index);
      container.classList.toggle('active', div.classList.contains('active'));
      if(isShown) this.foldersSlider.setFrom(container);
      // it is a panel of the folders' tabs
      attachTabList(this.folders.menu, this.folders.container)();
      if(this.filterId === id) this.onTabChange();
    }});

    this.onFiltersLengthChange();
  }

  private changeFiltersAllChatsKey() {
    const scrollable = this.folders.menuScrollContainer.firstElementChild;
    if(!scrollable) return;
    const key: LangPackKey = scrollable.scrollWidth > scrollable.clientWidth ? 'FilterAllChatsShort' : 'FilterAllChats';
    this.allChatsIntlElement.compareAndUpdate({key});
  }

  private onFiltersLengthChange() {
    let promise = this.showFiltersPromise;
    return promise ??= this.showFiltersPromise = pause(0).then(() => {
      if(this.showFiltersPromise !== promise) {
        return;
      }

      const length = Object.keys(this.filtersRendered).length;
      const show = length > 1;
      const wasShowing = !this.folders.menuScrollContainer.classList.contains('hide');

      if(show !== wasShowing) {
        this.folders.menuScrollContainer.classList.toggle('hide', !show);
        this.folders.menuGradient.classList.toggle('hide', !show);
        this.chatsContainer.classList.toggle('has-filters', show);
      }

      const [, setHasFolders] = useHasFolders();
      setHasFolders(show);

      this.changeFiltersAllChatsKey();

      this.showFiltersPromise = undefined;
    });
  }

  private generateEmptyPlaceholder(options: {
    title: LangPackKey,
    subtitle?: LangPackKey,
    subtitleArgs?: FormatterArguments,
    classNameType: string
  }) {
    const BASE_CLASS = 'empty-placeholder';
    const container = document.createElement('div');
    container.classList.add(BASE_CLASS, BASE_CLASS + '-' + options.classNameType);

    const header = document.createElement('div');
    header.classList.add(BASE_CLASS + '-header');
    _i18n(header, options.title);

    const subtitle = document.createElement('div');
    subtitle.classList.add(BASE_CLASS + '-subtitle');
    if(options.subtitle) {
      _i18n(subtitle, options.subtitle, options.subtitleArgs);
    }

    container.append(header, subtitle);

    return {container, header, subtitle};
  }

  /** As in tdesktop, the open archive closes itself when its last chat leaves it, unless it has stories */
  private async closeArchiveIfEmpty() {
    const isListEmpty = () => this.filterId === FOLDER_ID_ARCHIVE &&
      this.xd.isLoadedToTheEnd &&
      !this.xd.sortedList.itemsLength();
    const tab = isListEmpty() && appSidebarLeft.getTab(AppArchivedTab);
    if(!tab) return;

    const {dialogsStorage, appStoriesManager} = bindManagersToSession(this.managers);
    const [dialogs, hasStories] = await Promise.all([
      // the list is empty for a moment too while its rows give way to their community's one
      dialogsStorage.getFolderDialogs(FOLDER_ID_ARCHIVE),
      appStoriesManager.hasArchive()
    ]);
    if(!dialogs.length && !hasStories && isListEmpty()) appSidebarLeft.closeTabIfOpen(tab);
  }

  private checkIfPlaceholderNeeded() {
    if(this.filterId === FOLDER_ID_ARCHIVE) {
      this.closeArchiveIfEmpty();
      return;
    }

    const chatList = this.chatList;
    const part = chatList.parentElement as HTMLElement;
    let placeholderContainer = (Array.from(part.children) as HTMLElement[]).find((el) => el.matches('.empty-placeholder'));
    const needPlaceholder = !this.xd.sortedList.itemsLength();
    const type: 'dialogs' | 'folder' | 'unread' = useChatListUnreadOnly()[0]() ?
      'unread' :
      this.filterId ? 'folder' : 'dialogs';

    if(placeholderContainer && (!needPlaceholder || part.dataset.placeholderType !== type)) {
      part.classList.remove('with-placeholder');
      placeholderContainer.remove();
      placeholderContainer = undefined;
    }

    if(!needPlaceholder || placeholderContainer) {
      return;
    }

    let placeholder: ReturnType<AppDialogsManager['generateEmptyPlaceholder']>;
    if(type === 'dialogs') {
      placeholder = this.generateEmptyPlaceholder({
        title: 'ChatList.Main.EmptyPlaceholder.Title',
        classNameType: type
      });

      const container = placeholderContainer = placeholder.container;

      const img = document.createElement('img');
      img.classList.add('empty-placeholder-dialogs-icon');

      this.emptyDialogsPlaceholderSubtitle = new I18n.IntlElement({
        element: placeholder.subtitle
      });

      Promise.all([
        this.updateContactsLength(false),
        renderImageFromUrlPromise(img, 'assets/img/EmptyChats.svg'),
        fastRafPromise()
      ]).then(([usersLength]) => {
        container.classList.add('visible');
        part.classList.toggle('has-contacts', !!usersLength);
      });

      container.prepend(img);
    } else {
      // no unread chats looks exactly like an empty folder: only what it says and its button differ
      const isUnread = type === 'unread';
      placeholder = this.generateEmptyPlaceholder({
        title: isUnread ? 'ChatList.UnreadOnly.Empty' : 'FilterNoChatsToDisplay',
        subtitle: isUnread ? 'ChatList.UnreadOnly.EmptyInfo' : 'FilterNoChatsToDisplayInfo',
        classNameType: 'folder'
      });

      placeholderContainer = placeholder.container;

      const div = document.createElement('div');
      const emoji = '📂';
      const size = 128;
      wrapStickerEmoji({
        div,
        emoji: emoji,
        width: size,
        height: size
      });

      placeholderContainer.prepend(div);

      const button = Button('btn-primary btn-color-primary btn-control', isUnread ? {
        text: 'ChatList.ShowAllChats'
      } : {
        text: 'FilterHeaderEdit',
        icon: 'settings'
      });

      attachClickEvent(button, isUnread ? () => this.showAllChatsFrom(button) : async() => {
        const filter = await this.managers.filtersStorage.getFilter(this.filterId);
        appSidebarLeft.createTab(AppEditFolderTab).open({...AppEditFolderTab.getInitArgs(), initFilter: filter});
      });

      placeholderContainer.append(button);
    }

    part.append(placeholderContainer);
    part.classList.add('with-placeholder');
    part.dataset.placeholderType = type;
  }

  private updateContactsLength(updatePartClassName: boolean) {
    return this.updateContactsLengthPromise ??= this.managers.appUsersManager.getContacts().then((users) => {
      const subtitle = this.emptyDialogsPlaceholderSubtitle;
      if(subtitle) {
        let key: LangPackKey, args: FormatterArguments;

        if(users.length) {
          key = 'ChatList.Main.EmptyPlaceholder.Subtitle';
          args = [i18n('Contacts.Count', [users.length])];
        } else {
          key = 'ChatList.Main.EmptyPlaceholder.SubtitleNoContacts';
          args = [];
        }

        subtitle.compareAndUpdate({
          key,
          args
        });
      }

      if(updatePartClassName) {
        const chatList = this.chatList;
        const part = chatList.parentElement as HTMLElement;
        part.classList.toggle('has-contacts', !!users.length);
      }

      this.updateContactsLengthPromise = undefined;

      return users.length;
    });
  }

  public warmAfterListShown: (() => Promise<void>) | undefined = async() => {
    this.warmAfterListShown = undefined;
    if(this.listGate) await this.listGate.shown;
    await doubleRaf();
    warmFirstInteractions();
  };

  private removeContactsPlaceholder() {
    const parts = this.chatList.parentElement?.parentElement;
    parts?.classList.remove('with-contacts');
    this.contactsPlaceholder?.element.remove();
    this.contactsPlaceholder?.destroy();
    this.contactsPlaceholder = undefined;
  }

  public loadContacts = () => {
    this.contactsPlaceholder?.loadMore();
  };

  public processContact = (peerId: PeerId) => {
    this.contactsPlaceholder?.processContact(peerId);
  };

  private _onListLengthChange = () => {
    this.checkIfPlaceholderNeeded();

    if(this.filterId !== FOLDER_ID_ALL) return;

    const count = this.xd?.sortedList.itemsLength() || 0;

    // a short list of unread chats is not a short list of chats: no contacts to start one with
    if(count >= MIN_DIALOGS_WITHOUT_CONTACTS || useChatListUnreadOnly()[0]()) {
      if(this.contactsPlaceholder) {
        this.removeContactsPlaceholder();
      }

      return;
    } else if(this.contactsPlaceholder || !this.xd?.isLoadedToTheEnd) {
      // a short first page (a short screen's) is no short list: the contacts wait for the list's end (`loadPage`)
      return;
    }

    const chatList = this.chatList;
    const top = chatList.parentElement;
    const parts = top?.parentElement;
    const bottom = top?.nextElementSibling as HTMLElement | null;
    if(!parts || !bottom) {
      return;
    }
    parts.classList.add('with-contacts');

    this.contactsPlaceholder = createChatlistContacts({
      managers: this.managers,
      onLengthChange: () => this.updateContactsLength(true),
      attachToList: (list) => this.setListClickListener({list})
    });

    bottom.append(this.contactsPlaceholder.element);
  };

  public onSomeDrawerToggle?: () => void;

  public async toggleForumTab(newTab?: ForumTab, hideTab = this.forumTab) {
    if(!hideTab && !newTab) {
      return;
    }

    if(hideTab) {
      this.xd.getListElement(hideTab.peerId)
      ?.classList.remove('is-forum-open');
    }

    if(hideTab === newTab) {
      newTab = undefined;
    }

    if(newTab) {
      appSidebarLeft.closeSearch();
    }

    hideTab?.toggle(false);
    const promise = newTab?.toggle(true);
    if(hideTab === this.forumTab) {
      this.forumTab = newTab;
      this.onSomeDrawerToggle?.();
      this.onChatListNarrowChange();
    }

    if(newTab) {
      this.xd.getListElement(newTab.peerId)
      ?.classList.add('is-forum-open');

      appImManager.selectTab(APP_TABS.CHATLIST);
    }

    if(promise) {
      await promise;
      if(this.forumTab !== newTab) return;
    }

    if(newTab && !this.forumNavigationItem) {
      this.forumNavigationItem = {
        type: 'forum',
        onPop: () => {
          this.forumNavigationItem = undefined;
          this.toggleForumTab();
        }
      };

      appNavigationController.pushItem(this.forumNavigationItem);
    } else if(!newTab && this.forumNavigationItem) {
      appNavigationController.removeItem(this.forumNavigationItem);
      this.forumNavigationItem = undefined;
    }

    const forwards = !!newTab;
    const useRafs = promise ? 2 : undefined;
    this.xd.toggleAvatarUnreadBadges(forwards, useRafs ?? 0);

    this.transitionDrawersParent(forwards, useRafs);
  }

  private transitionDrawersParent(forwards: boolean, useRafs?: number) {
    const deferred = deferredPromise<void>();
    const duration = 300;
    SetTransition({
      element: appSidebarLeft.sidebarEl,
      className: 'is-forum-visible',
      duration,
      forwards,
      useRafs,
      onTransitionEnd: () => {
        deferred.resolve();
      }
    });

    dispatchHeavyAnimationEvent(deferred, duration).then(() => deferred.resolve());
  }

  public hasForumOpenFor(peerId: PeerId) {
    return !!this.forumsTabs.get(peerId);
  }

  public toggleForumTabByPeerId(
    peerId: PeerId,
    show?: boolean,
    asInnerIfAsMessages?: boolean,
    ForumTabConstructorOverride?: typeof ForumTab
  ) {
    // the forum opens for the account it was asked on, and not at all once the tab is on another: a run
    // queued behind another one for the same peer included
    const managers = bindManagersToSession(this.managers);
    const previousPromise = this.forumTabByPeerIdPromises.get(peerId);
    const run = () => this.toggleForumTabByPeerIdInternal(
      peerId,
      managers,
      show,
      asInnerIfAsMessages,
      ForumTabConstructorOverride
    );
    const promise = previousPromise ?
      previousPromise.then(run, run) :
      run();
    this.forumTabByPeerIdPromises.set(peerId, promise);
    return forgetSettledRequest(this.forumTabByPeerIdPromises, peerId, promise);
  }

  private async toggleForumTabByPeerIdInternal(
    peerId: PeerId,
    managers: AppManagers,
    show?: boolean,
    asInnerIfAsMessages?: boolean,
    ForumTabConstructorOverride?: typeof ForumTab
  ) {
    if(isSessionLeaving(getManagersSession(managers))) {
      return;
    }

    if(peerId === rootScope.myId) {
      const tab = appSidebarLeft.getTab(AppSharedMediaTab);
      if(show === true || (show === undefined && !tab)) {
        AppSharedMediaTab.open(appSidebarLeft, peerId, {noProfile: true});
      } else {
        if(tab?.peerId === peerId) {
          tab.close();
        }

        appImManager.setPeer({peerId});
      }

      return;
    }

    const chat = !peerId.isUser() ?
      apiManagerProxy.getChat(peerId.toChatId()) :
      undefined;
    const community = chat && isCommunityChat(chat) ? chat : undefined;
    const isCommunity = !!community;
    const canOpenCommunity = community?._ === 'communityForbidden' ||
      (
        community?._ === 'community' &&
        !community.pFlags.left
      );
    let ForumTabConstructor = ForumTabConstructorOverride;
    if(!ForumTabConstructor) {
      if(canOpenCommunity) {
        ({CommunityForumTab: ForumTabConstructor} = await import(
          '@components/forumTab/communityForumTab'
        ));
      } else {
        ForumTabConstructor = ForumTab.register.getEntry(peerId);
      }
    }
    if(!ForumTabConstructor) return;

    const dialog = await managers.dialogsStorage.getDialogOnly(peerId);
    const viewAsMessages = dialog && !!dialog.pFlags.view_forum_as_messages;
    if(viewAsMessages) {
      const isSamePeer = appImManager.chat?.peerId === peerId;
      appImManager[isSamePeer || !asInnerIfAsMessages ? 'setPeer' : 'setInnerPeer']({
        type: ChatType.Chat,
        peerId
      });
      return;
    }

    const history = appSidebarLeft.getHistory();
    const lastTab = history[history.length - 1];
    let forumTab: ForumTab | undefined;
    const asNavigationTab = shouldOpenForumAsNavigationTab({
      hasNavigationHistory: !!lastTab,
      isCommunity,
      isNarrowScreen: mediaSizes.isLessThanFloatingLeftSidebar
    });
    if(asNavigationTab) {
      const isSameTab = lastTab instanceof ForumTab &&
        lastTab.peerId === peerId;
      const existingTab = findForumTabByPeerId(history, peerId);
      if(show === false) {
        if(isSameTab) {
          lastTab.close();
        }
        return;
      }

      if(isSameTab) {
        appSidebarLeft.closeSearch();
        if(show) {
          shake(lastTab.container);
        }
        return;
      }

      if(existingTab) {
        if(!await appSidebarLeft.closeTabsUntilTab(existingTab)) {
          return;
        }

        appSidebarLeft.closeSearch();
        return;
      }

      forumTab = appSidebarLeft.createTab(ForumTabConstructor);
      appSidebarLeft.closeSearch();
      const openPromise = forumTab.open({peerId, managers});
      if(isCommunity && mediaSizes.isLessThanFloatingLeftSidebar) {
        appImManager.selectTab(APP_TABS.CHATLIST);
      }
      await openPromise;
      return;
    }

    forumTab = this.forumsTabs.get(peerId);
    const isSameTab = this.forumTab && this.forumTab === forumTab;
    show ??= !isSameTab;
    if(show === isSameTab) {
      if(show && forumTab) {
        appSidebarLeft.closeSearch();
        shake(forumTab.container);
      }

      return;
    }

    if(show && !forumTab) {
      forumTab = new ForumTabConstructor(undefined!);
      forumTab.init({peerId, managers});

      this.forumsTabs.set(peerId, forumTab);
      this.forumsSlider.append(forumTab.container);

      forumTab.managers = managers;
      forumTab.eventListener.addEventListener('destroy', () => {
        this.forumsTabs.delete(peerId);
      });

      // filled once: a hot update closes it and opens another
      const made = forumTab;
      if(import.meta.hot) hotHost(import.meta.hot, made.container, {rerender: async() => {
        if(this.forumTab !== made) return;
        const closed = new Promise<void>((resolve) => made.eventListener.addEventListener('destroy', () => resolve()));
        this.toggleForumTab();
        await closed;
        await this.toggleForumTabByPeerId(peerId, true);
      }});
    }

    return this.toggleForumTab(forumTab);
  }

  public openDialogInNewTab(element: HTMLElement) {
    const rawPeerId = element.dataset.peerId;
    if(!rawPeerId) return;
    const peerId = rawPeerId.toPeerId();
    const lastMsgId = Number(element.dataset.mid) || undefined;
    const threadId = Number(element.dataset.threadId) || undefined;

    const params = new URLSearchParams();
    params.set('p', '' + peerId);
    const communityId = Number(element.dataset.communityId) || undefined;
    if(communityId && peerId === communityId.toChatId().toPeerId(true)) {
      params.set('community', '1');
    }
    if(lastMsgId) params.set('message', '' + lastMsgId);
    if(threadId) params.set('thread', '' + threadId);
    const url = `#/im?${params.toString()}`;
    window.open(url, '_blank');
  }

  public setListClickListener({
    list,
    onFound,
    withContext = false,
    withArchiveContext = false,
    autonomous = false,
    openInner = false,
    selection = this.selection
  }: {
    list: HTMLElement,
    onFound?: ((target: HTMLElement) => void | boolean) | null,
    withContext?: boolean,
    withArchiveContext?: boolean,
    autonomous?: boolean,
    openInner?: boolean,
    selection?: DialogsSelectionBase
  }) {
    SELECTION_BY_LIST.set(list, selection);

    let lastActiveListElement: HTMLElement | undefined;

    // * a chat that was looked for is shown, its forum open already included; a row of the chat list closes it too
    const showForum = onFound ? true : undefined;

    const setPeerFunc = (openInner ? appImManager.setInnerPeer : appImManager.setPeer).bind(appImManager);

    const findAvatarWithStories = (target: EventTarget | null) => {
      return (target as HTMLElement | null)?.closest?.<HTMLElement>('.avatar.has-stories');
    };

    const getOpenStoryCallback = (target: EventTarget | null) => {
      const avatar = findAvatarWithStories(target);

      if(avatar) return () => {
        appImManager.openStoriesFromAvatar(avatar);
      };

      const archiveAvatar = (target as HTMLElement | null)?.closest?.<HTMLElement>('.archive-dialog-with-stories');
      const archiveDialog = (target as HTMLElement | null)?.closest?.(archiveDialogTagName);

      if(archiveAvatar && archiveDialog instanceof ArchiveDialog) return () => {
        archiveDialog.controls?.openStory?.();
      };
    };

    const isOpeningStoriesDisabled = () => appSidebarLeft.isCollapsed() && !appSidebarLeft.hasSomethingOpenInside();

    let willOpenStory = false;

    const setWillOpenStory = (e: Event) => willOpenStory = !isOpeningStoriesDisabled() && !!getOpenStoryCallback(e.target);
    const isDialogListAction = (target: EventTarget | null) => {
      return !!(target as HTMLElement | null)?.closest?.('[data-dialog-list-action]');
    };

    list.dataset.autonomous = '' + +autonomous;

    // While chats are being selected a press on a row can also be the start of a reorder of the pinned block
    // (attachPinnedDialogsReorder), and a drag must not toggle the row it moves: so in that mode, and only there, the press
    // is acted upon when it ends. The click that ends a real drag is swallowed by `Sortable`, which keeps the selection
    // as it was.
    let pendingPress: (() => void) | undefined;
    const onPress = (e: MouseEvent) => {
      this.log('dialogs click list');
      const target = e.target as HTMLElement;

      const archiveElem = findUpTag(target, archiveDialogTagName);
      if(archiveElem) {
        appSidebarLeft.openArchiveTab();
        return;
      }

      const elem = findDialogListElement(target);
      const rawPeerId = elem?.dataset.peerId;

      if(!elem || !rawPeerId) {
        return;
      }

      const peerId = rawPeerId.toPeerId();
      const lastMsgId = Number(elem.dataset.mid) || undefined;
      const chat = getDialogElementChat(elem);
      const {threadId} = chat;
      const isSaved = !!threadId && chat.peerId === rootScope.myId;
      const searchQuery = lastMsgId ? elem.dataset.searchQuery : undefined;

      const openChat = () => setPeerFunc({
        ...chat,
        // * the chat itself, not its pinned or scheduled messages that may be open over it
        type: isSaved ? ChatType.Saved : ChatType.Chat,
        lastMsgId,
        highlight: searchQuery ? {type: 'search', query: searchQuery} : undefined
      });

      if(selection.isSelecting && selection.canSelect(elem)) {
        selection.toggleByElement(elem);
        return;
      }

      const isSponsored = elem.dataset.sponsored === 'true';
      if(isSponsored) {
        const chip = elem.querySelector<HTMLElement>('.sponsored-peer-chip');
        if(chip) {
          const rect = chip.getBoundingClientRect();
          if(e.clientX >= rect.left && e.clientX <= rect.right && e.clientY >= rect.top && e.clientY <= rect.bottom) {
            if(!IS_TOUCH_SUPPORTED) {
              simulateClickEvent(chip);
            }
            return;
          }
        }
      }

      if(onFound?.(elem) === false) {
        return;
      }

      // * a chat of a channel's direct messages has no address: its row's peer alone is one's own chat with that person
      if((e.ctrlKey || e.metaKey) && !chat.monoforumThreadId) {
        this.openDialogInNewTab(elem);
        cancelEvent(e);
        return;
      }

      const community = !peerId.isUser() ?
        apiManagerProxy.getChat(peerId.toChatId()) :
        undefined;
      if(
        community?._ === 'community' &&
        !community.pFlags.left &&
        !threadId
      ) {
        const isFromRightSidebar = appSidebarRight.sidebarEl.contains(elem);
        this.toggleForumTabByPeerId(
          peerId,
          isFromRightSidebar ? true : showForum,
          false
        );
        return;
      }

      // Shift+click opens the floating chat preview (tdesktop-style), bypassing chat selection and forum-tab toggling;
      // Ctrl/Cmd (new-tab) takes precedence below. Snapshot the anchor *now*: virtual scroll reuses DOM nodes and may yank
      // this element offscreen by the time the popup constructor runs.
      if(e.shiftKey && !e.ctrlKey && !e.metaKey && !autonomous) {
        showChatPreviewPopup({
          ...chat,
          lastMsgId,
          anchor: chatPreviewAnchorFromDialogRow(elem)
        });
        cancelEvent(e);
        return;
      }

      const peer = apiManagerProxy.getPeer(peerId);

      const openChatAfterTopics = async(openPeerId: PeerId) => {
        const isStillWanted = appImManager.askForPeer();
        await this.toggleForumTabByPeerId(peerId, showForum);
        if(isStillWanted() && appImManager.chat?.peerId !== openPeerId && !mediaSizes.isLessThanFloatingLeftSidebar) openChat();
      };

      const linkedChat = peer?._ === 'channel' && peer?.pFlags?.monoforum && peer?.linked_monoforum_id ?
        apiManagerProxy.getChat(peer.linked_monoforum_id) :
        undefined;

      if(
        linkedChat?._ === 'channel' &&
        linkedChat?.admin_rights?.pFlags?.manage_direct_messages &&
        !elem.dataset.isAllChats &&
        !lastMsgId &&
        !e.shiftKey
      ) {
        openChatAfterTopics(linkedChat.id.toPeerId(true));
        return;
      }

      if(peer?._ === 'user' && peer?.pFlags?.bot_forum_view && !lastMsgId && !threadId && !elem.dataset.isAllChats && !e.shiftKey) {
        openChatAfterTopics(peerId);
        return;
      }

      // A saved dialog shows the source's avatar, which can belong to a forum.
      const isForum = !isSaved && !!elem.querySelector('.is-forum');
      if(isForum && !e.shiftKey && !lastMsgId) {
        this.toggleForumTabByPeerId(peerId, showForum, false);
        return;
      }

      if(autonomous) {
        const sameElement = lastActiveListElement === elem;
        if(lastActiveListElement && !sameElement) {
          this.setDialogActiveStatus(lastActiveListElement, false);
        }

        if(elem) {
          this.setDialogActiveStatus(elem, true);
          lastActiveListElement = elem;
          this.lastActiveElements.add(elem);
        }
      }

      if(
        (!threadId && !chat.monoforumThreadId || lastMsgId) &&
        this.xd.sortedList.list === list &&
        this.xd !== this.xds[FOLDER_ID_ARCHIVE]
      ) {
        this.toggleForumTab();
      }

      openChat();
    };
    list.addEventListener('mousedown', (e) => {
      pendingPress = undefined;
      if(
        e.button !== 0 ||
        setWillOpenStory(e) ||
        isDialogListAction(e.target)
      ) {
        return;
      }

      // `AppSelection` listens for the press itself (it turns a drag from here into a selection of the rows it crosses), so
      // this only holds the row's own toggle back until the press ends, or the drag would toggle the row it started on
      const selectable = selection.isSelecting && e.target && findDialogListElement(e.target);
      if(selectable && selection.canSelect(selectable)) {
        pendingPress = () => onPress(e);
        return;
      }

      onPress(e);
    }, {capture: true});

    // ! do not change it to attachClickEvent
    list.addEventListener('click', (e) => {
      if(isDialogListAction(e.target)) {
        return;
      }

      // Native links activate with a click alone from a keyboard or assistive technology. Pointer activation already ran on
      // mousedown, and so did the guard that lives in that listener rather than in `onPress`, so the story check is repeated
      // here. `e.button` is 0 for a keyboard click and `isDialogListAction` is already ruled out above.
      if(Modes.a11y && e.detail === 0 && !setWillOpenStory(e)) {
        onPress(e);
      }

      if(e.button === 0) {
        cancelEvent(e);
      }

      const press = pendingPress;
      pendingPress = undefined;
      press?.();

      if(!willOpenStory || isOpeningStoriesDisabled()) return;

      const callback = getOpenStoryCallback(e.target);
      callback?.();
    }, {capture: true});

    if(withContext) {
      this.contextMenu.attach(list);
    }

    if(withArchiveContext) {
      createArchiveDialogContextMenu({
        element: list
      });
    }
  }

  public createChatList(options: {
    new?: boolean,
    dialogSize?: number,
    ignoreClick?: boolean
  } = {}) {
    const list = document.createElement('ul');
    // Legacy layout host: its direct children are native links, not li elements; keep them exposed without announcing an invalid list structure.
    list.setAttribute('role', 'presentation');
    list.classList.add('chatlist');

    if(options.new) {
      list.classList.add('chatlist-new');
    }

    if(options.dialogSize) {
      list.classList.add('chatlist-' + options.dialogSize);
    }

    return list;
  }

  public setLastMessageN(options: Parameters<AppDialogsManager['setLastMessage']>[0]) {
    const promise = this.setLastMessage(options);
    return promise.catch((err: ApiError) => {
      if(err?.type !== 'MIDDLEWARE') {
        this.log.error('set last message error', err);
      }
    });
  }

  private getEmptySubtitle(peerId: PeerId, listEl: HTMLElement) {
    if(apiManagerProxy.isBotforum(peerId)) {
      return i18n('NoMessagesYet');
    }

    if(!listEl.dataset.communityDialog) {
      return;
    }

    const peer = apiManagerProxy.getPeer(peerId);
    return peer?._ === 'user' && peer.pFlags.bot ?
      getCommunityPeerSubtitle(peer) :
      undefined;
  }

  private getLastMessageForDialog(dialog: PossibleDialog, _lastMessage?: Message.message | Message.messageService | null) {
    let draftMessage: MyDraftMessage | undefined;
    const {draft} = dialog as Dialog;
    const peerId = dialog.peerId!;
    const peer = apiManagerProxy.getPeer(peerId);
    // * the drafts of a channel's direct messages are its threads' for an admin; a subscriber's is the chat's own
    const isMonoforumParent = peer?._ === 'channel' && peer.pFlags?.monoforum &&
      canManageDirectMessages(peer.id, (chatId) => apiManagerProxy.getChat(chatId));
    let lastMessage: Message.message | Message.messageService | undefined = _lastMessage || undefined;

    if(!lastMessage) {
      if(
        draft?._ === 'draftMessage' && !isMonoforumParent && (
          !peerId.isAnyChat() ||
          isForumTopic(dialog) ||
          !apiManagerProxy.isForum(peerId)
        )
      ) {
        draftMessage = draft;
      }

      lastMessage = (dialog as Dialog).topMessage;
      if(lastMessage?.mid !== dialog.top_message) {
        const trueLastMessage = apiManagerProxy.getMessageByPeer((dialog as MonoforumDialog)?.parentPeerId || peerId, dialog.top_message);
        if(trueLastMessage && (trueLastMessage as Message.messageService).action?._ !== 'messageActionChannelJoined') {
          lastMessage = trueLastMessage;
        }
      }

      const hintMid = (dialog as Dialog).topMessageHint;
      const hintMessage = hintMid !== undefined && hintMid > dialog.top_message && (
        apiManagerProxy.getMessageFromStorage(apiManagerProxy.getHistoryMessagesStorage(peerId), hintMid) ||
        apiManagerProxy.getMessageFromStorage(`${peerId}_hint`, hintMid)
      );
      // * newer by id, but a message being sent has a temporary id under the hint's: that one goes by date
      if(hintMessage && (!lastMessage?.pending || hintMessage.date > lastMessage.date)) {
        lastMessage = hintMessage;
      }

      if(
        draftMessage && lastMessage && (dialog as Dialog).unread_count > 0 && !lastMessage.pFlags.out &&
        lastMessage.date > draftMessage.date - getServerTimeOffset()
      ) {
        draftMessage = undefined;
      }
    }

    return {lastMessage, draftMessage};
  }

  /** `textColor` is deliberately left out: `setDialogActiveStatus` recolors the already rendered custom emoji itself, so becoming (in)active must not cost a re-render */
  private getLastMessageRenderKey(options: {
    peerId: PeerId,
    isSaved: boolean,
    lastMessage?: Message.message | Message.messageService,
    draftMessage?: MyDraftMessage,
    highlightWord?: string,
    noForwardIcon?: boolean,
    subtitlePeerId?: PeerId,
    subtitleThreadId?: number,
    isRestricted?: boolean,
    isSensitive?: boolean
  }) {
    const {lastMessage, draftMessage} = options;
    const message = lastMessage as Message.message;
    const media = lastMessage && getMediaFromMessage(lastMessage, true);
    const messageMedia = message?.media as MessageMedia.messageMediaPhoto | MessageMedia.messageMediaDocument;
    const draftContent = draftMessage && getMessageForReplyContent(draftMessage);
    // * the row shows the album's caption, which is not always the last message's
    const captioned = message?.grouped_id ? getGroupedText(apiManagerProxy.getMessagesByGroupedId(message.grouped_id)) : undefined;

    const parts = [
      options.peerId,
      options.isSaved,
      options.highlightWord,
      options.noForwardIcon,
      options.subtitlePeerId,
      options.subtitleThreadId,
      options.isRestricted,
      options.isSensitive,
      draftMessage?.date,
      draftMessage?.message,
      draftContent?.text,
      draftContent?.entities && JSON.stringify(
        draftContent.entities,
        (_key, value) => typeof(value) === 'bigint' ? value.toString() : value
      ),
      lastMessage?._,
      lastMessage?.peerId,
      lastMessage?.mid,
      lastMessage?.date,
      // * a hint's preview is the post without its album
      message?.grouped_id,
      captioned?.message,
      captioned?.edit_date,
      message?.edit_date,
      message?.fromId,
      message?.fwdFromId,
      message?.reply_to?._,
      (media as Photo.photo | MyDocument)?.id,
      (media as MyDocument)?.type,
      messageMedia?.pFlags?.spoiler,
      (messageMedia as MessageMedia.messageMediaPhoto)?.ttl_seconds,
      message?.message
    ];

    if(
      !draftMessage && lastMessage?._ === 'messageService' &&
      lastMessage.action._ === 'messageActionPinMessage' && lastMessage.reply_to_mid
    ) {
      const pinned = apiManagerProxy.getMessageByPeer(lastMessage.peerId ?? options.peerId, lastMessage.reply_to_mid);
      if(pinned?._ === 'message') parts.push(pinned.peerId, pinned.mid, pinned.edit_date, pinned.message);
    }

    return parts.join('\x01');
  }

  private async setLastMessage({
    dialog,
    lastMessage: _lastMessage,
    dialogElement,
    highlightWord,
    isBatch = false,
    setUnread = false,
    noForwardIcon,
    setMessageId = true,
    subtitlePeerId,
    subtitleThreadId
  }: {
    dialog: PossibleDialog,
    lastMessage?: Message.message | Message.messageService | null,
    dialogElement?: DialogElement,
    highlightWord?: string,
    isBatch?: boolean,
    setUnread?: boolean | null,
    noForwardIcon?: boolean,
    setMessageId?: boolean,
    subtitlePeerId?: PeerId,
    subtitleThreadId?: number
  }) {
    if(!dialogElement) {
      dialogElement = this.xd.getDialogElement(dialog.peerId);

      if(!dialogElement) {
        return;
      }
    }

    const {dom} = dialogElement;
    const peerId = dialog.peerId!;
    const isSaved = isSavedDialog(dialog);

    const {deferred: promise, middleware} = setPromiseMiddleware(dom, 'setLastMessagePromise');

    const {draftMessage, lastMessage} = this.getLastMessageForDialog(dialog, _lastMessage);

    const isSearch = setUnread !== null && !setUnread;
    // do not uncomment `setUnread` - unsetTyping right after this call will interrupt setting unread badges
    if(!isSearch) {
      this.setUnreadMessagesN({dialog, dialogElement, isBatch, setLastMessagePromise: promise});
    }

    const isRestricted = !!lastMessage && isMessageRestricted(lastMessage as Message.message);
    const isSensitive = !!lastMessage && isMessageSensitive(lastMessage as Message.message);

    const renderKey = this.getLastMessageRenderKey({
      peerId,
      isSaved,
      lastMessage,
      draftMessage,
      highlightWord,
      noForwardIcon,
      subtitlePeerId,
      subtitleThreadId,
      isRestricted,
      isSensitive
    });
    // the key is dropped for the whole render and only restored once the new subtitle is in the DOM, so a render
    // interrupted by the middleware never leaves a stale key behind
    const previousRenderParts = dom.lastMessageRenderParts;
    const canSkipRender = dom.lastMessageRenderKey === renderKey &&
      isRenderedSubtitleIntact(dom);
    delete dom.lastMessageRenderKey;
    delete dom.lastMessageRenderParts;

    // as in tdesktop, the row's activity holds the line: a message arriving, an edit or a draft does not push "typing…"
    // out of the row. The subtitle it would have shown is rendered once the activity is over, by the `unsetTyping` that
    // clears the flag before asking for this render
    const keepTyping = dom.showsActivity;

    if(!lastMessage && !draftMessage && !subtitlePeerId) {
      // not guarded by the key: the placeholder also depends on the peer being a
      // botforum / community dialog, and rendering it costs a single element
      const emptySubtitle = this.getEmptySubtitle(peerId, dom.listEl);

      if(!keepTyping) {
        disposeTextHighlight(dom);
        setDialogSubtitle(dom, emptySubtitle ? [emptySubtitle] : []);
      }

      setDialogTime(dom, undefined);
      delete dom.listEl.dataset.mid;
      delete dom.listEl.dataset.searchQuery;

      promise.resolve();
      return;
    }

    // set it before content so won't have bug in appSearch
    if(isSearch && setMessageId && lastMessage) {
      dom.listEl.dataset.mid = '' + lastMessage.mid;

      const replyTo = lastMessage.reply_to as MessageReplyHeader.messageReplyHeader;
      const threadId = subtitleThreadId || (replyTo?.pFlags?.forum_topic && getMessageThreadId(lastMessage));
      if(threadId) dom.listEl.dataset.threadId = '' + threadId;
    }

    if(highlightWord) dom.listEl.dataset.searchQuery = highlightWord;
    else delete dom.listEl.dataset.searchQuery;

    let renderedParts = canSkipRender ? previousRenderParts : undefined;

    if(!canSkipRender && !keepTyping) {
      // what this render wraps lives as long as it is the row's subtitle, or the row: a custom emoji renderer was released
      // only by leaving the document, so one that never got there (a render a newer one replaced, a row dropped before it
      // was shown) kept its emoji in the global lazy-load queue for good
      const subtitleMiddlewareHelper = dialogElement.middlewareHelper?.get().create();
      let mediaContainer: HTMLElement | undefined;
      const mediaParts: (Promise<HTMLElement> | HTMLElement)[] = [];

      if(lastMessage && !draftMessage && !isRestricted) {
        const media = getMediaFromMessage(lastMessage, true);
        const videoTypes: Set<MyDocument['type']> = new Set(['video', 'gif', 'round']);
        if(media && (media._ === 'photo' || videoTypes.has(media.type)) && !(((lastMessage as Message.message).media) as MessageMedia.messageMediaPhoto)?.ttl_seconds) {
          const spoiler = ((lastMessage as Message.message).media as MessageMedia.messageMediaPhoto | MessageMedia.messageMediaDocument)?.pFlags?.spoiler;
          const size = choosePhotoSize(media, 20, 20);

          if(size._ !== 'photoSizeEmpty') {
            const container = mediaContainer = document.createElement('div');
            container.classList.add('dialog-subtitle-media');

            if((media as MyDocument).type === 'round') {
              container.classList.add('is-round');
            }

            mediaParts.push(wrapPhoto({
              photo: media,
              message: lastMessage,
              container,
              withoutPreloader: true,
              size
            }).then(() => {
              if(spoiler || isSensitive) {
                return wrapMediaSpoiler({
                  media: media,
                  width: 20,
                  height: 20,
                  multiply: 0.1,
                  middleware: subtitleMiddlewareHelper?.get() ?? this.stateMiddlewareHelper.get(),
                  animationGroup: 'none'
                }).then((el) => {
                  if(el) container.append(el);
                  return container;
                });
              }

              return container;
            }));

            if(videoTypes.has((media as MyDocument).type)) {
              const playIcon = Icon('play_filled', 'dialog-subtitle-media-play');
              container.append(playIcon);
            }
          }
        }
      }

      const withoutMediaType = !!mediaContainer && !!(lastMessage as Message.message)?.message;
      let parts: HTMLElement[];
      try {
        parts = await renderDialogSubtitleParts({
          peerId,
          isSaved,
          isSearch,
          lastMessage,
          draftMessage,
          highlightWord,
          noForwardIcon,
          mediaParts,
          withoutMediaType,
          withoutMessageIcon: !!mediaContainer,
          prependPeerId: subtitlePeerId,
          prependThreadId: subtitleThreadId,
          middleware,
          wrapMiddleware: subtitleMiddlewareHelper?.get(),
          messageRenderer: wrapMessageForReply,
          peerTitleRenderer: wrapPeerTitle,
          textColor: this.getTextColor(
            dom.listEl.classList.contains('active')
          )
        });
      } catch(err) {
        subtitleMiddlewareHelper?.destroy();
        throw err;
      }
      dom.lastMessageSpan.classList.add('dialog-subtitle-parts');
      disposeTextHighlight(dom);
      setDialogSubtitle(dom, parts, subtitleMiddlewareHelper);
      renderedParts = parts;

      // The subtitle renderer puts the matched message text last, after the sender, draft label and thumbnails.
      if(highlightWord && lastMessage) {
        dom.textHighlight = highlightText({
          container: parts[parts.length - 1],
          match: {type: 'search', query: highlightWord}
        });
      }
    }

    // the label is relative to the current day, so it is refreshed even when the subtitle itself was left alone
    // (a draft's date is the server's, a kept message's the device's)
    const date = draftMessage ? Math.max(draftMessage.date - getServerTimeOffset(), lastMessage?.date || 0) : lastMessage?.date;
    setDialogTime(dom, date);

    if(!keepTyping) {
      dom.lastMessageRenderKey = renderKey;
      dom.lastMessageRenderParts = renderedParts;
    }

    promise.resolve();
  }

  public setUnreadMessagesN(options: Parameters<AppDialogsManager['setUnreadMessages']>[0]) {
    return this.setUnreadMessages(options).catch(() => {});
  }

  private async setUnreadMessages({
    dialog,
    dialogElement,
    isBatch = false,
    setLastMessagePromise
  }: {
    dialog: PossibleDialog,
    dialogElement: DialogElement,
    isBatch?: boolean,
    setLastMessagePromise?: Promise<void>
  }) {
    const managers = bindManagersToSession(this.managers);
    const {dom} = dialogElement;
    if(!dom) {
      return;
    }

    dialogElement.folderTags?.setDialog(dialog);

    const isTopic = isForumTopic(dialog);
    const isSaved = isSavedDialog(dialog);
    const isMonoforumThread = isMonoforumDialog(dialog);
    const isAllChats = !!dialogElement?.dom?.listEl?.dataset?.isAllChats;
    const {deferred, middleware} = setPromiseMiddleware(dom, 'setUnreadMessagePromise');

    const peerId = dialog.peerId!;
    const promises = Promise.all([
      this.managers.appNotificationsManager.isPeerLocalMuted({peerId: peerId, respectType: true, threadId: isTopic ? dialog.id : undefined}),
      !isSaved ? this.getLastMessageForDialog(dialog) : undefined,
      isTopic || isSaved ? !!dialog.pFlags.pinned : this.managers.dialogsStorage.isDialogPinned(peerId, this.filterId),
      this.managers.appMessagesManager.isDialogUnread(dialog),
      peerId.isAnyChat() && !isTopic ? this.managers.acknowledged.dialogsStorage.getForumUnreadCount(peerId, true).then((result) => {
        if(result.cached) {
          return result.result;
        } else {
          result.result.then(async() => {
            const freshDialog = isSaved || isMonoforumThread ? dialog : await managers.appMessagesManager.getDialogOnly(peerId);
            this.setUnreadMessagesN({dialog: freshDialog ?? dialog, dialogElement});
          }).catch(noop);

          return {count: 0, hasUnmuted: false};
        }
      }).catch(() => undefined) : undefined
    ]);

    let [isMuted, m, isPinned, isDialogUnread, forumUnreadCount] = await middleware(promises);
    const unreadTopicsCount = forumUnreadCount?.count;
    const hasUnmutedTopic = forumUnreadCount?.hasUnmuted;

    const {draftMessage, lastMessage} = m || {};
    let setStatusMessage: MyMessage | undefined;
    if(!draftMessage && lastMessage && lastMessage.pFlags.out && lastMessage.peerId !== rootScope.myId) {
      setStatusMessage = lastMessage;
    }

    // a forum by topics is unread by them, or by an unread mark it keeps with none: `isDialogUnread` counts it so, as
    // its folders do
    const unreadCount = unreadTopicsCount ?? (isSaved ? 0 : dialog.unread_count);

    if(isTopic && !isDialogUnread) {
      isDialogUnread = !getServerMessageId(dialog.read_inbox_max_id);
    }

    if(isAllChats) {
      isDialogUnread = false;
    }

    if(setLastMessagePromise) {
      try {
        await middleware(setLastMessagePromise);
      } catch(err) {
        return;
      }
    }

    const transitionDuration = isBatch ? 0 : BADGE_TRANSITION_TIME;

    dom.listEl.classList.toggle('no-unmuted-topic', !isMuted && hasUnmutedTopic !== undefined && !hasUnmutedTopic);

    setSendingStatus(dom.statusSpan, isTopic && dialog.pFlags.closed ? 'premium_lock' : setStatusMessage, !isBatch);

    const showsPinned = isPinned && !isMonoforumThread && !isAllChats;
    const hasUnreadBadge = isDialogUnread;
    const hasUnreadAvatarBadge = dialogElement.isMainList !== false &&
      this.xd !== this.xds[FOLDER_ID_ARCHIVE] &&
      !isTopic &&
      !isMonoforumThread &&
      !isAllChats &&
      this.isChatListNarrow() &&
      isDialogUnread;
    const hasMentionsBadge = isSaved || isMonoforumThread ? false : !!dialog.unread_mentions_count;
    const hasReactionsBadge = isSaved ? false : !!dialog.unread_reactions_count;
    const hasPollVotesBadge = isSaved || isMonoforumThread ? false : !!(dialog as Dialog | ForumTopic).unread_poll_votes_count;
    // the last message is an incoming Gram transfer not read yet: the gem takes the mention's place and, when the
    // transfer is all that is unread, the count's too (iOS ChatListItem)
    const hasGramBadge = hasUnreadBadge &&
      !!unreadCount &&
      !isTopic &&
      !isSaved &&
      !isMonoforumThread &&
      lastMessage?._ === 'messageService' &&
      lastMessage.action._ === 'messageActionGramTransfer' &&
      !lastMessage.pFlags.out &&
      lastMessage.mid !== undefined &&
      lastMessage.mid > (dialog as Dialog).read_inbox_max_id;
    const hasOnlyGram = hasGramBadge && unreadCount === 1;
    dialogElement.hasBotMainApp = peerId.isUser() && !!apiManagerProxy.getUser(peerId.toUserId())?.pFlags?.bot_has_main_app;
    const hasBotAppButton = !!dialogElement.isMainList &&
      dialogElement.hasBotMainApp &&
      !hasUnreadBadge &&
      !hasMentionsBadge &&
      !hasReactionsBadge &&
      !hasPollVotesBadge &&
      !hasGramBadge;
    let unreadBadgeText: string | undefined;
    if(hasUnreadBadge) {
      unreadBadgeText = '' + (unreadCount ? formatNumber(unreadCount, 1) : ' ');
    }

    dialogElement.setSpamMarked(isDialog(dialog) && !!dialog.pFlags.spam);
    dialogElement.setBadgeState({
      muted: isMuted,
      pinned: showsPinned,
      unread: hasUnreadBadge && !hasOnlyGram,
      unreadText: unreadBadgeText,
      unreadCount,
      unreadAvatar: hasUnreadAvatarBadge,
      unreadAvatarText: unreadBadgeText || undefined,
      mentions: hasMentionsBadge && !hasGramBadge,
      reactions: hasReactionsBadge,
      pollVotes: hasPollVotesBadge,
      gram: hasGramBadge,
      botApp: hasBotAppButton,
      transitionDuration
    });

    if(isTopic && dom.unreadBadge) {
      const notVisited = isDialogUnread && unreadBadgeText === ' ';
      dom.unreadBadge.classList.toggle('not-visited', notVisited);
    }

    deferred.resolve();
  }

  private async getDialog(dialog: AnyDialog | PeerId, {threadOrSavedId, monoforumParentPeerId}: GetDialogOptions = {}) {
    const managers = bindManagersToSession(this.managers);
    if(typeof(dialog) !== 'object') {
      let originalDialog: AnyDialog | MonoforumDialog | undefined;
      if(monoforumParentPeerId) {
        originalDialog = await managers.monoforumDialogsStorage.getDialogByParent(monoforumParentPeerId, dialog);

        if(!originalDialog) return {
          peerId: dialog || NULL_PEER_ID,
          pFlags: {}
        } as MonoforumDialog;
      } else if(threadOrSavedId) {
        if(dialog === rootScope.myId) {
          originalDialog = await managers.dialogsStorage.getAnyDialog(dialog, threadOrSavedId);
          if(!originalDialog) {
            const peerId = dialog || NULL_PEER_ID;
            return {
              peerId,
              pFlags: {}
            } as any as SavedDialog;
          }
        } else {
          originalDialog = await managers.dialogsStorage.getForumTopic(dialog, threadOrSavedId);
          if(!originalDialog) {
            const peerId = dialog || NULL_PEER_ID;
            return {
              peerId,
              pFlags: {}
            } as any as ForumTopic;
          }
        }
      } else {
        originalDialog = await managers.appMessagesManager.getDialogOnly(dialog);
        if(!originalDialog) {
          const peerId = dialog || NULL_PEER_ID;
          return {
            peerId,
            peer: await managers.appPeersManager.getOutputPeer(peerId),
            pFlags: {}
          } as any as Dialog;
        }
      }

      return originalDialog;
    }

    return dialog as AnyDialog;
  }

  public addListDialog(options: Parameters<AppDialogsManager['addDialogNew']>[0] & InitDialogAdditionalOptions) {
    options.autonomous = false;
    options.withStories = true;

    const ret = this.addDialogNew(options);

    if(ret) {
      if(import.meta.hot && options.isMainList) hotHost(import.meta.hot, ret.container, this.hotRows!);
      const promise = this.initDialog(ret, options);
      options.loadPromises?.push(promise);
      options.onInitPromise?.(promise);
    }

    if(ret && this.lazyLoadQueue) {
      const div = ret.dom.listEl;
      const lazyLoadElement: Parameters<AppDialogsManager['lazyLoadQueue']['push']>[0] = {
        div,
        load: async() => {
          const managers = bindManagersToSession(this.managers);
          await pause(200);
          if(!this.lazyLoadQueue.intersector.isVisible(div)) {
            this.lazyLoadQueue.push(lazyLoadElement);
            return;
          }

          const historyLimit = 50;
          const getHistoryOptions: RequestHistoryOptions = {
            peerId: options.monoforumParentPeerId || options.peerId,
            threadId: options.threadId,
            monoforumThreadId: options.monoforumParentPeerId ? options.peerId : undefined,
            limit: historyLimit
          };

          const readMaxId = await managers.appMessagesManager.getReadMaxIdIfUnread(
            options.peerId,
            options.threadId
          );

          if(readMaxId) {
            const limit = Math.floor(historyLimit / 2);
            await managers.appMessagesManager.getHistory({
              ...getHistoryOptions,
              offsetId: readMaxId || undefined,
              backLimit: readMaxId ? limit : undefined,
              limit
            });
          }

          return managers.appMessagesManager.getHistory(getHistoryOptions);
        }
      };

      this.lazyLoadQueue.push(lazyLoadElement);
      ret.middlewareHelper?.onDestroy(() => {
        this.lazyLoadQueue.delete(lazyLoadElement);
      });
    }

    return ret;
  }

  public initDialog(dialogElement: DialogElement, options: Parameters<AppDialogsManager['addDialogNew']>[0] & InitDialogAdditionalOptions) {
    const managers = bindManagersToSession(this.managers);
    const {peerId} = options;
    const getDialogPromise = this.getDialog(options.dialog || peerId, {
      threadOrSavedId: options.threadId,
      monoforumParentPeerId: options.monoforumParentPeerId
    });

    const promise = getDialogPromise.then((dialog) => {
      const promises: (Promise<any> | void)[] = [];
      const isUser = peerId.isUser();
      if(!isUser && isDialog(dialog)) {
        promises.push(this.xd.processDialogForCallStatus(peerId, dialogElement.dom));
      }

      if(peerId !== rootScope.myId && isUser) {
        promises.push(this.xd.isUserOnline(managers, peerId.toUserId()).then((online) => {
          if(online && dialogElement.dom.avatarEl) {
            this.xd.setOnlineStatus(dialogElement.dom.avatarEl.node, true);
          }
        }));
      }

      promises.push(this.setLastMessageN({
        dialog,
        dialogElement: dialogElement,
        isBatch: options.isBatch,
        lastMessage: options.lastMessage,
        setUnread: true
      }));

      const allPromise = Promise.all(promises);

      // a row built while the peer is already typing gets no `peer_typings` event of its own, so the indicator is restored
      // here, after the subtitle is rendered and off the returned promise so it never delays the row
      allPromise.then(() => setDialogTyping({
        dom: dialogElement.dom,
        peerId,
        threadId: isForumTopic(dialog) ? dialog.id : undefined
      })).catch(noop);

      return allPromise;
    });

    return promise;
  }

  public addDialogAndSetLastMessage(options: Omit<Parameters<AppDialogsManager['addDialogNew']>[0], 'dialog'> & {
    message: MyMessage,
    peerId: PeerId,
    query?: string
  }) {
    const {peerId, message, query} = options;
    const ret = this.addDialogNew({
      ...options,
      ...getMessageSenderPeerIdOrName(message),
      peerId
    });

    this.setLastMessageN({
      dialog: {_: 'dialog', peerId} as any,
      lastMessage: message,
      dialogElement: ret,
      highlightWord: query
    });

    if(message.peerId !== peerId) {
      ret.dom.listEl.dataset.peerId = '' + message.peerId;
    }

    return ret;
  }

  // the rows are made by hand around their components: a hot update of one makes the open list anew
  private hotRows: HotHost | undefined = import.meta.hot && {
    whole: true,
    rerender: () => this.refillList()
  };

  private refillList() {
    this.xd.clear();
    this.onTabChange();
  }

  public addDialogNew(options: DialogElementOptions & {container?: HTMLElement | Scrollable | false, append?: boolean}) {
    const d = new DialogElement({
      autonomous: !!options.container,
      avatarSize: 'bigger',
      ...options
    });
    (d.container as any).dialogElement = d;

    if(options.container) {
      const method = options.append === false ? 'prepend' : 'append';
      options.container[method](d.container);
    }

    return d;
  }

  private showPollCancelConfirmation(randomId: string) {
    const managers = bindManagersToSession(this.managers);
    const listenerSetter = new ListenerSetter;
    let popup: PopupPeerHandle | undefined;

    const onSent = () => {
      toastNew({
        langPackKey: 'CancelPollConfirm.Timeout'
      });
    }

    listenerSetter.add(rootScope)('message_sent', ({tempMessage}) => {
      if(tempMessage?.random_id === randomId) {
        popup?.hide();
        onSent();
      }
    });

    confirmationPopup({
      titleLangKey: 'CancelPollConfirm.Title',
      descriptionLangKey: 'CancelPollConfirm.Description',
      button: {
        langKey: 'CancelPollConfirm.Button'
      },
      onPopup: (p: PopupPeerHandle) => {
        popup = p;
      }
    }).then(() => {
      managers.appMessagesManager.cancelPendingMessage(randomId).then((wasCanceled) => {
        if(!wasCanceled) {
          onSent();
        }
      });
    }, noop).finally(() => {
      listenerSetter.removeAll();
    });
  }
}

// made once: a hot update keeps it and moves it onto the edited class (see @helpers/hotRegistry)
const appDialogsManager = new AppDialogsManager();
MOUNT_CLASS_TO.appDialogsManager = appDialogsManager;
registerHotReloadGuard({appDialogsManager});
export default appDialogsManager;

if(import.meta.hot) import.meta.hot.accept();
