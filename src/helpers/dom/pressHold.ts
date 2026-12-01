/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import {Accessor, createSignal, getOwner, onCleanup} from 'solid-js';
import {bindActiveWindowListener} from '@helpers/appWindow';

/**
 * Something that comes up by itself — a window a link opened, a request that arrived, a button a closing page
 * uncovered — lands under whatever the person was pressing at that moment: a tap or a key meant for a Mini App, the
 * second click of a double click. Its acting controls take no press until it has been left alone for a moment: a
 * press that comes meanwhile, anywhere in the app's window, does nothing and starts the moment over, and so does
 * letting go of one that came meanwhile, however long it was held — a run of taps or keys begun elsewhere never
 * reaches them (as browsers guard their own prompts). How they look does not change.
 */
export const PRESS_HOLD_DURATION = 500;

export type PressHold = {
  /** presses are refused now */
  held: Accessor<boolean>,
  /** the moment starts, or starts over: the surface shows, changes */
  start: () => void,
  /** an acting control is pressed: whether it may act — while held it may not, and the moment starts over */
  take: () => boolean,
  dispose: () => void
};

type Press = PointerEvent | KeyboardEvent;

/** Outside a Solid owner, `dispose` is the caller's. */
export default function createPressHold(): PressHold {
  const [held, setHeld] = createSignal(false);
  // * the pointers and keys that went down while held: what they do when let go is no press of their own either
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

  // * listening only while held, or while a press that came then is still down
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
