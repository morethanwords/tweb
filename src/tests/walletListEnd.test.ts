import {createRoot, createSignal} from 'solid-js';
import {afterEach, describe, expect, test, vi} from 'vitest';

import fakeAppWindowObservers, {FakeAppWindowObserver} from '@/tests/helpers/fakeAppWindowObservers';

vi.mock('@helpers/dom/createAppWindowIntersectionObserver', () => ({
  default: (...args: Parameters<typeof fakes.create>) => fakes.create(...args)
}));
const fakes = fakeAppWindowObservers();
const {observers, live} = fakes;

import watchWalletListEnd from '@components/wallet/listEnd';

let dispose: () => void;
afterEach(() => {
  dispose?.();
  dispose = undefined;
  observers.length = 0;
});

const answer = (observer: FakeAppWindowObserver, near: boolean) => {
  observer.callback([{isIntersecting: near, target: [...observer.observed][0]}]);
};

function setup(options: {canLoad?: boolean, withElements?: boolean} = {}) {
  const root = document.createElement('div'), end = document.createElement('div');
  const [loading, setLoading] = createSignal(false);
  const [ended, setEnded] = createSignal(false);
  const [blocked, setBlocked] = createSignal(options.canLoad === false);
  const loadMore = vi.fn(() => setLoading(true));
  createRoot((d) => {
    dispose = d;
    watchWalletListEnd({
      root: () => options.withElements === false ? undefined : root,
      end: () => options.withElements === false ? undefined : end,
      canLoad: () => !blocked() && !loading() && !ended(),
      loadMore,
      margin: 400
    });
  });

  return {root, end, loadMore, finish: (last?: boolean) => {
    if(last) setEnded(true);
    setLoading(false);
  }, setBlocked};
}

describe('wallet list end', () => {
  test('the end within the margin below the view asks for a page; farther, nothing is asked', () => {
    const {root, end, loadMore} = setup();
    expect(live()).toHaveLength(1);
    const [observer] = live();
    expect(observer.options).toMatchObject({root, rootMargin: '0px 0px 400px'});
    expect([...observer.observed]).toEqual([end]);

    answer(observer, false);
    expect(loadMore).not.toHaveBeenCalled();
    answer(observer, true);
    expect(loadMore).toHaveBeenCalledTimes(1);
  });

  test('a page that leaves the end in sight asks for the next one without a scroll, until the view is full', () => {
    const {loadMore, finish} = setup();
    answer(live()[0], true);
    expect(loadMore).toHaveBeenCalledTimes(1);
    expect(live()).toHaveLength(0);

    finish();
    expect(live()).toHaveLength(1);
    answer(live()[0], true);
    expect(loadMore).toHaveBeenCalledTimes(2);

    finish();
    answer(live()[0], false);
    expect(loadMore).toHaveBeenCalledTimes(2);
  });

  test('nothing is watched once the list ended, while it cannot load, or before its elements are there', () => {
    const {loadMore, finish} = setup();
    answer(live()[0], true);
    finish(true);
    expect(live()).toHaveLength(0);
    expect(loadMore).toHaveBeenCalledTimes(1);
    dispose();

    observers.length = 0;
    const blocked = setup({canLoad: false});
    expect(live()).toHaveLength(0);
    blocked.setBlocked(false);
    expect(live()).toHaveLength(1);
    dispose();

    observers.length = 0;
    setup({withElements: false});
    expect(live()).toHaveLength(0);
  });
});
