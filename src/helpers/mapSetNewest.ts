/**
 * Sets `key` to `value` as the newest entry of `map` (moved to its end if it was there), then lets go of the oldest
 * entries past `limit`.
 */
export default function mapSetNewest<K, V>(map: Map<K, V>, key: K, value: V, limit = Infinity) {
  map.delete(key);
  map.set(key, value);
  trimMapOldest(map, limit);
}

/** Lets go of the oldest entries of `map` (the first set) past `limit`. */
export function trimMapOldest(map: Map<unknown, unknown>, limit: number) {
  while(map.size > limit) map.delete(map.keys().next().value);
}
