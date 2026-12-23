/**
 * Throttles an asynchronous function by caching its result for a specified duration.
 *
 * If the same arguments (as determined by `getKeyFromArgs`) are passed in again within `timeoutMs`,
 * the cached Promise result is returned instead of re-invoking the function.
 * After `timeoutMs` milliseconds, the cache entry is invalidated automatically.
 */
export default function memoizeAsyncWithTTL<Callback extends(...args: any[]) => Promise<any>>(
  callback: Callback,
  getKeyFromArgs: (args: Parameters<Callback>) => any,
  timeoutMs: number
) {
  type Args = Parameters<Callback>;

  const cachedResultsMap = new Map<any, ReturnType<Callback>>;

  return (...args: Args) => {
    const key = getKeyFromArgs(args);
    if(cachedResultsMap.has(key)) return cachedResultsMap.get(key);

    const promise = callback(...args).finally(() => {
      self.setTimeout(() => {
        cachedResultsMap.delete(key);
      }, timeoutMs);
    }) as ReturnType<Callback>;

    cachedResultsMap.set(key, promise);

    return promise;
  };
}
