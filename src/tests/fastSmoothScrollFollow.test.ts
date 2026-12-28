// @vitest-environment ./src/tests/domEnv.ts
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

const frames = vi.hoisted(() => [] as (() => void)[]);
vi.mock('@helpers/schedulers', () => ({
  fastRaf: (callback: () => void) => frames.push(callback),
  fastRafPromise: () => Promise.resolve()
}));
vi.mock('@helpers/liteMode', () => ({default: {isAvailable: () => true}}));
vi.mock('@hooks/useHeavyAnimationCheck', () => ({dispatchHeavyAnimationEvent: (promise: Promise<any>) => promise}));

import fastSmoothScroll, {type ScrollOptions} from '@helpers/fastSmoothScroll';
import {cancelAnimationByKey} from '@helpers/animation';

const runFrame = () => frames.splice(0).forEach((callback) => callback());

const makeRect = (top: number, height: number) => ({
  top,
  bottom: top + height,
  height,
  left: 0,
  right: 0,
  width: 0,
  x: 0,
  y: top,
  toJSON: () => ({})
}) as DOMRect;

function setup(layout: {viewport: number, contentHeight: number, top: number, size: number, scrollTop?: number}) {
  const container = document.createElement('div');
  const element = document.createElement('div');
  container.append(element);
  document.body.append(container);

  let scrollTop = layout.scrollTop ?? 0;
  Object.defineProperty(container, 'scrollTop', {
    configurable: true,
    get: () => scrollTop,
    set: (value: number) => scrollTop = Math.min(Math.max(0, value), Math.max(0, layout.contentHeight - layout.viewport))
  });
  Object.defineProperty(container, 'scrollHeight', {configurable: true, get: () => layout.contentHeight});
  Object.defineProperty(container, 'clientHeight', {configurable: true, get: () => layout.viewport});
  container.getBoundingClientRect = () => makeRect(0, layout.viewport);
  Object.defineProperty(element, 'scrollHeight', {configurable: true, get: () => layout.size});
  element.getBoundingClientRect = () => makeRect(layout.top - scrollTop, layout.size);

  return {container, element};
}

// the scroll's clock is the test's: its frames come when the test runs them, each so much later
const withClock = async(callback: (runFrameAfter: (ms: number) => void) => Promise<void>) => {
  let now = 10_000;
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
  try {
    await callback((ms) => {
      now += ms;
      runFrame();
    });
  } finally {
    clock.mockRestore();
  }
};

describe('a scroll that follows its element', () => {
  let container: HTMLElement;

  beforeEach(() => {
    frames.length = 0;
  });

  afterEach(() => {
    cancelAnimationByKey(container);
    container?.remove();
  });

  it('stays with an element it has nothing to scroll to, and centres it once the scroll can', async() => {
    const layout = {viewport: 400, contentHeight: 2000, top: 100, size: 100};
    const scene = setup(layout);
    container = scene.container;
    await fastSmoothScroll({container, element: scene.element, position: 'center', axis: 'y', forceDuration: 0, follow: true});
    expect(container.scrollTop).toBe(0);

    layout.top = 300;
    runFrame();
    expect(container.scrollTop).toBe(150);
  });

  it('lands where the element is aligned within what can be scrolled now, not by the clip it had as it started', async() => {
    const layout = {viewport: 400, contentHeight: 2000, top: 100, size: 100, scrollTop: 300};
    const scene = setup(layout);
    container = scene.container;
    await fastSmoothScroll({container, element: scene.element, position: 'center', axis: 'y', forceDuration: 0, follow: true});
    expect(container.scrollTop).toBe(0);

    layout.top = 300;
    runFrame();
    expect(container.scrollTop).toBe(150);
  });

  it('centres the element by the size it has now', async() => {
    const layout = {viewport: 800, contentHeight: 4000, top: 1000, size: 160};
    const scene = setup(layout);
    container = scene.container;
    await fastSmoothScroll({container, element: scene.element, position: 'center', axis: 'y', forceDuration: 0, follow: true});
    expect(container.scrollTop).toBe(1000 + 80 - 400);

    layout.size = 600;
    runFrame();
    expect(container.scrollTop).toBe(1000 + 300 - 400);

    layout.size = 1000;
    runFrame();
    expect(container.scrollTop).toBe(1000);
  });

  it('centres the part a jump is about once the bubble it is in grows taller than the screen, as it is now', async() => {
    const layout = {viewport: 400, contentHeight: 4000, top: 1000, size: 180};
    const caption = {offset: 150, height: 30};
    const scene = setup(layout);
    container = scene.container;
    const getFocus = () => layout.size < layout.viewport || caption.offset + caption.height <= layout.viewport ?
      undefined :
      caption;
    await fastSmoothScroll({container, element: scene.element, position: 'center', axis: 'y', forceDuration: 0, follow: true, getFocus});
    expect(container.scrollTop).toBe(1000 + 90 - 200);

    layout.size = 620;
    caption.offset = 590;
    runFrame();
    expect(container.scrollTop).toBe(1000 + 590 + 15 - 200);

    const plain = setup({viewport: 400, contentHeight: 4000, top: 1000, size: 180});
    await fastSmoothScroll({container: plain.container, element: plain.element, position: 'center', axis: 'y', forceDuration: 0, follow: true});
    Object.defineProperty(plain.element, 'scrollHeight', {configurable: true, get: () => 620});
    runFrame();
    expect(plain.container.scrollTop).toBe(1000);
    cancelAnimationByKey(plain.container);
    plain.container.remove();
  });

  it('goes where the part is as the scroll starts, and keeps to it from there', async() => {
    const layout = {viewport: 400, contentHeight: 4000, top: 1000, size: 180};
    const caption = {offset: 150, height: 30};
    const scene = setup(layout);
    container = scene.container;
    const getFocus = () => layout.size < layout.viewport || caption.offset + caption.height <= layout.viewport ?
      undefined :
      caption;
    await withClock(async(runFrameAfter) => {
      const scrolled = fastSmoothScroll({container, element: scene.element, position: 'center', axis: 'y', forceDuration: 1, follow: true, getFocus});
      layout.size = 620;
      caption.offset = 590;
      let settled = false;
      scrolled.then(() => settled = true);
      for(let i = 0; i < 10 && !settled; i++) {
        await Promise.resolve();
        runFrameAfter(10);
        await Promise.resolve();
      }

      await scrolled;
      expect(container.scrollTop).toBe(1000 + 590 + 15 - 200);
    });

    caption.offset = 640;
    layout.size = 670;
    runFrame();
    expect(container.scrollTop).toBe(1000 + 640 + 15 - 200);
  });

  it('goes after what moved the element between the scroll\'s last frame and the follow taking over', async() => {
    const layout = {viewport: 400, contentHeight: 4000, top: 1000, size: 100};
    const scene = setup(layout);
    container = scene.container;
    await withClock(async(runFrameAfter) => {
      const scrolled = fastSmoothScroll({container, element: scene.element, position: 'start', axis: 'y', forceDuration: 1, follow: true});
      await Promise.resolve();
      runFrameAfter(10);
      expect(container.scrollTop).toBe(1000);

      layout.top = 1200;
      await scrolled;
      runFrame();
      expect(container.scrollTop).toBe(1200);
    });
  });

  it('starts by the date group a tall bubble opens while its part shows from there, then follows the part', async() => {
    const layout = {viewport: 400, contentHeight: 4000, top: 1000, size: 500};
    const caption = {offset: 300, height: 30};
    const scene = setup(layout);
    container = scene.container;
    const group = document.createElement('div');
    container.append(group);
    group.getBoundingClientRect = () => makeRect(950 - container.scrollTop, 50);
    const getFocus = () => layout.size < layout.viewport || layout.top + caption.offset + caption.height - 950 <= layout.viewport ?
      undefined :
      caption;
    await fastSmoothScroll({
      container,
      element: scene.element,
      position: 'center',
      axis: 'y',
      forceDuration: 0,
      follow: true,
      fallbackToElementStartWhenCentering: group,
      getFocus
    });
    expect(container.scrollTop).toBe(950);

    layout.size = 900;
    caption.offset = 700;
    runFrame();
    expect(container.scrollTop).toBe(1000 + 700 + 15 - 200);
  });

  it('keeps an element aligned by its start where something above it grows', async() => {
    const layout = {viewport: 400, contentHeight: 3000, top: 600, size: 100, scrollTop: 600};
    const scene = setup(layout);
    container = scene.container;
    await fastSmoothScroll({container, element: scene.element, position: 'start', axis: 'y', forceDuration: 0, follow: true});
    expect(container.scrollTop).toBe(600);

    layout.top = 750;
    runFrame();
    expect(container.scrollTop).toBe(750);
  });

  // what `change` does comes halfway
  const scrollToEnd = (options: Partial<ScrollOptions> & {element: HTMLElement}, change: () => void) => withClock(async(runFrameAfter) => {
    const scrolled = fastSmoothScroll({container, position: 'end', axis: 'y', forceDuration: 100, ...options});
    await Promise.resolve();
    runFrameAfter(50);
    change();
    runFrameAfter(60);
    await scrolled;
  });

  it('goes to where the element is laid out, not to where a transform on its way draws it', async() => {
    const layout = {viewport: 400, contentHeight: 2000, top: -282, size: 2000, scrollTop: 1400};
    const scene = setup(layout);
    container = scene.container;
    await scrollToEnd({element: scene.element, getShift: () => layout.top}, () => layout.top = 0);
    expect(container.scrollTop).toBe(1600);
  });

  it.each([
    ['where that is by then', {contentHeight: 2142, size: 2142}, 2142 - 400],
    ['of a smaller screen, turned on the way', {viewport: 200, contentHeight: 1500, size: 1500}, 1500 - 200],
    ['of an element with more below it, whatever that does', {contentHeight: 3142}, 2000 + 4 - 400, 3000]
  ])('goes to the end %s', async(_, change, expected, contentHeight = 2000) => {
    const layout = {viewport: 400, contentHeight, top: 0, size: 2000, scrollTop: 1500};
    const scene = setup(layout);
    container = scene.container;
    // a chat's margin takes it a little past the end
    await scrollToEnd({element: scene.element, margin: 4}, () => Object.assign(layout, change));
    expect(container.scrollTop).toBe(expected);
  });
});
