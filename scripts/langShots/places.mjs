// * no `import.meta` here, nor in what it imports: Playwright takes this file as CommonJS
const OVERLAP = 0.2;

// * a text, or an attribute whose text is painted (a placeholder); a run from before `drawn` goes by the attribute
const DRAWN_ATTRS = new Set(['placeholder', 'data-placeholder']);
export const isPainted = (occurrence) => occurrence.kind === 'text' || (occurrence.drawn ?? DRAWN_ATTRS.has(occurrence.attr));

// * the places are in CSS pixels, a screenshot taken at a device scale of 2 has two of its own to one of them
export const scaled = ({x, y, w, h}, scale) => ({x: x * scale, y: y * scale, w: w * scale, h: h * scale});

/** A place worth tagging: on the screenshot whole, drawn as text and not cut. */
export function isShowable(occurrence, shotSize) {
  const {visible, inViewport, truncated, covered, moved, bbox} = occurrence;
  if(!visible || !inViewport || truncated || covered || moved || !isPainted(occurrence)) return false;
  return bbox.w >= 2 && bbox.h >= 2 && bbox.x >= -1 && bbox.y >= -1 && bbox.x + bbox.w <= shotSize.w + 1 && bbox.y + bbox.h <= shotSize.h + 1;
}

function overlapShare(a, b) {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h / Math.min(a.w * a.h, b.w * b.h) : 0;
}

/**
 * Places whose text box overlaps another key's: one is drawn over the other (a menu over a menu, a popup over a
 * list), and the scan cannot tell which is on top, so neither is a picture of its key on this screen. A key nested in
 * another lies inside it by design.
 */
export function overlapped(occurrences) {
  const out = new Set();
  const sorted = [...occurrences].sort((a, b) => a.bbox.x - b.bbox.x);
  for(let i = 0; i < sorted.length; ++i) {
    const a = sorted[i];
    for(let j = i + 1; j < sorted.length && sorted[j].bbox.x < a.bbox.x + a.bbox.w; ++j) {
      const b = sorted[j];
      if(a.key === b.key || a.parentKey === b.key || b.parentKey === a.key) continue;
      if(overlapShare(a.bbox, b.bbox) > OVERLAP) {
        out.add(a);
        out.add(b);
      }
    }
  }

  return out;
}
