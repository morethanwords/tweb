import liteMode from '@helpers/liteMode';
import {CROSS_FADE_KEYFRAMES, FADE_OUT_KEYFRAMES} from '@helpers/dom/crossfadeContent';

export type NewsZoomDirection = 'in' | 'out';

const ZOOM_SCALE = .06;
const PEEK_SCALE = .08;
const SLIDE_FRACTION = .1;
const AWAY_DURATION = 120;
const ARRIVE_DURATION = 240;
const REDUCED_ARRIVE_DURATION = 180;
const arriveDuration = () => liteMode.isAvailable('motion') ? ARRIVE_DURATION : REDUCED_ARRIVE_DURATION;
const AWAY_EASING = 'ease-in';
const ARRIVE_EASING = 'cubic-bezier(.2, 0, 0, 1)';

const zoomScale = (direction: NewsZoomDirection, sign: 1 | -1) => {
  if(!liteMode.isAvailable('motion')) return 'none';
  return `scale(${1 + (direction === 'in' ? sign : -sign) * ZOOM_SCALE})`;
};

/** `side` is physical: 1 to the right, -1 to the left. */
const slideShift = (side: 1 | -1) => {
  if(!liteMode.isAvailable('motion')) return 'none';
  return `translateX(${side * SLIDE_FRACTION * 100}%)`;
};

function away(element: HTMLElement, transform: string, origin = '50% 50%') {
  if(!liteMode.isAvailable('animations')) return;
  return element.animate([
    {opacity: 1, transform: 'none', transformOrigin: origin},
    {opacity: 0, transform, transformOrigin: origin}
  ], {duration: AWAY_DURATION, easing: AWAY_EASING, fill: 'forwards'});
}

function arrive(element: HTMLElement, transform: string, origin = '50% 50%') {
  if(!liteMode.isAvailable('animations')) return;
  return element.animate([
    {opacity: 0, transform, transformOrigin: origin},
    {opacity: 1, transform: 'none', transformOrigin: origin}
  ], {duration: arriveDuration(), easing: ARRIVE_EASING});
}

export const zoomAway = (element: HTMLElement, direction: NewsZoomDirection, origin?: string) =>
  away(element, zoomScale(direction, 1), origin);

export const zoomArrive = (element: HTMLElement, direction: NewsZoomDirection, origin?: string) =>
  arrive(element, zoomScale(direction, -1), origin);

const peekShrink = (by: number) => liteMode.isAvailable('motion') ? `scale(${1 - by})` : 'none';

export function peekIn(card: HTMLElement, layer: HTMLElement) {
  if(!liteMode.isAvailable('animations')) return;
  layer.animate(CROSS_FADE_KEYFRAMES, {duration: arriveDuration(), easing: ARRIVE_EASING});
  arrive(card, peekShrink(PEEK_SCALE));
}

export function peekOut(card: HTMLElement, layer: HTMLElement): Promise<unknown> {
  if(!liteMode.isAvailable('animations')) return Promise.resolve();
  layer.animate(FADE_OUT_KEYFRAMES, {duration: AWAY_DURATION, easing: AWAY_EASING, fill: 'forwards'});
  return away(card, peekShrink(PEEK_SCALE / 2)).finished.catch(() => {});
}

const CHANNEL_DURATION = 240;
const CHANNEL_FADE_DURATION = 160;
const FADE_AWAY_DURATION = 160;
export const CHANNEL_AWAY_WAIT = FADE_AWAY_DURATION + 100;

export function channelArrive(element: HTMLElement) {
  if(!liteMode.isAvailable('animations')) return;
  return element.animate(CROSS_FADE_KEYFRAMES, {
    duration: liteMode.isAvailable('motion') ? CHANNEL_DURATION : CHANNEL_FADE_DURATION,
    easing: ARRIVE_EASING
  });
}

const FRESH_DURATION = 5600;
export function tintFresh(element: HTMLElement, rgb: string) {
  if(!liteMode.isAvailable('animations')) return;
  const tint = `rgba(${rgb}, .05)`, clear = `rgba(${rgb}, 0)`;
  return element.animate([
    {backgroundColor: clear},
    {backgroundColor: clear, offset: 140 / FRESH_DURATION},
    {backgroundColor: tint, offset: 490 / FRESH_DURATION},
    {backgroundColor: tint, offset: 3540 / FRESH_DURATION},
    {backgroundColor: clear}
  ], {duration: FRESH_DURATION, easing: 'ease-in-out'});
}

export function fadeAway(element: HTMLElement) {
  if(!liteMode.isAvailable('animations')) return;
  return element.animate(FADE_OUT_KEYFRAMES, {duration: FADE_AWAY_DURATION, easing: AWAY_EASING, fill: 'forwards'});
}

export function fadeIsland(island: HTMLElement, show: boolean) {
  if(!liteMode.isAvailable('animations')) return;
  return island.animate(show ? CROSS_FADE_KEYFRAMES : FADE_OUT_KEYFRAMES, {
    duration: show ? arriveDuration() : CHANNEL_FADE_DURATION,
    fill: show ? 'none' : 'forwards'
  });
}

const SWAP_DURATION = 260;

/**
 * Skip height animation for equal-sized grid cells: it forces layout every frame, while the fade can run on the
 * compositor.
 */
export function swapIn(element: HTMLElement, fromHeight: number, faded = true, height = element.offsetHeight) {
  if(!liteMode.isAvailable('animations')) return;
  const grows = height !== fromHeight;
  if(!faded && !grows) return;
  const motion = faded && liteMode.isAvailable('motion');
  const frame = (size: number, shown: boolean): Keyframe => ({
    ...(grows && {height: size + 'px', overflow: 'hidden'}),
    ...(faded && {opacity: +shown}),
    ...(motion && {transform: shown ? 'none' : 'scale(.97)'})
  });
  return element.animate([frame(fromHeight, false), frame(height, true)], {duration: SWAP_DURATION, easing: ARRIVE_EASING});
}

const PEEK_SWITCH_OUT_DURATION = 90;

export function switchPeek(card: HTMLElement, fromHeight: number, incoming: HTMLElement, outgoing: HTMLElement) {
  if(!liteMode.isAvailable('animations')) return Promise.resolve();
  const motion = liteMode.isAvailable('motion');
  return Promise.all([
    swapIn(card, fromHeight, false),
    outgoing.animate(FADE_OUT_KEYFRAMES, {duration: PEEK_SWITCH_OUT_DURATION, easing: AWAY_EASING, fill: 'forwards'}),
    incoming.animate([
      {opacity: 0, transform: motion ? 'scale(.97)' : 'none'},
      {opacity: 1, transform: 'none'}
    ], {
      duration: SWAP_DURATION - PEEK_SWITCH_OUT_DURATION,
      delay: PEEK_SWITCH_OUT_DURATION,
      easing: ARRIVE_EASING,
      fill: 'backwards'
    })
  ].map((animation) => animation?.finished)).catch(() => {});
}

const NEWS_IN_DURATION = 200;
const NEWS_IN_STAGGER = 20;
export const NEWS_IN_COUNT = 12;

const BADGE_IN_DURATION = 320;

export function popInBadge(element: HTMLElement) {
  if(!liteMode.isAvailable('animations')) return;
  if(!liteMode.isAvailable('motion')) {
    return element.animate(CROSS_FADE_KEYFRAMES, {duration: 180, easing: 'ease-out'});
  }

  return element.animate([
    {opacity: 0, transform: 'scale(.6)'},
    {opacity: 1, transform: 'scale(1.06)', offset: .6},
    {opacity: 1, transform: 'scale(1)'}
  ], {duration: BADGE_IN_DURATION, easing: 'ease-out'});
}

const SKELETON_OUT_DURATION = 320;

const skeletonFrames = (shiftY: number, fading: boolean): Keyframe[] =>
  (fading ? FADE_OUT_KEYFRAMES : [{}, {}]).map((keyframe) => ({...keyframe, transform: `translateY(${shiftY}px)`}));

export function standSkeleton(element: HTMLElement, shiftY: number) {
  return element.animate(skeletonFrames(shiftY, false), {fill: 'forwards'});
}

export function fadeOutSkeleton(element: HTMLElement, shiftY: number) {
  return element.animate(skeletonFrames(shiftY, true), {
    duration: SKELETON_OUT_DURATION,
    easing: 'ease-in-out',
    fill: 'forwards'
  });
}

export function moveSkeleton(animation: Animation, shiftY: number, fading: boolean) {
  (animation.effect as KeyframeEffect).setKeyframes(skeletonFrames(shiftY, fading));
}

export function fadeInNews(element: HTMLElement, index: number) {
  if(!liteMode.isAvailable('animations')) return;
  return element.animate(CROSS_FADE_KEYFRAMES, {
    duration: NEWS_IN_DURATION,
    delay: index * NEWS_IN_STAGGER,
    easing: 'ease-out',
    fill: 'backwards'
  });
}

export const slideAway = (element: HTMLElement, side: 1 | -1) => away(element, slideShift(side));

export const slideArrive = (element: HTMLElement, side: 1 | -1) => arrive(element, slideShift(side));
