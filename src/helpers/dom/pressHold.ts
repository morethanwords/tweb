/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import {Accessor, createSignal, getOwner, onCleanup} from 'solid-js';
import {bindActiveWindowListener} from '@helpers/appWindow';

/** A surface that comes up by itself lands under whatever the person was pressing (a tap or key meant for a Mini App, a double click's second click): its acting controls take no press until it has been left alone for a moment; a press meanwhile does nothing and starts the moment over, as does letting go of one that came meanwhile. */
export const PRESS_HOLD_DURATION = 500;

export type PressHold = {
  held: Accessor<boolean>,
  start: () => void,
  take: () => boolean,
  dispose: () => void
};

type Press = PointerEvent | KeyboardEvent;

// Call dispose when using this outside a Solid owner so its window listeners are removed.
export default function createPressHold(): PressHold {
  const [held, setHeld] = createSignal(false);
  const begunHeld: Set<string> = new Set();
  let timer: number, unbind: () => void;

  // * by its type: an event of a window of its own (Document PiP) is no instance of this window's classes
  const isKey = (e: Press): e is KeyboardEvent => e.type.startsWith('key');
  const pressId = (e: Press) => isKey(e) ? 'key:' + e.code : 'pointer:' + (e as PointerEvent).pointerId;

  // * before the press reaches anything: a control that asks `take` then finds the moment started over
  const onDown = (e: Press) => {
    const id = pressId(e);
    // * a key held down since then repeats itself: still that press
    if(held() || (isKey(e) && e.repeat && begunHeld.has(id))) {
      begunHeld.add(id);
      start();
    } else if(begunHeld.delete(id)) {
      // * one that went down while held was never let go here (the window lost it): this one is new
      watch();
    }
  };

  const onUp = (e: Press) => {
    if(begunHeld.delete(pressId(e))) start();
  };

  const watch = () => {
    if(held() || begunHeld.size) {
      if(unbind) return;
      const options: AddEventListenerOptions = {capture: true, passive: true};
      const off = [
        bindActiveWindowListener((win) => win, 'pointerdown', onDown, options),
        bindActiveWindowListener((win) => win, 'keydown', onDown, options),
        bindActiveWindowListener((win) => win, 'pointerup', onUp, options),
        bindActiveWindowListener((win) => win, 'pointercancel', onUp, options),
        bindActiveWindowListener((win) => win, 'keyup', onUp, options)
      ];
      unbind = () => off.forEach((callback) => callback());
    } else {
      unbind?.();
      unbind = undefined;
    }
  };

  const release = () => {
    clearTimeout(timer);
    setHeld(false);
    watch();
  };

  // * what is in full screen changes while the surface is up - the browser leaves the full screen it came up over a
  // * moment later, and only then is it seen: the moment starts over
  let unbindFullScreen: () => void;
  const bindFullScreen = () => {
    const off = ['fullscreenchange', 'webkitfullscreenchange'].map((type) => bindActiveWindowListener((win) => win.document, type, start));
    unbindFullScreen = () => off.forEach((callback) => callback());
  };

  const start = () => {
    if(!unbindFullScreen) bindFullScreen();
    clearTimeout(timer);
    timer = window.setTimeout(release, PRESS_HOLD_DURATION);
    setHeld(true);
    watch();
  };

  const take = () => {
    if(!held()) return true;
    start();
    return false;
  };

  const dispose = () => {
    unbindFullScreen?.();
    unbindFullScreen = undefined;
    begunHeld.clear();
    release();
  };

  if(getOwner()) onCleanup(dispose);
  return {held, start, take, dispose};
}
