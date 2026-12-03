/* a box by its sides, in one space (a DOMRect is one): DOMRectMinified */

export const boxWidth = (box: DOMRectMinified) => box.right - box.left;
export const boxHeight = (box: DOMRectMinified) => box.bottom - box.top;
export const centerX = (box: DOMRectMinified) => (box.left + box.right) / 2;
export const centerY = (box: DOMRectMinified) => (box.top + box.bottom) / 2;

/** the least box that holds all of `boxes`: one pass, nothing allocated but the box (a table's selection asks per cell) */
export function boxAround(boxes: DOMRectMinified[]): DOMRectMinified {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for(const box of boxes) {
    if(box.left < left) left = box.left;
    if(box.top < top) top = box.top;
    if(box.right > right) right = box.right;
    if(box.bottom > bottom) bottom = box.bottom;
  }

  return {left, top, right, bottom};
}

/** a `clip-path` that cuts each side in by as much as `sides` says, its corners rounded by `round` (CSS radii) */
export function insetClipPathOf(sides: DOMRectMinified, round?: string) {
  return `inset(${sides.top}px ${sides.right}px ${sides.bottom}px ${sides.left}px${round ? ' round ' + round : ''})`;
}

/** a `clip-path` that cuts `outer` down to `inner`, the two in one space, its corners rounded by `round` (CSS radii) */
export function insetClipPath(inner: DOMRectMinified, outer: DOMRectMinified, round?: string) {
  return insetClipPathOf({
    top: inner.top - outer.top,
    right: outer.right - inner.right,
    bottom: outer.bottom - inner.bottom,
    left: inner.left - outer.left
  }, round);
}
