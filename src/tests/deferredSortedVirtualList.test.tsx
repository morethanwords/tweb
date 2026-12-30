// @vitest-environment ./src/tests/domEnv.ts
import {createRoot, createSignal} from 'solid-js';
import {createDeferredSortedVirtualList, getNextRevealIdx} from '@components/deferredSortedVirtualList';

describe('deferredSortedVirtualList item discard', () => {
  const setup = () => {
    const onItemDiscard = vi.fn();
    const scrollable = document.createElement('div');
    document.body.append(scrollable);

    const list = createDeferredSortedVirtualList<string>({
      scrollable,
      getItemElement: () => document.createElement('li'),
      onItemDiscard,
      onListShrinked: () => {},
      requestItemForIdx: () => {},
      sortWith: (a, b) => a - b,
      itemSize: 'medium' as any
    });

    return {list, onItemDiscard};
  };

  const item = (id: string, index: number) => ({id, index, value: id});

  it('hands back an item removed by id', () => {
    const {list, onItemDiscard} = setup();
    list.addItems([item('a', 0), item('b', 1)]);

    list.removeItem('a');

    expect(onItemDiscard).toHaveBeenCalledTimes(1);
    expect(onItemDiscard).toHaveBeenCalledWith('a');
  });

  it('hands back a pinned item removed by id', () => {
    const {list, onItemDiscard} = setup();
    list.addPinnedItems([item('p', 0)]);

    expect(list.removePinnedItem('p')).toBe(true);
    expect(onItemDiscard).toHaveBeenCalledWith('p');
  });

  it('reports removals truthfully per collection', () => {
    const {list} = setup();
    list.addPinnedItems([item('p', 0)]);
    list.addItems([item('a', 0)]);

    expect(list.removeItem('p')).toBe(false);
    expect(list.removePinnedItem('a')).toBe(false);
    expect(list.removeItem('a')).toBe(true);
    expect(list.removePinnedItem('p')).toBe(true);
  });

  it('does not hand back a pinned item to a plain removeItem', () => {
    const {list, onItemDiscard} = setup();
    list.addPinnedItems([item('p', 0)]);

    list.removeItem('p');

    expect(onItemDiscard).not.toHaveBeenCalled();
    expect(list.has('p')).toBe(true);
  });

  it('hands back the value an id used to hold when it is replaced', () => {
    const {list, onItemDiscard} = setup();
    list.addItems([item('a', 0)]);

    list.addItems([{id: 'a', index: 0, value: 'a-replacement'}]);

    expect(onItemDiscard).toHaveBeenCalledTimes(1);
    expect(onItemDiscard).toHaveBeenCalledWith('a');
  });

  it('does not hand back an item re-added as the very same value', () => {
    const {list, onItemDiscard} = setup();
    const a = item('a', 0);
    list.addItems([a]);

    list.addItems([{...a, index: 5}]);

    expect(onItemDiscard).not.toHaveBeenCalled();
  });

  it('hands back everything on clear', () => {
    const {list, onItemDiscard} = setup();
    list.addPinnedItems([item('p', 0)]);
    list.addItems([item('a', 0), item('b', 1)]);

    list.clear();

    expect(onItemDiscard.mock.calls.map(([value]) => value).sort()).toEqual(['a', 'b', 'p']);
  });

  it('hands back everything on dispose', () => {
    const {list, onItemDiscard} = setup();
    list.addItems([item('a', 0), item('b', 1)]);

    list.dispose();

    expect(onItemDiscard.mock.calls.map(([value]) => value).sort()).toEqual(['a', 'b']);
  });

  it('does not report a removal of an id the list never held', () => {
    const {list, onItemDiscard} = setup();
    list.addItems([item('a', 0)]);

    expect(list.removeItem('missing')).toBe(false);
    expect(onItemDiscard).not.toHaveBeenCalled();
  });
});

describe('deferredSortedVirtualList item heights', () => {
  const settle = () => new Promise((resolve) => setTimeout(resolve, 400));

  const setup = (ids = ['a', 'b', 'c'], initiallyTall = ['b'], listOffset = 0) => {
    const scrollable = document.createElement('div');
    document.body.append(scrollable);

    const [tall, setTall] = createRoot(() => createSignal(new Set(initiallyTall)));
    const list = createDeferredSortedVirtualList<string>({
      scrollable,
      getItemElement: (value) => {
        const element = document.createElement('li');
        element.dataset.id = value;
        return element;
      },
      onListShrinked: () => {},
      requestItemForIdx: () => {},
      sortWith: (a, b) => a - b,
      itemSize: 72,
      getItemHeight: (value) => tall().has(value) ? 82 : 72,
      extraPaddingBottom: 0
    });

    // * jsdom lays nothing out: the list starts `listOffset` down what the host scrolls
    list.list.getBoundingClientRect = () => ({top: listOffset - scrollable.scrollTop}) as DOMRect;

    list.setWasAtLeastOnceFetched(true);
    list.addItems(ids.map((id, index) => ({id, index, value: id})));
    list.setTotalCount(ids.length);

    const tops = () => Object.fromEntries(
      Array.from(list.list.querySelectorAll('li')).map((element) => [element.dataset.id, element.style.top])
    );

    // * as a browser does: the list hears of a scroll from its event
    const scrollTo = (top: number) => {
      scrollable.scrollTop = top;
      scrollable.dispatchEvent(new Event('scroll'));
    };

    return {list, setTall, tops, scrollable, scrollTo};
  };

  it('puts the rows under a taller one lower by what it adds', async() => {
    const {list, tops} = setup();
    await settle();

    expect(tops()).toEqual({a: '0px', b: '72px', c: '154px'});
    expect(list.list.style.height).toBe(72 + 82 + 72 + 'px');
  });

  it('moves them back when the row is no taller any more', async() => {
    const {list, setTall, tops} = setup();
    await settle();

    setTall(new Set<string>());
    await settle();

    expect(tops()).toEqual({a: '0px', b: '72px', c: '144px'});
    expect(list.list.style.height).toBe(72 * 3 + 'px');
  });

  it('keeps the row at the top of the screen in place when a row above it changes height', async() => {
    const {setTall, scrollable, scrollTo} = setup(['a', 'b', 'c', 'd', 'e', 'f'], []);
    await settle();

    scrollTo(150);

    setTall(new Set(['a']));
    await settle();
    expect(scrollable.scrollTop).toBe(160);
    scrollTo(scrollable.scrollTop);

    setTall(new Set(['a', 'd']));
    await settle();
    expect(scrollable.scrollTop).toBe(160);

    setTall(new Set<string>());
    await settle();
    expect(scrollable.scrollTop).toBe(150);
  });

  it('finds the top of the screen in the list under whatever the host shows above it', async() => {
    const {setTall, scrollable, scrollTo} = setup(['a', 'b', 'c', 'd', 'e', 'f'], [], 100);
    await settle();

    scrollTo(250);

    setTall(new Set(['c']));
    await settle();
    expect(scrollable.scrollTop).toBe(250);
  });

  it('leaves a list scrolled to its top alone', async() => {
    const {setTall, scrollable} = setup(['a', 'b', 'c'], []);
    await settle();

    setTall(new Set(['a', 'b']));
    await settle();
    expect(scrollable.scrollTop).toBe(0);
  });

  it('keeps a restored folder position while loading pages above the visible rows', async() => {
    const {list, scrollable, scrollTo} = setup(Array.from({length: 20}, (_, i) => String(i)), []);
    list.setTotalCount(120);
    const top = 52 * 72;
    scrollTo(top);

    list.addItems(Array.from({length: 20}, (_, i) => ({id: String(i + 20), index: i + 20, value: String(i + 20)})));
    await Promise.resolve();
    expect(scrollable.scrollTop).toBe(top);
  });
});

describe('deferred sorted virtual list reveal threshold', () => {
  it('reveals nothing while the queue is empty', () => {
    expect(getNextRevealIdx([])).toBe(null);
  });

  it('reveals the whole ready batch in a single hop', () => {
    const queued = Array.from({length: 20}, (_, i) => 290 + i);
    expect(getNextRevealIdx(queued)).toBe(310);
  });

  it('does not depend on the order the rows queued themselves', () => {
    expect(getNextRevealIdx([305, 291, 300, 290])).toBe(306);
  });

  it('drains a window in one hop instead of one hop per row', () => {
    const drain = (queued: number[], step: (q: number[]) => number) => {
      let remaining = queued.slice();
      let hops = 0;
      while(remaining.length) {
        const next = step(remaining);
        remaining = remaining.filter((n) => n >= next);
        ++hops;
      }

      return hops;
    };

    const window = Array.from({length: 20}, (_, i) => 290 + i);
    const oldStep = (q: number[]) => Math.min(...q) + 1;

    expect(drain(window, oldStep)).toBe(20);
    expect(drain(window, (q) => getNextRevealIdx(q)!)).toBe(1);
  });

  it('handles a single queued row', () => {
    expect(getNextRevealIdx([7])).toBe(8);
  });

  it('handles index 0 without treating it as an empty queue', () => {
    expect(getNextRevealIdx([0])).toBe(1);
  });
});
