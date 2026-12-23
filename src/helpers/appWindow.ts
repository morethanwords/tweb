/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import {appFrame, doubleRaf, nodeFrame, nodeWindow, setFramesWindow, windowFrame} from '@helpers/schedulers';

/** The window whose viewport the app's layout tracks: the tab's, or the Document PiP window the app DOM has moved into. */

let activeWindow: Window = typeof window !== 'undefined' ? window : undefined;

const listeners = new Set<(win: Window, prev: Window) => void>();
const beforeListeners = new Set<(next: Window, prev: Window) => void>();

export function getAppWindow(): Window {
  return activeWindow;
}

export function requestAppWindowFrame(callback: FrameRequestCallback): () => void {
  return windowFrame(activeWindow, callback);
}

/**
 * One run of `callback` in a frame of the window the app is in, however often asked before that frame; a flag raised by any
 * ask reaches it. A frame asked of a window the app just left never comes, so it is asked of the new one. `cancel` drops it.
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
 * `callback` once `wait` has been answered by the window `getNode()` is in: a Document PiP window runs frames and timers while
 * the tab under it is hidden. If the app moves to another window meanwhile, what was asked of the old one is voided and asked
 * again of the new one. The function it gives calls it off.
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

export function doubleNodeFrame(getNode: () => Node): Promise<void> {
  return new Promise<void>((resolve) => inNodeWindow(getNode, (node, done) => {
    if(nodeWindow(node) === activeWindow) doubleRaf().then(done);
    else nodeFrame(node, () => nodeFrame(node, done));
  }, resolve));
}

export function nodeWindowFrame(getNode: () => Node, callback: () => void): () => void {
  return inNodeWindow(getNode, (node, done) => nodeFrame(node, done), callback);
}

export function nodeWindowTimeout(getNode: () => Node, callback: () => void, delay = 0): () => void {
  return inNodeWindow(getNode, (node, done) => windowTimeout(nodeWindow(node), done, delay), callback);
}

function windowTimeout(win: Window, callback: () => void, delay: number): () => void {
  const id = win.setTimeout(callback, delay);
  return () => win.clearTimeout(id);
}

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

/** The body transient overlays mount in: the active app window's, so overlays land in the Document PiP window when the client is popped out. */
export function getOverlayRoot(): HTMLElement {
  return activeWindow.document.body;
}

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

export function onAppWindowChange(cb: (win: Window, prev: Window) => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** Fires just before the active window changes, while the DOM is still in the old window at its old size; callback gets `(next, prev)`. */
export function onBeforeAppWindowChange(cb: (next: Window, prev: Window) => void): () => void {
  beforeListeners.add(cb);
  return () => beforeListeners.delete(cb);
}

/**
 * A global listener that follows the active app window: re-bound to `getTarget(window)` on every window change (a main-realm
 * listener goes dead once the client pops into Document PiP). Returns a disposer.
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
