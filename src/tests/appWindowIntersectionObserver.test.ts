/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2026 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

// * createAppWindowIntersectionObserver follows the app's window (Document PiP): made anew there with its options, it
// * watches what it watched, and the answers the one made in the window the app has left still had on their way say
// * nothing

import {afterEach, beforeEach, describe, expect, test, vi} from 'vitest';
import createAppWindowIntersectionObserver from '@helpers/dom/createAppWindowIntersectionObserver';
import {setAppWindow} from '@helpers/appWindow';

type FakeIO = {
  callback: IntersectionObserverCallback,
  options: IntersectionObserverInit,
  observed: Element[],
  disconnected: boolean
};

const fakeWindow = () => {
  const made: FakeIO[] = [];
  const IntersectionObserver = class {
    private fake: FakeIO;
    constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
      made.push(this.fake = {callback, options, observed: [], disconnected: false});
    }

    public observe(element: Element) {
      this.fake.observed.push(element);
    }

    public unobserve() {}

    public disconnect() {
      this.fake.disconnected = true;
    }
  };

  return {win: {document, IntersectionObserver} as any as Window, made, IntersectionObserver};
};

describe('createAppWindowIntersectionObserver', () => {
  // * jsdom has none, and where there is none nothing is observed
  beforeEach(() => vi.stubGlobal('IntersectionObserver', fakeWindow().IntersectionObserver));
  afterEach(() => {
    setAppWindow(window);
    vi.unstubAllGlobals();
  });

  test('an answer of the observer made in the window the app has left says nothing', () => {
    const first = fakeWindow(), second = fakeWindow();
    setAppWindow(first.win);
    const callback = vi.fn();
    const options = {threshold: .5};
    const observer = createAppWindowIntersectionObserver(callback, options);
    const element = document.createElement('div');
    observer.observe(element);
    expect(first.made).toHaveLength(1);
    expect(first.made[0].options).toBe(options);

    setAppWindow(second.win);
    expect(first.made[0].disconnected).toBe(true);
    expect(second.made[0].observed).toEqual([element]);
    expect(second.made[0].options).toBe(options);

    const entry = {target: element, intersectionRatio: 1} as any as IntersectionObserverEntry;
    first.made[0].callback([entry], undefined);
    expect(callback).not.toHaveBeenCalled();

    second.made[0].callback([entry], undefined);
    expect(callback).toHaveBeenCalledTimes(1);

    // * nor do the answers of one disconnected
    observer.disconnect();
    second.made[0].callback([entry], undefined);
    expect(callback).toHaveBeenCalledTimes(1);
  });
});
