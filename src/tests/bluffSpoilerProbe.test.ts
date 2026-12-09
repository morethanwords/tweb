import {afterEach, beforeEach, describe, expect, test, vi} from 'vitest';

vi.mock('@components/animationIntersector', () => ({default: {getAnimations: (): unknown[] => []}}));
vi.mock('@components/spoilerRendererConnection', () => ({hasSpoilerRendererFailed: () => false}));

const KEY = 'tweb-offscreen-webgl2';

describe('spoiler renderer mode probe', () => {
  beforeEach(() => {
    vi.resetModules();
    localStorage.clear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  test('a stale negative answer is not overturned by the idle re-probe for canvases already made', async() => {
    vi.useFakeTimers();
    vi.stubGlobal('requestIdleCallback', undefined);
    vi.stubGlobal('OffscreenCanvas', class {
      getContext() { return {}; }
    });
    localStorage.setItem(KEY, '0');

    const {default: BluffSpoilerController} = await import('@components/bluffSpoilerController');
    expect(BluffSpoilerController.isWorkerSimSupported()).toBe(false);

    vi.advanceTimersByTime(1000);

    // * the page keeps the mode its first canvases were made in, the next load gets the new answer
    expect(BluffSpoilerController.isWorkerSimSupported()).toBe(false);
    expect(localStorage.getItem(KEY)).toBe('1');
  });
});
