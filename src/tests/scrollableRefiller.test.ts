import {beforeEach, afterEach, describe, expect, test, vi} from 'vitest';
import Scrollable from '@components/scrollable';
import ScrollableRefiller from '@helpers/scrollableRefiller';

// A scrollable's metrics come from the container, and jsdom lays nothing out, so
// the sizes are the test's to drive. `scrollSize === clientSize` is the sidebar's
// measured state: a list shorter than the column it lives in.
function mockScrollable(sizes: {scrollSize: number, clientSize: number, scrollPosition?: number}) {
  const el = document.createElement('div');
  document.body.append(el);
  const scrollable = new Scrollable(el);
  const container = scrollable.container;

  let scrollPosition = sizes.scrollPosition ?? 0;
  Object.defineProperty(container, 'scrollHeight', {get: () => sizes.scrollSize, configurable: true});
  Object.defineProperty(container, 'clientHeight', {get: () => sizes.clientSize, configurable: true});
  Object.defineProperty(container, 'offsetHeight', {get: () => sizes.clientSize, configurable: true});
  Object.defineProperty(container, 'scrollTop', {
    get: () => scrollPosition,
    set: (value: number) => scrollPosition = value,
    configurable: true
  });

  return scrollable;
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe('Scrollable.checkForTriggers', () => {
  test('treats a list that does not overflow as scrolled to the bottom', () => {
    const scrollable = mockScrollable({scrollSize: 768, clientSize: 768});
    const onScrolledBottom = vi.fn();
    scrollable.onScrolledBottom = onScrolledBottom;

    scrollable.checkForTriggers();
    scrollable.checkForTriggers();

    expect(onScrolledBottom).toHaveBeenCalledTimes(2);
  });

  test('stays quiet for a container with no height at all', () => {
    const scrollable = mockScrollable({scrollSize: 0, clientSize: 0});
    const onScrolledBottom = vi.fn();
    scrollable.onScrolledBottom = onScrolledBottom;

    scrollable.checkForTriggers();

    expect(onScrolledBottom).not.toHaveBeenCalled();
  });

  test('stays quiet while a long list is scrolled away from its end', () => {
    const scrollable = mockScrollable({scrollSize: 5000, clientSize: 768, scrollPosition: 0});
    const onScrolledBottom = vi.fn();
    scrollable.onScrolledBottom = onScrolledBottom;

    scrollable.checkForTriggers();

    expect(onScrolledBottom).not.toHaveBeenCalled();
  });
});

describe('ScrollableRefiller', () => {
  function setup(options: {rendersPerLoad: number, pages?: number}) {
    const scrollable = mockScrollable({scrollSize: 768, clientSize: 768});
    let rendered = 0;
    let loads = 0;

    const refiller = new ScrollableRefiller({
      scrollable,
      getProgress: () => rendered
    });

    scrollable.onScrolledBottom = () => {
      ++loads;
      if(options.pages === undefined || loads <= options.pages) {
        rendered += options.rendersPerLoad;
      }

      refiller.schedule('media');
    };

    return {scrollable, refiller, getLoads: () => loads, getRendered: () => rendered};
  }

  test('stops the chain once a load renders nothing', () => {
    const {scrollable, getLoads} = setup({rendersPerLoad: 0});

    scrollable.checkForTriggers();
    vi.runAllTimers();

    expect(getLoads()).toBe(2);
  });

  test('keeps refilling while the list is still growing', () => {
    const {scrollable, getLoads, getRendered} = setup({rendersPerLoad: 10, pages: 4});

    scrollable.checkForTriggers();
    vi.runAllTimers();

    expect(getRendered()).toBe(40);
    expect(getLoads()).toBe(5);
  });

  test('ignores progress that goes backwards', () => {
    const scrollable = mockScrollable({scrollSize: 768, clientSize: 768});
    let loads = 0;
    let progress = 10;
    const refiller = new ScrollableRefiller({scrollable, getProgress: () => progress});
    scrollable.onScrolledBottom = () => {
      ++loads;
      progress -= 1;
      refiller.schedule('media');
    };

    scrollable.checkForTriggers();
    vi.runAllTimers();

    expect(loads).toBe(2);
  });

  test('a scroll still loads after the chain has stopped', () => {
    const {scrollable, getLoads} = setup({rendersPerLoad: 0});

    scrollable.checkForTriggers();
    vi.runAllTimers();
    expect(getLoads()).toBe(2);

    scrollable.checkForTriggers();
    vi.runAllTimers();
    expect(getLoads()).toBe(3);
  });

  test('several loads finishing in one tick share a single check', () => {
    const scrollable = mockScrollable({scrollSize: 768, clientSize: 768});
    const checkForTriggers = vi.spyOn(scrollable, 'checkForTriggers');
    let rendered = 0;
    const refiller = new ScrollableRefiller({scrollable, getProgress: () => rendered});

    ++rendered;
    refiller.schedule('media');
    refiller.schedule('media');
    refiller.schedule('media');
    vi.runAllTimers();

    expect(checkForTriggers).toHaveBeenCalledTimes(1);
  });

  test('keeps the tabs apart', () => {
    const scrollable = mockScrollable({scrollSize: 768, clientSize: 768});
    const checkForTriggers = vi.spyOn(scrollable, 'checkForTriggers');
    const refiller = new ScrollableRefiller({scrollable, getProgress: () => 0});

    refiller.schedule('media');
    refiller.schedule('files');
    vi.runAllTimers();
    expect(checkForTriggers).toHaveBeenCalledTimes(2);

    refiller.schedule('media');
    refiller.schedule('files');
    vi.runAllTimers();
    expect(checkForTriggers).toHaveBeenCalledTimes(2);
  });

  test('drops a cancelled check', () => {
    const scrollable = mockScrollable({scrollSize: 768, clientSize: 768});
    const checkForTriggers = vi.spyOn(scrollable, 'checkForTriggers');
    const refiller = new ScrollableRefiller({scrollable, getProgress: () => 1});

    refiller.schedule('media', () => false);
    vi.runAllTimers();

    expect(checkForTriggers).not.toHaveBeenCalled();
  });

  test('a reset lets the next peer refill from scratch', () => {
    const scrollable = mockScrollable({scrollSize: 768, clientSize: 768});
    const checkForTriggers = vi.spyOn(scrollable, 'checkForTriggers');
    const refiller = new ScrollableRefiller({scrollable, getProgress: () => 0});

    refiller.schedule('media');
    vi.runAllTimers();
    refiller.schedule('media');
    vi.runAllTimers();
    expect(checkForTriggers).toHaveBeenCalledTimes(1);

    refiller.reset();
    refiller.schedule('media');
    vi.runAllTimers();
    expect(checkForTriggers).toHaveBeenCalledTimes(2);
  });
});
