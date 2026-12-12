export type PinnedKey = PeerId | number;

/**
 * Puts `key` back into a list's pinned order by the neighbour it ended up next to, not by distance: a hand reorder only knows the rows on screen,
 * while the stored order can hold pins with no row (a folded Community's member chats). Returns `undefined` when the pins it was about are not in `order` any more
 */
export default function movePinnedKey(
  order: PinnedKey[],
  key: PinnedKey,
  above: PinnedKey,
  below: PinnedKey
) {
  const without = order.filter((pinned) => pinned !== key);
  if(without.length === order.length) {
    return;
  }

  const hasAbove = above !== undefined;
  const at = without.indexOf(hasAbove ? above : below);
  if(at === -1) {
    return;
  }

  without.splice(hasAbove ? at + 1 : at, 0, key);
  return without;
}
