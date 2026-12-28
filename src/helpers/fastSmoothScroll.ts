import {dispatchHeavyAnimationEvent} from '@hooks/useHeavyAnimationCheck';
import {fastRafPromise} from '@helpers/schedulers';
import {animateSingle, cancelAnimationByKey, createAnimationInstance, getAnimationInstance} from '@helpers/animation';
import isInDOM from '@helpers/dom/isInDOM';
import liteMode from '@helpers/liteMode';
import {isElementRTL} from '@helpers/dom/isDocumentRTL';
import {bindActiveWindowListener} from '@helpers/appWindow';
import clamp from '@helpers/number/clamp';

const MIN_JS_DURATION = 250;
const MAX_JS_DURATION = 600;
const LONG_TRANSITION_MAX_DISTANCE = 1500;
const SHORT_TRANSITION_MAX_DISTANCE = 500;
const FOLLOW_SETTLE_DURATION = 1000;
const FOLLOW_MAX_DURATION = 3000;
const FOLLOW_INPUT_EVENTS = ['wheel', 'touchstart', 'pointerdown'] as const;

export enum FocusDirection {
  Up,
  Down,
  Static
};

export type ScrollGetNormalSizeCallback = (options: {rect: DOMRect}) => number;
export type ScrollGetElementPositionCallback = (options: {elementRect: DOMRect, containerRect: DOMRect, elementPosition: number}) => number;
export type ScrollFocus = {offset: number, height: number};
export type ScrollStartCallbackDimensions = {
  scrollSize: number,
  scrollPosition: number,
  distanceToEnd: number,
  path: number,
  duration: number,
  containerRect: DOMRect,
  elementRect: DOMRect,
  getProgress: () => number
};

export type ScrollOptions = {
  container: HTMLElement,
  element: HTMLElement,
  position: ScrollLogicalPosition,
  margin?: number,
  maxDistance?: number,
  forceDirection?: FocusDirection,
  forceDuration?: number,
  axis?: 'x' | 'y',
  getNormalSize?: ScrollGetNormalSizeCallback,
  getElementPosition?: ScrollGetElementPositionCallback,
  /** Vertical only: how far the element is drawn, by a transform on its way, from where it is laid out: it is scrolled to the latter */
  getShift?: () => number,
  fallbackToElementStartWhenCentering?: HTMLElement,
  startCallback?: (dimensions: ScrollStartCallbackDimensions) => void,
  transitionFunction?: (value: number) => number,
  /**
   * Vertical only: lands where the element is as it arrives, not where it was as the scroll started — what changes
   * size on the way (a widget starting above it) moves it. Having arrived, it stays with the element until it holds
   * still for a moment or the person scrolls.
   */
  follow?: boolean,
  /**
   * Centering only: the part of the element that has to end up in the middle (a quote inside a bubble taller than the
   * screen), as the element is now; none: the element itself. Measured as the scroll starts, the same for where it goes
   * and what a `follow` keeps to, and again on the way: what is above the part inside the element may change, and the
   * element may come to be taller than the screen. A part has the element's start no fallback.
   */
  getFocus?: () => ScrollFocus | undefined
};

export function fastSmoothScrollToStart(
  container: HTMLElement,
  axis: 'x' | 'y',
  forceDuration?: number
) {
  return fastSmoothScroll({
    container: container,
    element: container,
    // * how far it is scrolled from the start: `scrollLeft` is negative in a right-to-left row
    getElementPosition: () => -(axis === 'x' ? Math.abs(container.scrollLeft) : container.scrollTop),
    position: 'start',
    axis,
    forceDuration
  });
}

export default function fastSmoothScroll(options: ScrollOptions) {
  options.margin ??= 0;
  options.maxDistance ??= LONG_TRANSITION_MAX_DISTANCE;
  options.axis ??= 'y';

  if(!liteMode.isAvailable('motion') || options.forceDuration === 0) {
    options.forceDirection = FocusDirection.Static;
  }

  if(options.forceDirection === FocusDirection.Static) {
    options.forceDuration = 0;
    return scrollWithJs(options);
  }

  const promise = fastRafPromise().then(() => scrollWithJs(options));

  return options.axis === 'y' ? dispatchHeavyAnimationEvent(promise) : promise;
}

function scrollWithJs(options: ScrollOptions): Promise<void> {
  const {element, container, getNormalSize, getElementPosition, transitionFunction, axis = 'y', margin = 0, position, forceDirection, maxDistance = LONG_TRANSITION_MAX_DISTANCE, forceDuration} = options;
  if(!isInDOM(element)) {
    cancelAnimationByKey(container);
    return Promise.resolve();
  }

  // * a right-to-left row starts at its right edge, and its `scrollLeft` runs from 0 down to minus
  // * the overflow: everything here is measured from the inline start, and written back with the sign
  const isRTL = axis === 'x' && !!container.getBoundingClientRect && isElementRTL(container as HTMLElement);
  const sign = isRTL ? -1 : 1;
  const rectStartKey = axis === 'y' ? 'top' : (isRTL ? 'right' : 'left');
  const rectEndKey = axis === 'y' ? 'bottom' : (isRTL ? 'left' : 'right');
  const sizeKey = axis === 'y' ? 'height' : 'width';
  const scrollSizeKey = axis === 'y' ? 'scrollHeight' : 'scrollWidth';
  const elementScrollSizeKey = axis === 'y' ? 'scrollHeight' : 'offsetWidth'; // can use offsetWidth for X, since it's almost same as scrollWidth
  const scrollPositionKey = axis === 'y' ? 'scrollTop' : 'scrollLeft';

  const measure = (element: HTMLElement) => {
    const rect = element.getBoundingClientRect();
    const shift = options.getShift?.();
    return shift ? new DOMRect(rect.x, rect.y - shift, rect.width, rect.height) : rect;
  };

  const elementRect = measure(element);
  const containerRect = container.getBoundingClientRect ? container.getBoundingClientRect() : document.body.getBoundingClientRect();

  const measureFocus = () => position === 'center' || position === 'nearest' ? options.getFocus?.() : undefined;
  const focus = measureFocus();
  const getPosition = (rect: DOMRect) => {
    const possibleElementPosition = (rect[rectStartKey] - containerRect[rectStartKey]) * sign;
    return getElementPosition ? getElementPosition({elementRect: rect, containerRect, elementPosition: possibleElementPosition}) : possibleElementPosition;
  };
  const elementPosition = getPosition(elementRect) + (focus?.offset ?? 0);
  const elementSize = focus ? focus.height : element[elementScrollSizeKey]; // margin is exclusive in DOMRect

  const containerSize = getNormalSize ? getNormalSize({rect: containerRect}) : containerRect[sizeKey];

  let scrollPosition = container[scrollPositionKey] * sign;
  const scrollSize = container[scrollSizeKey];

  let path!: number;

  switch(position) {
    case 'start':
      path = elementPosition - margin;
      break;
    case 'end':
      path = (elementRect[rectEndKey] - containerRect[rectEndKey]) * sign + margin;
      break;
    case 'nearest':
    case 'center':
      if(elementSize < containerSize) {
        path = (elementPosition + elementSize / 2) - (containerSize / 2);
      } else {
        // * by the start it falls back to (a date group the element opens), but for a part to center: the element stays
        // * what a `follow` keeps to, its part measured again on the way
        const fallback = !focus && options.fallbackToElementStartWhenCentering;
        path = (fallback && fallback !== element && isInDOM(fallback) ? getPosition(measure(fallback)) : elementPosition) - margin;
      }

      break;
  }

  const alignedPosition = scrollPosition + path;
  const getMaxScrollPosition = () => container[scrollSizeKey] - containerSize;
  if(position === 'center' || position === 'nearest') {
    const maxScrollPosition = getMaxScrollPosition();
    if((path + scrollPosition) > maxScrollPosition) {
      path = Math.max(0, maxScrollPosition - scrollPosition);
    } else if((path + scrollPosition) < 0) {
      path = Math.min(0, -scrollPosition);
    }
  }

  const following = options.follow && axis === 'y';
  const getAlignedOffset = (focus?: ScrollFocus) => {
    const contentTop = container.getBoundingClientRect().top - container.scrollTop;
    const rect = measure(element);
    if(position === 'start') return rect.top - contentTop;
    if(position === 'end') return rect.bottom - contentTop;
    if(focus) {
      const top = rect.top - contentTop + focus.offset;
      return focus.height < containerSize ? top + (focus.height - containerSize) / 2 : top - margin;
    }

    const size = element[elementScrollSizeKey];
    if(size < containerSize) return rect.top - contentTop + (size - containerSize) / 2;
    const fallback = options.fallbackToElementStartWhenCentering;
    const start = fallback && fallback !== element && isInDOM(fallback) ? measure(fallback).top : rect.top;
    return start - contentTop - margin;
  };
  const startOffset = following ? getAlignedOffset(focus) : 0;
  let drift = 0;
  const getFollowedPosition = () => {
    if(isInDOM(element)) drift = getAlignedOffset(measureFocus()) - startOffset;
    return clamp(alignedPosition + drift, 0, Math.max(0, getMaxScrollPosition()));
  };

  if(Math.abs(path) < 1) {
    cancelAnimationByKey(container);
    if(following) followAfterArrival(container, getFollowedPosition);
    return Promise.resolve();
  }

  let jumpToScrollPosition: number | undefined;
  if(axis === 'y') {
    if(forceDirection === undefined) {
      if(path > maxDistance) {
        jumpToScrollPosition = scrollPosition += path - maxDistance;
        path = maxDistance;
      } else if(path < -maxDistance) {
        jumpToScrollPosition = scrollPosition += path + maxDistance;
        path = -maxDistance;
      }
    }
  }

  if(path < 0) {
    const remainingPath = -scrollPosition;
    path = Math.max(path, remainingPath);
  } else if(path > 0) {
    const remainingPath = scrollSize - (scrollPosition + containerSize);
    path = Math.min(path, remainingPath);
  }

  const target = scrollPosition + path;
  // on its way to the end it goes to where that is by now: a post can grow meanwhile
  const getEnd = () => container.scrollHeight - container.clientHeight;
  const end = position === 'end' && axis === 'y' ? getEnd() : Infinity;
  const getTarget = () => target >= end ? target + getEnd() - end : target;
  const absPath = Math.abs(path);
  const duration = forceDuration ?? (
    MIN_JS_DURATION + (absPath / LONG_TRANSITION_MAX_DISTANCE) * (MAX_JS_DURATION - MIN_JS_DURATION)
  );
  const startAt = Date.now();

  const transition = transitionFunction ?? (absPath < SHORT_TRANSITION_MAX_DISTANCE ? shortTransition : longTransition);
  const getProgress = () => duration ? Math.min((Date.now() - startAt) / duration, 1) : 1;
  let destination: number | undefined;
  const tick = () => {
    if(jumpToScrollPosition !== undefined) {
      container[scrollPositionKey] = jumpToScrollPosition;
      jumpToScrollPosition = undefined;
    }

    const t = getProgress();
    const value = transition(t);
    const currentPath = path * (1 - value);
    destination = following ? getFollowedPosition() : getTarget();
    container[scrollPositionKey] = Math.round(destination - currentPath) * sign;

    return t < 1;
  };

  if(!duration || !path) {
    cancelAnimationByKey(container);
    tick();
    if(following) followAfterArrival(container, getFollowedPosition, destination);
    return Promise.resolve();
  }

  if(options.startCallback) {
    const distanceToEnd = scrollSize - Math.round(target + container[axis === 'y' ? 'offsetHeight' : 'offsetWidth']);
    options.startCallback({
      scrollSize,
      scrollPosition,
      distanceToEnd,
      path,
      duration,
      containerRect,
      elementRect,
      getProgress
    });
  }

  const instance = createAnimationInstance(container);
  animateSingle(tick, container, instance);
  if(following) {
    // Pass the last scroll tick's destination so the follower catches movement between the last tick and its own start.
    instance.deferred.then(() => {
      if(!instance.isCancelled) followAfterArrival(container, getFollowedPosition, destination);
    });
  }

  return instance.deferred;
}

function followAfterArrival(container: HTMLElement, getTarget: () => number, from = getTarget()) {
  const instance = createAnimationInstance(container);
  const arrivedAt = Date.now();
  let movedAt = arrivedAt, last = from;
  const onInput = () => {
    if(getAnimationInstance(container) === instance) cancelAnimationByKey(container);
  };
  FOLLOW_INPUT_EVENTS.forEach((type) => container.addEventListener(type, onInput, {passive: true, capture: true}));
  // the keys reach the window the app is in (Document Picture-in-Picture), and follow it there
  const unbindKeys = bindActiveWindowListener((win) => win, 'keydown', onInput, {capture: true});
  instance.deferred.then(() => {
    FOLLOW_INPUT_EVENTS.forEach((type) => container.removeEventListener(type, onInput, {capture: true}));
    unbindKeys();
  });

  animateSingle(() => {
    const now = Date.now();
    const target = getTarget();
    if(target !== last) {
      last = target;
      movedAt = now;
      container.scrollTop = Math.round(target);
    }

    return now - movedAt < FOLLOW_SETTLE_DURATION && now - arrivedAt < FOLLOW_MAX_DURATION;
  }, container, instance);
}

function longTransition(t: number) {
  return 1 - ((1 - t) ** 5);
}

function shortTransition(t: number) {
  return 1 - ((1 - t) ** 3.5);
}

export {shortTransition as shortScrollTransition};
