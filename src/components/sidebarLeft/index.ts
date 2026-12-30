import {createEffect, createRoot, createSignal, createUniqueId, on} from 'solid-js';
import appImManager from '@lib/appImManager';
import rootScope from '@lib/rootScope';
import {createSearchGroup, getSearchTransitionDuration, SearchGroup} from '@components/searchGroup';
import crossfadeContent, {CROSS_FADE_KEYFRAMES, FADE_OUT_KEYFRAMES, getAnimatedOptions} from '@helpers/dom/crossfadeContent';
import DialogsContextMenu from '@components/dialogsContextMenu';
import Scrollable, {ScrollableX} from '@components/scrollable';
import InputSearch from '@components/inputSearch';
import {APP_TITLE_KEY} from '@components/connectionStatus';
import {CHAT_LIST_TITLE_CLASS} from '@lib/bootSnapshot/pageMarks';
import SidebarSlider, {SliderSuperTab} from '@components/slider';
import TransitionSlider from '@components/transition';
import AppSearchSuper, {SearchSuperMediaType} from '@components/appSearchSuper';
import {DateData, fillTipDates} from '@helpers/date';
import {MOUNT_CLASS_TO} from '@config/debug';
import {AppSettingsTab} from '@components/solidJsTabs';
import {AppNewChannelTab} from '@components/solidJsTabs/tabs';
import {AppContactsTab} from '@components/solidJsTabs/tabs';
import {AppCallsTab} from '@components/solidJsTabs/tabs';
import {AppArchivedTab} from '@components/solidJsTabs/tabs';
import createNewGroupTab from '@components/sidebarLeft/tabs/createNewGroupTab';
import I18n, {i18n, _i18n, LangPackKey} from '@lib/langPack';
import ButtonMenu, {ButtonMenuItemOptions, ButtonMenuItemOptionsVerifiable} from '@components/buttonMenu';
import {IS_APPLE, IS_MOBILE_SAFARI} from '@environment/userAgent';
import appNavigationController, {NavigationItem} from '@components/appNavigationController';
import findUpClassName from '@helpers/dom/findUpClassName';
import findUpTag from '@helpers/dom/findUpTag';
import App, {getAppVersionText} from '@config/app';
import Modes from '@config/modes';
import ButtonMenuToggle from '@components/buttonMenuToggle';
import sessionStorage from '@lib/sessionStorage';
import focusWhenSettled from '@helpers/dom/focusWhenSettled';
import isLastInputPointer from '@helpers/dom/inputModality';
import {attachClickEvent, CLICK_EVENT_NAME, isKeyboardClick, isTouchPress, simulateClickEvent} from '@helpers/dom/clickEvent';
import ensureButtonSemantics from '@helpers/dom/ensureButtonSemantics';
import cancelEvent from '@helpers/dom/cancelEvent';
import anchorCallback from '@helpers/dom/anchorCallback';
import getRectMiddle from '@helpers/dom/getRectMiddle';
import ButtonIcon from '@components/buttonIcon';
import confirmationPopup from '@components/confirmationPopup';
import {replaceButtonIcon} from '@components/button';
import noop from '@helpers/noop';
import makeError from '@helpers/makeError';
import ripple from '@components/ripple';
import indexOfAndSplice from '@helpers/array/indexOfAndSplice';
import lastItem from '@helpers/array/lastItem';
import ListenerSetter from '@helpers/listenerSetter';
import formatNumber from '@helpers/number/formatNumber';
import {TabManagers} from '@lib/managers';
import themeController from '@helpers/themeController';
import contextMenuController from '@helpers/contextMenuController';
import appDialogsManager from '@lib/appDialogsManager';
import {DIALOG_LIST_ELEMENT_TAG} from '@components/dialogElement';
import apiManagerProxy from '@lib/apiManagerProxy';
import {FOLDER_ID_ARCHIVE, TEST_NO_STORIES} from '@appManagers/constants';
import mediaSizes from '@helpers/mediaSizes';
import updateColumnWidths, {setOpenTabsLeftSidebar} from '@helpers/updateColumnWidths';
import installColumnResize from '@helpers/installColumnResize';
import {fastRaf} from '@helpers/schedulers';
import fastSmoothScroll, {FocusDirection} from '@helpers/fastSmoothScroll';
import {getInstallPrompt} from '@helpers/dom/installPrompt';
import DOCUMENT_PICTURE_IN_PICTURE_SUPPORTED from '@environment/documentPictureInPictureSupport';
import {searchInAppBrowser} from '@components/browser';
import openClientPip, {closeClientPip, isClientPipOpen} from '@components/clientPip';
import liteMode, {AnimationLevel} from '@helpers/liteMode';
import {AppPowerSavingTab} from '@components/solidJsTabs/tabs';
import {AppMyStoriesTab} from '@components/solidJsTabs/tabs';
import {AppPasscodeLockTab} from '@components/solidJsTabs/tabs';
import Icon from '@components/icon';
import AppSelectPeers from '@components/appSelectPeers';
import setBadgeContent, {setBadgeCount} from '@helpers/setBadgeContent';
import createBadge from '@helpers/createBadge';
import {MyDocument} from '@appManagers/appDocsManager';
import getAttachMenuBotIcon from '@appManagers/utils/attachMenuBots/getAttachMenuBotIcon';
import wrapEmojiText from '@lib/richTextProcessor/wrapEmojiText';
import wrapUrl from '@lib/richTextProcessor/wrapUrl';
import flatten from '@helpers/array/flatten';
import {AttachMenuBot, EmojiStatus, User} from '@layer';
import {Middleware, MiddlewareHelper} from '@helpers/middleware';
import wrapEmojiStatus from '@components/wrappers/emojiStatus';
import {makeMediaSize} from '@helpers/mediaSize';
import ReactionElement, {REACTION_EFFECT_SIZES} from '@components/chat/reaction';
import setBlankToAnchor from '@lib/richTextProcessor/setBlankToAnchor';
import AccountController from '@lib/accounts/accountController';
import {MAX_ACCOUNTS, MAX_ACCOUNTS_FREE} from '@lib/accounts/constants';
import {getAccountSession, getCurrentAccount, isSessionLeaving} from '@lib/accounts/getCurrentAccount';
import {createProxiedManagersForAccount} from '@lib/getProxiedManagers';
import limitSymbols from '@helpers/string/limitSymbols';
import filterAsync from '@helpers/array/filterAsync';
import pause from '@helpers/schedulers/pause';
import closeInsideBefore from '@components/sidebarLeft/closeInsideBefore';
import showAccountsLimitPopup from '@components/sidebarLeft/accountsLimitPopup';
import {changeAccount} from '@lib/accounts/changeAccount';
import switchAccount from '@lib/accounts/switchAccount';
import addAccount from '@lib/accounts/addAccount';
import uiNotificationsManager from '@lib/uiNotificationsManager';
import {renderFoldersSidebarContent} from '@components/sidebarLeft/foldersSidebarContent';
import SolidJSHotReloadGuardProvider, {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {AppChatFoldersTab} from '@components/solidJsTabs/tabs';
import {SliderSuperTabConstructable} from '@components/sliderTab';
import showSliderPopup from '@components/sliderPopup';
import {AppEditFolderTab} from '@components/solidJsTabs/tabs';
import addLeftSidebarShortcuts from '@components/sidebarLeft/shortcuts';
import tsNow from '@helpers/tsNow';
import {hideToast, toastNew} from '@components/toast';
import DeferredIsUsingPasscode from '@lib/passcode/deferredIsUsingPasscode';
import createLockButton from '@components/sidebarLeft/lockButton';
import createSubmenuTrigger, {CreateSubmenuArgs} from '@components/createSubmenuTrigger';
import ChatTypeMenu from '@components/chatTypeMenu';
import {RequestHistoryOptions} from '@appManagers/appMessagesManager';
import EmptySearchPlaceholder from '@components/emptySearchPlaceholder';
import useHasFoldersSidebar, {
  useIsSidebarCollapsed,
  useHasOpenLeftTabs,
  useIsLeftSearchActive,
  useFoldersSidebarShown
} from '@stores/foldersSidebar';
import isObject from '@helpers/object/isObject';
import {useAppSettings} from '@stores/appSettings';
import {useCollapsedCommunityDialogsKey} from '@stores/communities';
import isCommunity from '@appManagers/utils/communities/isCommunity';
import {openEmojiStatusPicker} from '@components/sidebarLeft/emojiStatusPicker';
import {isNewsOpen, setNewsOpen} from '@components/news/openState';
import {APP_TABS} from '@lib/appColumns';
import {newspaperMenuIcon} from '@components/news/newspaperIcon';
import createNewsHeaderToggle from '@components/news/headerToggle';
import {isNewsAvailable} from '@components/news/access';
import IS_CONFERENCE_CALL_SUPPORTED from '@environment/conferenceCallSupport';
import IS_CALL_SUPPORTED from '@environment/callSupport';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import verifyMenuItem from '@helpers/verifyMenuItem';
import {isWalletAvailable, isWalletReleased} from '@lib/wallet/release';
import {hotHost} from '@helpers/hotModule';
import {getAppWindow} from '@helpers/appWindow';


type SearchInitResult = {
  open: (focus?: boolean) => void;
  openWithPeerId: (peerId: PeerId) => void;
  openWithArchive: () => void;
  close: () => void;
}

const ARCHIVE_SEARCH_KEY = 'archive';

function isKeyboardFocus(e: FocusEvent) {
  return !!e.relatedTarget && !isLastInputPointer();
}

export class AppSidebarLeft extends SidebarSlider {
  protected declare managers: TabManagers;
  private chatListContainer: HTMLElement;
  private buttonsContainer: HTMLElement;
  private toolsBtn: HTMLElement;
  private backBtn: HTMLButtonElement;
  public inputSearch: InputSearch;
  public title: HTMLElement;

  public archivedCount: HTMLSpanElement;
  private totalNotificationsCount: HTMLSpanElement;
  public rect: DOMRect;

  private newBtnMenu: HTMLElement;

  public searchSuper: AppSearchSuper | undefined;
  private searchInitResult: SearchInitResult | undefined;
  private get isSearchActive() {
    return useIsLeftSearchActive()[0]();
  }
  private set isSearchActive(value: boolean) {
    useIsLeftSearchActive()[1](value);
  }
  private searchEnteredWithKeyboard: boolean | undefined;
  private disarmSearchOpening: (() => void) | undefined;
  private searchTriggerWhenCollapsed: HTMLElement;

  private updateBtn: HTMLElement;
  private hasUpdate: boolean;

  private onResize: () => void;

  constructor() {
    super({
      sidebarEl: document.getElementById('column-left') as HTMLDivElement,
      navigationType: 'left'
    });
  }

  construct(managers: TabManagers) {
    this.managers = managers;

    this.chatListContainer = document.getElementById('chatlist-container')!;
    this.inputSearch = new InputSearch({oldStyle: true, placeholder: 'Search', noPlaceholderAnimation: true});
    const sidebarHeader = this.sidebarEl.querySelector('.item-main .sidebar-header')!;
    const searchRow = sidebarHeader.nextElementSibling!;
    const sidebarContent = searchRow.nextElementSibling!;
    searchRow.append(this.inputSearch.container);

    this.title = document.createElement('div');
    this.title.className = 'sidebar-header__title ' + CHAT_LIST_TITLE_CLASS;
    this.title.append(i18n(APP_TITLE_KEY));
    sidebarHeader.append(this.title);

    this.backBtn = this.sidebarEl.querySelector('.sidebar-back-button') as HTMLButtonElement;
    _i18n(this.backBtn, 'StarsRating.Back', undefined, 'aria-label');

    this.toolsBtn = this.createToolsMenu();
    this.toolsBtn.classList.add('sidebar-tools-button');
    this.toolsBtn.setAttribute('role', 'button');
    if(Modes.a11y) this.toolsBtn.tabIndex = 0;
    this.totalNotificationsCount = createBadge('span', 20, 'primary');
    this.totalNotificationsCount.classList.add('sidebar-tools-button-notifications');
    this.toolsBtn.append(this.totalNotificationsCount);

    const [allNotificationsCount, setAllNotificationsCount] = createSignal(0);
    const mainMiddleware = this.middlewareHelper.get();
    renderFoldersSidebarContent(
      document.getElementById('main-columns')!,
      allNotificationsCount,
      SolidJSHotReloadGuardProvider,
      mainMiddleware
    );

    // If it has z-index to early, the browser makes it shift a few times before showing it properly in its position (on very large screens)
    // Doesn't solve the blinking, which doesn't seem to appear when the project is built
    pause(1000).then(() => {
      this.sidebarEl.classList.add('can-menu-have-z-index');
    });

    rootScope.addEventListener('notification_count_update', async() => {
      const notificationsCount = await uiNotificationsManager.getNotificationsCountForAllAccounts();
      const count = Object.entries(notificationsCount).reduce(
        (prev, [accountNumber, count]) =>
          prev +
          (+accountNumber !== getCurrentAccount() ? count || 0 : 0),
         0);

      setAllNotificationsCount(count);
      setBadgeCount(this.totalNotificationsCount, count);
    });

    this.buttonsContainer = this.backBtn.parentElement!;
    this.buttonsContainer.insertBefore(this.toolsBtn, this.backBtn);

    this.newBtnMenu = this.createNewChatsMenuButton();
    sidebarContent.append(this.newBtnMenu);

    this.updateBtn = document.createElement('div');
    this.updateBtn.className = 'btn-circle rp btn-corner z-depth-1 btn-update is-hidden';
    this.updateBtn.tabIndex = -1;
    ripple(this.updateBtn);
    this.updateBtn.append(i18n('Update'));

    attachClickEvent(this.updateBtn, () => {
      if(this.updateBtn.classList.contains('is-hidden')) {
        return;
      }

      appNavigationController.reload();
    });

    sidebarContent.append(this.updateBtn);

    // Ahead of the listener below: the first focus of an open search says how it was entered.
    this.inputSearch.input.addEventListener('focus', (e) => {
      this.searchEnteredWithKeyboard ??= isKeyboardFocus(e);
    });
    this.armSearchOpening();

    this.archivedCount = createBadge('span', 24, 'gray');
    this.archivedCount.classList.add('archived-count');

    let archiveCountGeneration = 0;
    const updateArchivedCount = async() => {
      const generation = ++archiveCountGeneration;
      const {unreadCount} = await rootScope.managers.dialogsStorage
      .getFolderUnreadCount(FOLDER_ID_ARCHIVE, true);
      if(generation !== archiveCountGeneration) {
        return;
      }

      setBadgeCount(this.archivedCount, unreadCount, formatNumber(unreadCount, 1));
    };
    rootScope.addEventListener('folder_unread', (folder) => {
      if(folder.id === FOLDER_ID_ARCHIVE) {
        void updateArchivedCount().catch(noop);
      }
    });
    createRoot(() => {
      const projectionKey = useCollapsedCommunityDialogsKey();
      createEffect(on(projectionKey, () => {
        void updateArchivedCount().catch(noop);
      }));
    });

    let statusMiddlewareHelper: MiddlewareHelper, fireOnNew: boolean;
    const premiumMiddlewareHelper = this.getMiddleware().create();
    const statusBtnIcon = ButtonIcon(' sidebar-emoji-status', {noRipple: true, ariaLabel: 'SetAsEmojiStatus'});

    const lockButton = createLockButton();
    const newsToggle = createNewsHeaderToggle({onOpen: () => this.openNews()});

    attachClickEvent(statusBtnIcon, () => {
      openEmojiStatusPicker({
        managers: bindManagersToSession(this.managers),
        anchorElement: statusBtnIcon,
        onChosen: () => {
          fireOnNew = true
        }
      })
    });

    const wrapStatus = async(middleware: Middleware) => {
      const user = apiManagerProxy.getUser(rootScope.myId.toUserId());
      const emojiStatus = user.emoji_status as EmojiStatus.emojiStatus;
      if(!emojiStatus) {
        statusBtnIcon.replaceChildren();
        replaceButtonIcon(statusBtnIcon, 'star');
        return;
      }

      fireOnNew && ReactionElement.fireAroundAnimation({
        middleware: statusMiddlewareHelper?.get() || this.getMiddleware(),
        reaction: {
          _: 'reactionCustomEmoji',
          document_id: emojiStatus.document_id
        },
        sizes: REACTION_EFFECT_SIZES,
        stickerContainer: statusBtnIcon,
        cache: statusBtnIcon as any,
        textColor: 'primary-color'
      });

      fireOnNew = false;

      const container = await wrapEmojiStatus({
        wrapOptions: {
          middleware
        },
        emojiStatus,
        size: makeMediaSize(24, 24)
      });

      container.classList.replace('emoji-status', 'sidebar-emoji-status-emoji');

      statusBtnIcon.replaceChildren(container);
    };

    const onPremium = async(isPremium: boolean) => {
      premiumMiddlewareHelper.clean();
      const middleware = premiumMiddlewareHelper.get();
      if(isPremium) {
        await wrapStatus((statusMiddlewareHelper = middleware.create()).get());
        if(!middleware()) return;
        toggleRightButtons(true, await DeferredIsUsingPasscode.isUsingPasscode());

        const onEmojiStatusChange = () => {
          const oldStatusMiddlewareHelper = statusMiddlewareHelper;
          wrapStatus((statusMiddlewareHelper = middleware.create()).get())
          .finally(() => {
            oldStatusMiddlewareHelper.destroy();
          });
        };

        rootScope.addEventListener('emoji_status_change', onEmojiStatusChange);

        middleware.onClean(() => {
          rootScope.removeEventListener('emoji_status_change', onEmojiStatusChange);
        });
      } else {
        toggleRightButtons(false, await DeferredIsUsingPasscode.isUsingPasscode());
      }

      appDialogsManager.resizeStoriesList?.();
    };

    sidebarHeader.append(newsToggle);

    const toggleRightButtons = (isPremium: boolean, isUsingPasscode: boolean) => {
      if(isPremium) {
        if(!statusBtnIcon.isConnected) _i18n(statusBtnIcon, 'SetAsEmojiStatus', undefined, 'aria-label');
        newsToggle.before(statusBtnIcon);
      } else {
        statusBtnIcon.remove();
      }

      if(isUsingPasscode) {
        if(!lockButton.element.isConnected) lockButton.update();
        newsToggle.before(lockButton.element);
      } else {
        lockButton.element.remove();
      }
    };

    appImManager.addEventListener('premium_toggle', onPremium);
    rootScope.addEventListener('toggle_using_passcode', (isUsingPasscode) => {
      toggleRightButtons(rootScope.premium, isUsingPasscode);
    });

    const warmTopPeers = () => this.managers.appUsersManager.getTopPeers('correspondents').catch(noop);

    rootScope.addEventListener('account_switched', () => {
      onPremium(rootScope.premium);
      void updateArchivedCount().catch(noop);
      void warmTopPeers();
    });

    const [appSettings] = useAppSettings();
    toggleRightButtons(rootScope.premium, appSettings.passcode?.enabled);

    void warmTopPeers();

    this.initNavigation();

    {
      const CHECK_UPDATE_INTERVAL = 1800e3;
      const checkUpdateInterval = setInterval(() => {
        fetch('version', {cache: 'no-cache'})
        .then((res) => (res.status === 200 && res.ok && res.text()) || Promise.reject())
        .then((text) => {
          if(text !== App.versionFull) {
            this.hasUpdate = true;
            clearInterval(checkUpdateInterval);

            if(!this.newBtnMenu.classList.contains('is-hidden')) {
              this.updateBtn.classList.remove('is-hidden');
            }
          }
        })
        .catch(noop);
      }, CHECK_UPDATE_INTERVAL);
    }

    this.onResize = () => {
      this.rect = this.tabsContainer.getBoundingClientRect();
      updateColumnWidths();
    };

    fastRaf(this.onResize);

    // the column is only collapsed while it is docked; a forum sets the avatars' badges itself, and so does a tab closed
    // in a collapsed column
    mediaSizes.addEventListener('changeScreen', () => {
      if(!appDialogsManager.forumTab && (!this.isCollapsed() || !this.hasSomethingOpenInside())) this.onCollapsedChange();
    });

    this.searchTriggerWhenCollapsed = document.createElement('div');
    this.searchTriggerWhenCollapsed.className = 'sidebar-header-search-trigger';
    this.searchTriggerWhenCollapsed.append(ButtonIcon('search', {ariaLabel: 'Search'}));
    this.searchTriggerWhenCollapsed.addEventListener('click', () => {
      this.initSearch().open();
    });

    this.buttonsContainer.parentElement!.prepend(this.searchTriggerWhenCollapsed);

    const sidebarOverlay = document.querySelector('.sidebar-left-overlay');
    createRoot(() => {
      const [hasFoldersSidebar] = useHasFoldersSidebar();
      const [isCollapsed] = useIsSidebarCollapsed();
      const [hasOpenLeftTabs] = useHasOpenLeftTabs();
      createEffect(() => {
        const visible =
          hasFoldersSidebar() &&
          isCollapsed() &&
          !hasOpenLeftTabs();
        this.searchTriggerWhenCollapsed.classList.toggle('is-visible', visible);
      });
      createEffect(() => {
        sidebarOverlay?.classList.toggle('is-visible', isCollapsed() && hasOpenLeftTabs());
      });
    });

    // When the folders panel is actually shown it has its own menu trigger, so
    // the in-sidebar burger never serves as a menu — it stays in back state
    // regardless of search activity. NOTE: gate on the viewport-aware *shown*
    // value, not the raw useHasFoldersSidebar preference — below 925px the panel
    // is hidden (its menu trigger with it), so the burger MUST fall back to the
    // menu icon. Without the panel shown, back state follows search activity.
    createRoot(() => {
      const [foldersSidebarShown] = useFoldersSidebarShown();
      const [isLeftSearchActive] = useIsLeftSearchActive();
      const animatedMenuIcon = this.buttonsContainer.firstElementChild as HTMLElement;
      createEffect(() => {
        const showBack = foldersSidebarShown() || isLeftSearchActive();
        this.toolsBtn.classList.toggle('is-visible', !showBack);
        this.backBtn.classList.toggle('is-visible', showBack);
        animatedMenuIcon.classList.toggle('state-back', showBack);
      });
    });

    sidebarOverlay?.addEventListener('click', () => {
      void this.closeTabsBefore(noop);
    });

    this.initSidebarResize();
    appDialogsManager.onSomeDrawerToggle = () => {
      this.onSomethingOpenInsideChange();
    };

    addLeftSidebarShortcuts({
      isPopupOpen: () => !!appNavigationController.findItemByType('popup'),
      openSearch: () => {
        if(searchInAppBrowser()) return;

        if(lastItem(this.getHistory()) instanceof AppArchivedTab) {
          this.openArchiveSearch();
          return;
        }

        this.initSearch().open();
      },
      isSavedMessagesOpen: () => appImManager.chat.peerId === appImManager.myId,
      openSavedMessages: () => {
        appImManager.leaveRecording(() => appImManager.setPeer({
          peerId: appImManager.myId
        }));
      }
    });
  }

  public initNavigation() {
    const navigationItem: NavigationItem = {
      type: 'global-search-focus',
      onPop: () => {
        setTimeout(() => {
          if(this.isAnimatingCollapse) return;
          this.initSearch().open();
        }, 0);

        return false;
      },
      noHistory: true
    };
    appNavigationController.removeByType('global-search-focus');
    appNavigationController.unshiftItem(navigationItem);
  }

  public isCollapsed() {
    // The bar is always rendered expanded in the floating range. The class goes with the sizes' signal, which may come
    // later than a consumer asks.
    if(mediaSizes.isLessThanFloatingLeftSidebar) return false;
    return this.sidebarEl.classList.contains('is-collapsed');
  }

  public hasFoldersSidebar() {
    return document.body.classList.contains('has-folders-sidebar');
  }

  public onCollapsedChange(canShowCtrlFTip = false) {
    const parent = this.chatListContainer.parentElement;
    if(parent) {
      parent.classList.toggle('fade', this.isCollapsed());
      parent.classList.toggle('zoom-fade', !this.isCollapsed());
    }
    appDialogsManager.xd.toggleAvatarUnreadBadges(this.isCollapsed(), 0);
    appDialogsManager.onChatListNarrowChange();

    const [hasFoldersSidebar] = useHasFoldersSidebar();

    if(canShowCtrlFTip && this.isCollapsed() && !hasFoldersSidebar()) {
      this.showCtrlFTip();
    }

    if(!this.isCollapsed()) appDialogsManager.resizeStoriesList?.();
  }

  public hasSomethingOpenInside() {
    return this.hasTabsInNavigation() || this.isSearchActive || !!appDialogsManager.forumTab;
  }

  public closeEverythingInside() {
    this.closeSearch();
    appDialogsManager.toggleForumTab();
    this.closeAllTabs();
  }

  // Like closeEverythingInside, but closes stacked tabs the "natural" way (via
  // the back arrow) so a tab can still confirm before closing. Returns false —
  // without touching the search or the forum — if the user declines a tab's
  // close confirmation, so the caller can cancel whatever triggered the close.
  public async closeEverythingInsideNaturally() {
    if(!await this.closeAllTabsNaturally()) {
      return false;
    }

    if(this.isSearchActive) {
      this.closeSearch();
    }
    appDialogsManager.toggleForumTab();

    return true;
  }

  private isAnimatingCollapse = false;
  private collapseAnimation: Promise<void>;
  private onSomethingOpenInsideChange = (force = false) => {
    const wasFloating = this.sidebarEl.classList.contains('has-open-tabs');
    const isFloating = force || this.hasSomethingOpenInside();
    const isCollapsed = this.isCollapsed();
    const hasRealTabs = this.hasTabsInNavigation();

    this.sidebarEl.classList.toggle('has-open-tabs', isFloating);
    this.sidebarEl.classList.toggle('has-real-tabs', hasRealTabs);
    this.sidebarEl.classList.toggle('has-forum-open', !!appDialogsManager.forumTab);
    // A floating forum stays mounted under its own management tabs — take it out
    // of hit-testing so the selected tab gets pointer and keyboard interaction.
    if(appDialogsManager.forumTab) {
      appDialogsManager.forumTab.container.inert = hasRealTabs;
    }
    useHasOpenLeftTabs()[1](isFloating);

    // Keep the pop-out flag in sync with the actual tabs state regardless of
    // the early-return paths below. If we only set it inside the
    // isFloating/!isFloating branches, opening a tab from an expanded sidebar
    // and then closing it would leave the flag stuck at true — and a later
    // collapse via the resize handle would render at default width instead of
    // SIDEBAR_COLLAPSED_WIDTH.
    setOpenTabsLeftSidebar(isFloating);

    if(!isCollapsed && !this.hasSomethingOpenInside()) {
      pause(300).then(() => {
        rootScope.dispatchEvent('resizing_left_sidebar');
      });
      return;
    }

    if(wasFloating === isFloating) return;


    // Width is animated by CSS (transition on #column-left.is-collapsed
    // width). The numbers below define how long we hold the auxiliary
    // class state — they must match the layer-transition duration the CSS
    // rule uses (currently 200ms).
    const ANIMATION_TIME = 200;
    // Wait a touch longer than the width transition before removing the
    // force-* classes so child layouts don't shift while the bar is still
    // visually resizing.
    const DELAY_AFTER_ANIMATION = 150;

    if(isFloating) {
      this.sidebarEl.classList.add(
        'force-hide-large-content',
        'force-hide-menu',
        'force-chatlist-thin'
      );
      !this.isSearchActive && this.sidebarEl.classList.add('force-hide-search');

      this.isAnimatingCollapse = true;
      this.collapseAnimation = pause(ANIMATION_TIME + DELAY_AFTER_ANIMATION).then(() => {
        this.isAnimatingCollapse = false;
        this.sidebarEl.classList.remove(
          'force-hide-large-content',
          'force-hide-menu',
          'force-hide-search',
          'force-chatlist-thin'
        );
      });
      if(!appDialogsManager.forumTab)
        appDialogsManager.xd?.toggleAvatarUnreadBadges(false, 0);
    } else {
      const foldersSidebar = this.sidebarEl.ownerDocument.getElementById('folders-sidebar');
      foldersSidebar?.classList.add('hide-add-folders');
      this.sidebarEl.classList.add(
        'force-fixed',
        'force-chatlist-thin'
      );

      this.isAnimatingCollapse = true;
      this.collapseAnimation = pause(ANIMATION_TIME + DELAY_AFTER_ANIMATION).then(() => {
        this.sidebarEl.classList.remove(
          'force-fixed',
          'force-chatlist-thin'
        );
        foldersSidebar?.classList.remove('hide-add-folders');

        appDialogsManager.xd.toggleAvatarUnreadBadges(true, 0);

        return pause(200).then(() => {
          this.isAnimatingCollapse = false;
        });
      });
    }
  }

  public showCtrlFTip() {
    const DATE_KEY = 'ctrlf-toast-to-show-again';
    const showAgain = parseInt(localStorage.getItem(DATE_KEY) || '');
    const now = tsNow(true);

    if(showAgain && now < showAgain) return;

    toastNew({
      langPackKey: IS_APPLE ? 'CtrlFSearchTipMac' : 'CtrlFSearchTip'
    });
    const waitSeconds = (Math.round(Math.random() * 7 * 7) + 7) * 24 * 60 * 60;
    localStorage.setItem(DATE_KEY, now + waitSeconds + '');
  }

  private initSidebarResize() {
    this.onTabsCountChange = () => {
      this.onSomethingOpenInsideChange();
    }

    installColumnResize({
      columnEl: this.sidebarEl,
      side: 'left',
      isCollapsed: () => this.isCollapsed(),
      setCollapsed: (collapsed) => {
        useIsSidebarCollapsed()[1](collapsed);
      },
      onCollapsedChange: () => this.onCollapsedChange(true),
      preventCollapse: () => this.hasSomethingOpenInside(),
      onSwipeTick: () => appImManager.adjustChatPatternBackground()
    });
  }

  private async openNews(session = getAccountSession()) {
    if(isSessionLeaving(session) || !isNewsAvailable()) return;
    const wasOpen = isNewsOpen();
    for(let left = appImManager.chats.length; left && appImManager.chat?.peerId; --left) {
      await appImManager.setPeer({forNews: true});
      if(isSessionLeaving(session)) return;
    }

    if(isNewsAvailable() && !isSessionLeaving(session)) {
      setNewsOpen(true);
      if(wasOpen && mediaSizes.isMobile) appImManager.selectTab(APP_TABS.CHAT);
    }
  }

  public createToolsMenu(mountTo?: HTMLElement, positionPadding?: Parameters<typeof ButtonMenuToggle>[0]['positionPadding']) {
    const closeTabsBefore = (clb: () => void) => this.closeTabsBefore(clb);

    const btnArchive: typeof menuButtons[0] = {
      icon: 'archive',
      text: 'ArchivedChats',
      onClick: () => {
        this.openArchiveTab();
      },
      verify: async() => {
        const managers = bindManagersToSession(this.managers);
        const folder = await managers.dialogsStorage.getFolderDialogs(FOLDER_ID_ARCHIVE, false);
        const hasArchiveStories = await managers.appStoriesManager.hasArchive();
        return !!folder.length || hasArchiveStories || !(await managers.dialogsStorage.isDialogsLoaded(FOLDER_ID_ARCHIVE));
      }
    };

    const onContactsClick = () => {
      closeTabsBefore(() => {
        this.createTab(AppContactsTab).open();
      });
    };

    const moreSubmenu = createSubmenuTrigger({
      options: {
        text: 'MultiAccount.More',
        icon: 'more'
      },
      createSubmenu: (args) => this.createMoreSubmenu(args, closeTabsBefore)
    });

    const newSubmenu = createSubmenuTrigger({
      options: {
        text: 'CreateANew',
        icon: 'edit',
        verify: () => this.isCollapsed(),
        separator: true
      },
      createSubmenu: () => this.createNewChatsSubmenu()
    });

    const menuButtons: (ButtonMenuItemOptions & {verify?: () => boolean | Promise<boolean>})[] = [{
      icon: 'plus',
      text: 'MultiAccount.AddAccount',
      onClick: this.addAccount,
      verify: async() => {
        const totalAccounts = await AccountController.getTotalAccounts();
        return totalAccounts < MAX_ACCOUNTS && !!(await AccountController.getFreeAccountNumber());
      }
    }, newSubmenu, {
      icon: 'savedmessages',
      text: 'SavedMessages',
      onClick: () => {
        setTimeout(() => { // menu doesn't close if no timeout (lol)
          appImManager.setPeer({
            peerId: appImManager.myId
          });
        }, 0);
      },
      separator: true
    }, btnArchive, {
      iconElement: newspaperMenuIcon(),
      text: 'News',
      onClick: () => {
        const session = getAccountSession();
        setTimeout(() => this.openNews(session), 0);
      },
      verify: () => isNewsAvailable() && !mediaSizes.isLessThanFloatingLeftSidebar
    }, {
      icon: 'stories',
      text: 'MyStories.Title',
      onClick: () => {
        closeTabsBefore(() => {
          this.createTab(AppMyStoriesTab).open(AppMyStoriesTab.getInitArgs());
        });
      },
      verify: () => !TEST_NO_STORIES
    }, {
      icon: 'user',
      text: 'Contacts',
      onClick: onContactsClick
    }, {
      icon: 'wallet',
      text: 'WalletAttachMoney',
      new: true,
      onClick: () => {
        import('@components/wallet').then(({default: showWalletPopup}) => showWalletPopup());
      },
      verify: async() => isWalletReleased() && isWalletAvailable(await apiManagerProxy.getAppConfig())
    }, {
      icon: 'phone',
      text: 'Calls',
      onClick: () => {
        closeTabsBefore(() => {
          this.createTab(AppCallsTab).open();
        });
      },
      verify: () => IS_CALL_SUPPORTED || IS_CONFERENCE_CALL_SUPPORTED
    }, {
      id: 'settings',
      icon: 'settings',
      text: 'Settings',
      separator: true,
      onClick: () => {
        closeTabsBefore(() => {
          this.createTab(AppSettingsTab).open();
        });
      }
    }, moreSubmenu];

    const filteredButtons = menuButtons.filter(Boolean);
    const filteredButtonsSliced = filteredButtons.slice();
    const buttonMenuToggle = ButtonMenuToggle({
      direction: 'bottom-right',
      buttons: filteredButtons,
      container: mountTo,
      buttonOptions: {ariaLabel: 'MultiAccount.More'},
      positionPadding,
      onOpenBefore: async() => {
        const managers = bindManagersToSession(this.managers);
        const emptyAttachMenuBots: AttachMenuBot[] = [];
        const attachMenuBots = await Promise.race([
          pause(30).then(() => emptyAttachMenuBots),
          managers.appAttachMenuBotsManager.getAttachMenuBots().catch(() => emptyAttachMenuBots)
        ]);
        const buttons = filteredButtonsSliced.slice();
        const attachMenuBotsButtons = attachMenuBots.filter((attachMenuBot) => {
          return attachMenuBot.pFlags.show_in_side_menu;
        }).map((attachMenuBot) => {
          const icon = getAttachMenuBotIcon(attachMenuBot);
          const button: typeof buttons[0] = {
            regularText: wrapEmojiText(attachMenuBot.short_name),
            onClick: () => {
              appImManager.openWebApp({
                attachMenuBot,
                botId: attachMenuBot.bot_id,
                isSimpleWebView: true,
                fromSideMenu: true
              });
            },
            iconDoc: icon?.icon as MyDocument,
            new: attachMenuBot.pFlags.side_menu_disclaimer_needed || attachMenuBot.pFlags.inactive
          };

          return button;
        });

        function wrapUserName(user: User.user | PeerId) {
          if(!isObject(user)) {
            return '' + user;
          }

          let name = user.first_name || '';
          if(user.last_name) name += (name ? ' ' : '') + user.last_name;

          name = limitSymbols(name, 15, 18);
          return wrapEmojiText(name);
        }

        const targetIdx = buttons.findIndex((btn) => btn.id === 'settings');
        buttons[targetIdx].separator = !!attachMenuBotsButtons.length;
        buttons.splice(targetIdx, 0, ...attachMenuBotsButtons);
        buttons[targetIdx].separator = true;

        const [accountNumbers, notificationsCount] = await Promise.all([
          AccountController.getAccountNumbers(),
          uiNotificationsManager.getNotificationsCountForAllAccounts()
        ]);
        const accountButtons: typeof buttons = [];
        for(const accountNumber of accountNumbers) {
          if(accountNumber === getCurrentAccount()) {
            const user = await managers.appUsersManager.getSelf();
            accountButtons.push({
              avatarInfo: {
                accountNumber: getCurrentAccount(),
                peerId: rootScope.myId.toPeerId(),
                active: true
              },
              regularText: wrapUserName(user),
              onClick: () => {
                closeTabsBefore(() => {
                  this.createTab(AppSettingsTab).open();
                });
              }
            });
          } else {
            const otherManagers = createProxiedManagersForAccount(accountNumber);
            const accountData = await AccountController.get(accountNumber);
            const peerId = accountData.userId?.toPeerId();
            const user = await otherManagers.appUsersManager.getSelf();

            const content = document.createElement('span');
            content.append(wrapUserName(user || peerId));

            if(notificationsCount[accountNumber]) {
              const badge = createBadge('span', 20, 'primary');
              setBadgeContent(badge, '' + notificationsCount[accountNumber]);
              content.append(badge);
            }

            accountButtons.push({
              avatarInfo: {
                accountNumber,
                peerId,
                peer: user
              },
              className: 'btn-menu-account-item',
              regularText: content,
              onClick: (e) => {
                if(e.ctrlKey || e.metaKey) {
                  changeAccount(accountNumber, true);
                } else {
                  switchAccount(accountNumber);
                }
              }
            });
          }
        }

        buttons.splice(0, 0, ...accountButtons);

        filteredButtons.splice(0, filteredButtons.length, ...buttons);
      },
      onCloseAfter: () => {
        filteredButtons.splice(0, filteredButtons.length, ...filteredButtonsSliced);
      },
      onOpen: () => {
        moreSubmenu.onOpen?.();
        newSubmenu.onOpen?.();
        btnArchive.element?.append(this.archivedCount);
      },
      onClose: () => {
        moreSubmenu.onClose?.();
        newSubmenu.onClose?.();
      },
      noIcon: true
    });

    return buttonMenuToggle;
  }


  private async createMoreSubmenu(
    {middleware}: CreateSubmenuArgs,
    closeTabsBefore: (clb: () => void) => void
  ) {
    const animationsText = document.createElement('span');

    const btns: ButtonMenuItemOptionsVerifiable[] = [{
      icon: 'darkmode',
      text: themeController.isNight() ? 'DisableDarkMode' : 'EnableDarkMode',
      keepOpen: true,
      onClick: (e) => {
        const item = e.currentTarget as HTMLElement;
        const icon = item.querySelector('.tgico') || item;
        const {clientX: x, clientY: y} = getRectMiddle(icon.getBoundingClientRect());
        const followedSystem = useAppSettings()[0].theme === 'system';
        themeController.switchTheme(undefined, {x, y});
        pause(20).then(() => contextMenuController.close());
        if(followedSystem) {
          toastNew({
            langPackKey: 'AutoNightSystemModeOff',
            langPackArguments: [anchorCallback(() => {
              hideToast();
              appImManager.openUrl('tg://settings/appearance/auto-night-mode');
            })],
            duration: 5000
          });
        }
      }
    }, {
      id: 'animations-toggle',
      icon: 'animations',
      regularText: animationsText,
      onClick: () => {
        const level = liteMode.getAnimationLevel();
        liteMode.setAnimationLevel(level ? level - 1 as AnimationLevel : (liteMode.isMotionHeldBySystem() ? 1 : 2));
        updateAnimationsToggleButton();
      },
      keepOpen: true,
      verify: () => !liteMode.isEnabled()
    }, {
      icon: 'animations',
      text: 'LiteMode.Title',
      onClick: () => {
        closeTabsBefore(() => {
          this.createTab(AppPowerSavingTab).open();
        });
      },
      verify: () => liteMode.isEnabled()
    }, {
      icon: 'aversion',
      text: 'ChatList.Menu.SwitchTo.A',
      onClick: () => {
        const [appSettings] = useAppSettings();
        if(appSettings.passcode?.enabled) {
          confirmationPopup({
            titleLangKey: 'ChatList.Menu.SwitchTo.A',
            descriptionLangKey: 'ChatList.Menu.SwitchTo.A.Passcode',
            button: {langKey: 'Continue'}
          }).then(() => {
            closeTabsBefore(() => {
              AppPasscodeLockTab.openChecked(this);
            });
          }, noop);
          return;
        }

        Promise.all([
          sessionStorage.set({kz_version: 'Z'}),
          sessionStorage.delete('tgme_sync')
        ]).then(() => {
          appNavigationController.navigateToUrl('https://web.telegram.org/a/');
        });
      },
      separator: App.isMainDomain,
      verify: () => App.isMainDomain
    }, {
      icon: 'help',
      text: 'TelegramFeatures',
      onClick: () => {
        const url = I18n.format('TelegramFeaturesUrl', true);
        appImManager.openUrl(url);
      },
      separator: !App.isMainDomain
    }, {
      icon: 'bug',
      text: 'ReportBug',
      onClick: () => {
        const a = document.createElement('a');
        setBlankToAnchor(a);
        a.href = 'https://bugs.telegram.org/?tag_ids=40&sort=time';
        document.body.append(a);
        a.click();
        setTimeout(() => {
          a.remove();
        }, 0);
      }
    }, {
      icon: 'plusround',
      text: 'PWA.Install',
      onClick: () => {
        const installPrompt = getInstallPrompt();
        installPrompt?.();
      },
      verify: () => !!getInstallPrompt()
    }, {
      icon: 'pip',
      text: isClientPipOpen() ? 'ClientPip.Exit' : 'PictureInPicture',
      onClick: () => {
        // The click is the user gesture `requestWindow` needs; closing the menu doesn't consume it.
        if(isClientPipOpen()) {
          closeClientPip();
        } else {
          openClientPip();
        }
      },
      verify: () => DOCUMENT_PICTURE_IN_PICTURE_SUPPORTED
    }];


    const animationsToggleTexts: {[level in AnimationLevel]: LangPackKey} = {
      2: 'ReduceAnimations',
      1: 'DisableAnimations',
      0: 'EnableAnimations'
    };

    function updateAnimationsToggleButton() {
      const animationToggleButton = btns.find((button) => button.id === 'animations-toggle')?.element;
      if(!animationToggleButton) return;

      const level = liteMode.getAnimationLevel();
      const icon = animationToggleButton.querySelector('.tgico');
      icon?.classList.toggle('animations-icon-reduce', level === 2);
      icon?.classList.toggle('animations-icon-off', level === 1);

      animationsText.replaceChildren(i18n(animationsToggleTexts[level]));
    }

    const filtered = (await filterAsync(btns, verifyMenuItem)).filter((btn): btn is ButtonMenuItemOptionsVerifiable => !!btn);
    const menu = await ButtonMenu({
      buttons: filtered
    });

    menu.append(getVersionLink());
    menu.classList.add('sidebar-tools-submenu');

    updateAnimationsToggleButton();

    if(!middleware()) throw makeError('MIDDLEWARE');

    return menu;
  }

  private createNewChatsMenuOptions(closeBefore?: boolean, singular?: boolean): ButtonMenuItemOptionsVerifiable[]  {
    const closeTabsBefore = (clb: () => void) => {
      if(closeBefore) this.closeTabsBefore(clb);
      else clb();
    };

    const onNewGroupClick = () => {
      closeTabsBefore(() => {
        createNewGroupTab(this);
      });
    };

    const onContactsClick = () => {
      closeTabsBefore(() => {
        this.createTab(AppContactsTab).open();
      });
    };

    return [{
      icon: 'newchannel',
      text: singular ? 'Channel' : 'NewChannel',
      onClick: () => {
        closeTabsBefore(() => {
          this.createTab(AppNewChannelTab).open({});
        });
      }
    }, {
      icon: 'newgroup',
      text: singular ? 'Group' : 'NewGroup',
      onClick: onNewGroupClick
    }, {
      icon: 'phone',
      text: 'ConferenceCall.New',
      verify: () => IS_CONFERENCE_CALL_SUPPORTED,
      onClick: () => {
        closeTabsBefore(() => {
          void appImManager.createConference().catch(noop);
        });
      }
    }, {
      icon: 'newprivate',
      text: singular ? 'PrivateChat' : 'NewPrivateChat',
      onClick: onContactsClick
    }];
  }

  private createNewChatsMenuButton() {
    const btnMenu = ButtonMenuToggle({
      direction: 'top-left',
      buttons: this.createNewChatsMenuOptions(false),
      noIcon: true,
      buttonOptions: {ariaLabel: 'ChatAutomation.NewChats'},
      positionPadding: {bottom: 10}
    });
    btnMenu.className = 'btn-new-menu btn-circle rp btn-corner z-depth-1 btn-menu-toggle animated-button-icon';
    btnMenu.tabIndex = 0;
    btnMenu.setAttribute('role', 'button');
    if(!Modes.a11y) {
      btnMenu.addEventListener('keydown', (e: KeyboardEvent) => {
        if(e.key !== 'Enter' && e.key !== ' ') return;

        cancelEvent(e);
        // Use the same synthetic event as pointer activation. On touch-capable
        // desktops the shared click helper listens to mousedown, not click.
        simulateClickEvent(btnMenu);
      });
    }
    const icons: Icon[] = ['newchat_filled', 'close'];
    btnMenu.prepend(...icons.map((icon, idx) => Icon(icon, 'animated-button-icon-icon', 'animated-button-icon-icon-' + (idx === 0 ? 'first' : 'last'))));
    btnMenu.id = 'new-menu';

    return btnMenu;
  }

  private createNewChatsSubmenu() {
    return ButtonMenu({
      buttons: this.createNewChatsMenuOptions(true, true)
    });
  }

  /**
   * The search opens as its field takes the focus - but under the keyboard layer, not for a Tab walking onto it: the
   * folders and the chat list come after the field, and the search, open, stands between them and the keyboard (Tab
   * goes on through its results, Escape brings the focus back before the field). Walked onto, the field opens the
   * search on what is done in it: a character typed, ArrowDown or Enter; walked past, it has opened nothing.
   */
  private armSearchOpening() {
    const input = this.inputSearch.input;
    this.disarmSearchOpening?.();

    const focusListener = new ListenerSetter();
    const actionListener = new ListenerSetter();
    const open = () => {
      this.disarmSearchOpening?.();
      this.initSearch();
    };

    focusListener.add(input)('focus', (e: FocusEvent) => {
      if(!Modes.a11y || !isKeyboardFocus(e)) {
        open();
        return;
      }

      actionListener.removeAll();
      const onAction = (event: Event) => {
        if(event.type === 'keydown' && !['ArrowDown', 'Enter'].includes((event as KeyboardEvent).key)) {
          return;
        }

        this.searchEnteredWithKeyboard = event.type !== 'pointerdown';
        open();
        if(event.type === 'input') {
          this.inputSearch.onInput();
        }
      };
      const add = actionListener.add(input);
      add('input', onAction);
      add('keydown', onAction);
      add('pointerdown', onAction);
      add('blur', () => {
        actionListener.removeAll();
        this.searchEnteredWithKeyboard = undefined;
      }, {once: true});
    });

    this.disarmSearchOpening = () => {
      focusListener.removeAll();
      actionListener.removeAll();
      this.disarmSearchOpening = undefined;
    };
  }

  public initSearch() {
    if(this.searchInitResult) return this.searchInitResult;
    this.disarmSearchOpening?.();

    const searchContainer = this.sidebarEl.querySelector('#search-container') as HTMLDivElement;

    const scrollable = new Scrollable(searchContainer);

    const close = () => {
      simulateClickEvent(this.backBtn);
    };

    const searchListenerSetter = new ListenerSetter();
    // * the search's own lifetime: the sidebar's middleware is never cleaned, and each opening of the
    // * search left its groups (their roots and lists) registered there
    const searchMiddlewareHelper = this.middlewareHelper.get().create();
    const middleware = searchMiddlewareHelper.get();
    const searchGroups: {[k in 'contacts' | 'globalContacts' | 'publicPosts' | 'messages' | 'people' | 'recent']: SearchGroup} = {
      contacts: createSearchGroup({name: 'SearchAllChatsShort', type: 'contacts', onFound: close, middleware}),
      globalContacts: createSearchGroup({name: 'GlobalSearch', type: 'contacts', onFound: close, middleware}),
      publicPosts: createSearchGroup({name: 'Search.Types.PublicPosts', type: 'messages', middleware}),
      messages: createSearchGroup({name: 'SearchMessages', type: 'messages', middleware}),
      people: createSearchGroup({name: false, type: 'contacts', className: 'search-group-people', autonomous: false, onFound: close, noIcons: true, middleware, scrollableX: true}),
      recent: createSearchGroup({
        name: 'Recent',
        type: 'contacts',
        className: 'search-group-recent',
        onFound: (element) => {
          const peerId = element.dataset.peerId;
          if(peerId) this.managers.appUsersManager.pushRecentSearch(peerId.toPeerId());
          close();
        },
        middleware
      })
    };

    searchGroups.messages.createPlaceholder = () => {
      const placeholder = new EmptySearchPlaceholder;
      const canSearchAllChats = chatTypeMenu.props.selected !== 'all' && !chatTypeMenu.props.hidden;
      if(canSearchAllChats)
        placeholder.feedProps({
          onAllChats: () => {
            chatTypeMenu.props.selected = 'all';
            chatTypeMenu.props.onChange?.('all');
          }
        });

      placeholder.dataset.key = canSearchAllChats ? 'chat-type' : 'all';
      return placeholder;
    };

    const chatTypeMenu = new ChatTypeMenu();
    chatTypeMenu.feedProps({
      onChange: (chatType) => {
        updateSearchQuery({search: this.inputSearch.value, chatType});
        // The menu restores focus to its button when the click handler returns.
        if(isLastInputPointer() && !isTouchPress()) queueMicrotask(focusInput);
      },
      selected: 'all'
    });

    searchGroups.messages.setNameRight({
      children: chatTypeMenu
    });

    const searchSuper = this.searchSuper = new AppSearchSuper({
      mediaTabs: [{
        inputFilter: 'inputMessagesFilterEmpty',
        name: 'FilterChats',
        type: 'chats'
      }, {
        name: 'ChannelsTab',
        type: 'channels'
      }, {
        name: 'MiniApps.AppsSearch',
        type: 'apps'
      }, {
        name: 'PostsSearch.TabName',
        type: 'posts'
      }, {
        inputFilter: 'inputMessagesFilterPhotoVideo',
        name: 'SharedMediaTab2',
        type: 'media'
      }, {
        inputFilter: 'inputMessagesFilterUrl',
        name: 'SharedLinksTab2',
        type: 'links'
      }, {
        inputFilter: 'inputMessagesFilterDocument',
        name: 'SharedFilesTab2',
        type: 'files'
      }, {
        inputFilter: 'inputMessagesFilterMusic',
        name: 'SharedMusicTab2',
        type: 'music'
      }, {
        inputFilter: 'inputMessagesFilterRoundVoice',
        name: 'SharedVoiceTab2',
        type: 'voice'
      }],
      scrollable,
      searchGroups,
      asChatList: true,
      hideEmptyTabs: false,
      showSender: true,
      managers: this.managers,
      scrollOffset: 16
    });

    const dialogContextMenus = [
      searchGroups.contacts.list,
      searchGroups.globalContacts.list,
      searchGroups.messages.list,
      searchGroups.people.list,
      searchGroups.recent.list,
      searchSuper.mediaTabs.find((tab) => tab.type === 'channels')?.contentTab
    ].filter((list): list is HTMLElement => !!list).map((list) => new DialogsContextMenu(this.managers, {
      useDialogFolder: true,
      recentSearch: list === searchGroups.recent.list
    }).attach(list));

    let prevTab: SearchSuperMediaType;
    searchSuper.onChangeTab = (tab) => {
      if(prevTab === 'posts') {
        simulateClickEvent(this.inputSearch.clearBtn);
      }

      prevTab = tab.type;
      searchSuper.searchContext.chatType = 'all';
      if(tab.type === 'posts') {
        searchSuper.globalPostsSearch?.setQuery(this.inputSearch.value);
      }
    };

    this.watchChannelsTabVisibility(searchListenerSetter);

    searchListenerSetter.add(rootScope)('history_delete', ({peerId, msgs}) => {
      searchSuper.removeDeletedMessagesRows(peerId, [...msgs]);
    });

    scrollable.append(searchSuper.container);

    const resetSearch = () => {
      searchSuper.changeQuery({
        peerId: ''.toPeerId(),
        folderId: 0
      });
      searchSuper.selectTab?.(0);
    };

    resetSearch();

    const pickedElements: HTMLElement[] = [];
    let selectedPeerId: PeerId = ''.toPeerId();
    let selectedCommunityId: ChatId | undefined;
    let selectedMinDate = 0;
    let selectedMaxDate = 0;
    let selectedArchive = false;
    let describingIds: string[] = [];
    const describePicked = () => {
      const input = this.inputSearch.input;
      const ids = pickedElements.map((element) => {
        const title = element.querySelector('.selector-user-title');
        if(title) title.id ||= createUniqueId();
        return title?.id;
      }).filter((id): id is string => !!id);
      const describedBy = (input.getAttribute('aria-describedby') || '')
      .split(/\s+/)
      .filter((id) => id && !describingIds.includes(id))
      .concat(describingIds = ids);

      if(describedBy.length) {
        input.setAttribute('aria-describedby', describedBy.join(' '));
      } else {
        input.removeAttribute('aria-describedby');
      }
    };

    const updatePicked = () => {
      describePicked();
      this.inputSearch.container.classList.toggle('is-picked-twice', pickedElements.length === 2);
      this.inputSearch.container.classList.toggle('is-picked', !!pickedElements.length);
      pickedElements.forEach((element, idx) => {
        element.classList.remove('is-first', 'is-last');
        element.classList.add(idx === 0 ? 'is-first' : 'is-last');
      });

      if(pickedElements.some((element) => element.dataset.key !== ARCHIVE_SEARCH_KEY)) {
        pause(0).then(() => chatTypeMenu.props.hidden = true);
      } else {
        chatTypeMenu.props.hidden = false;
      }

      if(pickedElements.length) {
        const pickedRect = pickedElements[pickedElements.length - 1].getBoundingClientRect();
        const inputRect = this.inputSearch.input.getBoundingClientRect();
        this.inputSearch.input.style.setProperty(
          '--paddingLeft',
          (I18n.getIsRTL() ? inputRect.right - pickedRect.left : pickedRect.right - inputRect.left) + 'px'
        );
      } else {
        this.inputSearch.input.style.removeProperty('--paddingLeft');
      }
    };

    const pickEntity = (element: HTMLElement) => {
      ensureButtonSemantics(element);
      const removeLabel = document.createElement('span');
      removeLabel.classList.add('sr-only');
      removeLabel.append(i18n('Search.RemoveFilter'), ' ');
      element.querySelector('.selector-user-title')?.before(removeLabel);
      attachClickEvent(element, (e) => {
        unselectEntity(element);
        focusAfterPick(e);
      }, {pressOnClick: true}); // * a press would take the focus back from the search

      this.inputSearch.input.before(element);
      pickedElements.push(element);
    };

    const focusAfterPick = (e: MouseEvent) => {
      // With focus on the page after a click, typing goes to the open chat.
      if(!isKeyboardClick(e) && !isTouchPress()) focusInput();
    };

    const helperMiddlewareHelper = this.middlewareHelper.get().create();
    const helper = document.createElement('div');
    helper.classList.add('search-helper', 'hide');
    helper.addEventListener('click', (e) => {
      const target = findUpClassName(e.target, 'selector-user');
      if(!target) {
        return;
      }

      target.classList.remove('selector-user-primary');
      const key = target.dataset.key;
      if(!key) {
        return;
      }

      if(key.indexOf('date_') === 0) {
        const [_, minDate, maxDate] = key.split('_');
        selectedMinDate = +minDate;
        selectedMaxDate = +maxDate;
      } else {
        selectedPeerId = key.toPeerId();
        selectedCommunityId = undefined;
      }

      pickEntity(target);
      this.inputSearch.onChange?.(this.inputSearch.value = '');
      updatePicked();
      focusAfterPick(e);
    });

    searchSuper.nav.parentElement?.append(helper);
    searchListenerSetter.add(searchSuper.nav)('click', (e) => {
      if(e.target !== searchSuper.nav) focusAfterPick(e);
    });

    const getCommunityByPeerId = (peerId: PeerId) => {
      const chat = peerId.isAnyChat() ? apiManagerProxy.getChat(peerId.toChatId()) : undefined;
      return chat && isCommunity(chat) ? chat : undefined;
    };
    const renderEntity = (key: PeerId | string, title?: string | HTMLElement) => {
      const peerId = key.isPeerId() ? key.toPeerId() : undefined;
      const community = peerId ? getCommunityByPeerId(peerId) : undefined;
      const isArchive = key === ARCHIVE_SEARCH_KEY;
      const rendered = AppSelectPeers.renderEntity({
        key,
        title: title ?? (isArchive ? i18n('ArchiveSearchFilter') : community?.title),
        middleware: helperMiddlewareHelper.get(),
        avatarSize: 30,
        fallbackIcon: 'calendarfilter',
        primary: true
      });
      if(community && peerId) {
        void rendered.avatar.render({
          peerId,
          peer: community as any
        });
      } else if(isArchive) {
        rendered.avatar.set({icon: 'archive_filled', color: 'blue'});
      }

      return rendered.element;
    };

    const unselectEntity = (target: HTMLElement) => {
      const key = target.dataset.key;
      if(key?.indexOf('date_') === 0) {
        selectedMinDate = selectedMaxDate = 0;
      } else if(key === ARCHIVE_SEARCH_KEY) {
        selectedArchive = false;
      } else {
        selectedPeerId = ''.toPeerId();
        selectedCommunityId = undefined;
      }

      const hadFocus = target.contains(document.activeElement);
      target.middlewareHelper?.destroy();
      target.remove();
      indexOfAndSplice(pickedElements, target);
      if(hadFocus) this.inputSearch.input.focus({preventScroll: true});

      setTimeout(() => {
        updatePicked();
        this.inputSearch.onChange?.(this.inputSearch.value);
      }, 0);
    };

    this.inputSearch.onClear = () => {
      pickedElements.forEach((el) => {
        unselectEntity(el);
      });

      setHelperChips([]);
    };

    let finishHelperSwap: (() => void) | undefined;
    const scrollNavToActive = () => {
      const container = searchSuper.nav.parentElement!;
      const maxScroll = Math.max(0, searchSuper.nav.scrollWidth - container.clientWidth);
      if(!maxScroll) {
        container.scrollLeft = 0;
        return;
      }
      const active = searchSuper.nav.querySelector<HTMLElement>('.active');
      if(!active) return;
      fastSmoothScroll({
        container,
        element: active,
        position: 'center',
        forceDirection: FocusDirection.Static,
        axis: 'x'
      });
      // * while a wider .search-helper fades out, container.scrollWidth exceeds nav's; clamp to nav so onLeft() does not jump
      if(Math.abs(container.scrollLeft) > maxScroll) {
        container.scrollLeft = Math.sign(container.scrollLeft) * maxScroll;
      }
    };

    const onHelperLength = (hide = !helper.firstElementChild) => {
      finishHelperSwap?.();
      const [shown, hidden] = hide ? [searchSuper.nav, helper] : [helper, searchSuper.nav];
      const leaving = hidden.classList.contains('hide') ? undefined : hidden;
      const wasHidden = shown.classList.contains('hide');
      const onLeft = () => {
        hidden.classList.add('hide');
        if(hidden === helper) {
          helper.replaceChildren();
        }
      };

      const syncScroll = () => {
        if(!hide) {
          searchSuper.nav.parentElement!.scrollLeft = 0;
        } else if(wasHidden) {
          scrollNavToActive();
        }
      };

      if(!leaving || !liteMode.isAvailable('animations') || !helper.isConnected || document.hidden) {
        shown.classList.remove('hide');
        onLeft();
        syncScroll();
        return;
      }

      // * syncScroll moves container.scrollLeft under the still-opaque leaving strip; pin it visually for the fade
      const edge = I18n.getIsRTL() ? 'right' : 'left';
      const prevEdge = leaving.getBoundingClientRect()[edge];
      shown.classList.remove('hide');
      leaving.classList.add('search-helper-leaving');
      leaving.inert = true;
      syncScroll();
      const dx = prevEdge - leaving.getBoundingClientRect()[edge];
      if(Math.abs(dx) >= .5) {
        leaving.style.transform = `translateX(${dx}px)`;
      }
      const options = getAnimatedOptions(getSearchTransitionDuration());
      const animations = [
        shown.animate(CROSS_FADE_KEYFRAMES, options),
        leaving.animate(FADE_OUT_KEYFRAMES, {...options, fill: 'forwards'})
      ];
      const finish = finishHelperSwap = () => {
        finishHelperSwap = undefined;
        animations.forEach((animation) => animation.cancel());
        leaving.style.transform = '';
        leaving.classList.remove('search-helper-leaving');
        leaving.inert = false;
        onLeft();
      };

      animations[1].finished.then(() => finishHelperSwap === finish && finish(), noop);
    };

    const setHelperChips = (elements: HTMLElement[]) => {
      if(!elements.length) {
        onHelperLength(true);
        return;
      }

      if(!helper.classList.contains('hide') && !helper.classList.contains('search-helper-leaving')) {
        searchSuper.nav.parentElement!.scrollLeft = 0;
        crossfadeContent(helper, elements);
        return;
      }

      finishHelperSwap?.();
      helper.replaceChildren(...elements);
      onHelperLength(false);
    };

    this.inputSearch.onChange = (value) => {
      if(searchSuper.mediaTab.type !== 'chats') {
        chatTypeMenu.props.selected = 'all';
      }
      updateSearchQuery({search: value, chatType: chatTypeMenu.props.selected});
    };

    this.inputSearch.onEnter = (value) => {
      const trimmed = value.trim();
      if(!trimmed) return;
      const wrapped = wrapUrl(trimmed);
      if(!wrapped.onclick) return;
      this.inputSearch.value = '';
      this.inputSearch.onChange?.('');
      simulateClickEvent(this.backBtn);
      appImManager.openUrl(trimmed);
    };

    type UpdateSearchQueryArgs = {
      search?: string;
      chatType?: RequestHistoryOptions['chatType'];
    };

    const updateSearchQuery = ({search: value = '', chatType}: UpdateSearchQueryArgs) => {
      const globalOnlyTabs: SearchSuperMediaType[] = [
        'channels',
        'apps',
        'posts'
      ];
      const hideGlobalOnlyTabs = !!selectedCommunityId || selectedArchive;
      for(const type of globalOnlyTabs) {
        searchSuper.mediaTabsMap
        .get(type)
        ?.menuTab?.classList.toggle('hide', hideGlobalOnlyTabs);
      }
      if(
        hideGlobalOnlyTabs &&
        globalOnlyTabs.includes(searchSuper.mediaTab.type)
      ) {
        const chatsTab = searchSuper.mediaTabsMap.get('chats');
        if(chatsTab) {
          searchSuper.selectTab?.(
            searchSuper.mediaTabs.indexOf(chatsTab),
            false
          );
        }
      }

      if(searchSuper.mediaTab.type === 'posts') {
        searchSuper.globalPostsSearch?.setQuery(value);
        return
      }

      searchSuper.changeQuery({
        peerId: selectedPeerId,
        communityId: selectedCommunityId,
        folderId: selectedPeerId || selectedCommunityId ? undefined : (selectedArchive ? FOLDER_ID_ARCHIVE : 0),
        query: value,
        chatType,
        minDate: selectedMinDate,
        maxDate: selectedMaxDate
      });

      helperMiddlewareHelper.clean();
      const helperMiddleware = helperMiddlewareHelper.get();

      const promises: MaybePromise<HTMLElement[]>[] = [];

      if(!selectedMinDate && value.trim()) {
        const dates: DateData[] = [];
        fillTipDates(value, dates);
        const elements = dates.map((dateData) => {
          return renderEntity('date_' + dateData.minDate + '_' + dateData.maxDate, dateData.title);
        });

        promises.push(elements);
      }

      if(!selectedPeerId && !selectedCommunityId && !selectedArchive && value.trim()) {
        const middleware = searchSuper.middleware.get();
        const promise = Promise.all([
          this.managers.dialogsStorage.getDialogs({query: value}).then(({dialogs}) => dialogs.map((d) => d.peerId)),
          this.managers.appUsersManager.getContactsPeerIds(value, I18n.format('SavedMessages', true))
        ]).then((results) => {
          if(!middleware()) return [];
          const peerIds = new Set(results[0].concat(results[1]).slice(0, 20));

          return [...peerIds].filter((peerId): peerId is PeerId => peerId !== undefined).map((peerId) => renderEntity(peerId));
        });

        promises.push(promise);
      }

      Promise.all(promises).then((arrays) => {
        if(!helperMiddleware()) {
          return;
        }

        setHelperChips(flatten(arrays));
      });
    };

    searchSuper.tabs.inputMessagesFilterEmpty.addEventListener('mousedown', (e) => {
      if(e.button !== 0) return;

      const target = findUpTag(e.target, DIALOG_LIST_ELEMENT_TAG) as HTMLElement;
      if(!target) {
        return;
      }

      const searchGroup = findUpClassName(target, 'search-group');
      if(!searchGroup || searchGroup.classList.contains('search-group-recent') || searchGroup.classList.contains('search-group-people')) {
        return;
      }

      const peerIdAttr = target.getAttribute('data-peer-id');
      if(!peerIdAttr) {
        return;
      }

      const peerId = peerIdAttr.toPeerId();
      this.managers.appUsersManager.pushRecentSearch(peerId);
    }, {capture: true});

    let first = true;
    let hideNewBtnMenuTimeout: number;
    const cleanup = () => {
      pickedElements.forEach((el) => {
        el.middlewareHelper?.destroy();
        el.remove();
      });
      pickedElements.length = 0;
      describePicked();

      this.inputSearch.value = '';
      this.inputSearch.container.classList.remove('is-picked', 'is-picked-twice');
      this.inputSearch.input.style.removeProperty('--paddingLeft');
      this.inputSearch.onChange = undefined;
      this.inputSearch.onClear = undefined;
      this.inputSearch.onEnter = undefined;

      searchSuper.destroy();
      dialogContextMenus.forEach((menu) => menu.destroy());
      helperMiddlewareHelper.destroy();
      searchMiddlewareHelper.destroy();
      searchContainer.replaceChildren();
      searchListenerSetter.removeAll();

      this.searchInitResult = undefined;
      this.searchSuper = undefined;

      this.armSearchOpening();
    };

    const searchContainerParent = searchContainer.parentElement!;
    const transition = TransitionSlider({
      content: searchContainerParent,
      type: 'zoom-fade',
      transitionTime: 150,
      listenerSetter: searchListenerSetter,
      onTransitionStart: (id) => {
        searchContainerParent.parentElement?.classList.toggle('is-search-active', id === 1);
      },
      onTransitionEnd: (id) => {
        if(hideNewBtnMenuTimeout) clearTimeout(hideNewBtnMenuTimeout);

        if(id === 0 && !first) {
          cleanup();
          hideNewBtnMenuTimeout = window.setTimeout(() => {
            hideNewBtnMenuTimeout = 0;
            this.newBtnMenu.classList.remove('is-hidden');
            this.hasUpdate && this.updateBtn.classList.remove('is-hidden');
          }, 150);
        }

        first = false;
      }
    });

    transition(0);

    const onFocus = () => {
      // * the selection is of the list the results take the place of, and its header would stand over the search's
      if(appDialogsManager.selection.isSelecting) {
        const focused = document.activeElement === this.inputSearch.input;
        // * blurs what holds the focus
        appDialogsManager.selection.cancelSelection();
        if(focused) {
          // * the focus comes back here, and the search opens then
          this.inputSearch.input.focus({preventScroll: true});
          return;
        }
      }

      this.newBtnMenu.classList.add('is-hidden');
      this.updateBtn.classList.add('is-hidden');

      const navigationType: NavigationItem['type'] = 'global-search';
      if(!IS_MOBILE_SAFARI && !appNavigationController.findItemByType(navigationType)) {
        // * the bar still resizing as the search opened (the first ~0.5 s), it closes once that is over, not never:
        // * the Escape or back that asked for it is taken already. Kept open meanwhile, and then popped the way that
        // * Escape would have (the field let go of, the history entry taken back) - this search's own item only, at
        // * most once: closed otherwise meanwhile, its item is gone, and a search opened again is not touched
        const closeWhenSettled = (): void => {
          if(this.isAnimatingCollapse) {
            this.collapseAnimation.then(closeWhenSettled);
            return;
          }

          const focused = document.activeElement;
          navigationItem.noBlurOnPop = !!focused && focused !== document.body &&
            !this.inputSearch.container.contains(focused) && !searchContainer.contains(focused);
          appNavigationController.backByItem(navigationItem);
        };
        const navigationItem: NavigationItem = {
          onPop: () => {
            if(this.isAnimatingCollapse) {
              closeWhenSettled();
              return false;
            }

            close();
          },
          type: navigationType
        };
        appNavigationController.pushItem(navigationItem);
      }

      transition(1);

      // Decide whether the burger should grow/shrink with a transition.
      // Only set it on the first focus of this open cycle — re-focusing the
      // input while search is already open would otherwise see the burger's
      // own `.is-visible` and flip the flag off, breaking the close
      // animation. Driven structurally off the search trigger's class
      if(!this.buttonsContainer.classList.contains('is-visible')) {
        const triggerIsVisible = this.searchTriggerWhenCollapsed.classList.contains('is-visible');
        this.buttonsContainer.classList.toggle('appear-animated', !triggerIsVisible);
      }

      this.buttonsContainer.classList.add('is-visible');
      this.isSearchActive = true;
      this.onSomethingOpenInsideChange();
    };

    searchListenerSetter.add(this.inputSearch.input)('focus', onFocus);
    searchListenerSetter.add(this.inputSearch.input)('keydown', (e) => {
      // * as in the search inside a chat
      if(e.key === 'Backspace' && !this.inputSearch.value && pickedElements.length) {
        unselectEntity(lastItem(pickedElements)!);
      }
    });
    onFocus();

    attachClickEvent(this.backBtn, (e) => {
      appNavigationController.removeByType('global-search');

      // * out of sight the animation would stand still, and the results stay till it is over
      transition(0, !getAppWindow().document.hidden);
      this.buttonsContainer.classList.remove('is-visible');
      this.isSearchActive = false;
      this.onSomethingOpenInsideChange();

      // Whatever held focus is on its way out: the back button itself is being
      // hidden, and closing with Escape blurs the search field without giving
      // the focus to anything. Someone who Tabbed in would be left on the
      // document with no place in the sidebar, so the focus moves to the
      // control that takes the back button's place — once that control is
      // actually there, since the classes that reveal it are set by an effect
      // a frame or more from now. A search that was clicked into, or summoned by
      // Escape from nowhere, goes back to nowhere, as it always did: ringing the
      // menu button there answers a keyboard walk nobody took.
      const enteredWithKeyboard = this.searchEnteredWithKeyboard;
      this.searchEnteredWithKeyboard = undefined;
      const claimed = (): boolean => {
        const focused = document.activeElement;
        return !!focused && focused !== document.body && focused !== this.backBtn &&
          !this.inputSearch.container.contains(focused) && !searchContainer.contains(focused);
      };
      if(Modes.a11y && enteredWithKeyboard && !claimed()) {
        focusWhenSettled(this.toolsBtn, () => !claimed());
      } else if(Modes.a11y && claimed()) {
        // * the focus the search was left for, outside it (Tab went on into the center column), stays
        // * there: Escape closes the search through the navigation, whose pop blurs whatever holds the focus
        const keeper = document.activeElement as HTMLElement;
        focusWhenSettled(keeper, () => !document.activeElement || document.activeElement === document.body);
      }

      chatTypeMenu.props.selected = 'all';
    }, {listenerSetter: searchListenerSetter});

    searchGroups.recent.setNameRight({
      onClick: () => {
        const managers = bindManagersToSession(this.managers);
        confirmationPopup({
          descriptionLangKey: 'Search.Confirm.ClearHistory',
          button: {
            langKey: 'ClearButton',
            isDanger: true
          }
        }).then(() => {
          return managers.appUsersManager.clearRecentSearch().then(() => {
            searchGroups.recent.clear();
          });
        });
      },
      children: i18n('ClearRecentSearch')
    });

    const focusInput = () => {
      this.searchEnteredWithKeyboard ??= false;
      this.inputSearch.input.focus({preventScroll: true});
    };

    const openWithEntity = (key: PeerId | string) => {
      this.searchEnteredWithKeyboard ??= !isLastInputPointer();
      onFocus();
      focusInput();

      this.inputSearch.onChange?.(this.inputSearch.value = '');
      pickEntity(renderEntity(key));
      // * the chip is measured a frame later, but must not be painted over the placeholder before that
      this.inputSearch.container.classList.add('is-picked');
      fastRaf(() => {
        updatePicked();
      });
    };

    // filled by hand all over: a hot update opens another with the same query
    if(import.meta.hot) hotHost(import.meta.hot, searchContainer, {rerender: async() => {
      const {value} = this.inputSearch, tab = searchSuper.mediaTabs.indexOf(searchSuper.mediaTab), session = getAccountSession();
      this.closeSearch();
      while(this.searchSuper === searchSuper) await pause(50);
      if(isSessionLeaving(session)) return;
      clearTimeout(hideNewBtnMenuTimeout);
      this.initSearch().open(false);
      this.searchSuper?.selectTab?.(tab, false);
      this.inputSearch.value = value;
      this.inputSearch.onChange?.(value);
    }});

    return this.searchInitResult = {
      open: (focus = true) => {
        onFocus();
        if(focus) focusInput();
      },
      openWithPeerId: (peerId: PeerId) => {
        selectedCommunityId = getCommunityByPeerId(peerId) ?
          peerId.toChatId() :
          undefined;
        selectedPeerId = selectedCommunityId ?
          ''.toPeerId() :
          peerId;

        openWithEntity(peerId);
      },
      openWithArchive: () => {
        selectedArchive = true;
        openWithEntity(ARCHIVE_SEARCH_KEY);
      },
      close: () => {
        close();
      }
    };
  }

  private async watchChannelsTabVisibility(listenerSetter: ListenerSetter) {
    const checkChannelsVisiblity = async() => {
      const managers = bindManagersToSession(this.managers);
      if(!this.searchSuper) return;
      const dialogs = await managers.dialogsStorage.getCachedDialogs();

      if(!this.searchSuper) return;
      let hasChannels = false;
      for(const dialog of dialogs) {
        if(dialog.peerId === undefined) continue;
        hasChannels = await managers.appPeersManager.isBroadcast(dialog.peerId);
        if(hasChannels) break;
      }

      if(!this.searchSuper) return;
      const channelsTab = this.searchSuper.mediaTabs.find((tab) => tab.type === 'channels');
      const {communityId, folderId} = this.searchSuper.searchContext;
      channelsTab?.menuTab?.classList.toggle(
        'hide',
        !hasChannels || !!communityId || folderId === FOLDER_ID_ARCHIVE
      );
    };

    checkChannelsVisiblity();

    listenerSetter.add(rootScope)('channel_update', () => {
      pause(200).then(() => checkChannelsVisiblity());
    });
    listenerSetter.add(rootScope)('peer_deleted', () => {
      checkChannelsVisiblity();
    });
  }

  public closeSearch() {
    if(!this.isSearchActive) {
      return;
    }

    simulateClickEvent(this.backBtn);
  }

  public createTab<T extends SliderSuperTab>(
    ctor: SliderSuperTabConstructable<T>,
    destroyable = true,
    doNotAppend?: boolean
  ) {
    const ctorsToOpenInPopup = [AppSettingsTab, AppEditFolderTab, AppChatFoldersTab]
    if(this.isCollapsed() && !mediaSizes.isLessThanFloatingLeftSidebar && ctorsToOpenInPopup.includes(ctor as any)) {
      const {slider} = showSliderPopup({managers: this.managers, navigationType: 'settings-popup'});
      return slider.createTab(ctor, destroyable, doNotAppend);
    }
    return super.createTab(ctor, destroyable, doNotAppend);
  }

  public addTab(tab: SliderSuperTab) {
    super.addTab(tab);
    if(!tab.container.classList.contains('item-main')) {
      tab.container.classList.add('item-secondary');
    }
  }

  public closeTabsBefore(clb: () => void) {
    return closeInsideBefore(this, clb);
  }

  public openArchiveTab() {
    this.closeTabsBefore(() => {
      this.createTab(AppArchivedTab).open();
    });
  }

  // * the search lives on the chat list, so the archive gives way to it. A menu that asks for it
  // * closes only after its click, giving the focus back to its trigger, so the search opens after that
  public async openArchiveSearch() {
    await pause(0);
    this.closeTabsBefore(() => {
      this.initSearch().openWithArchive();
    });
  }

  public addAccount = async(e?: MouseEvent | TouchEvent) => {
    const [totalAccounts, accountNumber] = await Promise.all([
      AccountController.getTotalAccounts(),
      AccountController.getFreeAccountNumber()
    ]);
    if(totalAccounts >= MAX_ACCOUNTS || !accountNumber) return;

    const hasSomeonePremium = await apiManagerProxy.hasSomeonePremium();

    if(totalAccounts === MAX_ACCOUNTS_FREE && !hasSomeonePremium) {
      showAccountsLimitPopup();
      return;
    }

    if((e?.ctrlKey || e?.metaKey) && accountNumber !== 1) {
      await sessionStorage.set({previous_account: getCurrentAccount()});
      changeAccount(accountNumber, true);
      return;
    }

    if(isClientPipOpen()) {
      closeClientPip();
    }

    addAccount(accountNumber);
  };
}

// made once: a hot update keeps it and moves it onto the edited class (see @helpers/hotRegistry)
const appSidebarLeft = new AppSidebarLeft();
MOUNT_CLASS_TO.appSidebarLeft = appSidebarLeft;
registerHotReloadGuard({appSidebarLeft});
export default appSidebarLeft;

function getVersionLink() {
  const btnMenuFooter = document.createElement('a');
  btnMenuFooter.href = 'https://github.com/morethanwords/tweb/blob/master/CHANGELOG.md';
  setBlankToAnchor(btnMenuFooter);
  btnMenuFooter.classList.add('btn-menu-footer');
  btnMenuFooter.addEventListener(CLICK_EVENT_NAME, (e) => {
    e.stopPropagation();
    contextMenuController.close();
  });
  const t = document.createElement('span');
  t.classList.add('btn-menu-footer-text');
  t.textContent = getAppVersionText();
  btnMenuFooter.append(t);

  return btnMenuFooter;
}

if(import.meta.hot) import.meta.hot.accept();
