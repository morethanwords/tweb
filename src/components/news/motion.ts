import liteMode from '@helpers/liteMode';
import {CROSS_FADE_KEYFRAMES, FADE_OUT_KEYFRAMES} from '@helpers/dom/crossfadeContent';

/**
 * How News moves between views.
 *
 * - **Zoom**, between compact and expanded. Zooming `in` (expanding), what goes grows away as it fades and what
 *   comes grows up to its size; zooming `out` (collapsing), both shrink instead.
 * - **Slide**, between the tabs: what goes moves a tenth of its width to one side as it fades, what comes in from
 *   the other side.
 * - **A channel opened from a post** fades in where it stands as the island fades out over it, and out again as
 *   the island fades back in.
 *
 * Reduced animations only fade; with none nothing is animated, and the functions return nothing. A view taken
 * away stays away — faded where it went — until the returned animation is cancelled, so the caller puts the next
 * one up first.
 */
export type NewsZoomDirection = 'in' | 'out';

const ZOOM_SCALE = .06;
const PEEK_SCALE = .08;
const SLIDE_FRACTION = .1;
const AWAY_DURATION = 120;
const ARRIVE_DURATION = 240;
// * reduced, what comes only fades in: short, as a fade has no distance for the eye to follow (AGENTS.md)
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

// * the peek's card smaller by `by`, where it stands: with motion only
const peekShrink = (by: number) => liteMode.isAvailable('motion') ? `scale(${1 - by})` : 'none';

/** The peek of a held post: the card grows up to its size from a little smaller as it and its layer fade in. */
export function peekIn(card: HTMLElement, layer: HTMLElement) {
  if(!liteMode.isAvailable('animations')) return;
  layer.animate(CROSS_FADE_KEYFRAMES, {duration: arriveDuration(), easing: ARRIVE_EASING});
  arrive(card, peekShrink(PEEK_SCALE));
}

/** And away as it is let go, a little smaller and faded. Resolves once it is gone. */
export function peekOut(card: HTMLElement, layer: HTMLElement): Promise<unknown> {
  if(!liteMode.isAvailable('animations')) return Promise.resolve();
  layer.animate(FADE_OUT_KEYFRAMES, {duration: AWAY_DURATION, easing: AWAY_EASING, fill: 'forwards'});
  return away(card, peekShrink(PEEK_SCALE / 2)).finished.catch(() => {});
}

const CHANNEL_DURATION = 240;
const CHANNEL_FADE_DURATION = 160;
const FADE_AWAY_DURATION = 160;
/** How long a chat closing may wait for its way out: a little past it, as a tab out of sight never ends it. */
export const CHANNEL_AWAY_WAIT = FADE_AWAY_DURATION + 100;

/**
 * A channel opened from the news fades in where it stands as the island fades out over it (`fadeIsland`); going
 * back, it fades out as the island fades in. Nothing moves; at the reduced level the fades are shorter.
 */
export function channelArrive(element: HTMLElement) {
  if(!liteMode.isAvailable('animations')) return;
  return element.animate(CROSS_FADE_KEYFRAMES, {
    duration: liteMode.isAvailable('motion') ? CHANNEL_DURATION : CHANNEL_FADE_DURATION,
    easing: ARRIVE_EASING
  });
}

/**
 * A post a refresh shown from the top brought: tinted a few seconds with the accent, as the iOS client's block of new
 * posts is — in after a moment, held, then out by the end. `rgb`: the accent's channels
 */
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

/**
 * What goes where it stands, as the iOS client's rows do: a post said not to be of interest, or a hidden channel's;
 * a channel opened from News closing on its way back
 */
export function fadeAway(element: HTMLElement) {
  if(!liteMode.isAvailable('animations')) return;
  return element.animate(FADE_OUT_KEYFRAMES, {duration: FADE_AWAY_DURATION, easing: AWAY_EASING, fill: 'forwards'});
}

/**
 * The island fading out where it stands as a channel opened from it comes in — `fill`: and staying out until the
 * caller lets it go — or in over one going back.
 */
export function fadeIsland(island: HTMLElement, show: boolean) {
  if(!liteMode.isAvailable('animations')) return;
  return island.animate(show ? CROSS_FADE_KEYFRAMES : FADE_OUT_KEYFRAMES, {
    duration: show ? arriveDuration() : CHANNEL_FADE_DURATION,
    fill: show ? 'none' : 'forwards'
  });
}

const SWAP_DURATION = 260;

/**
 * A post and what is left of it in the feed (`NewsDismissedPost`) taking each other's place: the one coming goes from
 * the height the other had to its own — a post collapsing into what is left of it, or that opening back into the post
 * — and comes in as it does, faded in and, with motion, a little grown. Reduced: the height and the fade. `faded`
 * off: the same element only changes its height (what more was said of a post). A height is laid out anew on every
 * frame, so it is animated only where it changes: of one height — a cell of the grid, whose row keeps it — the swap
 * is a fade the compositor runs by itself.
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

/** How long the post the peek is dragged off takes to fade out, before the next one comes in (`switchPeek`). */
const PEEK_SWITCH_OUT_DURATION = 90;

/**
 * The peek going from one post to another, dragged onto it: one card, from the height it had to the new post's, the
 * posts in it fading through — the one left out first, quickly, then the new one in, with motion a little grown — so the
 * two are never seen over each other. Reduced: the height and the fades. Resolves once it is done.
 */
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
/** How many of a page's news come in one after another: about a screen's worth; the rest are out of sight. */
export const NEWS_IN_COUNT = 12;

const BADGE_IN_DURATION = 320;

/**
 * "EN → RU", as a post comes to be shown translated: popping in where it stands — a little past its size and back —
 * and only fading in at the reduced level, which has no pops.
 */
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

/** The silhouettes fade out over the news coming in under them for about as long as those take to come in. */
const SKELETON_OUT_DURATION = 320;

const skeletonFrames = (shiftY: number, fading: boolean): Keyframe[] =>
  (fading ? FADE_OUT_KEYFRAMES : [{}, {}]).map((keyframe) => ({...keyframe, transform: `translateY(${shiftY}px)`}));

/** The silhouettes kept `shiftY` off where they are: over the first page, laid out above them while it is held unseen. */
export function standSkeleton(element: HTMLElement, shiftY: number) {
  return element.animate(skeletonFrames(shiftY, false), {fill: 'forwards'});
}

/**
 * The silhouettes, as the page they stood for comes: moved by `shiftY` back over the news that took their place (the
 * news come in above them, and push them down), and faded out there as the news fade in under them (`fadeInNews`).
 */
export function fadeOutSkeleton(element: HTMLElement, shiftY: number) {
  return element.animate(skeletonFrames(shiftY, true), {
    duration: SKELETON_OUT_DURATION,
    easing: 'ease-in-out',
    fill: 'forwards'
  });
}

/** Those standing (`standSkeleton`) or going (`fadeOutSkeleton`, `fading`) moved to `shiftY`, as what they are over moves. */
export function moveSkeleton(animation: Animation, shiftY: number, fading: boolean) {
  (animation.effect as KeyframeEffect).setKeyframes(skeletonFrames(shiftY, fading));
}

/** A news come with a page: in where it stands, a little after the one before it, rather than all in one frame. */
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
