/*
 * A canvas over a box taller than a band is cut into bands of 1920 css px, and a band has its pixels only while it is
 * near what its scrollable shows: within one more of what it shows above and below. The observer here is a fake the
 * test answers.
 */

import {afterEach, beforeEach, describe, expect, test, vi} from 'vitest';

import fakeAppWindowObservers, {FakeAppWindowObserver} from '@/tests/helpers/fakeAppWindowObservers';

vi.mock('@helpers/dom/createAppWindowIntersectionObserver', () => ({
  default: (...args: Parameters<typeof fakes.create>) => fakes.create(...args)
}));
const fakes = fakeAppWindowObservers();
const {observers, live} = fakes;

import watchNearBands from '@helpers/dom/nearBands';

const BAND = 1920;

let scrollable: HTMLElement, box: HTMLElement;
beforeEach(() => {
  // * jsdom has no IntersectionObserver: a box there is one band
  vi.stubGlobal('IntersectionObserver', class {});
  scrollable = document.createElement('div');
  scrollable.className = 'scrollable';
  box = document.createElement('div');
  scrollable.append(box);
  document.body.append(scrollable);
});

afterEach(() => {
  vi.unstubAllGlobals();
  scrollable.remove();
  observers.length = 0;
});

/** the elements the observer watches, top to bottom */
const watched = (observer: FakeAppWindowObserver) => [...observer.observed] as HTMLElement[];

/** the observer says which bands are in sight */
const answer = (observer: FakeAppWindowObserver, near: Record<number, boolean>) => {
  const elements = watched(observer);
  observer.callback(Object.entries(near).map(([index, isIntersecting]) => ({target: elements[+index], isIntersecting})));
};

describe('near bands', () => {
  test('a box no taller than a band is one band, near, with nothing watched', () => {
    const bands = watchNearBands(box, vi.fn());
    bands.setHeight(BAND);
    expect(bands.count).toBe(1);
    expect(bands.isNear(0)).toBe(true);
    expect(live()).toHaveLength(0);
  });

  test('a taller box has a band every 1920 px, watched from its scrollable with a screen more above and below', () => {
    const bands = watchNearBands(box, vi.fn());
    bands.setHeight(10000);
    expect(bands.count).toBe(6);
    expect(live()).toHaveLength(1);
    const [observer] = live();
    expect(observer.options.root).toBe(scrollable);
    expect(observer.options.rootMargin).toBe('100% 0px');

    const elements = watched(observer);
    expect(elements.map((element) => element.style.top)).toEqual(['0px', '1920px', '3840px', '5760px', '7680px', '9600px']);
    expect(elements.map((element) => element.style.height)).toEqual(['1920px', '1920px', '1920px', '1920px', '1920px', '400px']);
    expect(elements.every((element) => element.parentElement === box)).toBe(true);
  });

  test('only the first band is near until the observer says otherwise, and a change is told once', () => {
    const onChange = vi.fn();
    const bands = watchNearBands(box, onChange);
    bands.setHeight(10000);
    expect([0, 1, 2, 3, 4, 5].filter(bands.isNear)).toEqual([0]);
    expect(onChange).not.toHaveBeenCalled();

    answer(live()[0], {0: false, 3: true, 4: true});
    expect([0, 1, 2, 3, 4, 5].filter(bands.isNear)).toEqual([3, 4]);
    expect(onChange).toHaveBeenCalledTimes(1);

    answer(live()[0], {3: true});
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  test('a box that shrinks drops the bands it no longer has', () => {
    const bands = watchNearBands(box, vi.fn());
    bands.setHeight(10000);
    answer(live()[0], {5: true});
    bands.setHeight(4000);
    expect(bands.count).toBe(3);
    expect(bands.isNear(5)).toBe(false);
    expect(watched(live()[0])).toHaveLength(3);
    expect(box.childElementCount).toBe(3);

    bands.setHeight(1000);
    expect(bands.count).toBe(1);
    expect(bands.isNear(0)).toBe(true);
    expect(live()).toHaveLength(0);
    expect(box.childElementCount).toBe(0);
  });

  test('a box moved into another scrollable is watched from that one', () => {
    const bands = watchNearBands(box, vi.fn());
    bands.setHeight(5000);
    const other = document.createElement('div');
    other.className = 'scrollable';
    document.body.append(other);
    other.append(box);
    bands.setHeight(5000);
    expect(live()).toHaveLength(1);
    expect(live()[0].options.root).toBe(other);
    expect(watched(live()[0])).toHaveLength(3);
    other.remove();
  });

  test('destroyed, it leaves nothing in the box and watches nothing', () => {
    const bands = watchNearBands(box, vi.fn());
    bands.setHeight(5000);
    bands.destroy();
    expect(live()).toHaveLength(0);
    expect(box.childElementCount).toBe(0);
  });
});
