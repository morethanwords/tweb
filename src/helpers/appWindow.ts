/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import {appFrame, doubleRaf, nodeFrame, nodeWindow, setFramesWindow, windowFrame} from '@helpers/schedulers';

/**
 * The window whose viewport the app's layout should track. Normally the tab's own `window`; while the
 * client is popped out into a Document Picture-in-Picture window the whole app DOM lives in THAT
 * window, so every viewport-driven measurement (column widths, `--vh`, mediaSizes breakpoints) must
 * read its size instead — otherwise the moved app keeps sizing itself to the now-background tab.
 *
 * Single source of truth: `windowSize`, `mediaSizes`, `updateColumnWidths` and the `--vh` setter all
 * read `getAppWindow()` and re-subscribe via `onAppWindowChange`. When it equals `window` (no PiP)
 * everything behaves exactly as before — flipping it is the only thing PiP does to the metrics layer.
 */

let activeWindow: Window = typeof window !== 'undefined' ? window : undefined;

const listeners = new Set<(win: Window, prev: Window) => void>();
const beforeListeners = new Set<(next: Window, prev: Window) => void>();

export function getAppWindow(): Window {
  return activeWindow;
}

/** A frame of the window the app is in; the function it gives cancels it */
export function requestAppWindowFrame(callback: FrameRequestCallback): () => void {
  return windowFrame(activeWindow, callback);
}

/**
 * One run of `callback` in a frame of the window the app is in, however often it is asked for before that frame; a flag
 * that any of those asks raised reaches it. A frame asked of a window the app has just left (a closing Document PiP)
 * never comes, so it is asked of the new one (`appFrame`). `cancel` drops the frame, and the asks after it do nothing
 */
export function createAppWindowFrameScheduler(callback: (flag: boolean) => void) {
  let cancelFrame: () => void, flag = false, cancelled = false;
  const run = () => {
    cancelFrame = undefined;
    const raised = flag;
    flag = false;
    callback(raised);
  };

  function schedule(raise = false) {
    if(cancelled) return;
    flag ||= raise;
    cancelFrame ||= appFrame(run);
  }

  schedule.cancel = () => {
    cancelled = true;
    cancelFrame?.();
    cancelFrame = undefined;
  };

  return schedule;
}

/**
 * `callback` once `wait` has been answered by the window `getNode()` is in: a Document PiP window runs its frames and
 * timers while the tab under it is hidden, and a hidden tab draws none and holds its timers back. The app moving to
 * another window meanwhile (into a PiP the tab goes behind, out of a closing one whose frames and timers stop with it)
 * voids what was asked of the window it left and asks again of the one the node is in once it has moved. The function
 * it gives calls it off
 */
function inNodeWindow(
  getNode: () => Node,
  wait: (node: Node, done: () => void) => (() => void) | void,
  callback: () => void
): () => void {
  let asked = 0, cancelWait: (() => void) | void;
  const ask = (id: number) => cancelWait = wait(getNode(), () => {
    if(id !== asked) return; // * asked of a window the app has left since, or called off
    unsubscribe();
    callback();
  });
  // * what was asked of a window holds the callback till it answers, which one left behind a PiP may never do
  const callOff = () => {
    const cancel = cancelWait;
    cancelWait = undefined;
    try {
      if(typeof(cancel) === 'function') cancel();
    } catch{}
  };

  // * the window changes before the app's DOM goes over to it, in the same task: it is asked again once it has
  const unsubscribe = onAppWindowChange(() => {
    const id = ++asked;
    callOff();
    queueMicrotask(() => id === asked && ask(id));
  });
  ask(++asked);

  return () => {
    ++asked;
    unsubscribe();
    callOff();
  };
}

/**
 * Two frames of the window `getNode()` is in, followed as `inNodeWindow` follows it. In the window the app is in they are
 * `doubleRaf`'s, in one batch with its others
 */
export function doubleNodeFrame(getNode: () => Node): Promise<void> {
  return new Promise<void>((resolve) => inNodeWindow(getNode, (node, done) => {
    if(nodeWindow(node) === activeWindow) doubleRaf().then(done);
    else nodeFrame(node, () => nodeFrame(node, done));
  }, resolve));
}

/**
 * `callback` in a frame of the window `getNode()` is in, followed as `inNodeWindow` follows it; the function it gives
 * calls it off
 */
export function nodeWindowFrame(getNode: () => Node, callback: () => void): () => void {
  return inNodeWindow(getNode, (node, done) => nodeFrame(node, done), callback);
}

/**
 * `callback` once `delay` ms of the timers of the window `getNode()` is in have run, followed as `inNodeWindow` follows
 * it; the function it gives calls it off. In the tab it is a `setTimeout(callback, delay)`
 */
export function nodeWindowTimeout(getNode: () => Node, callback: () => void, delay = 0): () => void {
  return inNodeWindow(getNode, (node, done) => windowTimeout(nodeWindow(node), done, delay), callback);
}

/** A timeout of `win`, and the way to clear it there */
function windowTimeout(win: Window, callback: () => void, delay: number): () => void {
  const id = win.setTimeout(callback, delay);
  return () => win.clearTimeout(id);
}

/** Two frames of the window an overlay opened now stands in (`getOverlayRoot`), as `doubleNodeFrame` gives them */
export function doubleAppWindowFrame() {
  return doubleNodeFrame(getOverlayRoot);
}

/**
 * A timeout of the window the app is in (Document PiP runs its timers while the tab under it sleeps); the function it
 * gives cancels it there, wherever the app has gone since
 */
export function setAppWindowTimeout(callback: () => void, delay: number): () => void {
  return windowTimeout(activeWindow, callback, delay);
}

/**
 * The body where transient overlays (context menus, popups, tooltips, the media viewer) should mount.
 * It's the active app window's body — so an overlay opened while the client is popped out lands in the
 * Document PiP window instead of the now-background tab. The whole app lives in one window at a time,
 * so this single atomic target is all the overlay layer needs.
 */
export function getOverlayRoot(): HTMLElement {
  return activeWindow.document.body;
}

/** A new `div` at the end of the overlay root, made by that window's own document: what an overlay mounts in. */
export function appendToOverlayRoot(): HTMLDivElement {
  const root = getOverlayRoot();
  const element = root.ownerDocument.createElement('div');
  root.append(element);
  return element;
}

export function setAppWindow(win: Window): void {
  const prev = activeWindow;
  if(!win || win === prev) return;
  // Fire BEFORE flipping the active window — while the app DOM is still in the old window at its old
  // size and nothing (mediaSizes, column widths) has reflowed yet. The chat uses this to snapshot its
  // true pre-move scroll position before the PiP move rewraps the bubbles.
  beforeListeners.forEach((listener) => {
    try {
      listener(win, prev);
    } catch{}
  });
  activeWindow = win;
  // * the app's batched frames (`fastRaf`, `doubleRaf`) go with it, before anything that follows the window asks for one
  setFramesWindow(win);
  listeners.forEach((listener) => {
    try {
      listener(win, prev);
    } catch{}
  });
}

/** Subscribe to active-window changes. Callback gets `(newWindow, previousWindow)`. */
export function onAppWindowChange(cb: (win: Window, prev: Window) => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/**
 * Subscribe to the moment JUST BEFORE the active window changes — fired while the DOM is still in the
 * outgoing window at its current size, before any metric (mediaSizes / column widths / `--vh`) has
 * recomputed. Use it to capture pre-reflow state (e.g. scroll position). Callback gets `(next, prev)`.
 */
export function onBeforeAppWindowChange(cb: (next: Window, prev: Window) => void): () => void {
  beforeListeners.add(cb);
  return () => beforeListeners.delete(cb);
}

/**
 * Attach a global listener that FOLLOWS the active app window. Always-on document/window listeners
 * (keyboard shortcuts, the global "type anywhere → focus input" handler, Esc/back navigation,
 * paste/drop) are registered once at app init against the tab's realm; when the client pops into a
 * Document PiP window those events fire on the PiP document instead, so a main-realm listener goes
 * dead. This re-binds the listener to the new window's target on every active-window change (and
 * back on restore). `getTarget` selects the target from a window — `w => w`, `w => w.document`,
 * `w => w.document.body`; the return type picks the matching overload so the listener keeps its
 * exact event type. Returns a disposer that removes the listener and stops following. When the app
 * window never changes (no PiP) this behaves exactly like a plain `addEventListener`.
 */
export function bindActiveWindowListener<K extends keyof WindowEventMap>(
  getTarget: (win: Window) => Window,
  type: K,
  listener: (ev: WindowEventMap[K]) => any,
  options?: boolean | AddEventListenerOptions
): () => void;
export function bindActiveWindowListener<K extends keyof DocumentEventMap>(
  getTarget: (win: Window) => Document,
  type: K,
  listener: (ev: DocumentEventMap[K]) => any,
  options?: boolean | AddEventListenerOptions
): () => void;
export function bindActiveWindowListener<K extends keyof HTMLElementEventMap>(
  getTarget: (win: Window) => HTMLElement,
  type: K,
  listener: (ev: HTMLElementEventMap[K]) => any,
  options?: boolean | AddEventListenerOptions
): () => void;
export function bindActiveWindowListener(
  getTarget: (win: Window) => EventTarget,
  type: string,
  listener: EventListenerOrEventListenerObject,
  options?: boolean | AddEventListenerOptions
): () => void;
export function bindActiveWindowListener(
  getTarget: (win: Window) => EventTarget,
  type: string,
  listener: EventListenerOrEventListenerObject,
  options?: boolean | AddEventListenerOptions
): () => void {
  let target: EventTarget;
  const attach = (win: Window) => {
    target = getTarget(win);
    target.addEventListener(type, listener, options);
  };
  const detach = () => target?.removeEventListener(type, listener, options);
  attach(activeWindow);
  const off = onAppWindowChange((win) => {
    detach();
    attach(win);
  });
  return () => {
    detach();
    off();
  };
}
