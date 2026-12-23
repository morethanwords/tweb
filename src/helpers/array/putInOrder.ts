export default function putInOrder<T, K = T>(
  items: T[],
  order: K[],
  getKey: (item: T) => K = (item) => item as any as K
): T[] {
  const byKey = new Map(items.map((item) => [getKey(item), item]));
  const ordered: T[] = [];
  for(const key of order) {
    if(byKey.has(key)) {
      ordered.push(byKey.get(key));
      byKey.delete(key);
    }
  }

  return ordered.concat(items.filter((item) => byKey.has(getKey(item))));
}
