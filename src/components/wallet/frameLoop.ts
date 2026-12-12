/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import {createComputed, createRoot, on} from 'solid-js';
import {bindActiveWindowListener, getAppWindow, onAppWindowChange, requestAppWindowFrame, setAppWindowTimeout} from '@helpers/appWindow';
import {clock} from '@components/wallet/visual/clock';
import {hotEffect} from '@helpers/hotModule';

/**
 * One frame loop for the whole wallet window. At rest it draws at most ~60 times a second (the GPU is shared); while
 * something moves it follows the display. With nothing to draw it asks for no frames and polls (`IDLE_POLL`); a
 * visibility signal or an element back on screen wakes it. Frames, visibility and viewport are those of the window
 * the app is in (the tab or Document PiP).
 */

const IDLE_POLL = 200;

export type WalletFrameClient = {
  frame: (now: number) => void,
  isVisible: () => boolean,
  element?: Element,
  isBusy?: () => boolean,
  onHidden?: () => void
};

const clients: Set<WalletFrameClient> = new Set();
let cancelNext: () => void;
let resting = false;
let last = 0;
let wasHidden = false;
let unbindVisibility: () => void;

const offScreen: Set<Element> = new Set();
const observed: Map<Element, number> = new Map();
let observer: IntersectionObserver;

function createObserver() {
  const IO = (getAppWindow() as Window & typeof globalThis).IntersectionObserver;
  if(!IO) return;
  observer = new IO((entries) => {
    let back = false;
    for(const entry of entries) {
      if(entry.isIntersecting) back = offScreen.delete(entry.target) || back;
      else offScreen.add(entry.target);
    }

    if(back) wake();
  });
}

export function watchWalletElement(element: Element) {
  if(!observer) createObserver();
  const count = observed.get(element) || 0;
  observed.set(element, count + 1);
  if(!count) observer?.observe(element);

  let watched = true;
  return () => {
    if(!watched) return;
    watched = false;
    const count = observed.get(element);
    if(count > 1) {
      observed.set(element, count - 1);
      return;
    }

    observed.delete(element);
    offScreen.delete(element);
    observer?.unobserve(element);
  };
}

export function isWalletElementOnScreen(element: Element) {
  return !offScreen.has(element);
}

export const requestWalletFrame = requestAppWindowFrame;

const isShown = (client: WalletFrameClient) => client.isVisible() && !(client.element && offScreen.has(client.element));

function stop() {
  cancelNext?.();
  cancelNext = undefined;
}

function requestFrame() {
  stop();
  resting = false;
  cancelNext = requestWalletFrame(tick);
}

function requestPoll() {
  stop();
  resting = true;
  cancelNext = setAppWindowTimeout(poll, IDLE_POLL);
}

function wake() {
  if(clients.size && (resting || !cancelNext)) {
    requestFrame();
  }
}

function isPageHidden() {
  if(!getAppWindow().document.hidden) {
    wasHidden = false;
    return false;
  }

  if(!wasHidden) {
    wasHidden = true;
    clients.forEach((client) => client.onHidden?.());
  }

  return true;
}

function rest() {
  const now = clock.now();
  clock.run(now);
  if(cancelNext) return;
  let due = Infinity;
  for(const timer of clock.timers) {
    if(!timer.cancelled) due = Math.min(due, timer.at);
  }

  if(due - now < IDLE_POLL / 1000) requestFrame();
  else requestPoll();
}

function poll() {
  cancelNext = undefined;
  if(!clients.size) return;
  if(clock.manual || isPageHidden()) requestFrame();
  else if([...clients].some(isShown)) requestFrame();
  else rest();
}

function tick(ms: number) {
  cancelNext = undefined;
  if(!clients.size) return;
  if(clock.manual || isPageHidden()) {
    requestFrame();
    return;
  }

  let shown = false, busy = false;
  for(const client of clients) {
    if(!isShown(client)) continue;
    shown = true;
    if(client.isBusy?.()) {
      busy = true;
      break;
    }
  }

  if(!shown) {
    rest();
    return;
  }

  requestFrame();
  if(!busy && ms - last < 1000 / 64) {
    return;
  }

  last = ms;
  const now = clock.now();
  clock.run(now);
  for(const client of clients) {
    if(isShown(client)) {
      client.frame(now);
    }
  }
}

hotEffect(import.meta.hot, () => onAppWindowChange(() => {
  // Animation frame timestamps use the active window's time origin, which changes when the app moves into or out of PiP.
  last = 0;
  if(observer) {
    observer.disconnect();
    observer = undefined;
    offScreen.clear();
    if(observed.size) {
      createObserver();
      for(const element of observed.keys()) observer?.observe(element);
    }
  }

  if(cancelNext) {
    const cancel = cancelNext;
    cancelNext = undefined;
    try {
      cancel();
    } catch(err) {}

    requestFrame();
  }
}));

export function addWalletFrameClient(client: WalletFrameClient) {
  clients.add(client);
  const unwatch = client.element ? watchWalletElement(client.element) : undefined;
  const disposeWatch = createRoot((dispose) => {
    createComputed(on(client.isVisible, (visible) => visible && wake(), {defer: true}));
    return dispose;
  });

  unbindVisibility ??= bindActiveWindowListener((win) => win.document, 'visibilitychange', () => {
    if(!isPageHidden()) wake();
  });
  wake();

  return () => {
    if(!clients.delete(client)) return;
    disposeWatch();
    unwatch?.();
    if(!clients.size) {
      stop();
      unbindVisibility?.();
      unbindVisibility = undefined;
    }
  };
}
