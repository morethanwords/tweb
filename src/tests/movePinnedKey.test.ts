import {describe, expect, it} from 'vitest';
import movePinnedKey from '@appManagers/utils/dialogs/movePinnedKey';

const ORDER = [1, 2, 3, 4];

describe('movePinnedKey', () => {
  it('puts the moved key after the one it now follows', () => {
    expect(movePinnedKey(ORDER, 1, 2, 3)).toEqual([2, 1, 3, 4]);
  });

  it('puts it before the one below when nothing is above it', () => {
    expect(movePinnedKey(ORDER, 3, undefined, 1)).toEqual([3, 1, 2, 4]);
  });

  it('keeps a pin the drag never saw where it was', () => {
    expect(movePinnedKey([1, 2, 3], 3, undefined, 1)).toEqual([3, 1, 2]);
    expect(movePinnedKey([1, 2, 3], 1, 3, undefined)).toEqual([2, 3, 1]);
  });

  it('answers nothing when the moved dialog is not pinned any more', () => {
    expect(movePinnedKey(ORDER, 5, 1, 2)).toBeUndefined();
  });

  it('answers nothing when the neighbour it was put next to is gone', () => {
    expect(movePinnedKey(ORDER, 1, 9, 3)).toBeUndefined();
    expect(movePinnedKey(ORDER, 1, undefined, 9)).toBeUndefined();
  });

  it('leaves the order it was given alone', () => {
    const order = ORDER.slice();
    movePinnedKey(order, 1, 2, 3);
    expect(order).toEqual(ORDER);
  });
});
