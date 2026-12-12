import pause from '@helpers/schedulers/pause';
import deferredPromise from '@helpers/cancellablePromise';
import {SequentialCursorFetcher, SequentialCursorFetcherResult} from '@helpers/sequentialCursorFetcher';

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
