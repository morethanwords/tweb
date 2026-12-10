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
import Animated from '@helpers/solid/animations';
import WebApp, {WebAppLaunchOptions} from '@components/webApp';
import deferredPromise from '@helpers/cancellablePromise';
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
import SearchIndex from '@lib/searchIndex';
import {useUser} from '@stores/peers';
import {Game, Message, Page, User} from '@layer';
import TelegramWebView from '@components/telegramWebView';
import {bindActiveWindowListener, getAppWindow, getOverlayRoot, requestAppWindowFrame} from '@helpers/appWindow';
import {addFullScreenListener, cancelFullScreen, getFullScreenElement} from '@helpers/dom/fullScreen';
import {fullScreenPopupHolder, isUnderModalPopup} from '@components/popups/indexTsx';
import {isFocusWithinOrLost, refocusIfLost} from '@helpers/dom/focusTrap';
import overlayCounter from '@helpers/overlayCounter';
import getPeerActiveUsernames from '@appManagers/utils/peers/getPeerActiveUsernames';
import {INTERNAL_LINK_TYPE} from '@lib/internalLink';
import {InstantView} from '@components/instantView';
import {WebPage} from '@layer';
import SolidJSHotReloadGuardProvider, {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {copyTextToClipboard} from '@helpers/clipboard';
import safeWindowOpen from '@helpers/dom/safeWindowOpen';
import wrapTelegramRichText from '@lib/richTextProcessor/wrapTelegramRichText';
import limitSymbols from '@helpers/string/limitSymbols';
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
  title: string, // plain text
  icon: JSX.Element,
  // * the icon is a glyph: it stands on a disc, as one of mini apps' avatars, of a colour the browser gives it
  hasGlyphIcon?: boolean,
  iconColor?: typeof DialogColors[number], // * (`.avatar-gradient`'s `data-color`)
  dispose: () => void,
  titleWidth?: () => number,
  // * the most its tab gives the title: a longer one is cut there, fading out at its own end
  titleMaxWidth?: number,
  id?: string,
  menuButtons?: ButtonMenuItemOptionsVerifiable[],
  // * what the page's menu items depend on (a PDF: whether it can be read): its change closes the menu open, which is
  // * made anew at its next open
  menuKey?: () => unknown,
  scrollFromPage?: BrowserPageProps<any>,
  content?: JSX.Element | (() => JSX.Element),
  cacheKey?: string,

  isCatalogue?: boolean,
  // * a page to read (a PDF): the browser stands as tall as the window and a page wide for it
  isDocument?: boolean,

  isConfirmationNeededOnClose?: () => void | Promise<boolean>,
  needBackButton?: boolean,
  onBackClick?: () => void
};

// * the minimized browser's tabs stand in a stack, each icon this far past the one before it; an inactive tab with the
// * gap after it is TAB_STEP wide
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
  page: BrowserPageProps,
  ref: Ref<HTMLDivElement>,
  openPageMenu: (e: MouseEvent | TouchEvent) => void,
  index: Accessor<number>
}) {
  const [state, actions] = useContext(BrowserContext);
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
  // * (as drawn, emoji included: the canvas measures their glyphs, not their pictures)
  const titleBoxSize = useElementSize(() => titleDirection() && titleBox());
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

/** The header's left button: the page's own back (a mini app's BackButton), or closing the page */
function pressBrowserBack([state, actions]: BrowserContextValue) {
  if(state.page.needBackButton) {
    state.page.onBackClick();
  } else {
    actions.close(state.page);
  }
}

function BrowserHeader(props: {
}) {
  const [state, actions] = useContext(BrowserContext);
  const needBackButton = createMemo(() => !!state.page.needBackButton);
  const tabMap: Map<string, HTMLDivElement> = new Map();

  createEffect(() => {
    const page = state.page;
    const scrollFromPage = state.page?.scrollFromPage;
    if(!scrollFromPage) {
      return;
    }

    fastSmoothScroll({
      container: scrollableRef,
      element: tabMap.get(page.id),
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
    // smth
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

    // * opened from what was pressed: from the keyboard (Shift+F10 or the Menu key, whose contextmenu
    // * attachContextMenuListener makes, untrusted; a focused tab's button) or by an assistive technology (a click of no
    // * pointer: `detail` 0, as buttonMenuToggle tells it) it opens under it, takes the focus in and gives it back there, a
    // * touch screen's included
    // * (pressed on the tab's title, which takes no focus: its button)
    const trigger = ((e.target as Element).closest?.('button') ?? target.querySelector(`.${styles.BrowserHeaderTabIcon}`) ?? e.target) as HTMLElement;
    const activatedWithoutPointer = (e.type === 'click' && (e as MouseEvent).detail === 0) || (e.type === 'contextmenu' && !e.isTrusted);
    const noPoint = activatedWithoutPointer || (!(e as TouchEvent).touches && !(e as MouseEvent).clientX && !(e as MouseEvent).clientY);
    positionMenu(noPoint ? getMenuPointUnder(trigger) : e, element);
    // * the tab's button, which says it opens the menu, says whether it is open, however the menu was opened (a right
    // * click on the tab's title too)
    const menuButton = target.querySelector<HTMLElement>(`.${styles.BrowserHeaderTabIcon}[aria-expanded]`);
    menuButton?.setAttribute('aria-expanded', 'true');
    // * a page that closes on its own (a PDF whose messages are gone, a mini app closing itself), or is replaced (the
    // * catalogue by what opens in its place, under its id), or the browser going, takes its menu with it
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
    // * each title isolated in its own direction: one of another script does not reorder the words around it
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

  let scrollableRef: HTMLDivElement;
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
              onCleanup(() => tabMap.delete(page.id)); // * a closed page's tab holds nothing of it (a PDF's file) any more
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
            aria-label={I18n.format('MiniApps.OpenApp', true)}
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
            // * brought back by the reader: the page it shows is the one they are on now (a PDF asked for before goes in
            // * behind it); a page an open brings forward marks itself, by when it was asked for
            if(!state.collapsed) markPageShown();
          }}
        />
      </Show>
    </div>
  );
}

type BrowserContextState = {
  pages: BrowserPageProps[],
  index: number,
  page: BrowserPageProps,
  destroyed: boolean,
  collapsed: boolean,
  canCollapse: boolean
};
type BrowserContextActions = {
  add: (page: BrowserPageProps, select?: boolean) => void,
  select: (page: BrowserPageProps | number) => void,
  close: (page: BrowserPageProps, withoutConfirmation?: boolean) => Promise<void>,
  destroy: () => void,
  toggleCollapsed: (collapse?: boolean) => void,
  replace: (page: BrowserPageProps, originalPage: BrowserPageProps) => void,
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
      page = makeBrowserPage(page, state.pages);
      setState('pages', (pages) => {
        return [...pages, page];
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

      // * the user was asked meanwhile: the page may be gone (the app closed itself) or moved
      const index = findIndex();
      if(index === -1) {
        return;
      }

      if(state.pages.length === 1) {
        // * closed by the reader, the browser is the reader's moving on: what was asked for before is not brought back up
        // * (a PDF still loading). A page that closes itself (a Mini App, `withoutConfirmation`) is not the reader's doing
        if(!withoutConfirmation) markPageShown();
        actions.destroy();
        return;
      }

      const wasShown = index === state.index && !state.collapsed; // * (a minimized browser shows none)

      const pages = state.pages.slice();
      pages.splice(index, 1);

      let newIndex: number;
      if(index < state.index) {
        newIndex = state.index - 1;
      } else if(index === state.index) {
        newIndex = Math.min(state.index, pages.length - 1);
        // * the shown page closed by the reader: another comes up (one that closes itself is not the reader's doing)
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
      if(state.collapsed) markPageShown(); // * put away: what was asked for before stays behind (a PDF still loading)
    },
    replace: (page, originalPage) => {
      if(state.page?.id === originalPage.id) markPageShown();
      page.id = originalPage.id;
      page = makeBrowserPage(page, state.pages.filter((_page) => _page.id !== originalPage.id));
      originalPage.dispose();
      setState('pages', state.pages.findIndex((_page) => _page.id === originalPage.id), reconcile(page));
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

// * an A4 page at about 90%, with the room pdf.js leaves around it; and the gap kept from the window's edges
const DOCUMENT_WIDTH = 760;
const WINDOW_MARGIN = 16;
// * where the user last had the browser while it showed a document, and how big, in the direction the app was laid out
// * in then: the next document opens so, the way a call's panel keeps its place. Pages made for a phone's screen
// * (mini apps, games, articles) keep their size
let documentState: {state: MovableState, rtl: boolean};

/** The height of a browser that stands as tall as the window allows. */
const getFullHeight = () => windowSize.height - WINDOW_MARGIN * 2;

/**
 * The browser's place for a document: as tall as the window and a page wide, over the chat list, so the
 * conversation stays in sight beside it.
 */
function getDocumentState(): MovableState {
  const rtl = I18n.getIsRTL();
  if(documentState) {
    const {state} = documentState;
    // * the app turned the other way since: mirrored, so it keeps to the side it was on
    return documentState.rtl === rtl ? state : {...state, left: windowSize.width - state.left - state.width};
  }

  const width = Math.min(DOCUMENT_WIDTH, windowSize.width - WINDOW_MARGIN * 2);
  return {
    top: WINDOW_MARGIN,
    left: rtl ? windowSize.width - width - WINDOW_MARGIN : WINDOW_MARGIN,
    width,
    height: getFullHeight()
  };
}

const BrowserContext = createContext<BrowserContextValue>();
function Browser(props: {
  onExit: () => void
}) {
  const width = 480;
  const height = 640;
  const aspectRatio = width / height;
  const additionalHeight = 48;
  const minWidth = 328;
  const minHeight = height * (minWidth / width) + additionalHeight;

  const [state, actions] = lastContext = useContext(BrowserContext);

  // * where it cannot be moved (a touch screen) the browser stands over the app as a screen of its own: back
  // * (the system's, a swipe, Escape) is its header button there, as on Android and iOS, and not the chat under it
  if(!IS_MOVABLE_PANEL) {
    const navigationItem: NavigationItem = {
      type: 'browser',
      onPop: () => {
        if(state.destroyed || !state.page) return;
        pressBrowserBack([state, actions]);
        // * it stays until the browser itself goes: a mini app's back, a page of several, a close asked about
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
  let lastFocused: HTMLElement;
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
    // * where the app's turning the other way put the minimized strip: restored from there, the browser takes its own
    // * mirrored place (each is mirrored by its own width); moved since, it grows from where the strip is, as always
    let stripLeftAfterTurn: number;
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
      // * what the reader chose for a document, and nothing the window's size or the app did to it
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
        // * a document is read as tall as the window allows: from when one is shown (not one gone in behind), and on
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

      // * each side grows on its own: a browser wider than a page stays as wide, at the edge it would stand at
      const target = getDocumentState();
      const current = movable.state;
      if(current.width >= target.width && current.height >= target.height) {
        return;
      }

      const width = Math.max(current.width, target.width); // * (the window clamps what does not fit it)
      movable.state = {
        ...target,
        left: I18n.getIsRTL() ? target.left + target.width - width : target.left,
        width,
        height: Math.max(current.height, target.height)
      };
    }, {defer: true}));

    // * the app turned the other way while the browser is open: what is in sight goes to the mirrored place, as the rest
    // * of the app does, by its own width — minimized, the strip and the browser it restores to each by their own (the
    // * strip by the browser's could be put off the window, and clamped, lose its place)
    createEffect(on(I18n.isRTL, () => {
      const {movable} = movablePanel;
      const current = movable?.state;
      if(current?.left === undefined) {
        return;
      }

      const left = windowSize.width - current.left - current.width;
      if(state.collapsed) {
        // * (a strip moved since it was minimized, or since the last turn, is where the browser comes back: its place is
        // * the strip's then. Kept unclamped, so that turning back gives it back exactly; restoring clamps it)
        const expanded = movableState();
        const stripMoved = current.left !== (stripLeftAfterTurn ?? expanded.left);
        const expandedLeft = stripMoved ? current.left : expanded.left;
        setMovableState({...expanded, left: windowSize.width - expandedLeft - expanded.width});
        stripLeftAfterTurn = left;
      }

      movable.state = {...current, left};
    }, {defer: true}));

    onCleanup(() => {
      listenerSetter.removeAll();
      movablePanel.destroy();
    });
  });

  let ref: HTMLDivElement, bodyRef: HTMLDivElement;
  // * minimized, its pages are clipped out of sight, and under a popup's overlay they are covered: nothing in them is to
  // * be reached then - by Tab, nor by a frame's own script where a frame can take the focus without the window knowing
  // * (Firefox). Unless the popup is in them: one over a Mini App in full screen is put into its page, and taken out of it
  // * over them when the app leaves full screen. A frame of theirs in full screen holds no popup: it is left at once
  const [overlaid, setOverlaid] = createSignal(overlayCounter.isOverlayActive);
  overlayCounter.addEventListener('change', setOverlaid);
  onCleanup(() => overlayCounter.removeEventListener('change', setOverlaid));
  // * the popups leaving them under an overlay (a Mini App leaving full screen as its popup fades) put them out of reach
  // * till it goes: what had the focus in them gets it back then, if nothing else has taken it
  let popupsWereInside = false, focusedBeforePopupsLeft: HTMLElement;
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
          let pageRef: HTMLDivElement;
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
    <Animated type="cross-fade" mode="add-remove" appear>
      {!state.destroyed && main}
    </Animated>
  );

  const child = resolveFirst(() => animated);
  createEffect(() => {
    if(!child()) {
      props.onExit();
    }
  });

  // * in the window the app is in: a browser made while the client is in a PiP window comes up there
  return (
    <Portal mount={getOverlayRoot()}>
      {animated}
    </Portal>
  );
}

function makeBrowserPage(props: BrowserPageProps, otherPages: BrowserPageProps[]): BrowserPageProps {
  props.titleWidth = () => Math.min(getTextWidth(props.title, FontFullBold), props.titleMaxWidth ?? Infinity);
  if(props.hasGlyphIcon) {
    // * any colour no other open page's disc has while there is one, so that their stack tells them apart
    const used = new Set(otherPages.map((page) => page.iconColor));
    const free = GLYPH_ICON_COLORS.filter((color) => !used.has(color));
    props.iconColor ??= randomItem(free.length ? free : GLYPH_ICON_COLORS);
  }
  props.id ??= Math.random().toString(36).slice(2);
  props.menuButtons ??= [];
  props.menuButtons.push({
    icon: 'close',
    text: 'Close',
    onClick: () => {
      lastContext[1].close(props);
    }
  });
  return props;
}

let lastContext: BrowserContextValue;
// * when the page the browser shows last was asked for (a PDF by its press, any other page or tab as it came up): a PDF
// * the reader pressed before that opens behind it (openPdfInAppBrowser). Marked by what changes the page shown —
// * selecting, replacing the shown one, closing it — and nothing else (a page added behind shows nothing new)
let pageShownAt = 0, nextShownRequestedAt: number;
// * whether the page being closed was the one shown (a tab behind it closed from the header keeps the keyboard there)
let disposingPageShown: boolean;
function markPageShown() {
  pageShownAt = nextShownRequestedAt ?? performance.now();
  nextShownRequestedAt = undefined;
}

/**
 * `behind`: a page the reader asked for before moving on to another goes in as a tab of its own, not shown over the one
 * they are on.
 */
export function openInAppBrowser(page?: BrowserPageProps, behind?: boolean) {
  // * not into one on its way out (its close still fading): whatever went into it would go with it
  if(lastContext && !lastContext[0].destroyed) {
    lastContext[1].add(page, !behind);
    if(!behind) lastContext[1].toggleCollapsed(false);
    return;
  }

  createRoot((dispose) => {
    const pages: BrowserPageProps[] = [page];

    const store = createBrowserStore({
      pages: pages.filter(Boolean)
    });

    return (
      <BrowserContext.Provider value={store}>
        <Browser
          onExit={() => {
            // * a browser opened while this one faded out is the one there is now
            if(lastContext === store) lastContext = undefined;
            dispose();
          }}
        />
      </BrowserContext.Provider>
    );
  });
}

/** Whether the in-app browser is open and not minimized: it may stand over the chat. */
export function isInAppBrowserShown() {
  return !!lastContext && !lastContext[0].destroyed && !lastContext[0].collapsed;
}

/** Whether this page is the one the browser shows, in a browser not minimized. */
function isPageShown(page: BrowserPageProps) {
  return !!page && isInAppBrowserShown() && lastContext[0].page?.id === page.id;
}

/** Takes the in-app browser down with every page in it, the way its own close button does. */
export function closeInAppBrowser() {
  lastContext?.[1].destroy();
}

// * the mini apps on their way (asked about, their link asked for, their page made), by cacheKey, in each account session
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

  // * the launch the key is held for, which lets it go if it is closed on its way
  const held: {launch?: Promise<T>} = {};
  held.launch = launch(() => {
    if(opening.get(cacheKey) === held.launch) opening.delete(cacheKey);
  });
  opening.set(cacheKey, forgetSettledRequest(opening, cacheKey, held.launch));
  return held.launch;
}

/** The page the browser has open for this cacheKey: none in a browser on its way out (its close still fading). */
function findOpenPage(cacheKey: string) {
  const state = lastContext?.[0];
  return state && !state.destroyed ? state.pages.find((page) => page.cacheKey === cacheKey) : undefined;
}

/**
 * The page the browser has open for this cacheKey comes forward, shown even when the browser is minimized: false when
 * there is none
 */
function showOpenPage(cacheKey: string) {
  const page = findOpenPage(cacheKey);
  if(!page) {
    return false;
  }

  lastContext[1].select(page);
  lastContext[1].toggleCollapsed(false);
  return true;
}

/** Opens a page — in place of the catalogue, when the catalogue is what the browser shows (`behind`: openInAppBrowser's). */
function openPageInAppBrowser(page: BrowserPageProps, behind?: boolean) {
  const state = lastContext?.[0];
  if(behind) {
    openInAppBrowser(page, true);
  } else if(state && !state.destroyed && state.page?.isCatalogue) {
    lastContext[1].replace(page, lastContext[0].page);
    lastContext[1].toggleCollapsed(false); // * a minimized catalogue: shown, as openInAppBrowser shows the browser
  } else {
    openInAppBrowser(page);
  }
}

// * its page open already comes forward in launchWebAppOnce, which every launch of a page goes through
export async function openWebAppInAppBrowser(options: WebAppLaunchOptions) {
  // * the account session the mini app is opened in: it is not mounted once the tab is on another account
  const session = getAccountSession();
  const deferred = deferredPromise<void>();
  const [needBackButton, setNeedBackButton] = createSignal(false);
  // * who closes it: the app's own close asks nothing, and goes ahead even while the user is asked about theirs
  const [destroy, setDestroy] = createSignal<false | 'user' | 'app'>(false);
  let page: BrowserPageProps;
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
      get needBackButton() {
        return needBackButton();
      },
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
        lastContext[1].close(initialState, closing === 'app').catch(() => {
          setDestroy((closing) => closing === 'user' ? false : closing);
        });
      }
    });

    queueMicrotask(() => deferred.resolve());
    // const [state, setState] = createStore<BrowserPageProps>(initialState);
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
  // * the account session the game is opened in: it is not mounted once the tab is on another account
  const session = getAccountSession();

  if(showOpenPage(cacheKey)) {
    return;
  }

  const shareMessage = async(withMyScore?: boolean) => {
    // * the game's account shares it: a switch while the message is looked up shares nothing
    const managers = bindManagersToSession(rootScope.managers);
    const mids = await managers.appMessagesManager.getMidsByMessage(message);
    if(isSessionLeaving(session)) {
      return;
    }

    hotReloadGuard.showForwardPopup({[message.peerId]: mids}, undefined, undefined, undefined, undefined, undefined, withMyScore);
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

// * the PDFs open, by cacheKey: what gives each the keyboard, pressed from it
const pdfKeyboardTakers = new Map<string, (opener: HTMLElement) => void>();

/**
 * Brings forward the PDF open for this key, if there is one — false when there is none. Pressed from the keyboard
 * (`opener`), the keyboard goes into it too.
 */
export function showOpenPdf(cacheKey: string, opener?: HTMLElement) {
  if(!showOpenPage(cacheKey)) {
    return false;
  }

  if(opener) {
    pdfKeyboardTakers.get(cacheKey)?.(opener);
  }

  return true;
}

/**
 * A PDF in a page of its own, read only — as Telegram for iOS shows one. pdf.js renders it in a
 * sandboxed frame (`@components/pdfViewer`); its code loads with the first PDF opened.
 */
export async function openPdfInAppBrowser(options: {
  // * the file, at every load of the document (`@components/pdfViewer/files`: kept a while, or read again)
  loadFile: () => Promise<Blob>,
  // * told whenever the document comes into sight or goes out of it, and when its page closes; handed what closes the
  // * page (the file gone with its message)
  onPageChange?: (state: PdfPageState, close: () => void) => void,
  // * whether the messages it was opened from are gone (while it downloaded, or the viewer's code came): nothing is
  // * opened then, nor saved
  isGone?: () => boolean,
  fileName: string,
  cacheKey: string,
  onDownload: () => void,
  // * the file in a browser tab of its own (`@components/pdfViewer/newTab`), from the page's menu: called within the press,
  // * which is what lets the browser open the tab
  openInNewTab?: () => void,
  // * the account session the file was opened in, as it was pressed: none is opened once the tab is on its way to another
  session: AccountSession,
  // * what was pressed from the keyboard to open it (with the a11y layer): the keyboard goes into the document, and back
  // * there when the document closes holding it
  opener?: HTMLElement,
  // * the file's button (with the a11y layer), however it was pressed: what the keyboard goes back to once the browser is
  // * gone with the document, when nothing else is there to take it
  returnFocusTo?: HTMLElement,
  // * when the reader pressed it (performance.now()): a browser that has shown another page since keeps it, and the
  // * document goes in behind as a tab of its own — a file that took a while does not take over what they went on to
  pressedAt?: number
}) {
  const {session} = options;
  // * asked for before the browser showed another page (the file took a while): it goes in behind, and if it is open
  // * already (another press of it came first), that is all — the reader's page stays the one shown
  // * asked for before the reader moved on (showed another page, put the browser away or closed it): behind the page
  // * shown, or nowhere once there is no browser left to go in behind
  const isSuperseded = () => options.pressedAt !== undefined && pageShownAt > options.pressedAt;
  const hasBrowser = () => !!lastContext && !lastContext[0].destroyed;
  const isBehind = () => isSuperseded() && hasBrowser();
  const isDropped = () => isSuperseded() && !hasBrowser();
  const isOpen = () => {
    if(isBehind()) {
      return !!findOpenPage(options.cacheKey);
    }

    nextShownRequestedAt = options.pressedAt; // * brought forward, it counts from its own press
    const shown = showOpenPdf(options.cacheKey, options.opener);
    nextShownRequestedAt = undefined;
    return shown;
  };
  if(isSessionLeaving(session) || options.isGone?.() || isDropped() || isOpen()) {
    return;
  }

  const viewerModule = await import('@components/pdfViewer').catch((): undefined => undefined);
  // * asked again while the code loaded: the page the first ask opened is the one
  if(isSessionLeaving(session) || options.isGone?.() || isDropped() || isOpen()) {
    return;
  }

  // * the viewer's code did not load (offline, a newer build on the server): the file is saved, as a click on it did
  if(!viewerModule) {
    options.onDownload();
    return;
  }

  const {default: createPdfViewer} = viewerModule;

  createRoot((dispose) => {
    // * the page the viewer is in, once it is in the browser (below): what tells whether it is shown follows it from then
    const [openPage, setOpenPage] = createSignal<BrowserPageProps>();
    const viewer = createPdfViewer({
      loadFile: options.loadFile,
      title: options.fileName,
      onDownload: options.onDownload,
      isShown: () => isPageShown(openPage()),
      // * where the browser is a screen of its own (a touch screen), Escape in the document is its back, as anywhere
      // * else in it; a panel beside the chat stays, as it does for an Escape in any frame
      onEscape: IS_MOVABLE_PANEL ? undefined : () => {
        const win = getAppWindow() as typeof window; // * (the PiP window's own event class, while the client is in one)
        win.dispatchEvent(new win.KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true}));
      }
    });

    const initialState: BrowserPageProps = {
      title: options.fileName,
      // * a file's name can be long: its tab takes as much as the collapsed browser's title (10.25rem), and the rest of it
      // * fades out (its button's label and the Download keep it whole)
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
          if(!viewer.isReadable()) return; // * (a menu opened before the document failed)
          showOpenPage(options.cacheKey);
          viewer.toggleSearch(true);
        }),
        separator: true
      }, {
        icon: 'newtab',
        text: 'OpenInNewTab',
        onClick: () => options.openInNewTab(),
        verify: () => !!options.openInNewTab && viewer.isReadable()
      }, viewer.downloadMenuButton],
      // * (the document failing: its zoom and its tab of its own go from the menu)
      menuKey: viewer.isReadable,
      dispose,
      content: viewer.element,
      cacheKey: options.cacheKey,
      isDocument: true
    };

    const behind = isBehind();
    if(!behind) nextShownRequestedAt = options.pressedAt;
    openPageInAppBrowser(initialState, behind);
    setOpenPage(initialState);

    // * (closing itself: not the reader's doing, nor from the header, whatever has the keyboard there)
    let closingItself = false;
    const closePage = () => {
      closingItself = true;
      return lastContext?.[1].close(initialState, true);
    };
    createEffect(on(viewer.inSight, (shown) => options.onPageChange?.(shown ? 'shown' : 'hidden', closePage)));
    onCleanup(() => options.onPageChange?.('closed', closePage));

    // * pressed from the keyboard (now, or again while it is open): the keyboard goes into the document, once the page
    // * is in, in the window the app is in, and back to what was pressed when the document closes holding it
    // * (both held weakly: a file's row the chat has let go of, its message with it, is not kept for them while the tab is
    // * open; one still in the page is there to take the keyboard)
    let opener: WeakRef<HTMLElement>;
    const returnFocusTo = options.returnFocusTo && new WeakRef(options.returnFocusTo);
    const takeKeyboard = (from: HTMLElement) => {
      opener = new WeakRef(from);
      requestAppWindowFrame(() => {
        // * not if the reader has gone elsewhere meanwhile (the file took a while), or another page is shown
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
      // * held by the document, by nothing, or by the browser's header it was closed from (its tab's Close, which goes
      // * with the tab): back to what was pressed — but a document behind the page shown, closed from its tab, leaves the
      // * keyboard in the browser, on the shown page's tab, and so does the shown one when there is nothing to go back to
      // * (opened by no key) and other pages stay (closed from its tab, by Escape on a touch screen)
      if(!Modes.a11y) return;
      const doc = viewer.element.ownerDocument;
      const focused = doc.activeElement as HTMLElement;
      // * (one closing itself: from its own tab only, which goes with it — not from what else of the header has it)
      const closedFromHeader = closingItself ?
        !!doc.querySelector(`[data-page-id="${initialState.id}"]`)?.contains(focused) :
        !!focused?.closest?.(`.${styles.BrowserHeader}`);
      const keyboardWasHere = closedFromHeader || isFocusWithinOrLost(viewer.element);
      // * (each tried in turn until one takes it: one in the page can still be hidden — the search tab it was opened
      // * from, gone behind another)
      const takesFocus = (element: HTMLElement) => {
        if(!element?.isConnected) return false;
        element.focus({preventScroll: true});
        return element.ownerDocument.activeElement === element;
      };
      const focusShownTab = () => {
        // * the tab of the page the browser shows now, by that page (a closing tab keeps its classes while it goes); a
        // * minimized browser shows none as its own: its Restore then
        const browserState = lastContext?.[0];
        const shownPageId = !browserState?.collapsed && browserState?.page?.id;
        const shownTab = shownPageId && doc.querySelector<HTMLElement>(`[data-page-id="${shownPageId}"] .${styles.BrowserHeaderTabIcon}`);
        return takesFocus(shownTab || doc.querySelector<HTMLElement>(`.${styles.BrowserHeader} [data-browser-collapse]`));
      };
      if(closedFromHeader && disposingPageShown === false) {
        focusShownTab();
      } else if(keyboardWasHere && closingItself) {
        // * (what it was opened from goes with it, its message gone, even if the chat has not taken its row out yet)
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
          searchIndex.indexObjectArray(botId, [user.first_name, user.last_name, ...getPeerActiveUsernames(user)].filter(Boolean));
        });
      });

      return botIds;
    };

    const search = (
      <Section name="MiniApps.AppsSearch" noShadow>
        <Loader
          loader={() => {
            const query = value();
            return async() => {
              const result = searchIndex.search(query);
              return [...result];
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
            let offset = '';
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

    const initialState: BrowserPageProps = {
      title: 'Open App',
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
              hotReloadGuard.internalLinkProcessor.processWebAppLink({
                _: INTERNAL_LINK_TYPE.WEB_APP,
                appname: '',
                domain: getPeerActiveUsernames(useUser(botId) as User.user)[0]
              });
              // lastContext[1].close(initialState);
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
    // queueMicrotask(() => deferred.resolve());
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
  const [rendered, setRendered] = createSignal<JSX.Element[]>(undefined, {equals: false});

  const loadMore = (first?: boolean) => {
    const _loader = loader();
    const [result, setResult] = createSignal<T>();
    _loader().then(setResult);

    createReaction(() => {
      const onReady = () => {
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
      const rendered = props.render(result(), () => {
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
  url: string,
  setAnchor: Setter<string>
};

export function openInstantViewInAppBrowser({
  webPageId: _webPageId,
  cachedPage,
  HotReloadGuardProvider,
  anchor
}: {
  webPageId?: Long,
  cachedPage?: Page | string,
  HotReloadGuardProvider: typeof SolidJSHotReloadGuardProvider,
  anchor?: string // * expect it to be '#name'
}) {
  if(!cachedPage && anchor) {
    (lastContext[0].page as BrowserPageProps<InstantViewPageExtraProps>).setAnchor(anchor);
    return;
  }

  const TEST_PART = false;
  let hadCachedPage = typeof(cachedPage) !== 'string';
  let url: string;
  if(hadCachedPage) {
    assumeType<Page>(cachedPage);
    url = cachedPage.url;
    if(TEST_PART) {
      cachedPage.blocks = cachedPage.blocks.slice(0, -5);
    }

    // * preload page first because anchor can be missing
    if(anchor && cachedPage.pFlags.part) {
      hadCachedPage = false;
      cachedPage = undefined;
    }
  } else {
    url = cachedPage as string;
    cachedPage = undefined;
    anchor = new URL(url).hash;

    // * the same article open already goes to the anchor; any other page shown (an app, a document) opens it anew
    const page = lastContext?.[0].page as BrowserPageProps<InstantViewPageExtraProps>;
    if(/* anchor &&  */page?.setAnchor && page.url) {
      const u1 = new URL(page.url);
      const u2 = new URL(url);
      u2.hash = u1.hash = '';
      // * protocol can be http or https
      if(u1.hostname === u2.hostname && u1.pathname === u2.pathname) {
        page.setAnchor(anchor);
        return;
      }
    }
  }

  assumeType<Page>(cachedPage);

  const [webPageId, setWebPageId] = createSignal<Long>(_webPageId);
  const [page, setPageStore] = createStore<Page>(undefined);
  const [pageResource] = createResource<Page>(async() => {
    const managers = bindManagersToSession(rootScope.managers);
    if(
      !TEST_PART &&
      hadCachedPage &&
      (!cachedPage.pFlags.part && cachedPage.views !== undefined)
    ) {
      return cachedPage;
    }

    if(TEST_PART) await pause(10000);
    return managers.appWebPagesManager.getWebPage(url)
    .then((webPage) => {
      setWebPageId(webPage.id);
      return (webPage as WebPage.webPage).cached_page;
    });
  }, {initialValue: cachedPage});

  const needFadeIn = !hadCachedPage;
  createRoot((dispose) => {
    createComputed(() => {
      if(pageResource()) {
        setPageStore(reconcile(pageResource()));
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
                lastContext[1].toggleCollapsed(true);
              }}
              onReady={waitForReady ? () => queueMicrotask(onReady) : undefined}
            />
          </HotReloadGuardProvider>
        </Show>
      ),

      url,
      setAnchor
    };

    if(!waitForReady) {
      onReady();
    }
  });
}
