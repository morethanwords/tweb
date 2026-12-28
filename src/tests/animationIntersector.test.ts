// @vitest-environment ./src/tests/domEnv.ts
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

const state = vi.hoisted(() => ({
  observe: undefined as ((entries: any[]) => void) | undefined,
  observed: new Set<Element>(),
  idle: false,
  appSettings: {stickers: {loop: true}} as any
}));

vi.mock('@config/debug', () => ({MOUNT_CLASS_TO: undefined, DEBUG: false}));
vi.mock('@stores/appSettings', () => ({useAppSettings: () => [state.appSettings]}));
vi.mock('@helpers/idleController', () => ({default: {
  get isIdle() { return state.idle; },
  addEventListener: vi.fn()
}}));
vi.mock('@helpers/appWindow', () => ({
  onAppWindowChange: vi.fn(),
  getAppWindow: () => ({IntersectionObserver: class {
    constructor(callback: typeof state.observe) { state.observe = callback; }
    observe(el: Element) { state.observed.add(el); }
    unobserve(el: Element) { state.observed.delete(el); }
    disconnect() { state.observed.clear(); }
  }})
}));

import animationIntersector from '@components/animationIntersector';

const makeAnimation = () => ({
  remove: vi.fn(),
  clearCacheWhenSafe: vi.fn(),
  paused: true,
  pause: vi.fn(),
  play: vi.fn(),
  autoplay: true,
  loop: true
}) as any;

const add = (el: HTMLElement, animation: any) => animationIntersector.addAnimation({
  animation,
  group: '',
  observeElement: el,
  type: 'lottie'
});

// a real observer only reports elements it is observing
const intersect = (el: HTMLElement, isIntersecting: boolean) => {
  if(state.observed.has(el)) {
    state.observe!([{target: el, isIntersecting}]);
  }
};

describe('animationIntersector out-of-DOM reclaim', () => {
  let el: HTMLElement;
  let animation: any;

  const isRegistered = () => !!animationIntersector.getAnimations(el).length;

  beforeEach(() => {
    document.body.replaceChildren();
    state.observed.clear();
    el = document.createElement('div');
    animation = makeAnimation();
  });

  it('keeps an animation that has not been inserted yet', () => {
    add(el, animation);
    intersect(el, false);

    expect(animation.remove).not.toHaveBeenCalled();
    expect(isRegistered()).toBe(true);

    document.body.append(el);
    intersect(el, true);

    expect(animation.play).toHaveBeenCalled();
    expect(isRegistered()).toBe(true);
  });

  it('reclaims an animation whose element left the DOM', () => {
    document.body.append(el);
    add(el, animation);
    intersect(el, true);

    el.remove();
    intersect(el, false);

    expect(animation.remove).toHaveBeenCalled();
    expect(isRegistered()).toBe(false);
  });

  // the observer reports a detached element once and then goes quiet, so the deadline runs on a timer
  it('reclaims a never-inserted animation on its own deadline', () => {
    vi.useFakeTimers();
    try {
      add(el, animation);
      intersect(el, false);
      expect(isRegistered()).toBe(true);

      vi.advanceTimersByTime(61000);

      expect(animation.remove).toHaveBeenCalled();
      expect(isRegistered()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('drops the deadline once the element is inserted', () => {
    vi.useFakeTimers();
    try {
      add(el, animation);
      intersect(el, false);

      document.body.append(el);
      intersect(el, true);
      vi.advanceTimersByTime(61000);

      expect(animation.remove).not.toHaveBeenCalled();
      expect(isRegistered()).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('animationIntersector observer fan-out', () => {
  let el: HTMLElement;
  let first: any;
  let second: any;

  beforeEach(() => {
    document.body.replaceChildren();
    state.observed.clear();
    el = document.createElement('div');
    document.body.append(el);
    first = makeAnimation();
    second = makeAnimation();
    add(el, first);
    add(el, second);
  });

  it('drives every animation registered on the element', () => {
    intersect(el, true);
    expect(first.play).toHaveBeenCalled();
    expect(second.play).toHaveBeenCalled();

    first.paused = second.paused = false;
    intersect(el, false);
    expect(first.pause).toHaveBeenCalled();
    expect(second.pause).toHaveBeenCalled();
  });

  it('reclaims every animation on the element when it leaves the DOM', () => {
    intersect(el, true);
    el.remove();
    intersect(el, false);

    expect(first.remove).toHaveBeenCalled();
    expect(second.remove).toHaveBeenCalled();
    expect(animationIntersector.getAnimations(el)).toHaveLength(0);
  });

  it('keeps observing the element while another animation is still on it', () => {
    animationIntersector.removeAnimation(animationIntersector.getAnimations(el)[0]);

    intersect(el, true);
    expect(second.play).toHaveBeenCalled();
  });
});

describe('animationIntersector playback settings', () => {
  let el: HTMLElement;

  beforeEach(() => {
    document.body.replaceChildren();
    state.observed.clear();
    el = document.createElement('div');
    document.body.append(el);
  });

  afterEach(() => {
    state.appSettings = {stickers: {loop: true}};
  });

  it('registers an animation while the settings store is still empty', () => {
    state.appSettings = {};
    const animation = makeAnimation();

    expect(() => add(el, animation)).not.toThrow();
    expect(animation.loop).toBe(true);
    expect(animationIntersector.getAnimations(el)).toHaveLength(1);
  });

  it('still honours the loop setting once it is there', () => {
    state.appSettings = {stickers: {loop: false}};
    const animation = makeAnimation();

    add(el, animation);
    expect(animation.loop).toBe(false);
  });
});

describe('animationIntersector held subtree', () => {
  const playing = () => {
    const animation = makeAnimation();
    animation.play = vi.fn(() => animation.paused = false);
    animation.pause = vi.fn(() => animation.paused = true);
    return animation;
  };

  beforeEach(() => {
    document.body.replaceChildren();
    state.observed.clear();
  });

  it('pauses what is under the root until the release, and nothing else', () => {
    const root = document.createElement('div');
    const under = document.createElement('div');
    const outside = document.createElement('div');
    root.append(under);
    document.body.append(root, outside);
    const held = playing(), free = playing();
    add(under, held);
    add(outside, free);
    intersect(under, true);
    intersect(outside, true);
    expect(held.paused).toBe(false);
    expect(free.paused).toBe(false);

    const release = animationIntersector.holdUnder(root);
    expect(held.paused).toBe(true);
    expect(free.paused).toBe(false);

    animationIntersector.checkAnimations2(false);
    intersect(under, true);
    expect(held.paused).toBe(true);

    release();
    expect(held.paused).toBe(false);
  });

  it('leaves still what a group locked in the meantime has, and plays it once that is unlocked and it is seen', async() => {
    const root = document.createElement('div');
    document.body.append(root);
    const held = playing();
    add(root, held);
    intersect(root, true);

    const release = animationIntersector.holdUnder(root);
    animationIntersector.toggleIntersectionGroup('', true);
    release();
    expect(held.paused).toBe(true);

    animationIntersector.toggleIntersectionGroup('', false);
    await vi.waitFor(() => expect(state.observed.has(root)).toBe(true));
    intersect(root, true);
    expect(held.paused).toBe(false);
  });

  it('keeps a root held by two until both let go: one release does not undo the other\'s hold', () => {
    const root = document.createElement('div');
    const under = document.createElement('div');
    root.append(under);
    document.body.append(root);
    const held = playing();
    add(under, held);
    intersect(under, true);
    expect(held.paused).toBe(false);

    const releaseSignIn = animationIntersector.holdUnder(root);
    const releaseSandbox = animationIntersector.holdUnder(root);
    expect(held.paused).toBe(true);

    releaseSandbox();
    releaseSandbox();
    animationIntersector.checkAnimations2(false);
    intersect(under, true);
    expect(held.paused).toBe(true);

    releaseSignIn();
    expect(held.paused).toBe(false);
  });
});

describe('a group held as it is', () => {
  afterEach(() => {
    state.idle = false;
  });

  it('is one whose chat is kept behind another, until it is let go', () => {
    expect(animationIntersector.isGroupHeld('chat-1')).toBe(false);
    animationIntersector.toggleIntersectionGroup('chat-1', true);
    expect(animationIntersector.isGroupHeld('chat-1')).toBe(true);
    expect(animationIntersector.isGroupHeld('chat-2')).toBe(false);
    animationIntersector.toggleIntersectionGroup('chat-1', false);
    expect(animationIntersector.isGroupHeld('chat-1')).toBe(false);
  });

  it('is every group while the window is idle, but one that plays on anyway (the reactions menu)', () => {
    state.idle = true;
    expect(animationIntersector.isGroupHeld('chat-1')).toBe(true);
    animationIntersector.setOverrideIdleGroup('CHAT-MENU-REACTIONS-1', true);
    expect(animationIntersector.isGroupHeld('CHAT-MENU-REACTIONS-1')).toBe(false);
    animationIntersector.setOverrideIdleGroup('CHAT-MENU-REACTIONS-1', false);
  });
});
