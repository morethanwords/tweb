export default function toggleInSet<T>(set: ReadonlySet<T>, item: T) {
  const next = new Set(set);
  if(!next.delete(item)) {
    next.add(item);
  }

  return next;
}
