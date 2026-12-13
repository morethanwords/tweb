/** A copy of the set with `item` in it or out of it, the other way from how it was. */
export default function toggleInSet<T>(set: ReadonlySet<T>, item: T) {
  const next = new Set(set);
  if(!next.delete(item)) {
    next.add(item);
  }

  return next;
}
