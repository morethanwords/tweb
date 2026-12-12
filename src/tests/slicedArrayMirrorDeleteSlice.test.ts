import SlicedArray from '@helpers/slicedArray';
import sliceValues from '@/tests/helpers/sliceValues';

function mirrored() {
  const worker = new SlicedArray<number>();
  const tab = new SlicedArray<number>();
  const both = (call: (sliced: SlicedArray<number>) => void) => {
    call(worker);
    call(tab);
  };

  return {worker, tab, both};
}

describe('a slice deleted in the worker', () => {
  test('goes from the tab\'s copy', () => {
    const {worker, tab, both} = mirrored();
    both((sliced) => sliced.insertSlice([105, 104]));
    both((sliced) => sliced.insertSlice([100, 99, 98]));

    const stale = worker.first;
    worker.deleteSlice(stale);
    tab.deleteSlice(structuredClone([...stale]) as any);

    expect(sliceValues(tab)).toEqual(sliceValues(worker));
    expect(sliceValues(tab)).toEqual([[100, 99, 98]]);
  });

  test('takes nothing else when the tab has no such slice', () => {
    const {tab, both} = mirrored();
    both((sliced) => sliced.insertSlice([100, 99, 98]));

    tab.deleteSlice([100, 99] as any);

    expect(sliceValues(tab)).toEqual([[100, 99, 98]]);
  });
});
