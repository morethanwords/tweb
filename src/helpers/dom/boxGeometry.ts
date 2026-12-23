
export const boxWidth = (box: DOMRectMinified) => box.right - box.left;
export const boxHeight = (box: DOMRectMinified) => box.bottom - box.top;
export const centerX = (box: DOMRectMinified) => (box.left + box.right) / 2;
export const centerY = (box: DOMRectMinified) => (box.top + box.bottom) / 2;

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

export function insetClipPathOf(sides: DOMRectMinified, round?: string) {
  return `inset(${sides.top}px ${sides.right}px ${sides.bottom}px ${sides.left}px${round ? ' round ' + round : ''})`;
}

export function insetClipPath(inner: DOMRectMinified, outer: DOMRectMinified, round?: string) {
  return insetClipPathOf({
    top: inner.top - outer.top,
    right: outer.right - inner.right,
    bottom: outer.bottom - inner.bottom,
    left: inner.left - outer.left
  }, round);
}
