/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import liteMode from '@helpers/liteMode';
import {bindActiveWindowListener, getAppWindow} from '@helpers/appWindow';
import {requestWalletFrame} from '@components/wallet/frameLoop';
import createAppWindowIntersectionObserver, {AppWindowIntersectionObserver} from '@helpers/dom/createAppWindowIntersectionObserver';

/**
 * One angle for every card in sight, read off the cursor's distance from the middle card's centre. Positions come
 * from an IntersectionObserver (no forced layout) and are re-read at most once a second; cursor, frames and
 * positions are of the window the app is in (the tab or Document PiP).
 */

const ANGLE_LIMIT = 60;
const ANGLE_REACH = 320;
const ANGLE_STEP = .25;
const REMEASURE_AFTER = 1000;

const PROPERTY = '--wallet-card-angle';

const centers: Map<HTMLElement, number> = new Map();
let observer: AppWindowIntersectionObserver;
let cursorX: number;
let angle = 0;
let cancelFrame: () => void;
let measuredAt = 0;
let unlisten: () => void;

function cursorAngle(dx: number) {
  const squared = dx * dx;
  return (dx < 0 ? -ANGLE_LIMIT : ANGLE_LIMIT) * squared / (squared + ANGLE_REACH * ANGLE_REACH);
}

function apply() {
  cancelFrame = undefined;
  if(cursorX === undefined || !centers.size || !getAppWindow().document.hasFocus()) {
    return;
  }

  if(performance.now() - measuredAt > REMEASURE_AFTER) {
    measuredAt = performance.now();
    for(const element of centers.keys()) {
      observer.unobserve(element);
      observer.observe(element);
    }
  }

  const sorted = [...centers.values()].sort((a, b) => a - b);
  const middle = sorted[sorted.length >> 1];
  const target = Math.trunc(cursorAngle(cursorX - middle) / ANGLE_STEP) * ANGLE_STEP;
  if(target === angle) {
    return;
  }

  angle = target;
  for(const element of centers.keys()) {
    element.style.setProperty(PROPERTY, angle + 'deg');
  }
}

function onPointerMove(e: PointerEvent) {
  cursorX = e.clientX;
  cancelFrame ||= requestWalletFrame(apply);
}

function listen(value: boolean) {
  if(!!unlisten === value) {
    return;
  }

  if(value) {
    unlisten = bindActiveWindowListener((win) => win, 'pointermove', onPointerMove, {passive: true});
  } else {
    unlisten();
    unlisten = undefined;
    cancelFrame?.();
    cancelFrame = undefined;
  }
}

function getObserver() {
  return observer ??= createAppWindowIntersectionObserver((entries) => {
    for(const entry of entries) {
      const element = entry.target as HTMLElement;
      if(entry.isIntersecting) {
        const rect = entry.boundingClientRect;
        centers.set(element, rect.left + rect.width / 2);
        element.style.setProperty(PROPERTY, angle + 'deg');
      } else {
        centers.delete(element);
      }
    }

    listen(!!centers.size);
  });
}

export function trackWalletCardAngle(element: HTMLElement) {
  if(!liteMode.isAvailable('motion')) {
    return () => {};
  }

  getObserver().observe(element);
  return () => {
    observer.unobserve(element);
    centers.delete(element);
    listen(!!centers.size);
  };
}
