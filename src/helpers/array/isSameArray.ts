/** Whether two arrays hold the same items, the very same, in the same order. */
export default function isSameArray<T>(a: readonly T[], b: readonly T[]) {
  return a === b || (a.length === b.length && a.every((item, idx) => item === b[idx]));
}
