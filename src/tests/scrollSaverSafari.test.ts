// @vitest-environment ./src/tests/domEnv.ts
import {beforeEach, describe, expect, it, vi} from 'vitest';
import ScrollSaver from '@helpers/scrollSaver';

const frames = vi.hoisted(() => [] as (() => void)[]);

vi.mock('@environment/userAgent', () => ({IS_SAFARI: true}));
vi.mock('@helpers/schedulers', () => ({fastRaf: (callback: () => void) => frames.push(callback)}));

/** a list `size` tall of which the saver keeps the bottom in place: what is loaded above moves it by its height */
function makeList(size: number, position: number) {
  const scrollable = {
    scrollSize: size,
    scrollPosition: position,
    container: {
      get scrollHeight() {
        return scrollable.scrollSize;
      },
      get scrollTop() {
        return scrollable.scrollPosition;
      },
      clientHeight: 700
    },
    setScrollPositionSilently: (value: number) => void (scrollable.scrollPosition = value),
    onSizeChange: () => {}
  };
  const saver = new ScrollSaver(scrollable as any, '', true);
  saver.save();
  return {scrollable, saver};
}

const nextFrame = () => frames.splice(0).forEach((callback) => callback());

describe('the scroll position Safari is given twice', () => {
  beforeEach(() => {
    frames.length = 0;
  });

  it('is given again in the next frame, over what the inertia has made of it', () => {
    const {scrollable, saver} = makeList(2000, 100);
    scrollable.scrollSize = 2600;
    saver.restore();
    expect(scrollable.scrollPosition).toBe(700);

    scrollable.scrollPosition = 80;
    nextFrame();
    expect(scrollable.scrollPosition).toBe(700);
  });

  it('is not given again once the loader above has moved the list by its own height', () => {
    const {scrollable, saver} = makeList(2000, 100);
    scrollable.scrollSize = 2600;
    saver.restore();
    expect(scrollable.scrollPosition).toBe(700);

    scrollable.scrollSize += 262;
    scrollable.setScrollPositionSilently(962);
    nextFrame();
    expect(scrollable.scrollPosition).toBe(962);
  });
});
