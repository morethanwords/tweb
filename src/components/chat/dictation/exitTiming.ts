/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

/**
 * How the islands over a listened field (the composer's screen, the live card, Enhance) and the words a discard takes
 * out (`dictationEffect.ts`) come and go, one with the other: kept apart from the screen, whose controls bring the menus
 * and all they draw in with them
 */

import {EASE_OUT_BACK, EASE_OUT_CUBIC, EASE_OUT_QUINT} from '@config/transitions';
import {CROSS_FADE_KEYFRAMES, FADE_OUT_KEYFRAMES} from '@helpers/dom/crossfadeContent';
import liteMode from '@helpers/liteMode';

export const REDUCED_IN = 200;
export const REDUCED_OUT = 150;

export const EXIT_FADE = 240;
export const EXIT_EASE = 'cubic-bezier(0, 0, .58, 1)';

export type IslandMotion = {
  in: Keyframe[],
  out: Keyframe[],
  inTiming: KeyframeAnimationOptions,
  outTiming: KeyframeAnimationOptions
};

// * Android's islands (`VoiceFieldOverlay`): they rise and swell into place on a spring, 380 ms; they go in 240 ms
export const ISLAND_MOTION: IslandMotion = {
  in: [{opacity: 0, transform: 'translateY(.4rem) scale(.9)'}, {opacity: 1, transform: 'none'}],
  out: [{opacity: 1, transform: 'none'}, {opacity: 0, transform: 'scale(.9)'}],
  inTiming: {duration: 380, easing: EASE_OUT_BACK},
  outTiming: {duration: 240, easing: EASE_OUT_QUINT}
};

export const ENHANCE_MOTION: IslandMotion = {
  in: [{opacity: 0, transform: 'scale(.85)'}, {opacity: 1, transform: 'none'}],
  out: [{opacity: 1, transform: 'none'}, {opacity: 0, transform: 'scale(.85)'}],
  inTiming: {duration: 280, delay: 90, easing: EASE_OUT_CUBIC},
  outTiming: {duration: 240, easing: EASE_OUT_QUINT}
};

/** `fade`: a fade whatever the level (one coming back where it was) */
export function animateIslandIn(element: HTMLElement, motion = ISLAND_MOTION, options: {delay?: number, fade?: boolean} = {}) {
  const level = liteMode.getAnimationLevel();
  if(!level || typeof(element.animate) !== 'function') return;
  const delay = options.delay ?? motion.inTiming.delay ?? 0;
  if(level < 2 || options.fade) {
    return element.animate(CROSS_FADE_KEYFRAMES, {duration: REDUCED_IN, easing: 'ease-out', delay, fill: 'backwards'});
  }

  return element.animate(motion.in, {...motion.inTiming, delay, fill: 'backwards'});
}

// * what is going or gone: asked to go again (the screen hides while the Stop folds), it goes on as it was going, never
// * from the start once more; kept once gone, so that one hidden rather than removed (Enhance's slot in the card) is
// * cleared of its fill and `inert` when it comes back (`cancelIslandOut`)
const going = new WeakMap<HTMLElement, {animation: Animation, promise: Promise<void>}>();

/** `done`: what it leaves at the end of it, out of the layout at once where nothing moves (its removal by default) */
export function animateIslandOut(element: HTMLElement, motion = ISLAND_MOTION, done = () => element.remove()) {
  const was = going.get(element);
  if(was) return was.promise;
  const level = liteMode.getAnimationLevel();
  if(!level || !element.isConnected || typeof(element.animate) !== 'function') {
    done();
    return Promise.resolve();
  }

  element.style.pointerEvents = 'none';
  element.inert = true;
  const animation = level < 2 ?
    element.animate(FADE_OUT_KEYFRAMES, {duration: REDUCED_OUT, easing: 'ease-in', fill: 'forwards'}) :
    element.animate(motion.out, {...motion.outTiming, fill: 'forwards'});
  const end = () => {
    if(going.get(element)?.animation !== animation) return;
    done();
  };
  const promise = animation.finished.then(end, end);
  going.set(element, {animation, promise});
  return promise;
}

/** one that is going or gone comes back where it is */
export function cancelIslandOut(element: HTMLElement) {
  const was = going.get(element);
  if(!was) return;
  going.delete(element);
  was.animation.cancel();
  element.style.pointerEvents = '';
  element.inert = false;
}
