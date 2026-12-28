import {createContext, useContext, createSignal, createMemo, onCleanup, JSX, Show, createRoot, Accessor, createEffect, createRenderEffect, untrack, on, Ref, Setter, onMount} from 'solid-js';
import {createStore} from 'solid-js/store';
import {Portal} from 'solid-js/web';
import classNames from '@helpers/string/classNames';
import deferredPromise from '@helpers/cancellablePromise';
import {IconTsx} from '@components/iconTsx';
import I18n, {FormatterArguments, i18n, LangPackKey} from '@lib/langPack';
import {AppManagers} from '@lib/managers';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import {getManagersSession, isSessionLeaving} from '@lib/accounts/getCurrentAccount';
import overlayCounter from '@helpers/overlayCounter';
import {getMiddleware, MiddlewareHelper} from '@helpers/middleware';
import findUpClassName from '@helpers/dom/findUpClassName';
import animationIntersector, {AnimationItemGroup} from '@components/animationIntersector';
import appNavigationController, {NavigationItem} from '@components/appNavigationController';
import {addFullScreenListener, cancelFullScreen, getFullScreenElement} from '@helpers/dom/fullScreen';
import ListenerSetter from '@helpers/listenerSetter';
import {hotEffect, HotOpener, renderHotOpened, getCurrentHotHost, hotHost} from '@helpers/hotModule';
import {bindActiveWindowListener, doubleNodeFrame, getOverlayRoot, nodeWindowTimeout} from '@helpers/appWindow';
import indexOfAndSplice from '@helpers/array/indexOfAndSplice';
import tooltipController from '@helpers/tooltipController';
import Button from '@components/buttonTsx';
import {putPreloader} from '@components/putPreloader';
import Scrollable, {ScrollableContextValue} from '@components/scrollable2';
import cancelEvent from '@helpers/dom/cancelEvent';
import simulateEvent from '@helpers/dom/dispatchEvent';
import isImeKeyEvent from '@helpers/dom/isImeKeyEvent';
import isSendShortcutPressed, {isSendShortcutLeft} from '@helpers/dom/isSendShortcutPressed';
import noop from '@helpers/noop';
import blurActiveElement from '@helpers/dom/blurActiveElement';
import Modes from '@config/modes';
import {IS_APPLE_MOBILE, IS_MOBILE} from '@environment/userAgent';
import createFocusTrap, {FocusTrap, refocusIfLost} from '@helpers/dom/focusTrap';
import isKeyboardControl from '@helpers/dom/isKeyboardControl';
import isTargetAnInput from '@helpers/dom/isTargetAnInput';
import placeCaretAtEnd from '@helpers/dom/placeCaretAtEnd';
import updateScrollRegionFocusable from '@helpers/dom/scrollRegion';
import createPressHold, {PressHold} from '@helpers/dom/pressHold';

export type PopupButton = {
  text?: HTMLElement | DocumentFragment | Text,
  callback?: (e: MouseEvent) => MaybePromise<boolean | void>,
  langKey?: LangPackKey,
  langArgs?: any[],
  isDanger?: boolean,
  isCancel?: boolean,
  element?: HTMLButtonElement,
  noRipple?: boolean,
  iconLeft?: Icon,
  iconRight?: Icon
};

export type PopupOptions = Partial<{
  closable: boolean,
  onBackClick: () => void | false,
  onShow: () => void,
  onClose: () => void,
  onCloseAfterTimeout: () => void,
  closeDuration: number,
  isConfirmationNeededOnClose: () => void | boolean | Promise<any>,
  confirmShortcutIsSendShortcut: boolean,
  withoutOverlay: boolean,
  btnConfirmOnEnter?: Accessor<HTMLElement | undefined>,
  /**
   * Where the focus goes on open instead of the first control (the close button). A text field
   * takes the caret at its end, after whatever is already in it - without the a11y layer too, where
   * nothing else is focused.
   */
  initialFocus?: Accessor<HTMLElement | undefined>,
  /**
   * It comes up by itself (a request that arrived, a window a link opened), so under whatever the person is pressing
   * then: its buttons but the cancelling ones take no press until it has been left alone for a moment (`pressHold`)
   */
  holdPresses: boolean,
  old: boolean
}>;

type PopupKind = 'header' | 'title' | 'body' | 'footer' | 'buttons' | 'closeButton' | 'confirmButton';

export type PopupContextValue = {
  register: (kind: PopupKind, element: JSX.Element) => JSX.Element,
  registerButton: (props: PopupButton, element: JSX.Element) => JSX.Element,
  store: {[key in PopupKind]?: JSX.Element},
  buttons: PopupButton[],
  shown: () => boolean,
  show: () => void,
  /**
   * Note: Will trigger isConfirmationNeededOnClose if was set
   */
  hide: () => void,
  destroy: () => Promise<void>,
  destroyed: boolean,
  managers: AppManagers,
  middlewareHelper: MiddlewareHelper,
  lateMiddlewareHelper: MiddlewareHelper,
  navigationItem: NavigationItem | undefined,
  scrollableRef: ScrollableContextValue | undefined,
  setScrollableRef: (ref: ScrollableContextValue) => void,
  hasFloatingHeader: boolean,
  setHasFloatingHeader: (value: boolean) => void,
  hasFlowFooter: boolean,
  setHasFlowFooter: (value: boolean) => void,
  hasFlowButtons: boolean,
  setHasFlowButtons: (value: boolean) => void,
  withoutOverlay: boolean,
  night: boolean,
  confirmShortcutIsSendShortcut: boolean,
  btnConfirmOnEnter: HTMLElement | undefined,
  setBtnConfirmOnEnter: Setter<HTMLElement | undefined>,
  isConfirmationNeededOnClose: PopupOptions['isConfirmationNeededOnClose'],
  closable: boolean,
  element: HTMLElement | undefined,
  container: HTMLElement | undefined,
  kind: symbol | undefined,
  keepOnAccountSwitch: boolean,
  pressHold?: PressHold,
  old?: boolean
};

type PopupControllerContextValue = {
  dispose: () => void
};

export const PopupContext = createContext<PopupContextValue>();
export const usePopupContext = (): PopupContextValue => {
  const context = useContext(PopupContext);
  if(!context) {
    throw new Error('PopupContext is not provided');
  }

  return context;
};
const PopupControllerContext = createContext<PopupControllerContextValue>();
export const usePopupController = (): PopupControllerContextValue => {
  const context = useContext(PopupControllerContext);
  if(!context) {
    throw new Error('PopupControllerContext is not provided');
  }

  return context;
};

const DEFAULT_APPEND_TO = document.body;
// A fullscreen element wins, unless it is the popup's own part; otherwise each popup uses the realm
// it captured at creation (see the Portal mount below). Only the fullscreen state is reactive here.
const [fullScreenElement, setFullScreenElement] = createSignal<HTMLElement | null>(null);

const onFullScreenChange = () => {
  const focused = Modes.a11y ? document.activeElement as HTMLElement : undefined;
  const inPopup = focused && PopupElement.POPUPS.some((popup) => popup.element?.contains(focused));
  setFullScreenElement((getFullScreenElement() as HTMLElement) || null);
  if(inPopup) refocusIfLost(focused);

  leaveFullScreenUnderPopups();
};

const isRendered = (element: Element) => element.isConnected &&
  (element.checkVisibility?.() ?? element.getClientRects().length > 0);

const canHoldPopups = (element: Element) => !/^(IFRAME|VIDEO|OBJECT|EMBED)$/.test(element.tagName) && isRendered(element);

export const fullScreenPopupHolder = () => {
  const element = fullScreenElement();
  return element && canHoldPopups(element) ? element : null;
};

function leaveFullScreenUnderPopups() {
  const element = getFullScreenElement();
  if(element && !canHoldPopups(element) && PopupElement.POPUPS.some((popup) => popup.shown() && !popup.element?.contains(element))) {
    cancelFullScreen();
  }
}

const isCoveredByFullScreen = (popup: HTMLElement) => {
  const element = getFullScreenElement();
  return !!element && element.ownerDocument === popup.ownerDocument && !element.contains(popup) && !popup.contains(element);
};

hotEffect(import.meta.hot, () => {
  const listenerSetter = new ListenerSetter();
  addFullScreenListener(DEFAULT_APPEND_TO, onFullScreenChange, listenerSetter);
  return () => listenerSetter.removeAll();
});

export const useSnitchedPopupContext = () => {
  let context: PopupContextValue | undefined;

  return {
    SnitchPopupContext: () => {
      context = useContext(PopupContext);
      return <></>;
    },
    popupContext: () => context
  }
};

let popupTitleIdSeed = 0;

const PopupElement = (props: {
  class?: string,
  containerClass?: string,
  containerProps?: JSX.HTMLAttributes<HTMLDivElement>,
  managers?: AppManagers,
  children: JSX.Element,
  show?: boolean,
  kind?: symbol,
  animationGroup?: AnimationItemGroup, // the popup's OWN content group - excluded from the on-show pause sweep
  keepOnAccountSwitch?: boolean
} & PopupOptions) => {
  const [shown, setShown] = createSignal(false);
  const [store, setStore] = createStore<PopupContextValue['store']>({});
  const [buttons, setButtons] = createStore<PopupButton[]>([]);
  const [navigationItem, setNavigationItem] = createSignal<NavigationItem | undefined>();
  // The header renders before the scrollable registers. Keep its reference reactive so the header starts tracking scroll state when it arrives.
  const [scrollableRef, setScrollableRef] = createSignal<ScrollableContextValue | undefined>();
  const [hasFloatingHeader, setHasFloatingHeader] = createSignal(false);
  const [hasFlowFooter, setHasFlowFooter] = createSignal(false);
  const [hasFlowButtons, setHasFlowButtons] = createSignal(false);
  const controllerContext = useContext(PopupControllerContext);

  const managers = bindManagersToSession(props.managers || PopupElement.MANAGERS);
  const session = getManagersSession(managers);
  // Capture the active overlay root once. A popup opened while the client is popped out must stay in
  // the Document PiP window for its whole life; reading the live root in the Portal mount would yank
  // it to the tab the instant the app moves back.
  const capturedRoot = getOverlayRoot();
  const middlewareHelper = getMiddleware();
  const lateMiddlewareHelper = getMiddleware();
  const withoutOverlay = props.withoutOverlay || false;
  const night = overlayCounter.isDarkOverlayActive;
  const confirmShortcutIsSendShortcut = props.confirmShortcutIsSendShortcut || false;
  const isConfirmationNeededOnClose = props.isConfirmationNeededOnClose;
  const pressHold = props.holdPresses ? createPressHold() : undefined;

  let focusTrap: FocusTrap;
  let previouslyFocusedEl: HTMLElement;
  let overlaid = false;

  const register = (kind: PopupKind, element: JSX.Element) => {
    setStore(kind, element);
    onCleanup(() => setStore(kind, undefined));
    return element;
  };

  const registerButton = (props: PopupButton, element: JSX.Element) => {
    setButtons([...buttons, props]);
    onCleanup(() => setButtons(buttons.filter((b) => b !== props)));
    return element;
  };

  const show = () => {
    if(shown() || destroyed()) return;
    if(!props.keepOnAccountSwitch && isSessionLeaving(session)) {
      destroy();
      return;
    }

    const realmDocument = (popupElement() || capturedRoot).ownerDocument || document;
    previouslyFocusedEl = realmDocument.activeElement as HTMLElement;
    tooltipController.closeForPopup();
    setShown(true);
    leaveFullScreenUnderPopups();
    pressHold?.start();
    props.onShow?.();
    const navItem: NavigationItem = {
      type: 'popup',
      noBlurOnPop: Modes.a11y,
      onPop: () => {
        if(isConfirmationNeededOnClose) {
          const result = isConfirmationNeededOnClose();
          if(result) {
            Promise.resolve(result).then(() => {
              destroy();
            }, noop); // * a confirmation declined rejects: the popup stays
            return false;
          }
        }
        destroy();
      }
    };
    setNavigationItem(navItem);
    appNavigationController.pushItem(navItem);

    if(!Modes.a11y) blurActiveElement(realmDocument);
    else if(!withoutOverlay) previouslyFocusedEl?.blur?.();

    if(!withoutOverlay) {
      overlaid = true;
      overlayCounter.isOverlayActive = true;
      // except the popup's own content: with the offscreen worker frame cache its
      // stickers can load and start playing BEFORE this sweep runs - pausing them
      // here would freeze them forever (nothing re-plays until popup close). Its own
      // group, and whatever stands in it: a screen hosted in a popup (a profile) has
      // its media in the general group, an avatar video among them
      animationIntersector.checkAnimations2(true, props.animationGroup, popupElement());
    }

    // Add keyboard event listener, in a turn of the timers of the window the popup is in: a hidden tab under a Document
    // PiP window holds its own back
    nodeWindowTimeout(() => popupElement() || capturedRoot, () => {
      const element = popupElement();
      if(!element || !element.classList.contains('active')) return;

      const container = element.querySelector<HTMLElement>('.popup-container');
      if(container) {
        const titleEl = container.querySelector<HTMLElement>('.popup-title, [data-popup-title], h1, h2');
        if(titleEl && !container.hasAttribute('aria-label') && !container.hasAttribute('aria-labelledby')) {
          if(!titleEl.id) titleEl.id = 'popup-title-tsx-' + (++popupTitleIdSeed);
          container.setAttribute('aria-labelledby', titleEl.id);
        }

        const initialFocus = props.initialFocus?.();
        if(!withoutOverlay && Modes.a11y) {
          focusTrap = createFocusTrap(
            container,
            () => PopupElement.POPUPS[PopupElement.POPUPS.length - 1] === value
          );
          focusTrap.activate(previouslyFocusedEl, initialFocus);
        }

        if(initialFocus && isTargetAnInput(initialFocus)) placeCaretAtEnd(initialFocus);
      }

      // * told as the focus comes: by the next key Chromium takes a button pressed with a mouse for :focus-visible too
      let reachedByKey: EventTarget | undefined;
      element.addEventListener('focusin', ({target}) => {
        reachedByKey = (target as HTMLElement).matches(':focus-visible') ? target! : undefined;
      });

      const handleKeydown = (e: KeyboardEvent) => {
        const btnConfirm = value.btnConfirmOnEnter;
        if(destroyed() || (e.defaultPrevented && !isSendShortcutLeft(e)) || isImeKeyEvent(e) || e.repeat || !btnConfirm ||
           (btnConfirm as HTMLButtonElement).disabled ||
           PopupElement.POPUPS[PopupElement.POPUPS.length - 1] !== value ||
           !(confirmShortcutIsSendShortcut ? isSendShortcutPressed(e) : e.key === 'Enter')) {
          return;
        }

        const target = e.target as HTMLElement;
        // Native buttons and composite controls own Enter themselves. The popup
        // shortcut is for submitting from an input, never for overriding Cancel,
        // a link, a combobox selection or a menu action.
        if(Modes.a11y && (isKeyboardControl(target) || target.closest('[role="combobox"][aria-expanded="true"]') ||
          !confirmShortcutIsSendShortcut && (target.tagName === 'TEXTAREA' || target.isContentEditable))) {
          return;
        }

        // * a button of the popup reached by Tab (Cancel, Close, a tip at the checkout) answers Enter itself, without the
        // * layer too. Not one pressed with a mouse, which keeps the focus: Enter after a chosen tip pays
        if(target === reachedByKey && target !== btnConfirm && target.matches('button, a[href]')) {
          return;
        }

        // * the on-screen keyboard of a phone or an iPad is often put away with Enter (a search, "Done")
        if((IS_MOBILE || IS_APPLE_MOBILE) && !confirmShortcutIsSendShortcut && isTargetAnInput(target)) {
          return;
        }

        // * only a popup on screen is answered: not one where nothing of it is drawn, nor one covered by what is
        // * in full screen (leaving it takes the browser a moment). Asked of the key that confirms alone: it lays the
        // * page out, and a key typed into the popup's field would pay for it
        const popupEl = popupElement();
        if(!popupEl || !isRendered(popupEl) || isCoveredByFullScreen(popupEl)) {
          return;
        }

        // * not simulateClickEvent: on a touch screen that is a mousedown, and a popup's buttons listen to `click`
        simulateEvent(btnConfirm, 'click');
        cancelEvent(e);
      };

      middlewareHelper.get().onClean(bindActiveWindowListener((win) => win.document.body, 'keydown', handleKeydown));
    });
  };

  const hide = () => {
    if(destroyed()) return;

    const navItem = navigationItem();
    if(!navItem) {
      destroy();
      return;
    }

    appNavigationController.backByItem(navItem);
  };

  const releaseScreen = () => {
    if(overlaid) {
      overlayCounter.isOverlayActive = false;
    }

    const navItem = navigationItem();
    if(navItem) {
      appNavigationController.removeItem(navItem);
      setNavigationItem(undefined);
    }
  };

  const disposed = deferredPromise<void>();
  const destroy = () => {
    if(destroyed()) return disposed;

    focusTrap?.deactivate();
    props.onClose?.()

    setHiding(true);
    setDestroyed(true);
    setShown(false);

    setTimeout(() => {
      setHiding(false);
      middlewareHelper.destroy();
      controllerContext?.dispose();
      tooltipController.closeForPopup();
      releaseScreen();

      indexOfAndSplice(PopupElement.POPUPS, value);

      onFullScreenChange();

      lateMiddlewareHelper.destroy();

      if(overlaid) {
        animationIntersector.checkAnimations2(false);
      }

      props.onCloseAfterTimeout?.();
      disposed.resolve();
    }, props.closeDuration ?? 250);

    return disposed;
  };

  const [destroyed, setDestroyed] = createSignal(false);
  const [hiding, setHiding] = createSignal(false);
  const [popupElement, setPopupElement] = createSignal<HTMLElement>();
  // Whatever goes full screen takes the popups along, so they stay over it — unless it is a part of
  // this very popup (the video chat's panel): moving the popup into its own child cannot be done,
  // and the Portal tearing it down to try took the panel out of full screen. A memo, so that the
  // Portal moves only when the place changes: rebuilt in place, it did the same.
  const portalMount = createMemo(() => {
    const element = fullScreenPopupHolder();
    return element && !popupElement()?.contains(element) ? element : capturedRoot;
  });
  const [containerElement, setContainerElement] = createSignal<HTMLElement>();
  const [btnConfirmOnEnter, setBtnConfirmOnEnter] = createSignal<HTMLElement>();

  if(props.btnConfirmOnEnter) {
    createEffect(() => {
      setBtnConfirmOnEnter(props.btnConfirmOnEnter?.());
    });
  }

  const value: PopupContextValue = {
    register,
    registerButton,
    store,
    buttons,
    shown,
    show,
    hide,
    destroy,
    get destroyed() { return destroyed(); },
    managers,
    middlewareHelper,
    lateMiddlewareHelper,
    get navigationItem() { return navigationItem(); },
    get scrollableRef() { return scrollableRef(); },
    setScrollableRef,
    get hasFloatingHeader() { return hasFloatingHeader(); },
    get hasFlowFooter() { return hasFlowFooter(); },
    setHasFlowFooter,
    get hasFlowButtons() { return hasFlowButtons(); },
    setHasFlowButtons,
    setHasFloatingHeader,
    withoutOverlay,
    night,
    confirmShortcutIsSendShortcut,
    get btnConfirmOnEnter() { return btnConfirmOnEnter(); },
    setBtnConfirmOnEnter: props.btnConfirmOnEnter ? noop as typeof setBtnConfirmOnEnter : setBtnConfirmOnEnter,
    isConfirmationNeededOnClose,
    closable: props.closable || false,
    get element() { return popupElement(); },
    get container() { return containerElement(); },
    kind: props.kind,
    keepOnAccountSwitch: !!props.keepOnAccountSwitch,
    pressHold,
    old: props.old
  };

  PopupElement.POPUPS.push(value);
  onCleanup(() => {
    indexOfAndSplice(PopupElement.POPUPS, value);
  });

  // disposed of while it is open only by a hot update, which then opens it again
  if(import.meta.hot) onCleanup(() => {
    if(destroyed()) return;
    // whoever waits for something to go on with it finds it closed
    setDestroyed(true);
    focusTrap?.deactivate();
    middlewareHelper.destroy();
    lateMiddlewareHelper.destroy();
    releaseScreen();
  });

  // what comes into it later, by code of its own, is told by where it stands
  const hotHostOfPopup = import.meta.hot && getCurrentHotHost();
  if(hotHostOfPopup) createRenderEffect(() => popupElement() && hotHost(import.meta.hot, popupElement()!, hotHostOfPopup));

  const popupFrames = () => doubleNodeFrame(() => popupElement() || capturedRoot);

  if(props.show !== undefined) {
    let asked = false;
    createEffect(on(() => props.show, (_show) => {
      if(_show) {
        asked = true;
      } else if(!asked) {
        return;
      }

      popupFrames().then(() => {
        if(props.show) show();
        else if(shown()) hide();
        else destroy();
      });
    }));
  } else {
    // Same two frames as the reactive branch above: the open transition only runs if the browser
    // paints the popup in its hidden state BEFORE `active` lands. A `setTimeout(0)` doesn't
    // guarantee that frame — a popup whose content renders fast enough gets `active` within the
    // same frame as its insertion and simply pops into place.
    popupFrames().then(show);
  }

  // The popup is laid out while it is still hidden, so anything that settles once it is on
  // screen leaves the scroll's idea of where its ends are a couple of pixels stale — and the
  // footer's line against the content with it.
  createEffect(() => {
    const scrollable = scrollableRef();
    if(!shown() || !scrollable) {
      return;
    }

    popupFrames().then(() => !destroyed() && scrollable.onSizeChange());
  });

  let mouseDownTarget: Element | undefined;

  const {ref: containerRef, ...containerPropsWithoutRef} = props.containerProps || {};

  return (
    <PopupContext.Provider value={value}>
      <Portal mount={portalMount()}>
        <div
          ref={setPopupElement}
          class={classNames(
            'popup',
            props.class,
            night && 'night',
            withoutOverlay && 'no-overlay',
            shown() && 'active',
            hiding() && 'hiding',
            props.old && 'old'
          )}
          onMouseDown={(e) => {
            mouseDownTarget = e.target;
          }}
          onClick={((e) => {
            if(
              findUpClassName(e.target, 'popup-container') ||
              !(e.target as HTMLElement).isConnected
            ) {
              return;
            }

            if(props.closable === false) {
              return;
            }

            if(mouseDownTarget && mouseDownTarget !== e.target) return;
            mouseDownTarget = undefined;

            hide();
          })}
        >
          <div
            {...containerPropsWithoutRef}
            ref={(element) => {
              setContainerElement(element);
              (containerRef as (element: HTMLDivElement) => void)?.(element);
            }}
            role="dialog"
            aria-modal={withoutOverlay ? undefined : 'true'}
            tabindex={Modes.a11y ? -1 : undefined}
            class={classNames(
              'popup-container z-depth-1',
              props.containerClass,
              props.containerProps?.class
            )}
          >
            {props.children}
          </div>
        </div>
      </Portal>
    </PopupContext.Provider>
  );
};

const previousPopupElement: {POPUPS: PopupContextValue[], MANAGERS: any} = import.meta.hot?.data?.PopupElement;
PopupElement.POPUPS = previousPopupElement?.POPUPS ?? [] as PopupContextValue[];
PopupElement.MANAGERS = previousPopupElement?.MANAGERS as any;
if(import.meta.hot?.data) import.meta.hot.data.PopupElement = PopupElement;

PopupElement.Header = (props: {
  class?: string,
  children?: JSX.Element,
  floating?: boolean,
  ref?: (element: HTMLDivElement) => void
}) => {
  const context = usePopupContext();

  createRenderEffect(() => context.setHasFloatingHeader(!!props.floating));
  onCleanup(() => context.setHasFloatingHeader(false));

  const isScrolledToStart = () => context.scrollableRef?.isScrolledToStart ?? true;

  return context.register('header', (
    <div ref={props.ref} class={classNames(
      'popup-header',
      props.class,
      props.floating && 'is-floating',
      props.floating && isScrolledToStart() && 'scrolled-start'
    )}>
      <Show when={props.floating}>
        <div class="popup-header-background" />
      </Show>
      {props.children}
    </div>
  ));
};

PopupElement.Title = (props: {
  children?: JSX.Element,
  title?: boolean | LangPackKey | DocumentFragment | HTMLElement,
  class?: string
}) => {
  const context = usePopupContext();
  const titleContent = () => {
    if(props.title) {
      if(typeof(props.title) === 'string') {
        return i18n(props.title);
      } else if(typeof(props.title) !== 'boolean') {
        return props.title;
      }
    }
    return props.children;
  };

  return context.register('title', (
    <Show when={titleContent()}>
      <div class={classNames('popup-title', props.class)} dir="auto">
        {titleContent()}
      </div>
    </Show>
  ));
};

PopupElement.CloseButton = (props: {
  canGoBack?: boolean,
  onBackClick?: () => void | false
  class?: string
}) => {
  const context = usePopupContext();

  const handleClick = () => {
    if(props.canGoBack && props.onBackClick) {
      props.onBackClick()
    } else {
      context.hide();
    }
  };

  return context.register('closeButton', (
    <button
      class={classNames('btn-icon popup-close', props.class)}
      onClick={handleClick}
      aria-label={I18n.format(props.canGoBack && props.onBackClick ? 'AccDescr.Back' : 'Close', true)}
    >
      <Show when={props.onBackClick} fallback={<IconTsx icon="close" />}>
        <div class={classNames('animated-close-icon', props.canGoBack && 'state-back')} />
      </Show>
    </button>
  ));
};

PopupElement.Body = (props: {
  children?: JSX.Element,
  class?: string,
  ref?: (element: HTMLDivElement) => void
}) => {
  return usePopupContext().register('body', (
    <div ref={props.ref} class={classNames('popup-body', props.class)}>
      {props.children}
    </div>
  ));
};

/**
 * The popup's scrolling area. Where a flow footer follows it, the scroll's clip box reaches a
 * few pixels into the footer's padding, so a card that ends at the very bottom can still paint
 * its shadow there — see `$popup-scroll-bleed`.
 */
PopupElement.Scrollable = (props: Parameters<typeof Scrollable>[0]) => {
  const context = usePopupContext();

  // The borders belong to the junctions the scroll has to draw itself. Above: a header that
  // stays in place — a floating one fades in its own background instead. Below: a row of
  // buttons, since a footer shades itself while content runs behind its edge, and a border
  // there would land inside its padding.
  const borders = (): Parameters<typeof Scrollable>[0]['withBorders'] => {
    const top = !!context.store.header && !context.hasFloatingHeader;
    const bottom = context.hasFlowButtons;
    return top && bottom ? 'both' : top ? 'top' : bottom ? 'bottom' : undefined;
  };

  // Whether this scroll belongs in the tab order depends on what it ends up
  // holding: a panel of rows already scrolls as Tab walks them, and a stop on
  // the wrapper only draws an outline round the whole popup. A scroll of plain
  // text has to be reachable, and is named when it is. Decided once the content
  // is there, and again whenever it changes.
  let scrollElement: HTMLElement;
  const decideFocusability = () => {
    if(props.tabIndex !== undefined) return;
    updateScrollRegionFocusable(
      scrollElement,
      context.store.title instanceof HTMLElement ? context.store.title.textContent || undefined : undefined
    );
  };

  onMount(() => {
    if(!scrollElement || !Modes.a11y) return;
    decideFocusability();
    const observer = new MutationObserver(decideFocusability);
    observer.observe(scrollElement, {childList: true, subtree: true});
    onCleanup(() => observer.disconnect());
  });

  return (
    <Scrollable
      {...props}
      tabIndex={props.tabIndex}
      // after the spread: a caller passing its own contextRef must not unregister the popup's
      contextRef={(ref) => {
        context.setScrollableRef(ref);
        props.contextRef?.(ref);
      }}
      ref={(element: HTMLElement) => {
        scrollElement = element;
        (props.ref as ((el: HTMLElement) => void) | undefined)?.(element);
      }}
      trackEnds={props.trackEnds || context.hasFloatingHeader || context.hasFlowFooter}
      withBorders={props.withBorders ?? borders()}
      class={classNames('popup-scrollable', props.class)}
    >
      {props.children}
    </Scrollable>
  );
};

PopupElement.Footer = (props: {
  children: JSX.Element,
  class?: string,
  floating?: boolean,
  sticky?: boolean
}) => {
  const context = usePopupContext();

  const inFlow = () => !props.floating && !props.sticky;
  createRenderEffect(() => context.setHasFlowFooter(inFlow()));
  onCleanup(() => context.setHasFlowFooter(false));

  const isScrolledToEnd = () => context.scrollableRef?.isScrolledToEnd ?? true;

  return context.register('footer', (
    <div
      class={classNames(
        'popup-footer popup-footer-abitlarger',
        (props.floating || props.sticky) && 'popup-footer-floating',
        props.sticky && 'popup-footer-sticky',
        inFlow() && 'popup-footer-shaded',
        isScrolledToEnd() && 'scrolled-end',
        props.class
      )}
    >
      {props.children}
    </div>
  ));
};

/**
 * Spacer for a floating footer: it stands at the end of the scroll so the last of the content
 * clears the footer painted over it. It is one button tall (`--popup-footer-height`) — a footer
 * with more in it than that is taller, and the popup has to reserve the difference itself.
 */
PopupElement.FooterPlaceholder = () => {
  return (
    <div class="popup-footer-placeholder" />
  );
};

PopupElement.FooterButton = (
  props: Omit<Parameters<typeof PopupElement.Button>[0], 'danger'> & {
    color?: 'primary' | 'secondary' | 'danger'
  }
) => {
  return (
    <PopupElement.Button
      {...props}
      noDefaultClass
      class={classNames(
        'popup-footer-button',
        'btn-primary',
        props.color === 'danger' && 'btn-primary-transparent danger',
        props.color === 'secondary' && 'btn-transparent primary text-bold',
        (!props.color || props.color === 'primary') && 'btn-color-primary',
        props.class
      )}
    />
  );
};

PopupElement.Button = (props: {
  children?: JSX.Element,
  callback?: (e: MouseEvent) => MaybePromise<boolean | void>,
  langKey?: LangPackKey,
  langArgs?: FormatterArguments,
  danger?: boolean,
  /** it only says no: a popup that holds presses (`holdPresses`) never holds it */
  cancel?: boolean,
  noRipple?: boolean,
  iconLeft?: Icon,
  iconRight?: Icon,
  class?: string,
  noDefaultClass?: boolean,
  disabled?: boolean,
  ref?: Ref<HTMLButtonElement>,
  confirm?: boolean,
  preloader?: boolean,
  pending?: boolean,
  pendingLangKey?: LangPackKey
}) => {
  const context = usePopupContext();

  const [disabled, setDisabled] = createSignal(false);
  const [pending, setPending] = createSignal(false);
  const showsPending = () => !!props.pending || (!!props.preloader && pending());

  const handleClick = async(e: MouseEvent) => {
    if(context.destroyed || (!props.cancel && context.pressHold?.take() === false)) return;
    let result = props.callback?.(e);
    if(result !== undefined && result instanceof Promise) {
      setDisabled(true);
      setPending(true);
      try {
        result = await result;
      } catch(err) {
        console.log('popup button error', err);
        result = false;
      }

      if(result === false) {
        setDisabled(false);
        setPending(false);
      }
    }

    if(result === false) {
      return;
    }

    context.hide();
  };

  onMount(() => {
    createEffect(() => {
      if(props.confirm) {
        context.setBtnConfirmOnEnter(ref);

        onCleanup(() => {
          context.setBtnConfirmOnEnter();
        });
      }
    });

    createEffect(() => {
      if(!showsPending()) {
        return;
      }

      const preloader = putPreloader(ref);
      ref.setAttribute('aria-busy', 'true');
      onCleanup(() => {
        preloader.remove();
        ref.removeAttribute('aria-busy');
      });
    });
  });

  const pendingLangKey = () => pending() ? props.pendingLangKey : undefined;

  let ref: HTMLButtonElement;
  return context.registerButton(props, (
    <Button
      class={classNames(
        !props.noDefaultClass && 'popup-button btn',
        props.noDefaultClass ? undefined : (props.danger ? 'danger' : 'primary'),
        showsPending() && 'is-pending',
        props.class
      )}
      noRipple={props.noRipple}
      onClick={handleClick}
      disabled={props.disabled || disabled()}
      icon={props.iconLeft}
      iconAfter={props.iconRight}
      iconClass={classNames('popup-button-icon', 'inline-icon', props.iconLeft ? 'left' : 'right')}
      text={pendingLangKey() ?? props.langKey}
      textArgs={pendingLangKey() ? undefined : props.langArgs}
      ref={(_ref) => {
        ref = _ref as HTMLButtonElement;
        (props.ref as any)?.(ref);
      }}
    >{props.children}</Button>
  ));
};

PopupElement.Buttons = (props: {
  class?: string
  children?: JSX.Element
}) => {
  const context = usePopupContext();

  createRenderEffect(() => context.setHasFlowButtons(true));
  onCleanup(() => context.setHasFlowButtons(false));

  return context.register('buttons', (
    <div class={classNames('popup-buttons', props.class)}>
      {props.children}
    </div>
  ));
};

/**
 * Whether a modal popup is open over `element`: the top one has an overlay and
 * does not hold it. The composer can still get the focus under one — given back
 * after the key that sent the message — and the keys meant for the popup must
 * not act on it. A popup on its way out, whose fade outlasts it, holds nothing.
 */
export function isUnderModalPopup(element: Element) {
  let top: PopupContextValue | undefined;
  for(let index = PopupElement.POPUPS.length - 1; index >= 0 && !top; --index) {
    if(!PopupElement.POPUPS[index].destroyed) top = PopupElement.POPUPS[index];
  }
  return !!top && !top.withoutOverlay && !top.element?.contains(element);
}

export function destroyPopups() {
  for(const popup of [...(PopupElement.POPUPS || [])]) {
    popup.destroy?.();
  }
}

PopupElement.getPopups = (popupKind: symbol) => {
  return PopupElement.POPUPS.filter((element) => {
    return element.kind === popupKind;
  });
};

export const addCancelButton = (buttons: PopupButton[]) => {
  const button = buttons.find((b) => b.isCancel);
  if(!button) {
    buttons.push({
      langKey: 'Cancel',
      isCancel: true
    });
  }

  return buttons;
};

/** @param opener passed by the dev server alone */
export function createPopup(callback: () => JSX.Element, opener?: HotOpener) {
  createRoot((dispose) => {
    const render = () => (
      <PopupControllerContext.Provider value={{dispose}}>
        {untrack(callback)}
      </PopupControllerContext.Provider>
    );
    if(import.meta.hot && opener) onCleanup(renderHotOpened(opener, dispose, render));
    else render();
  });
}

export default PopupElement;
