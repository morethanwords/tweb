import {expect, test, vi} from 'vitest';
import asyncThrottle from '@helpers/schedulers/asyncThrottle';
import pause from '@helpers/schedulers/pause';
import collectUnhandledRejections from '@/tests/helpers/collectUnhandledRejections';
import deferred from '@/tests/helpers/deferred';

test('a run that failed does not stop the next ones', async() => {
  const failure = new Error('write failed');
  const callback = vi.fn<() => Promise<void>>()
  .mockRejectedValueOnce(failure)
  .mockResolvedValue(undefined);
  const throttled = asyncThrottle(callback, 0);

  const unhandled = await collectUnhandledRejections(async() => {
    throttled();
    await pause(10);
  });
  expect(callback).toHaveBeenCalledTimes(1);
  expect(unhandled).toEqual([failure]);

  throttled();
  await pause(10);
  expect(callback).toHaveBeenCalledTimes(2);
});

test('a call made while a run was failing gets a run of its own', async() => {
  const firstRun = deferred();
  const callback = vi.fn<(value: number) => Promise<void>>()
  .mockReturnValueOnce(firstRun.promise)
  .mockResolvedValue(undefined);
  const throttled = asyncThrottle(callback, 0);

  throttled(1);
  await pause(10);
  throttled(2);

  await collectUnhandledRejections(async() => {
    firstRun.reject(new Error('write failed'));
    await pause(10);
  });
  expect(callback).toHaveBeenCalledTimes(2);
  expect(callback).toHaveBeenLastCalledWith(2);
});
