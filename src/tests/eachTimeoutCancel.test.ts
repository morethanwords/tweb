import {afterEach, beforeEach, expect, test, vi} from 'vitest';
import eachTimeout from '@helpers/eachTimeout';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

test('a countdown that stops itself from its own tick ticks no more', () => {
  let left = 3;
  const onEnd = vi.fn();
  const cancel = eachTimeout(() => {
    if(--left > 0) return;
    cancel();
    onEnd();
  }, () => 1000, false);

  vi.advanceTimersByTime(10_000);
  expect(onEnd).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});
