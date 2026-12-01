import pause from '@helpers/schedulers/pause';
import deferredPromise from '@helpers/cancellablePromise';
import {SequentialCursorFetcher, SequentialCursorFetcherResult} from '@helpers/sequentialCursorFetcher';

/**
 * One loop fetches at a time. A reset (the list starts over) while a fetch is on its way hands the fetching to a loop
 * of the new list; the loop of the old one is over once its answer comes, and takes nothing of the new list's state.
 */

function make() {
  const pending: ReturnType<typeof deferredPromise<SequentialCursorFetcherResult<number>>>[] = [];
  const fetcher = vi.fn((_cursor: number | undefined) => {
    const deferred = deferredPromise<SequentialCursorFetcherResult<number>>();
    pending.push(deferred);
    return deferred;
  });
  return {fetcher, pending, fetching: new SequentialCursorFetcher<number>(fetcher)};
}

test('keeps one loop while a reset list fetches, whatever the old loop does', async() => {
  const {fetcher, pending, fetching} = make();
  fetching.fetchUntil(10);
  expect(fetcher).toHaveBeenCalledTimes(1);

  fetching.reset();
  fetching.fetchUntil(10);
  expect(fetcher).toHaveBeenCalledTimes(2);

  // * the old list's answer comes: its loop ends, and the new list's one is still the only one
  pending[0].resolve({cursor: 1, count: 0});
  await pause(0);
  fetching.fetchUntil(20);

  expect(fetcher).toHaveBeenCalledTimes(2);
});

test('does not take the old list\'s answer into the new one', async() => {
  const {fetcher, pending, fetching} = make();
  fetching.fetchUntil(10);
  fetching.reset();
  fetching.fetchUntil(10);

  pending[0].resolve({cursor: 7, count: 5});
  await pause(0);
  expect(fetcher).toHaveBeenCalledTimes(2);

  pending[1].resolve({cursor: 3, count: 5});
  await pause(0);
  expect(fetcher).toHaveBeenCalledTimes(3);
  expect(fetcher).toHaveBeenLastCalledWith(3);
});
