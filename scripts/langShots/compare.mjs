import {isCut} from './analyze.mjs';

/**
 * Pairs the places of two runs by (screenId, key, text or which attribute, ordinal of those on that screen in the scan's
 * document order, which a translation does not change, as it changes where on the screen things stand).
 * `base` is the reference run (English), `other` the run under test (a translation).
 */
function indexScreens(screens) {
  const map = new Map();
  for(const screen of screens) {
    const perKey = new Map();
    for(const occurrence of screen.occurrences) {
      const id = `${screen.screenId}\n${occurrence.key}\n${occurrence.attr ?? occurrence.kind}`;
      const ordinal = perKey.get(id) ?? 0;
      perKey.set(id, ordinal + 1);
      map.set(`${id}\n${ordinal}`, {screen, occurrence});
    }
  }

  return map;
}

const brief = ({screen, occurrence}) => ({
  screenId: screen.screenId,
  item: screen.item,
  viewport: screen.viewport.name,
  key: occurrence.key,
  form: occurrence.form,
  text: occurrence.text.slice(0, 200),
  bbox: occurrence.bbox,
  visible: occurrence.visible,
  truncated: occurrence.truncated,
  truncation: occurrence.truncation,
  overflowPx: occurrence.overflowPx,
  slotWidth: occurrence.slot.width,
  lines: occurrence.slot.lines
});

export function compareRuns(baseScreens, otherScreens) {
  const base = indexScreens(baseScreens);
  const other = indexScreens(otherScreens);
  const otherScreenIds = new Set(otherScreens.map((screen) => screen.screenId));

  const truncatedOnlyInOther = [];
  const truncatedOnlyInBase = [];
  const notRenderedInOther = [];
  const widthDelta = [];
  const baseTruncatedKeys = new Set();
  // * over the screens both runs have, as the new ones are counted below
  for(const {screen, occurrence} of base.values()) {
    if(otherScreenIds.has(screen.screenId) && isCut(occurrence)) {
      baseTruncatedKeys.add(occurrence.key);
    }
  }

  const newTruncationKeys = new Set();
  let paired = 0;
  for(const [id, b] of base) {
    const o = other.get(id);
    if(!o) {
      if(b.occurrence.visible && otherScreenIds.has(b.screen.screenId)) {
        notRenderedInOther.push(brief(b));
      }

      continue;
    }

    paired++;
    if(b.occurrence.visible && !o.occurrence.visible) {
      notRenderedInOther.push(brief(b));
      continue;
    }

    const bTruncated = isCut(b.occurrence);
    const oTruncated = isCut(o.occurrence);
    if(oTruncated && !bTruncated) {
      truncatedOnlyInOther.push({...brief(o), baseText: b.occurrence.text.slice(0, 200)});
    } else if(bTruncated && !oTruncated) {
      truncatedOnlyInBase.push({...brief(o), baseText: b.occurrence.text.slice(0, 200)});
    }

    // * an attribute's box is its element's, not its text's
    if(b.occurrence.kind === 'text' && b.occurrence.visible && o.occurrence.visible && b.occurrence.bbox.w > 0) {
      widthDelta.push({
        ...brief(o),
        baseText: b.occurrence.text.slice(0, 200),
        baseWidth: b.occurrence.bbox.w,
        width: o.occurrence.bbox.w,
        delta: o.occurrence.bbox.w - b.occurrence.bbox.w,
        ratio: o.occurrence.bbox.w / b.occurrence.bbox.w
      });
    }
  }

  // * of the screens both runs have: a screen the base lacks has nothing to compare with
  const baseScreenIds = new Set(baseScreens.map((screen) => screen.screenId));
  for(const {screen, occurrence} of other.values()) {
    if(baseScreenIds.has(screen.screenId) && isCut(occurrence) && !baseTruncatedKeys.has(occurrence.key)) {
      newTruncationKeys.add(occurrence.key);
    }
  }

  const byOverflow = (a, b) => (b.overflowPx ?? 0) - (a.overflowPx ?? 0);
  return {
    paired,
    truncatedOnlyInOther: truncatedOnlyInOther.sort(byOverflow),
    truncatedOnlyInBase,
    newTruncationKeys: [...newTruncationKeys].sort(),
    notRenderedInOther,
    widthDelta: widthDelta.sort((a, b) => b.delta - a.delta)
  };
}
