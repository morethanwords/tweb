import {Portal} from 'solid-js/web';
import {batch, createContext, createEffect, createRoot, For, onCleanup, onMount, useContext, JSX, createMemo, createSignal, Accessor, untrack, createResource, Resource, on, createReaction, Show, createRenderEffect, createComputed, Setter} from 'solid-js';
import styles from '@components/browser.module.scss';
import {ButtonIconTsx} from '@components/buttonIconTsx';
import getTextWidth from '@helpers/canvas/getTextWidth';
import isRTL from '@helpers/string/isRTL';
import {randomItem} from '@helpers/array/randomItem';
import useElementSize from '@hooks/useElementSize';
import {DialogColors} from '@appManagers/utils/peers/dialogColors';
import forgetSettledRequest from '@helpers/forgetSettledRequest';
import {FontFull, FontFullBold} from '@config/font';
import Modes from '@config/modes';
import {createStore, reconcile, unwrap} from 'solid-js/store';
import untrackActions from '@helpers/solid/untrackActions';
import {subscribeOn} from '@helpers/solid/subscribeOn';
import classNames from '@helpers/string/classNames';
import Scrollable from '@components/scrollable2';
import fastSmoothScroll from '@helpers/fastSmoothScroll';
import {IconTsx} from '@components/iconTsx';
import {ButtonMenuItemOptionsVerifiable, ButtonMenuSync} from '@components/buttonMenu';
import {attachContextMenuListener} from '@helpers/dom/attachContextMenuListener';
import ListenerSetter from '@helpers/listenerSetter';
import findUpClassName from '@helpers/dom/findUpClassName';
import contextMenuController from '@helpers/contextMenuController';
import positionMenu, {getMenuPointUnder} from '@helpers/positionMenu';
import copy from '@helpers/object/copy';
import {filterButtonMenuItems} from '@components/buttonMenuToggle';
import Animated, {SimpleAnimation} from '@helpers/solid/animations';
import WebApp, {WebAppLaunchOptions} from '@components/webApp';
import deferredPromise, {CancellablePromise} from '@helpers/cancellablePromise';
import documentFragmentToNodes from '@helpers/dom/documentFragmentToNodes';
import wrapEmojiText from '@lib/richTextProcessor/wrapEmojiText';
import wrapEmojiTextSpan from '@lib/richTextProcessor/wrapEmojiTextSpan';
import I18n, {i18n} from '@lib/langPack';
import {avatarNew} from '@components/avatarNew';
import {getMiddleware} from '@helpers/middleware';
import MovablePanel, {IS_MOVABLE_PANEL} from '@helpers/movablePanel';
import appNavigationController, {NavigationItem} from '@components/appNavigationController';
import {MovableState} from '@components/movableElement';
import {Ref, resolveElements, resolveFirst} from '@solid-primitives/refs';
import Section from '@components/section';
import InputSearch from '@components/inputSearch';
import rootScope from '@lib/rootScope';
import {SimilarPeer} from '@components/chat/similarChannels';
import filterUnique from '@helpers/array/filterUnique';
import SearchIndex from '@lib/searchIndex';
import {useUser} from '@stores/peers';
import {Game, Message, Page, User} from '@layer';
import TelegramWebView from '@components/telegramWebView';
import {bindActiveWindowListener, getAppWindow, getOverlayRoot, requestAppWindowFrame} from '@helpers/appWindow';
import {addFullScreenListener, cancelFullScreen, getFullScreenElement} from '@helpers/dom/fullScreen';
import {fullScreenPopupHolder, isUnderModalPopup} from '@components/popups/indexTsx';
import {isFocusWithinOrLost, refocusIfLost} from '@helpers/dom/focusTrap';
import useIsOverlayActive from '@hooks/useIsOverlayActive';
import getPeerActiveUsernames from '@appManagers/utils/peers/getPeerActiveUsernames';
import {INTERNAL_LINK_TYPE} from '@lib/internalLink';
import {InstantView} from '@components/instantView';
import {WebPage} from '@layer';
import SolidJSHotReloadGuardProvider, {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {copyTextToClipboard} from '@helpers/clipboard';
import safeWindowOpen from '@helpers/dom/safeWindowOpen';
import wrapTelegramRichText from '@lib/richTextProcessor/wrapTelegramRichText';
import limitSymbols from '@helpers/string/limitSymbols';
import noop from '@helpers/noop';
import {toastNew} from '@components/toast';
import pause from '@helpers/schedulers/pause';
import assumeType from '@helpers/assumeType';
import {useAppSettings} from '@stores/appSettings';
import clamp from '@helpers/number/clamp';
import windowSize from '@helpers/windowSize';
import IS_TOUCH_SUPPORTED from '@environment/touchSupport';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import {AccountSession, getAccountSession, isSessionLeaving} from '@lib/accounts/getCurrentAccount';
import {I18nTsx} from '@helpers/solid/i18n';
import type {PdfPageState} from '@components/pdfViewer/files';
import scaleMenuButton from '@components/scaleMenuButton';

type BrowserPageProps<T = {}> = T & {
  title: string,
  icon: JSX.Element,
  hasGlyphIcon?: boolean,
  iconColor?: typeof DialogColors[number],
  dispose: () => void,
  titleWidth?: () => number,
  titleMaxWidth?: number,
  id?: string,
  menuButtons?: ButtonMenuItemOptionsVerifiable[],
  menuKey?: () => unknown,
  scrollFromPage?: BrowserPage,
  content?: JSX.Element | (() => JSX.Element),
  cacheKey?: string,

  isCatalogue?: boolean,
  isDocument?: boolean,

  // * Ctrl+F while the page is shown; false leaves the key to the chat list's search
  onSearch?: () => boolean,

  isConfirmationNeededOnClose?: () => void | boolean | Promise<unknown>,
  // * a function, not a getter: `replace` goes through `reconcile`, which reads a getter once and keeps its value
  needBackButton?: () => boolean,
  onBackClick?: () => void
};

type BrowserPage<T = {}> = BrowserPageProps<T> & {
  id: string,
  titleWidth: () => number,
  menuButtons: ButtonMenuItemOptionsVerifiable[]
};

const COLLAPSED_ICON_STEP = 14;
const TAB_STEP = 40;

// * the avatar colours a white glyph shows on (orange, green and cyan leave it under 3:1 all down their gradients)
const GLYPH_ICON_COLORS: typeof DialogColors[number][] = ['red', 'violet', 'blue', 'pink'];

// * the direction `dir="auto"` gives a text (by its first strong character), asked of the browser: isRTL takes some
// * neutral characters (`【`, Arabic digits) for strong ones. A browser without `:dir()` (Chrome before 120) gets isRTL's
function getAutoDirection(text: string): 'ltr' | 'rtl' {
  const probe = document.createElement('span');
  probe.dir = 'auto';
  probe.textContent = text;
  try {
    return probe.matches(':dir(rtl)') ? 'rtl' : 'ltr';
  } catch{
    return isRTL(text) ? 'rtl' : 'ltr';
  }
}

function BrowserHeaderTipSvg(props: {left?: boolean, right?: boolean}) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" fill="none" class={classNames(styles.BrowserHeaderSelectorTail, props.left ? styles.left : styles.right)}>
      <path fill-rule="evenodd" clip-rule="evenodd" d="M16 16V0C16 8.83656 8.83656 16 0 16H16Z" fill="var(--surface-color)"/>
    </svg>
  );
}

function BrowserHeaderButton(props: Parameters<typeof ButtonIconTsx>[0]) {
  return (
    <ButtonIconTsx {...props} class={classNames(styles.BrowserHeaderButton, props.class)} noRipple />
  );
}

function BrowserHeaderTab(props: {
  page: BrowserPage,
  ref: Ref<HTMLDivElement>,
  openPageMenu: (e: MouseEvent | TouchEvent) => void,
  index: Accessor<number>
}) {
  const [state, actions] = useBrowserContext();
  const isActive = createMemo(() => !state.collapsed && state.page === props.page);
  const transform = createMemo(() => {
    if(!state.collapsed) {
      return '';
    }

    const index = props.index();
    let value = -20 + Math.min(2, index) * (COLLAPSED_ICON_STEP - TAB_STEP);
    if(index > 2) {
      value += (index - 2) * -TAB_STEP;
    }

    return `translateX(calc(${value}px * var(--reflect)))`;
  });
  // * a title its page caps (a file's name) is a box at most that wide: one that overflows it is cut there and fades
  // * out at its own end, a name of the other direction than the interface's (a Latin file name in Arabic) at the side
  // * it reads to, not at the tab's. Its direction is said outright: under `dir="auto"` the box keeps the interface's
  // * (`.is-rtl [dir="auto"]`), and with it the side the text overflows to
  const titleDirection = createMemo(() => {
    if(props.page.titleMaxWidth !== undefined) return getAutoDirection(props.page.title);
  });
  const [titleBox, setTitleBox] = createSignal<HTMLElement>();
  // Measure the rendered title because canvas text metrics miss the actual width of emoji images.
  const titleBoxSize = useElementSize(() => (titleDirection() ? titleBox() : undefined)!);
  const isTitleCut = createMemo(() => {
    const box = titleDirection() && titleBox();
    return !!(box && titleBoxSize.width) && box.scrollWidth > box.clientWidth;
  });

  return (
    <div
      ref={props.ref}
      data-page-id={props.page.id}
      class={classNames(
        styles.BrowserHeaderTab,
        isActive() && styles.active,
        state.pages.indexOf(props.page) === 0 && styles.first
      )}
      style={{
        '--text-width': props.page.titleWidth() + 26 + 'px',
        'z-index': Math.max(1, 4 - props.index()),
        'transform': transform()
      }}
      onClick={() => actions.select(props.page)}
    >
      {/* the shown page's button opens its menu (where its ⋯ comes up), for a reader with no pointer to bring it up by */}
      <BrowserHeaderButton
        class={styles.BrowserHeaderTabIcon}
        aria-label={props.page.title}
        aria-haspopup={isActive() ? 'menu' : undefined}
        aria-expanded={isActive() ? 'false' : undefined}
        onClick={(e) => isActive() && props.openPageMenu(e)}
      >
        <span
          class={classNames(styles.BrowserHeaderTabIconInner, props.page.iconColor && 'avatar-gradient', props.page.iconColor && styles.hasDisc)}
          data-color={props.page.iconColor}
        >
          {props.page.icon}
        </span>
        <IconTsx
          icon="more"
          class={classNames(styles.BrowserHeaderTabHover, styles.BrowserHeaderTabMore)}
          onClick={props.openPageMenu}
        />
      </BrowserHeaderButton>
      <div dir="auto" class={styles.BrowserHeaderTabTitle}>
        <span
          ref={setTitleBox}
          dir={titleDirection()}
          class={titleDirection() && classNames(styles.BrowserHeaderTabTitleBox, isTitleCut() && styles.cut)}
          style={titleDirection() && {'max-width': props.page.titleMaxWidth + 'px'}}
        >
          {documentFragmentToNodes(wrapEmojiText(props.page.title))}
        </span>
      </div>
      <div class={classNames(styles.BrowserHeaderTabHover, styles.BrowserHeaderTabMask)}></div>
      <ButtonIconTsx
        icon="close"
        class={classNames(styles.BrowserHeaderTabHover, styles.BrowserHeaderTabClose)}
        noRipple
        onClick={(e) => {
          e.stopPropagation();
          actions.close(props.page);
        }}
      />
    </div>
  );
}

function pressBrowserBack([state, actions]: BrowserContextValue) {
  if(state.page.needBackButton?.()) {
    state.page.onBackClick?.();
  } else {
    actions.close(state.page);
  }
}

function BrowserHeader(props: {
}) {
  const [state, actions] = useBrowserContext();
  const needBackButton = createMemo(() => !!state.page.needBackButton?.());
  const tabMap: Map<string, HTMLDivElement> = new Map();

  createEffect(() => {
    const page = state.page;
    const scrollFromPage = state.page?.scrollFromPage;
    if(!scrollFromPage) {
      return;
    }

    const element = tabMap.get(page.id);
    if(!element) {
      return;
    }

    fastSmoothScroll({
      container: scrollableRef,
      element,
      position: 'center',
      axis: 'x',
      forceDuration: 200,
      getNormalSize: ({rect}) => {
        const diff = scrollFromPage.titleWidth() - page.titleWidth();
        return rect.width + diff/*  + page.titleWidth */;
      }
    });
  });

  const openPageMenu = async(e: MouseEvent | TouchEvent) => {
    const target = findUpClassName(e.target, styles.BrowserHeaderTab);
    if(!target) {
      return;
    }

    if(!('touches' in e)) e.preventDefault(); // cross-realm-safe mouse check (Document PiP window)
    if(!('touches' in e)) e.cancelBubble = true;

    const page = state.pages.find((page) => tabMap.get(page.id) === target);
    if(!page?.menuButtons) {
      return;
    }

    const listenerSetter = new ListenerSetter();
    const copied = page.menuButtons.map((button) => (button = unwrap(button), button.element ? button : copy(button)));
    const buttons = (await filterButtonMenuItems(copied)).map((button) => {
      button.options = {listenerSetter};
      return button;
    });
    const element = ButtonMenuSync({
      buttons,
      listenerSetter
    });
    element.classList.add('contextmenu');

    getOverlayRoot().append(element);

    const trigger = ((e.target as Element).closest?.('button') ?? target.querySelector(`.${styles.BrowserHeaderTabIcon}`) ?? e.target) as HTMLElement;
    // The context-menu listener synthesizes an untrusted event for keyboard activation. Assistive clicks have detail 0.
    const activatedWithoutPointer = (e.type === 'click' && (e as MouseEvent).detail === 0) || (e.type === 'contextmenu' && !e.isTrusted);
    const noPoint = activatedWithoutPointer || (!(e as TouchEvent).touches && !(e as MouseEvent).clientX && !(e as MouseEvent).clientY);
    positionMenu(noPoint ? getMenuPointUnder(trigger) : e, element);
    const menuButton = target.querySelector<HTMLElement>(`.${styles.BrowserHeaderTabIcon}[aria-expanded]`);
    menuButton?.setAttribute('aria-expanded', 'true');
    const pageDispose = page.dispose;
    const stopWatchingPage = createRoot((dispose) => {
      createEffect(on(() => !state.destroyed && state.pages.some((_page) => _page.id === page.id && _page.dispose === pageDispose), (open) => {
        if(!open) contextMenuController.close();
      }, {defer: true}));
      if(page.menuKey) createEffect(on(createMemo(page.menuKey), () => contextMenuController.close(), {defer: true}));
      return dispose;
    });
    contextMenuController.openBtnMenu(element, () => {
      stopWatchingPage();
      menuButton?.setAttribute('aria-expanded', 'false');
      setTimeout(() => {
        element.remove();
        listenerSetter.removeAll();
      }, 1e3);
    }, trigger, activatedWithoutPointer || !IS_TOUCH_SUPPORTED || !!trigger?.matches?.(':focus-visible'));
  };

  onMount(() => {
    const listenerSetter = new ListenerSetter();
    attachContextMenuListener({
      element: scrollableRef,
      callback: openPageMenu,
      listenerSetter
    });

    onCleanup(() => {
      listenerSetter.removeAll();
    });
  });

  const collapsedTitle = createMemo(() => {
    const wrapTitles = (pages: BrowserPageProps[]) => pages.map((page) => wrapEmojiTextSpan(page.title));
    const pages = state.pages;
    if(pages.length === 1) {
      return i18n('MiniApps.Collapsed.One', wrapTitles([pages[0]]));
    } else if(pages.length === 2) {
      return i18n('MiniApps.Collapsed.Two', wrapTitles(pages.slice(0, 2)));
    } else {
      return i18n('MiniApps.Collapsed.Many', [pages.length - 1, ...wrapTitles([pages[0]])]);
    }
  });

  let scrollableRef!: HTMLDivElement;
  return (
    <div class={styles.BrowserHeader} style={{'--collapsed-icon-step': COLLAPSED_ICON_STEP + 'px'}}>
      <BrowserHeaderButton
        aria-label={I18n.format(needBackButton() ? 'AccDescr.Back' : 'Close', true)}
        onClick={() => pressBrowserBack([state, actions])}
      >
        <div class={classNames('animated-close-icon', needBackButton() && 'state-back')}></div>
      </BrowserHeaderButton>
      <Scrollable
        class={classNames(styles.BrowserHeaderTabsScrollable, state.collapsed && 'disable-hover')}
        axis="x"
        ref={scrollableRef}
        withBorders="manual"
      >
        <div class={styles.BrowserHeaderTabs}>
          <div
            class={styles.BrowserHeaderSelector}
            style={{
              transform: `translateX(calc(${state.index * 40 + 7 + (state.index >= 1 ? 16 : 0)}px * var(--reflect)))`,
              width: state.page.titleWidth() + 16 * 2 + 34 + 'px'
            }}
          >
            <BrowserHeaderTipSvg left />
            <BrowserHeaderTipSvg right />
          </div>
          <Animated type="grow-width" mode="add-remove">
            <For each={state.pages}>{(page, index) => {
              onCleanup(() => tabMap.delete(page.id));
              return (
                <BrowserHeaderTab
                  page={page}
                  openPageMenu={openPageMenu}
                  ref={(el) => tabMap.set(page.id, el)}
                  index={index}
                />
              );
            }}
            </For>
          </Animated>
          <BrowserHeaderButton
            class={classNames(styles.BrowserHeaderTabIcon, styles.BrowserHeaderNewButton)}
            ariaLabel="MiniApps.OpenApp"
            onClick={() => openCatalogueInAppBrowser()}
          >
            <span class={styles.BrowserHeaderTabIconInner}><IconTsx icon="plus" /></span>
          </BrowserHeaderButton>
        </div>
      </Scrollable>
      <div
        class={styles.BrowserHeaderCollapsedTitle}
        style={{'--translateX': Math.max(0, 3 - state.pages.length) * -COLLAPSED_ICON_STEP + 'px'}}
      >
        {collapsedTitle()}
      </div>
      <Show when={state.canCollapse}>
        <BrowserHeaderButton
          icon={state.collapsed ? 'app_expand' : 'app_shrink'}
          aria-label={I18n.format(state.collapsed ? 'InAppBrowser.Restore' : 'InAppBrowser.Minimize', true)}
          data-browser-collapse
          onClick={() => {
            actions.toggleCollapsed();
            if(!state.collapsed) markPageShown();
          }}
        />
      </Show>
    </div>
  );
}

type BrowserContextState = {
  pages: BrowserPage[],
  index: number,
  page: BrowserPage,
  destroyed: boolean,
  collapsed: boolean,
  canCollapse: boolean
};
type BrowserContextActions = {
  add: (page: BrowserPageProps, select?: boolean) => void,
  select: (page: BrowserPage | number) => void,
  close: (page: BrowserPageProps, withoutConfirmation?: boolean) => Promise<void>,
  destroy: () => void,
  toggleCollapsed: (collapse?: boolean) => void,
  replace: (page: BrowserPageProps, originalPage: BrowserPage) => void,
  setCanCollapse: (canCollapse: boolean) => void
};

export type BrowserContextValue = [
  state: BrowserContextState,
  actions: BrowserContextActions
];

function createBrowserStore(props: {
  pages: BrowserPageProps[]
}): BrowserContextValue {
  const initialState: BrowserContextState = {
    pages: [],
    index: 0,
    get page() {
      return state.pages[state.index];
    },
    destroyed: false,
    collapsed: false,
    canCollapse: true
  };

  const [state, setState] = createStore<BrowserContextState>(initialState);

  const actions: BrowserContextActions = untrackActions({
    add: (page, select = true) => {
      const madePage = makeBrowserPage(page, state.pages);
      setState('pages', (pages) => {
        return [...pages, madePage];
      });
      if(select) actions.select(state.pages.length - 1);
    },
    select: (page) => {
      let newIndex: number;
      if(typeof(page) === 'number') {
        if(page < 0 || page >= state.pages.length) {
          newIndex = -1;
        } else {
          newIndex = page;
        }
      } else {
        newIndex = state.pages.indexOf(page);
      }

      if(newIndex === -1) {
        return;
      }

      batch(() => {
        const currentPage = state.page;
        const newPage = state.pages[newIndex];
        markPageShown();
        setState('index', newIndex);
        setState('pages', newIndex, 'scrollFromPage', currentPage);

        queueMicrotask(() => {
          const index = state.pages.indexOf(newPage);
          setState('pages', index, 'scrollFromPage', undefined);
        });
      });
    },
    close: async(page, withoutConfirmation) => {
      const findIndex = () => state.pages.findIndex((_page) => _page.id === page.id);
      if(findIndex() === -1) {
        return;
      }

      if(!withoutConfirmation) {
        await page.isConfirmationNeededOnClose?.();
      }

      const index = findIndex();
      if(index === -1) {
        return;
      }

      if(state.pages.length === 1) {
        if(!withoutConfirmation) markPageShown();
        actions.destroy();
        return;
      }

      const wasShown = index === state.index && !state.collapsed;

      const pages = state.pages.slice();
      pages.splice(index, 1);

      let newIndex: number | undefined;
      if(index < state.index) {
        newIndex = state.index - 1;
      } else if(index === state.index) {
        newIndex = Math.min(state.index, pages.length - 1);
        if(!withoutConfirmation) markPageShown();
      }

      setState({
        pages,
        ...(newIndex !== undefined && {index: newIndex})
      });

      disposingPageShown = wasShown;
      page.dispose();
      disposingPageShown = undefined;
    },
    destroy: () => {
      if(state.destroyed) {
        return;
      }

      setState('destroyed', true);
    },
    toggleCollapsed: (collapse) => {
      if(!untrack(() => state.canCollapse)) {
        collapse = false;
      }

      setState('collapsed', collapse ?? ((v) => !v));
      if(state.collapsed) markPageShown();
    },
    replace: (page, originalPage) => {
      if(state.page?.id === originalPage.id) markPageShown();
      page.id = originalPage.id;
      const madePage = makeBrowserPage(page, state.pages.filter((_page) => _page.id !== originalPage.id));
      originalPage.dispose();
      setState('pages', state.pages.findIndex((_page) => _page.id === originalPage.id), reconcile(madePage));
    },
    setCanCollapse: (canCollapse) => {
      setState({
        canCollapse,
        ...(!canCollapse && {collapsed: false})
      });
    }
  });

  props.pages.forEach((page) => actions.add(page));
  setState('index', 0);

  onCleanup(() => {
    state.pages.forEach((page) => page.dispose());
  });

  return [state, actions];
}

// Allow roughly 90% of an A4 page's width plus the margins pdf.js draws around it.
const DOCUMENT_WIDTH = 760;
const WINDOW_MARGIN = 16;
let documentState: {state: MovableState, rtl: boolean} | undefined;

const getFullHeight = () => windowSize.height - WINDOW_MARGIN * 2;

function getDocumentState(): MovableState & {left: number} {
  const rtl = I18n.getIsRTL();
  if(documentState) {
    const {state} = documentState;
    const left = state.left;
    if(left !== undefined) {
      return documentState.rtl === rtl ? {...state, left} : {...state, left: windowSize.width - left - state.width};
    }
  }

  const width = Math.min(DOCUMENT_WIDTH, windowSize.width - WINDOW_MARGIN * 2);
  return {
    top: WINDOW_MARGIN,
    left: rtl ? windowSize.width - width - WINDOW_MARGIN : WINDOW_MARGIN,
    width,
    height: getFullHeight()
  };
}

// While fading, opacity < 1 makes .Browser a backdrop root so ::before cannot blur behind it;
// carrying the filter on .Browser only for the fade preserves the header blur and drops it at rest.
const BROWSER_FADE_KEYFRAMES: Keyframe[] = [
  {opacity: 0, backdropFilter: 'var(--browser-backdrop-filter)'},
  {opacity: 1, backdropFilter: 'var(--browser-backdrop-filter)'}
];

const BrowserContext = createContext<BrowserContextValue>();
function useBrowserContext(): BrowserContextValue {
  const context = useContext(BrowserContext);
  if(!context) {
    throw new Error('BrowserContext is not provided');
  }

  return context;
}

function Browser(props: {
  onExit: () => void
}) {
  const width = 480;
  const height = 640;
  const aspectRatio = width / height;
  const additionalHeight = 48;
  const minWidth = 328;
  const minHeight = height * (minWidth / width) + additionalHeight;

  const [state, actions] = lastContext = useBrowserContext();

  if(!IS_MOVABLE_PANEL) {
    const navigationItem: NavigationItem = {
      type: 'browser',
      onPop: () => {
        if(state.destroyed || !state.page) return;
        pressBrowserBack([state, actions]);
        return false;
      }
    };
    appNavigationController.pushItem(navigationItem);
    onCleanup(() => appNavigationController.removeItem(navigationItem));
  }
  const [movableState, setMovableState] = createSignal<MovableState>(untrack(() => state.page?.isDocument) ? getDocumentState() : {
    width,
    height: height + additionalHeight
  });

  // * a frame the user cannot press - in a page not shown, in the minimized browser, under a popup - holds no keyboard
  // * focus: the keys typed into the client would go to it. One that takes it by itself (a script can, with no press)
  // * gives it back to the client's element that had it; one that is put away holding it lets it go
  let lastFocused: HTMLElement | undefined;
  const canPress = (frame: Element) => !state.collapsed && !!frame.getClientRects().length && !isUnderModalPopup(frame);
  const takeFocusBack = (restore: boolean) => {
    const frame = ref?.ownerDocument.activeElement as HTMLElement;
    if(frame?.tagName !== 'IFRAME' || !ref?.contains(frame) || canPress(frame)) {
      return;
    }

    frame.blur();
    // * nor to an element a popup covers: a field under it would take the keys meant for the popup
    if(restore && lastFocused?.isConnected && !isUnderModalPopup(lastFocused)) {
      lastFocused.focus({preventScroll: true});
    }
  };
  const unbindFocusIn = bindActiveWindowListener((win) => win.document, 'focusin', (e) => {
    if((e.target as HTMLElement).tagName !== 'IFRAME') lastFocused = e.target as HTMLElement;
  }, {capture: true});
  // * the focus going into a frame takes it from the window; it is the frame's only after this task
  const unbindBlur = bindActiveWindowListener((win) => win, 'blur', () => setTimeout(() => takeFocusBack(true), 0));
  // * (Firefox can move it into a frame without blurring the window: the element that had it blurs all the same)
  const unbindFocusOut = bindActiveWindowListener((win) => win.document, 'focusout', () => setTimeout(() => takeFocusBack(true), 0));
  createEffect(on(() => [state.collapsed, state.page], () => setTimeout(() => takeFocusBack(false), 0), {defer: true}));
  onCleanup(() => {
    unbindFocusIn();
    unbindBlur();
    unbindFocusOut();
  });

  onMount(() => {
    const listenerSetter = new ListenerSetter();
    let stripLeftAfterTurn: number | undefined;
    const movablePanel = new MovablePanel({
      listenerSetter,
      movableOptions: {
        minWidth,
        minHeight,
        element: ref,
        verifyTouchTarget: (e, type) => {
          const target = e.target;
          if(type === 'move' && (
            !findUpClassName(target, styles.BrowserHeader) ||
            findUpClassName(target, styles.BrowserHeaderButton) ||
            findUpClassName(target, styles.BrowserHeaderTab)
          )) {
            return false;
          }

          return true;
        },
        aspectRatio: IS_TOUCH_SUPPORTED ? aspectRatio : undefined,
        resetTransition: true
      },
      onResize: (movableState) => {
        if(state.collapsed) {
          return;
        }

        setMovableState(movableState);
      },
      onChange: (movableState) => {
        if(state.page?.isDocument && !state.collapsed) {
          documentState = {state: movableState, rtl: I18n.getIsRTL()};
        }
      },
      previousState: movableState()
    });

    createEffect(() => {
      const {movable} = movablePanel;
      if(!movable) {
        const [documentShown, setDocumentShown] = createSignal(false);
        createEffect(() => state.page?.isDocument && setDocumentShown(true));
        createEffect(() => {
          const tall = documentShown();
          setMovableState({
            width: windowSize.width - 16,
            height: tall ? getFullHeight() : Math.min(688, getFullHeight())
          });

          ref.style.width = movableState().width + 'px';
          ref.style.height = movableState().height + 'px';
        });

        actions.setCanCollapse(false);
        ref.classList.add(styles.noMovable);
        onCleanup(() => {
          actions.setCanCollapse(true);
          ref.classList.remove(styles.noMovable);
        });
        return;
      }

      const {collapsed} = state;
      const collapsedWidth = 328;
      const collapsedHeight = 48;
      movable.toggleResizable(!collapsed);
      movable.setMinValues(
        collapsed ? collapsedWidth : minWidth,
        collapsed ? collapsedHeight : minHeight
      );

      const previousMovableState = untrack(movableState);
      const stripTurned = !collapsed && stripLeftAfterTurn !== undefined && movable.state.left === stripLeftAfterTurn;
      stripLeftAfterTurn = undefined;
      movable.state = collapsed ? {
        ...previousMovableState,
        width: collapsedWidth,
        height: collapsedHeight
      } : {
        ...movable.state,
        ...(stripTurned && {left: previousMovableState.left}),
        width: previousMovableState.width,
        height: previousMovableState.height
      };
    });

    // * a document shown in the browser made for a phone's screen takes its own place and size; a page shown after it
    // * does not take the browser back, which would jump at every switch between the two
    createEffect(on(() => !state.collapsed && state.page?.isDocument, (isDocument) => {
      const {movable} = movablePanel;
      if(!isDocument || !movable) {
        return;
      }

      const target = getDocumentState();
      const current = movable.state;
      if(current.width >= target.width && current.height >= target.height) {
        return;
      }

      const width = Math.max(current.width, target.width);
      movable.state = {
        ...target,
        left: I18n.getIsRTL() ? target.left + target.width - width : target.left,
        width,
        height: Math.max(current.height, target.height)
      };
    }, {defer: true}));

    createEffect(on(I18n.isRTL, () => {
      const {movable} = movablePanel;
      const current = movable?.state;
      if(!movable || current?.left === undefined) {
        return;
      }

      const left = windowSize.width - current.left - current.width;
      if(state.collapsed) {
        const expanded = movableState();
        const stripMoved = current.left !== (stripLeftAfterTurn ?? expanded.left);
        const expandedLeft = stripMoved ? current.left : expanded.left;
        // Mirror by the expanded panel's own width and leave its position unclamped so switching back restores it exactly.
        if(expandedLeft !== undefined) {
          setMovableState({...expanded, left: windowSize.width - expandedLeft - expanded.width});
        }
        stripLeftAfterTurn = left;
      }

      movable.state = {...current, left};
    }, {defer: true}));

    onCleanup(() => {
      listenerSetter.removeAll();
      movablePanel.destroy();
    });
  });

  let ref!: HTMLDivElement, bodyRef!: HTMLDivElement;
  // * minimized, its pages are clipped out of sight, and under a popup's overlay they are covered: nothing in them is to
  // * be reached then - by Tab, nor by a frame's own script where a frame can take the focus without the window knowing
  // * (Firefox). Unless the popup is in them: one over a Mini App in full screen is put into its page, and taken out of it
  // * over them when the app leaves full screen. A frame of theirs in full screen holds no popup: it is left at once
  const overlaid = useIsOverlayActive();
  let popupsWereInside = false, focusedBeforePopupsLeft: HTMLElement | undefined;
  createEffect(() => {
    const popupsInside = bodyRef.contains(fullScreenPopupHolder());
    const inert = state.collapsed || (overlaid() && !popupsInside);
    if(inert && popupsWereInside && !bodyRef.inert) {
      const focused = bodyRef.ownerDocument.activeElement as HTMLElement;
      if(bodyRef.contains(focused)) focusedBeforePopupsLeft = focused;
    }

    popupsWereInside = popupsInside;
    bodyRef.inert = inert;
    if(!inert && focusedBeforePopupsLeft) {
      const focused = focusedBeforePopupsLeft;
      focusedBeforePopupsLeft = undefined;
      if(bodyRef.contains(focused)) refocusIfLost(focused);
    }
  });
  const main = (
    <div ref={ref} class={classNames(styles.Browser, state.collapsed && styles.collapsed, 'movable-element')}>
      <BrowserHeader />
      <div
        ref={bodyRef}
        class={styles.BrowserBody}
        style={{
          'width': movableState().width + 'px',
          '--browser-width': movableState().width + 'px',
          'height': movableState().height - additionalHeight + 'px'
        }}
      >
        <For each={state.pages}>{(page) => {
          let pageRef!: HTMLDivElement;
          const hidden = () => state.page !== page;
          // * a page that is not shown (another one is, or the browser is minimized) holds no full screen, neither once it
          // * is put away nor when it asks for it then: the browser keeps a hidden element in full screen, and nothing of
          // * the client takes a click
          const leaveFullScreenIfHidden = () => {
            if((hidden() || state.collapsed) && pageRef.contains(getFullScreenElement())) cancelFullScreen();
          };
          createEffect(leaveFullScreenIfHidden);
          const listenerSetter = new ListenerSetter();
          addFullScreenListener(document.body, leaveFullScreenIfHidden, listenerSetter);
          onCleanup(() => listenerSetter.removeAll());

          return (
            <div
              ref={pageRef}
              class={classNames(
                styles.BrowserPage,
                hidden() && 'hide'
              )}
            >
              {typeof(page.content) === 'function' ? page.content() : page.content}
            </div>
          );
        }}</For>
      </div>
    </div>
  );

  const animated = (
    <SimpleAnimation keyframes={BROWSER_FADE_KEYFRAMES} mode="add-remove" appear>
      {!state.destroyed && main}
    </SimpleAnimation>
  );

  const child = resolveFirst(() => animated);
  createEffect(() => {
    if(!child()) {
      props.onExit();
    }
  });

  return (
    <Portal mount={getOverlayRoot()}>
      {animated}
    </Portal>
  );
}

function makeBrowserPage(props: BrowserPageProps, otherPages: BrowserPage[]): BrowserPage {
  const titleWidth = () => Math.min(getTextWidth(props.title, FontFullBold), props.titleMaxWidth ?? Infinity);
  if(props.hasGlyphIcon) {
    const used = new Set(otherPages.map((page) => page.iconColor));
    const free = GLYPH_ICON_COLORS.filter((color) => !used.has(color));
    props.iconColor ??= randomItem(free.length ? free : GLYPH_ICON_COLORS);
  }
  const id = props.id ?? Math.random().toString(36).slice(2);
  const menuButtons = props.menuButtons ?? [];
  const page: BrowserPage = Object.assign(props, {id, titleWidth, menuButtons});
  menuButtons.push({
    icon: 'close',
    text: 'Close',
    onClick: () => {
      lastContext?.[1].close(page);
    }
  });
  return page;
}

let lastContext: BrowserContextValue | undefined;
let lastExit: CancellablePromise<void> | undefined;
// Track when the visible page was requested so a slow PDF cannot take over after the reader moves on.
let pageShownAt = 0, nextShownRequestedAt: number | undefined;
let disposingPageShown: boolean | undefined;
function markPageShown() {
  pageShownAt = nextShownRequestedAt ?? performance.now();
  nextShownRequestedAt = undefined;
}

export function openInAppBrowser(page?: BrowserPageProps, behind?: boolean) {
  if(!page) {
    return;
  }

  // * not into one on its way out (its close still fading): whatever went into it would go with it
  if(lastContext && !lastContext[0].destroyed) {
    lastContext[1].add(page, !behind);
    if(!behind) lastContext[1].toggleCollapsed(false);
    return;
  }

  const exit = lastExit = deferredPromise<void>();
  createRoot((dispose) => {
    const pages: BrowserPageProps[] = [page];

    const store = createBrowserStore({
      pages
    });

    return (
      <BrowserContext.Provider value={store}>
        <Browser
          onExit={() => {
            if(lastContext === store) lastContext = undefined;
            dispose();
            exit.resolve();
          }}
        />
      </BrowserContext.Provider>
    );
  });
}

export function isInAppBrowserShown() {
  return !!lastContext && !lastContext[0].destroyed && !lastContext[0].collapsed;
}

function isPageShown(page: BrowserPageProps | undefined) {
  return !!page && isInAppBrowserShown() && lastContext?.[0].page?.id === page.id;
}

/** As tdesktop's article window takes Ctrl+F for its own search: the chat list's would open under this window */
export function searchInAppBrowser() {
  return isInAppBrowserShown() && !!lastContext?.[0].page?.onSearch?.();
}

/** Settles once it has faded out, its pages gone with it */
export function closeInAppBrowser() {
  lastContext?.[1].destroy();
  return lastExit;
}

const openingWebApps = new WeakMap<ReturnType<typeof getAccountSession>, Map<string, Promise<unknown>>>();

/**
 * Launches the mini app of `cacheKey` by `launch`. Opened again while that is on its way (a double click on Open) it is
 * the same launch, and nothing more is done; its page open already comes forward - as tdesktop's AttachWebView::open
 * activates the instance it has of the bot and source, made before its link is asked for. `launch` is handed what lets
 * the next Open launch it anew before `launch` is done: it was closed on its way
 */
export function launchWebAppOnce<T>(cacheKey: string, launch: (release: () => void) => Promise<T>): Promise<T | void> {
  const session = getAccountSession();
  let opening = openingWebApps.get(session);
  if(!opening) openingWebApps.set(session, opening = new Map());
  if(opening.has(cacheKey) || showOpenPage(cacheKey)) {
    return Promise.resolve();
  }

  const held: {launch?: Promise<T>} = {};
  held.launch = launch(() => {
    if(opening.get(cacheKey) === held.launch) opening.delete(cacheKey);
  });
  opening.set(cacheKey, forgetSettledRequest(opening, cacheKey, held.launch));
  return held.launch;
}

function findOpenPage(cacheKey: string) {
  const state = lastContext?.[0];
  return state && !state.destroyed ? state.pages.find((page) => page.cacheKey === cacheKey) : undefined;
}

function showOpenPage(cacheKey: string) {
  const page = findOpenPage(cacheKey);
  if(!page || !lastContext) {
    return false;
  }

  lastContext[1].select(page);
  lastContext[1].toggleCollapsed(false);
  return true;
}

function openPageInAppBrowser(page: BrowserPageProps, behind?: boolean) {
  const context = lastContext;
  const state = context?.[0];
  if(behind) {
    openInAppBrowser(page, true);
  } else if(context && state && !state.destroyed && state.page?.isCatalogue) {
    context[1].replace(page, state.page);
    context[1].toggleCollapsed(false);
  } else {
    openInAppBrowser(page);
  }
}

export async function openWebAppInAppBrowser(options: WebAppLaunchOptions) {
  const session = getAccountSession();
  const deferred = deferredPromise<void>();
  const [needBackButton, setNeedBackButton] = createSignal(false);
  const [destroy, setDestroy] = createSignal<false | 'user' | 'app'>(false);
  let page: BrowserPageProps | undefined;
  const webApp = new WebApp({
    ...options,
    header: document.createElement('div'),
    title: document.createElement('div'),
    body: document.createElement('div'),
    forceHide: (byApp) => {
      options.onClosing?.();
      setDestroy((closing) => byApp ? 'app' : closing || 'user');
    },
    onBackStatus: setNeedBackButton,
    isInForeground: () => isPageShown(page) && !isUnderModalPopup(webApp.body),
    collapse: () => lastContext?.[1].toggleCollapsed(true)
  });

  const title = await webApp.getTitle(true);
  if(destroy() || isSessionLeaving(session)) {
    webApp.destroy();
    options.onClose?.();
    return;
  }

  webApp.init(() => deferred, title);

  const middlewareHelper = getMiddleware();
  const avatar = avatarNew({
    peerId: webApp.getPeerId(),
    size: 24,
    middleware: middlewareHelper.get()
  });
  await avatar.readyThumbPromise;
  if(destroy() || isSessionLeaving(session)) {
    middlewareHelper.destroy();
    webApp.destroy();
    options.onClose?.();
    return;
  }

  return createRoot((dispose) => {
    const initialState: BrowserPageProps = page = {
      title,
      icon: avatar.node,
      menuButtons: webApp.getMenuButtons(),
      dispose,
      isConfirmationNeededOnClose: webApp.isConfirmationNeededOnClose,
      content: webApp.body,
      needBackButton,
      onBackClick: webApp.onBackClick,
      cacheKey: webApp.cacheKey
    };

    onCleanup(() => {
      webApp.destroy();
      options.onClose?.();
    });

    createEffect(() => {
      const closing = destroy();
      if(closing) {
        // * a close the user declined (the app asked to confirm it) leaves the app open, and able to close itself
        // * again: left set, the signal would never change, and this would never run again
        lastContext?.[1].close(initialState, closing === 'app').catch(() => {
          setDestroy((closing) => closing === 'user' ? false : closing);
        });
      }
    });

    queueMicrotask(() => deferred.resolve());
    openPageInAppBrowser(initialState);

    createEffect(on(() => isPageShown(page), (shown) => {
      webApp.notifyVisible(shown);
    }))
  });
}

const GAME_SANDBOX_ATTRIBUTES = [
  'allow-scripts',
  'allow-same-origin',
  'allow-popups',
  'allow-popups-to-escape-sandbox',
  'allow-forms',
  'allow-modals',
  'allow-orientation-lock',
  'allow-pointer-lock'
].join(' ');

const GAME_ALLOW_ATTRIBUTES = 'accelerometer; gyroscope; magnetometer; gamepad; fullscreen; autoplay; clipboard-write;';

export async function openGameInAppBrowser(options: {
  game: Game.game,
  message: Message.message,
  url: string
}) {
  const {game, message, url} = options;
  const cacheKey = `game-${game.id}-${message.peerId}-${message.mid}`;
  const session = getAccountSession();

  if(showOpenPage(cacheKey)) {
    return;
  }

  const shareMessage = async(withMyScore?: boolean) => {
    const managers = bindManagersToSession(rootScope.managers);
    const mids = await managers.appMessagesManager.getMidsByMessage(message);
    if(isSessionLeaving(session) || message.peerId === undefined) {
      return;
    }

    const validMids = mids.filter((mid): mid is number => mid !== undefined);
    hotReloadGuard.showForwardPopup({[message.peerId]: validMids}, undefined, undefined, undefined, undefined, undefined, withMyScore);
  };

  const body = document.createElement('div');
  body.classList.add(styles.BrowserGameBody);

  const telegramWebView = new TelegramWebView({
    url,
    sandbox: GAME_SANDBOX_ATTRIBUTES,
    allow: GAME_ALLOW_ATTRIBUTES,
    onLoad: () => {
      telegramWebView.iframe.style.opacity = '1';
    }
  });

  const iframe = telegramWebView.iframe;
  iframe.classList.add(styles.BrowserGameIframe);
  iframe.style.opacity = '0';
  body.append(iframe);

  telegramWebView.addEventListener('share_game', () => shareMessage());
  telegramWebView.addEventListener('share_score', () => shareMessage(true));

  const botId = message.viaBotId || message.fromId;
  const middlewareHelper = getMiddleware();
  const avatar = avatarNew({
    peerId: botId ? (botId as UserId).toPeerId(false) : message.peerId,
    size: 24,
    middleware: middlewareHelper.get()
  });
  await avatar.readyThumbPromise;
  if(isSessionLeaving(session)) {
    middlewareHelper.destroy();
    telegramWebView.destroy();
    return;
  }

  return createRoot((dispose) => {
    const initialState: BrowserPageProps = {
      title: game.title || '',
      icon: avatar.node,
      menuButtons: [{
        icon: 'forward',
        text: 'ShareFile',
        onClick: () => shareMessage(),
        verify: () => true
      }],
      dispose,
      content: body,
      cacheKey
    };

    onCleanup(() => {
      telegramWebView.destroy();
      middlewareHelper.destroy();
    });

    queueMicrotask(() => telegramWebView.onMount());
    openPageInAppBrowser(initialState);
  });
}

const pdfKeyboardTakers = new Map<string, (opener: HTMLElement) => void>();

export function showOpenPdf(cacheKey: string, opener?: HTMLElement) {
  if(!showOpenPage(cacheKey)) {
    return false;
  }

  if(opener) {
    pdfKeyboardTakers.get(cacheKey)?.(opener);
  }

  return true;
}

export async function openPdfInAppBrowser(options: {
  loadFile: () => Promise<Blob>,
  onPageChange?: (state: PdfPageState, close: () => void) => void,
  isGone?: () => boolean,
  fileName: string,
  cacheKey: string,
  onDownload: () => void,
  // * the file in a browser tab of its own (`@components/pdfViewer/newTab`), from the page's menu: called within the press,
  // * which is what lets the browser open the tab
  openInNewTab?: () => void,
  session: AccountSession,
  opener?: HTMLElement,
  returnFocusTo?: HTMLElement,
  pressedAt?: number
}) {
  const {session} = options;
  const isSuperseded = () => options.pressedAt !== undefined && pageShownAt > options.pressedAt;
  const hasBrowser = () => !!lastContext && !lastContext[0].destroyed;
  const isBehind = () => isSuperseded() && hasBrowser();
  const isDropped = () => isSuperseded() && !hasBrowser();
  const isOpen = () => {
    if(isBehind()) {
      return !!findOpenPage(options.cacheKey);
    }

    nextShownRequestedAt = options.pressedAt;
    const shown = showOpenPdf(options.cacheKey, options.opener);
    nextShownRequestedAt = undefined;
    return shown;
  };
  if(isSessionLeaving(session) || options.isGone?.() || isDropped() || isOpen()) {
    return;
  }

  const viewerModule = await import('@components/pdfViewer').catch((): undefined => undefined);
  if(isSessionLeaving(session) || options.isGone?.() || isDropped() || isOpen()) {
    return;
  }

  if(!viewerModule) {
    options.onDownload();
    return;
  }

  const {default: createPdfViewer} = viewerModule;

  createRoot((dispose) => {
    const [openPage, setOpenPage] = createSignal<BrowserPageProps>();
    const viewer = createPdfViewer({
      loadFile: options.loadFile,
      title: options.fileName,
      onDownload: options.onDownload,
      isShown: () => isPageShown(openPage()),
      onEscape: IS_MOVABLE_PANEL ? undefined : () => {
        const win = getAppWindow() as typeof window;
        win.dispatchEvent(new win.KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true}));
      }
    });

    const initialState: BrowserPageProps = {
      title: options.fileName,
      titleMaxWidth: 164,
      icon: <IconTsx icon="limit_file_filled" />,
      hasGlyphIcon: true,
      menuButtons: [viewer.zoomMenuButton, {
        icon: 'search',
        verify: viewer.isReadable,
        text: 'Search',
        // * in its own page, brought forward (the menu of a tab in the background acts on it), once the menu has closed:
        // * before that its focus trap takes the field's focus back, and gives it to the menu's opener
        onClick: () => queueMicrotask(() => {
          if(!viewer.isReadable()) return;
          showOpenPage(options.cacheKey);
          viewer.toggleSearch(true);
        }),
        separator: true
      }, {
        icon: 'newtab',
        text: 'OpenInNewTab',
        onClick: () => options.openInNewTab?.(),
        verify: () => !!options.openInNewTab && viewer.isReadable()
      }, viewer.downloadMenuButton],
      menuKey: viewer.isReadable,
      dispose,
      content: viewer.element,
      cacheKey: options.cacheKey,
      isDocument: true,
      onSearch: () => {
        // * the keyboard in the chat beside it: its key is the chat list's
        const isTaken = viewer.isReadable() && isFocusWithinOrLost(viewer.element);
        if(isTaken) viewer.toggleSearch(true);
        return isTaken;
      }
    };

    const behind = isBehind();
    if(!behind) nextShownRequestedAt = options.pressedAt;
    openPageInAppBrowser(initialState, behind);
    setOpenPage(initialState);

    let closingItself = false;
    const closePage = () => {
      closingItself = true;
      return lastContext?.[1].close(initialState, true);
    };
    createEffect(on(viewer.inSight, (shown) => options.onPageChange?.(shown ? 'shown' : 'hidden', closePage)));
    onCleanup(() => options.onPageChange?.('closed', closePage));

    // Keep focus targets weak so an open PDF cannot retain a detached chat row and its message.
    let opener: WeakRef<HTMLElement> | undefined;
    const returnFocusTo = options.returnFocusTo && new WeakRef(options.returnFocusTo);
    const takeKeyboard = (from: HTMLElement) => {
      opener = new WeakRef(from);
      requestAppWindowFrame(() => {
        if(from.ownerDocument.activeElement === from && isPageShown(initialState)) {
          viewer.focusDocument();
        }
      });
    };
    if(options.opener) takeKeyboard(options.opener);
    options.opener = options.returnFocusTo = undefined;
    pdfKeyboardTakers.set(options.cacheKey, takeKeyboard);
    onCleanup(() => {
      if(pdfKeyboardTakers.get(options.cacheKey) === takeKeyboard) pdfKeyboardTakers.delete(options.cacheKey);
      if(!Modes.a11y) return;
      const doc = viewer.element.ownerDocument;
      const focused = doc.activeElement as HTMLElement;
      const closedFromHeader = closingItself ?
        !!doc.querySelector(`[data-page-id="${initialState.id}"]`)?.contains(focused) :
        !!focused?.closest?.(`.${styles.BrowserHeader}`);
      const keyboardWasHere = closedFromHeader || isFocusWithinOrLost(viewer.element);
      const takesFocus = (element: HTMLElement | null | undefined) => {
        if(!element?.isConnected) return false;
        element.focus({preventScroll: true});
        return element.ownerDocument.activeElement === element;
      };
      const focusShownTab = () => {
        const browserState = lastContext?.[0];
        const shownPageId = !browserState?.collapsed && browserState?.page?.id;
        const shownTab = shownPageId ? doc.querySelector<HTMLElement>(`[data-page-id="${shownPageId}"] .${styles.BrowserHeaderTabIcon}`) : null;
        return takesFocus(shownTab || doc.querySelector<HTMLElement>(`.${styles.BrowserHeader} [data-browser-collapse]`));
      };
      if(closedFromHeader && disposingPageShown === false) {
        focusShownTab();
      } else if(keyboardWasHere && closingItself) {
        focusShownTab();
      } else if(keyboardWasHere) {
        takesFocus(opener?.deref()) ||
          (disposingPageShown && focusShownTab()) ||
          takesFocus(returnFocusTo?.deref());
      }
    });
  });
}

export async function openCatalogueInAppBrowser() {
  return createRoot((dispose) => {
    const [folded, setFolded] = createSignal(true);
    const [value, setValue] = createSignal('');
    const [foundBotIds, setFoundBotIds] = createSignal<BotId[]>([]);
    const targets = new WeakMap<HTMLElement, BotId>;
    const searchIndex = new SearchIndex<BotId>({ignoreCase: true});

    const inputSearch = new InputSearch({
      placeholder: 'MiniApps.Search',
      onChange: (value) => {
        value = value.trim();
        setValue(value);
      },
      debounceTime: 200,
      oldStyle: true
    });

    inputSearch.container.classList.add(styles.BrowserCatalogueSearch);

    const render = (botIds: BotId[], ready: () => void) => {
      const promises: Promise<any>[] = [];
      const ret = botIds.map((botId) => {
        return (
          <SimilarPeer
            ref={(el) => targets.set(el, botId)}
            peerId={botId.toPeerId(false)}
            promises={promises}
            avatarSize={64}
          />);
      });

      Promise.all(promises).then(ready);
      return ret;
    };

    const children = (items: Accessor<JSX.Element>, folded?: Accessor<boolean>) => {
      return (
        <div class={classNames(styles.BrowserCatalogueList, folded?.() && styles.folded)}>{items()}</div>
      );
    };

    const processBotIds = (botIds: BotId[]) => {
      untrack(() => {
        botIds.forEach((botId) => {
          const user = useUser(botId) as User.user;
          searchIndex.indexObjectArray(botId, [user.first_name, user.last_name, ...getPeerActiveUsernames(user)].filter((s): s is string => !!s));
        });
      });

      return botIds;
    };

    let listedBotIds: BotId[] = [];
    createEffect(on(value, (query) => {
      setFoundBotIds((botIds) => botIds.length ? [] : botIds);
      if(!query) {
        return;
      }

      const SEARCH_LIMIT = 200;
      bindManagersToSession(rootScope.managers).appUsersManager.searchContacts(query, SEARCH_LIMIT, 'bots').then(({my_results, results}) => {
        if(value() !== query) {
          return;
        }

        // * a bot with no main app has nothing to open from here
        const botIds = [...my_results, ...results]
        .filter((peerId) => peerId.isUser() && (useUser(peerId.toUserId()) as User.user | undefined)?.pFlags.bot_has_main_app)
        .map((peerId) => peerId.toUserId())
        .filter((botId) => !listedBotIds.includes(botId));
        if(botIds.length) {
          setFoundBotIds(processBotIds(botIds));
        }
      }, noop);
    }));

    const search = (
      <Section name="MiniApps.AppsSearch" noShadow>
        <Loader
          loader={() => {
            const query = value();
            const botIds = foundBotIds();
            return async() => {
              const result = searchIndex.search(query);
              return listedBotIds = filterUnique([...result, ...botIds]);
            };
          }}
          render={render}
        >
          {children}
        </Loader>
      </Section>
    );

    const main = (
      <div>
        <Loader
          loader={() => {
            return async() => {
              const result = await rootScope.managers.appUsersManager.getTopPeers('bots_app');
              return processBotIds(result.map((user) => user.id.toPeerId(false)));
            };
          }}
          render={render}
        >
          {(items) => {
            const elements = resolveElements(items).toArray;
            const isMoreThanEnough = createMemo(() => elements().length > 7);
            if(!isMoreThanEnough()) {
              setFolded(false);
            }

            return (
              <Section
                name="MiniApps.Apps"
                nameRight={isMoreThanEnough() && (
                  <span data-text-link onClick={() => setFolded((folded) => !folded)}>
                    <I18nTsx key={folded() ? 'MiniApps.AppsMore' : 'MiniApps.AppsLess'} />
                  </span>
                )}
                noShadow
              >
                {children(items, folded)}
              </Section>
            );
          }}
        </Loader>
        <Loader
          loader={() => {
            let offset: string | undefined = '';
            return async() => {
              const result = await rootScope.managers.appAttachMenuBotsManager.getPopularAppBots(offset, 50);
              offset = result.nextOffset;
              return processBotIds(result.userIds);
            };
          }}
          render={render}
        >
          {(items) => {
            return items() && (
              <Section name="MiniApps.Popular" noShadow>
                {children(items)}
              </Section>
            );
          }}
        </Loader>
      </div>
    );

    const catalogueTitle = () => I18n.format('MiniApps.OpenApp', true);
    const [title, setTitle] = createSignal(catalogueTitle());
    subscribeOn(rootScope)('language_apply', () => setTitle(catalogueTitle()));

    const initialState: BrowserPageProps = {
      get title() { return title(); },
      // Opening a bot replaces the catalogue in place, so reconcile must be able to write its title.
      set title(value) { setTitle(value); },
      icon: IconTsx({icon: 'plus'}),
      hasGlyphIcon: true,
      dispose,
      content: (
        <Scrollable>
          <div
            class={styles.BrowserCatalogue}
            onClick={(e) => {
              const target = findUpClassName(e.target as HTMLElement, 'similar-channels-channel');
              if(!target) {
                return;
              }

              const botId = targets.get(target);
              if(!botId) {
                return;
              }

              const domain = getPeerActiveUsernames(useUser(botId) as User.user)[0];
              if(!domain) {
                return;
              }

              hotReloadGuard.internalLinkProcessor.processWebAppLink({
                _: INTERNAL_LINK_TYPE.WEB_APP,
                appname: '',
                domain
              });
            }}
          >
            {inputSearch.container}
            <Animated type="cross-fade">
              {value() ? search : main}
            </Animated>
          </div>
        </Scrollable>
      ),
      isCatalogue: true
    };

    openInAppBrowser(initialState);
  });
}

function Loader<T>(props: {
  loader: () => () => Promise<T>,
  render: (item: T, ready: () => void) => JSX.Element,
  children: (items: Accessor<JSX.Element>) => JSX.Element,
  onReady?: () => void
}) {
  const loader = createMemo(props.loader);
  const [ready, setReady] = createSignal(false);
  const [rendered, setRendered] = createSignal<JSX.Element[]>([], {equals: false});

  const loadMore = (first?: boolean) => {
    const _loader = loader();
    const [result, setResult] = createSignal<{value: T}>();
    _loader().then((value) => setResult({value}));

    createReaction(() => {
      const current = result();
      if(!current) {
        return;
      }

      const onReady = () => {
        // * what was asked for before may get its avatars after what is asked for now
        if(loader() !== _loader) {
          return;
        }

        setRendered((v) => {
          if(first) {
            return [rendered];
          }

          return [...v, rendered];
        });

        props.onReady?.();
        setReady(true);
      };

      let returned = false;
      const rendered = props.render(current.value, () => {
        if(returned) {
          onReady();
        } else {
          returned = true;
        }
      });

      if(returned) {
        onReady();
      } else {
        returned = true;
      }
    })(result);
  };

  createEffect(on(loader, () => loadMore(true)));

  return (
    <>
      {ready() && props.children(rendered)}
    </>
  );
}

type InstantViewPageExtraProps = {
  setAnchor: Setter<string | undefined>
};

// * none for a Markdown file, which has no address
function getArticleCacheKey(url: string) {
  try {
    const {host, pathname, search} = new URL(url);
    return `iv-${host}${pathname}${search}`;
  } catch{
    return undefined;
  }
}

export function openInstantViewInAppBrowser({
  webPageId: _webPageId,
  cachedPage,
  HotReloadGuardProvider,
  anchor,
  onDownload
}: {
  webPageId?: Long,
  cachedPage?: Page | string,
  HotReloadGuardProvider: typeof SolidJSHotReloadGuardProvider,
  anchor?: string, // * expect it to be '#name'
  onDownload?: () => void // * saves the file the page is made of (Markdown)
}) {
  if(!cachedPage && anchor) {
    (lastContext?.[0].page as BrowserPageProps<InstantViewPageExtraProps> | undefined)?.setAnchor(anchor);
    return;
  }

  const TEST_PART = false;
  const isLink = typeof(cachedPage) === 'string';
  let hadCachedPage = !isLink;
  let url: string;
  if(hadCachedPage) {
    assumeType<Page>(cachedPage);
    url = cachedPage.url;
    if(TEST_PART) {
      cachedPage.blocks = cachedPage.blocks.slice(0, -5);
    }

    // A partial Instant View may omit the requested anchor, so load the full page before jumping to it.
    if(anchor && cachedPage.pFlags.part) {
      hadCachedPage = false;
      cachedPage = undefined;
    }
  } else {
    url = cachedPage as string;
    cachedPage = undefined;
    anchor = new URL(url).hash;
  }

  const cacheKey = getArticleCacheKey(url);
  if(cacheKey && showOpenPage(cacheKey)) {
    // * a link with no anchor leads to the start; opened from its message, the article stays where it was read to
    if(isLink || anchor) {
      (findOpenPage(cacheKey) as BrowserPage<InstantViewPageExtraProps>).setAnchor(anchor);
    }
    return;
  }

  const initialCachedPage = cachedPage;

  const [webPageId, setWebPageId] = createSignal<Long | undefined>(_webPageId);
  const [page, setPageStore] = createStore<Page>({
    _: 'page',
    pFlags: {},
    url,
    blocks: [],
    photos: [],
    documents: []
  });
  const [pageResource] = createResource<Page | undefined>(async() => {
    const managers = bindManagersToSession(rootScope.managers);
    if(
      !TEST_PART &&
      initialCachedPage &&
      (!initialCachedPage.pFlags.part && initialCachedPage.views !== undefined)
    ) {
      return initialCachedPage;
    }

    if(TEST_PART) await pause(10000);
    return managers.appWebPagesManager.getWebPage(url)
    .then((webPage) => {
      if(!webPage) {
        return;
      }

      setWebPageId(webPage.id);
      return (webPage as WebPage.webPage).cached_page;
    });
  }, {initialValue: initialCachedPage});

  const needFadeIn = !hadCachedPage;
  createRoot((dispose) => {
    createComputed(() => {
      const loadedPage = pageResource();
      if(loadedPage) {
        batch(() => {
          setPageStore(reconcile(loadedPage));
          // reconcile fills the store's own array, and the page's list of blocks wakes only for a new one
          setPageStore('blocks', loadedPage.blocks.slice());
        });
      }
    });

    const [_anchor, setAnchor] = createSignal(anchor, {equals: false});
    const [appSettings, setAppSettings] = useAppSettings();

    const waitForReady = !lastContext && hadCachedPage;
    let wasReady = false;
    const onReady = () => {
      if(wasReady) {
        return;
      }

      wasReady = true;
      openInAppBrowser(initialState);
    };

    const scaleModifier = 0.1;
    const changeScale = (add: boolean) => {
      setAppSettings(
        'instantView',
        'scale',
        (value) => clamp(+(value + (add ? scaleModifier : -scaleModifier)).toFixed(2), 0.5, 1.5)
      );
    };

    const initialState: BrowserPageProps<InstantViewPageExtraProps> = {
      get title() {
        if(pageResource.loading && !pageResource.latest) {
          return I18n.format('Loading', true);
        }

        const block = page.blocks.find((block) => block._ === 'pageBlockTitle');
        if(!block) {
          return /* webPage().site_name ||  */'Instant View';
        }

        const textWithEntities = wrapTelegramRichText(block.text);
        return limitSymbols(textWithEntities.text, 20);
      },
      menuButtons: [scaleMenuButton({scale: () => appSettings.instantView.scale, onChange: changeScale}), {
        icon: 'newtab',
        text: 'OpenInNewTab',
        onClick: () => safeWindowOpen(url),
        separator: true,
        verify: () => !!url // * markdown IV has no real URL — hide open/copy-link actions
      }, {
        icon: 'copy',
        text: 'CopyLink',
        onClick: () => {
          copyTextToClipboard(url);
          toastNew({langPackKey: 'LinkCopied'});
        },
        verify: () => !!url
      }, {
        icon: 'download',
        text: 'MediaViewer.Context.Download',
        onClick: () => onDownload?.(),
        separator: true,
        verify: () => !!onDownload
      }],
      icon: <IconTsx icon="boost_filled" />,
      hasGlyphIcon: true,
      dispose,
      content: (
        <Show when={pageResource()}>
          <HotReloadGuardProvider>
            <InstantView
              webPageId={webPageId()}
              page={page}
              openNewPage={(url) => {
                openInstantViewInAppBrowser({cachedPage: url, HotReloadGuardProvider});
              }}
              anchor={_anchor()}
              needFadeIn={needFadeIn}
              collapse={() => {
                lastContext?.[1].toggleCollapsed(true);
              }}
              onReady={waitForReady ? () => queueMicrotask(onReady) : undefined}
            />
          </HotReloadGuardProvider>
        </Show>
      ),

      // * one that failed to load is loaded anew by the next press
      get cacheKey() {
        return !pageResource.error && (pageResource.loading || pageResource()?.blocks.length) ? cacheKey : undefined;
      },
      setAnchor
    };

    if(!waitForReady) {
      onReady();
    }
  });
}
