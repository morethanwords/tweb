/** Forgets a request kept in a map once it settles, if the map still holds this very one; `until` keeps it longer. */
export default function forgetSettledRequest<K, T>(
  map: Pick<Map<K, Promise<T>>, 'get' | 'delete'>,
  key: K,
  promise: Promise<T>,
  until?: Promise<unknown>
): Promise<T>;
export default function forgetSettledRequest<K, V>(
  map: Pick<Map<K, V>, 'get' | 'delete'>,
  key: K,
  entry: V,
  until: Promise<unknown>
): V;
export default function forgetSettledRequest<K, V>(
  map: Pick<Map<K, V>, 'get' | 'delete'>,
  key: K,
  entry: V,
  until: Promise<unknown> = entry as Promise<unknown>
): V {
  const forget = () => {
    if(map.get(key) === entry) {
      map.delete(key);
    }
  };
  until.then(forget, forget);

  return entry;
}
