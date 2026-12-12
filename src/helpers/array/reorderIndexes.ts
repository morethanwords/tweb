/**
 * The indexes `items` already hold, redealt so they end up in the order of `keys`: no fresh indexes are needed, so a manual
 * reorder shows before any round trip. Returns `undefined` when a key is not in the list.
 */
export default function reorderIndexes<Id>(
  items: {id: Id, index: number}[],
  keys: Id[],
  descending?: boolean
): number[] {
  const byId = new Map<Id, number>();
  for(const {id, index} of items) {
    if(!byId.has(id)) {
      byId.set(id, index);
    }
  }

  const indexes: number[] = [];
  for(const key of keys) {
    const index = byId.get(key);
    if(index === undefined) {
      return;
    }

    indexes.push(index);
  }

  return indexes.sort((a, b) => descending ? b - a : a - b);
}
