/**
 * A request kept in a map while it is on its way, and forgotten once it settles - answered or failed - if the map
 * still keeps this very one (a newer request for the key stays): the next ask makes a new request. What it opens can
 * be kept longer: until `until` settles (a form, until it is closed).
 */
export default function forgetSettledRequest<K, T>(
  map: Pick<Map<K, Promise<T>>, 'get' | 'delete'>,
  key: K,
  promise: Promise<T>,
  until: Promise<unknown> = promise
): Promise<T> {
  const forget = () => {
    if(map.get(key) === promise) {
      map.delete(key);
    }
  };
  until.then(forget, forget);

  return promise;
}
