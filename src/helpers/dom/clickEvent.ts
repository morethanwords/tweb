import type ListenerSetter from '@helpers/listenerSetter';
import IS_TOUCH_SUPPORTED from '@environment/touchSupport';
import simulateEvent from '@helpers/dom/dispatchEvent';
import {bindActiveWindowListener, getAppWindow, onAppWindowChange} from '@helpers/appWindow';
import buttonKeyDown from '@helpers/solid/buttonKeyDown';
import {hotEffect} from '@helpers/hotModule';
import Modes from '@config/modes';

// * weakly: a strong reference kept the last pressed element - and the whole detached tree it was
// * removed with, a closed chat's bubbles - alive until the next press anywhere
let lastMouseDownElement: WeakRef<HTMLElement> | undefined;
const onGlobalMouseDown = (e: MouseEvent) => {
  const target = e.target as HTMLElement;
  lastMouseDownElement = target ? new WeakRef(target) : undefined;
  if(target?.closest('[cancel-mouse-down]')) {
    e.preventDefault();
  }
};

// The click tracker must listen on the document the app currently lives in, else in a Document PiP window mousedowns never update `lastMouseDownElement` and every trusted click there is swallowed.
let mouseDownDocument: Document;
const bindMouseDownTracker = (win: Window) => {
  mouseDownDocument?.removeEventListener('mousedown', onGlobalMouseDown);
  mouseDownDocument = win.document;
  mouseDownDocument.addEventListener('mousedown', onGlobalMouseDown);
};
hotEffect(import.meta.hot, () => {
  bindMouseDownTracker(getAppWindow());
  const stop = onAppWindowChange((win) => bindMouseDownTracker(win));
  return () => {
    stop();
    mouseDownDocument.removeEventListener('mousedown', onGlobalMouseDown);
  };
});

// * told by the press, not by the device: a laptop with a touch screen has a mouse too, and a finger's tap makes mouse
// * events of its own after the touch ones
let isPressedByMouse = false;
hotEffect(import.meta.hot, () => bindActiveWindowListener((win) => win.document, 'pointerdown', (e) => {
  isPressedByMouse = e.pointerType === 'mouse';
}, {capture: true, passive: true}));

/** The last press was made with a finger, not with a mouse (a trackpad is one) */
export function isTouchPress() {
  return IS_TOUCH_SUPPORTED && !isPressedByMouse;
}

// Keyboard and assistive-technology activation fire a trusted click with detail 0 and no preceding mousedown.
export function isKeyboardClick(e: Event) {
  return e.type === 'click' && (e as MouseEvent).detail === 0;
}

export function hasMouseMovedSinceDown(e: Event) {
  if(Modes.a11y && isKeyboardClick(e)) {
    return false;
  }

  // * (the middle button's press ends in auxclick)
  if(e.isTrusted && (e.type === 'click' || e.type === 'auxclick') && e.target !== lastMouseDownElement?.deref()) {
    return true;
  }
}

export const CLICK_EVENT_NAME: 'mousedown' | 'click' = (IS_TOUCH_SUPPORTED ? 'mousedown' : 'click') as any;

/** A mouse's press on a touch device, taken for a click by `attachClickEvent`: what it is on is acted upon before any drag */
export function isMousePressTakenAsClick(e: {type?: string}) {
  return IS_TOUCH_SUPPORTED && e.type === 'mousedown';
}

export type AttachClickOptions = AddEventListenerOptions & Partial<{
  listenerSetter: ListenerSetter,
  cancelMouseDown?: boolean,
  touchMouseDown: boolean,
  ignoreMove: boolean,
  // * pressed on its click on a touch device too: text that can be selected or a row that can be dragged, which a press
  // * on mousedown would take as a selection or a drag by mouse starts on it
  pressOnClick: boolean
}>;
export function attachClickEvent(elem: HTMLElement | Window, callback: (e: MouseEvent) => void, options: AttachClickOptions = {}) {
  const add = options.listenerSetter ? options.listenerSetter.add(elem) : elem.addEventListener.bind(elem);
  const remove = options.listenerSetter ? options.listenerSetter.removeManual.bind(options.listenerSetter, elem) : elem.removeEventListener.bind(elem);
  const listenerOptions = options.once ? {...options, once: false} : options;

  options.touchMouseDown = true;
  const eventName = options.pressOnClick ? 'click' : CLICK_EVENT_NAME;

  if(options.cancelMouseDown) {
    (elem as HTMLElement).setAttribute('cancel-mouse-down', '');
  }

  const element = elem as HTMLElement;
  const isHtmlElement = typeof(element.getAttribute) === 'function' && typeof(element.click) === 'function';
  const isNativeInteractive = isHtmlElement &&
    element.matches('button, input, select, textarea, a[href]');
  let detached = false;

  const detach = () => {
    if(detached) return;
    detached = true;
    remove(eventName, onPrimaryActivate, listenerOptions);
    if(onKeyboardClick) remove('click', onKeyboardClick, listenerOptions);
    if(onKeyDown) remove('keydown', onKeyDown, listenerOptions);
  };

  const invokeCallback = (e: MouseEvent) => {
    try {
      callback(e);
    } finally {
      if(options.once) detach();
    }
  };

  const onPrimaryActivate = (e: MouseEvent) => {
    // * a touch device presses on mousedown, which every mouse button sends: only the primary one's is a press, as only
    // * it makes a `click` (one the app makes itself names no button)
    if(e.type === 'mousedown' && e.button) {
      return;
    }

    if(eventName === 'click' && !options.ignoreMove && hasMouseMovedSinceDown(e)) {
      if(options.once) detach();
      return;
    }

    invokeCallback(e);
  };

  // Touch-capable devices listen to mousedown for pointer activation, but a
  // hardware keyboard and assistive technologies activate native controls with
  // a synthetic click (detail === 0). Handle that click without duplicating the
  // pointer click that follows an already-handled mousedown.
  const onKeyboardClick = Modes.a11y && eventName !== 'click' && isHtmlElement ? (e: MouseEvent) => {
    if(e.detail === 0) invokeCallback(e);
  } : undefined;

  // Non-native role=button elements do not receive the browser's implicit
  // keyboard click. Generate one so both Solid onClick and this helper use the
  // same semantic activation path on desktop, touch and hybrid devices.
  const onKeyDown = Modes.a11y && isHtmlElement && !isNativeInteractive ? (e: KeyboardEvent) => {
    if(element.getAttribute('role') === 'button') buttonKeyDown(e);
  } : undefined;

  add(eventName, onPrimaryActivate, listenerOptions);
  if(onKeyboardClick) add('click', onKeyboardClick, listenerOptions);
  if(onKeyDown) add('keydown', onKeyDown, listenerOptions);

  return detach;
}

export function simulateClickEvent(elem: HTMLElement) {
  simulateEvent(elem, CLICK_EVENT_NAME);
}
