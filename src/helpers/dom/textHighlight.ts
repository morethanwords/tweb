/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

/** Highlights text in arbitrary rendered DOM through live `Range`s over the container's text nodes, so entities, custom emoji, spoilers and code stay untouched. Default: the CSS Custom Highlight API (glyph-high boxes, gaps between wrapped lines); `lineBoxes`: an overlay in the container with one full-line-height box per line (needs a positioned container that paints its background below its text). A highlight re-finds its text when the container mutates or is re-laid out, and is dropped once the container has left the document for good. */

import IS_TEXT_HIGHLIGHT_SUPPORTED from '@environment/textHighlightSupport';
import {animateValue} from '@helpers/animateValue';
import liteMode from '@helpers/liteMode';
import throttleWithRaf from '@helpers/schedulers/throttleWithRaf';
import escapeRegExp from '@helpers/string/escapeRegExp';
import {hotEffect} from '@helpers/hotModule';
import highlightCss from '@helpers/dom/textHighlight.scss?inline';
import {boxAround} from '@helpers/dom/boxGeometry';

export type TextHighlightMatch = {
  type: 'search',
  query: string
} | {
  type: 'quote',
  text: string,
  offset?: number,
  /** the quote as the message's own texts read it, where `text` is it as drawn: a rich quote's fragments, an emoji not completed */
  source?: string
};

export type TextHighlightOptions = {
  container: HTMLElement,
  match: TextHighlightMatch,
  skip?: string,
  observe?: boolean,
  /**
   * Paint full line boxes through a DOM overlay prepended to `container` instead of the
   * glyph-high `::highlight()` boxes. The container must be positioned (the overlay is
   * `position: absolute` at `z-index: -1`, i.e. below the text and above the background of the
   * nearest stacking context) — true for a bubble's `.message`.
   */
  lineBoxes?: boolean,
  animateIn?: boolean
};

export type TextLineBox = {
  left: number,
  top: number,
  width: number,
  height: number
};

export interface TextHighlight {
  readonly found: boolean;
  fadeOut(duration?: number): void;
  dispose(): void;
}

export type TextSpan = [start: number, end: number];

export type TextSegment = {
  node: Node,
  start: number,
  end: number,
  atomic: boolean
};

type HighlightKind = TextHighlightMatch['type'];

const HIGHLIGHT_NAMES: {[type in HighlightKind]: string} = {
  search: 'tg-search',
  quote: 'tg-quote'
};

// a quote must win over a search match painted in the same message
const HIGHLIGHT_PRIORITIES: {[type in HighlightKind]: number} = {
  search: 1,
  quote: 2
};

export type TextMaskKind = 'hidden' | 'volatile';
const MASK_HIGHLIGHTS: {[kind in TextMaskKind]: {name: string, priority: number}} = {
  hidden: {name: 'tg-mask', priority: 3},
  volatile: {name: 'tg-volatile', priority: 0}
};

const OPACITY_PROPERTY = '--text-highlight-opacity';
const FADE_DURATION = 400;

const OVERLAY_CLASS = 'text-highlight-overlay';
const OVERLAY_BOX_CLASS = 'text-highlight-overlay-box';
const OVERLAY_INTRO_CLASS = 'is-intro';
const OVERLAY_APPEARING_CLASS = 'is-appearing';
const OVERLAY_NARROWING_CLASS = 'is-narrowing';
const LINE_BOX_SNAP = 3;
const NARROW_APPEAR = 200;
const NARROW_HOLD = 300;
const NARROW_DURATION = 400;

/** elements `extractText` reads as their text (`alt` / `data-sticker-emoji`) instead of what they hold */
const TEXT_STANDING_SELECTOR = '[data-sticker-emoji], img[alt]:not([alt=""])';

/** icons are text glyphs in a private-use range — never part of the searchable text */
const DEFAULT_SKIP = `.tgico, .${OVERLAY_CLASS}`;

export const WORD_CHARACTER = '\\p{L}\\p{N}\\p{M}';
const WORD_START = `(?<![${WORD_CHARACTER}])`;

export function getTextSkip(skip?: string) {
  return skip ? `${DEFAULT_SKIP}, ${skip}` : DEFAULT_SKIP;
}

const getMathSource = (element: HTMLElement) => {
  const {dataset} = element;
  return ('inlineMath' in dataset || 'blockMath' in dataset) && dataset.source;
};

export function extractText(root: HTMLElement, skip = DEFAULT_SKIP, {sourceText}: {sourceText?: boolean} = {}) {
  const segments: TextSegment[] = [];
  let text = '';

  const push = (node: Node, value: string, atomic: boolean) => {
    if(!value) {
      return;
    }

    segments.push({node, start: text.length, end: text.length + value.length, atomic});
    text += value;
  };

  const visit = (node: Node) => {
    if(node.nodeType === Node.TEXT_NODE) {
      push(node, (node as Text).data, false);
      return;
    }

    if(node.nodeType !== Node.ELEMENT_NODE) {
      return;
    }

    const element = node as HTMLElement;
    if(element.matches(skip)) {
      return;
    }

    const alt = (sourceText && (element.dataset.originalText || getMathSource(element))) ||
      element.dataset.stickerEmoji ||
      (element as HTMLImageElement).alt;
    if(alt) {
      push(element, alt, true);
      return;
    }

    for(let child = node.firstChild; child; child = child.nextSibling) {
      visit(child);
    }
  };

  visit(root);
  return {text, segments};
}

function execAll(regExp: RegExp, text: string) {
  const spans: TextSpan[] = [];
  let match: RegExpExecArray;
  while((match = regExp.exec(text)) !== null) {
    if(!match[0].length) {
      ++regExp.lastIndex;
      continue;
    }

    spans.push([match.index, match.index + match[0].length]);
  }

  return spans;
}

function mergeSpans(spans: TextSpan[]) {
  spans.sort((a, b) => a[0] - b[0]);
  const merged: TextSpan[] = [];
  for(const span of spans) {
    const last = merged[merged.length - 1];
    if(last && span[0] < last[1]) {
      last[1] = Math.max(last[1], span[1]);
    } else {
      merged.push([span[0], span[1]]);
    }
  }

  return merged;
}

// Desktop search falls back to shorter word prefixes down to half the word.
export function findSearchSpans(text: string, query: string): TextSpan[] {
  query = query.trim();
  if(!query || !text) {
    return [];
  }

  const phrase = execAll(new RegExp(`${WORD_START}${escapeRegExp(query)}(?![${WORD_CHARACTER}])`, 'giu'), text);
  if(phrase.length) {
    return mergeSpans(phrase);
  }

  const spans: TextSpan[] = [];
  const words = query.split(new RegExp(`[^${WORD_CHARACTER}]+`, 'u')).filter(Boolean);
  for(const word of words) {
    const minLength = Math.ceil(word.length / 2);
    for(let length = word.length; length >= minLength; --length) {
      const prefix = escapeRegExp(word.slice(0, length));
      const found = execAll(new RegExp(`${WORD_START}${prefix}[${WORD_CHARACTER}]*`, 'giu'), text);
      if(found.length) {
        spans.push(...found);
        break;
      }
    }
  }

  return mergeSpans(spans);
}

function findNearest(text: string, needle: string, hint: number): TextSpan | undefined {
  hint = Math.max(0, Math.min(hint, text.length));
  const after = text.indexOf(needle, hint);
  const before = text.lastIndexOf(needle, hint);
  if(after === -1 && before === -1) {
    return;
  }

  const start = after === -1 ? before :
    before === -1 ? after :
      (hint - before <= after - hint ? before : after);
  return [start, start + needle.length];
}

/**
 * The quote is a verbatim slice of the message text, `offset` is where it started there. The
 * rendered text may differ slightly (dropped line breaks around block quotes, media captions
 * preceded by a file name, an emoji completed by its variation selector …), hence the occurrence
 * nearest to the offset, of the exact text or of the text whitespace and variation selectors aside.
 */
export function findQuoteSpan(text: string, quote: string, offset = 0): TextSpan | undefined {
  if(!quote || !text) {
    return;
  }

  const exact = findNearest(text, quote, offset);
  const loose = findLooseQuoteSpan(text, quote, offset);
  // * the one nearer to where the quote started: an exact one elsewhere is another place of the same text
  return exact && loose && Math.abs(loose[0] - offset) < Math.abs(exact[0] - offset) ? loose : exact ?? loose;
}

function findLooseQuoteSpan(text: string, quote: string, offset: number): TextSpan | undefined {
  const needle = quote.replace(/[\s\ufe0f]+/g, '');
  if(!needle) {
    return;
  }

  const map: number[] = [];
  let stripped = '';
  let strippedHint = 0;
  for(let i = 0; i < text.length; ++i) {
    if(i === offset) {
      strippedHint = stripped.length;
    }

    if(!/[\s\ufe0f]/.test(text[i])) {
      map.push(i);
      stripped += text[i];
    }
  }

  if(offset >= text.length) {
    strippedHint = stripped.length;
  }

  const found = findNearest(stripped, needle, strippedHint);
  return found && [map[found[0]], map[found[1] - 1] + 1];
}

export function findSpans(text: string, match: TextHighlightMatch): TextSpan[] {
  if(match.type === 'search') {
    return findSearchSpans(text, match.query);
  }

  const span = findQuoteSpan(text, match.text, match.offset);
  return span ? [span] : [];
}

export function computeRanges(container: HTMLElement, match: TextHighlightMatch, skip?: string) {
  // * a quote is a slice of the message's text: what is drawn otherwise (a date in local time, a formula) is found as
  // * the text it stands for
  const {text, segments} = extractText(container, getTextSkip(skip), {sourceText: match.type === 'quote'});
  const ranges: Range[] = [];
  if(!segments.length) {
    return ranges;
  }

  let index = 0;
  for(const [start, end] of findSpans(text, match)) {
    while(index < segments.length && segments[index].end <= start) {
      ++index;
    }

    const startSegment = segments[index];
    if(!startSegment) {
      break;
    }

    let endIndex = index;
    while(segments[endIndex].end < end && endIndex + 1 < segments.length) {
      ++endIndex;
    }

    const endSegment = segments[endIndex];
    const range = new Range();
    if(startSegment.atomic) range.setStartBefore(startSegment.node);
    else range.setStart(startSegment.node, start - startSegment.start);
    if(endSegment.atomic) range.setEndAfter(endSegment.node);
    else range.setEnd(endSegment.node, Math.min(end, endSegment.end) - endSegment.start);
    ranges.push(range);
  }

  return ranges;
}

export function findTextRect(container: HTMLElement, match: TextHighlightMatch, skip?: string) {
  const [range] = computeRanges(container, match, skip);
  const rect = range?.getBoundingClientRect();
  return rect?.height ? rect : undefined;
}

export function computeLineBoxes(ranges: Range[], origin: DOMRect, lineHeight: number, scale = {x: 1, y: 1}): TextLineBox[] {
  type Edges = {left: number, right: number, top: number, bottom: number};
  const fragments: Edges[] = [];
  for(const range of ranges) {
    for(const rect of range.getClientRects()) {
      if(!rect.width || !rect.height) {
        continue;
      }

      const top = (rect.top - origin.top) / scale.y, bottom = (rect.bottom - origin.top) / scale.y;
      const extra = Math.max(0, lineHeight - (bottom - top)) / 2;
      fragments.push({
        left: (rect.left - origin.left) / scale.x,
        right: (rect.right - origin.left) / scale.x,
        top: top - extra,
        bottom: bottom + extra
      });
    }
  }

  fragments.sort((a, b) => (a.top - b.top) || (a.left - b.left));

  const boxes: Edges[] = [];
  for(const fragment of fragments) {
    const last = boxes[boxes.length - 1];
    if(last) {
      const overlap = Math.min(last.bottom, fragment.bottom) - Math.max(last.top, fragment.top);
      const sameLine = overlap >= Math.min(last.bottom - last.top, fragment.bottom - fragment.top) / 2;
      if(sameLine && fragment.left <= last.right + 1 && fragment.right >= last.left - 1) {
        Object.assign(last, boxAround([last, fragment]));
        continue;
      }
    }

    boxes.push({...fragment});
  }

  for(let i = 1; i < boxes.length; ++i) {
    const previous = boxes[i - 1], box = boxes[i];
    const gap = box.top - previous.bottom;
    if(gap > 0 && gap < LINE_BOX_SNAP) {
      const middle = (previous.bottom + box.top) / 2;
      previous.bottom = box.top = middle;
    }
  }

  return boxes.map((box) => ({
    left: box.left,
    top: box.top,
    width: box.right - box.left,
    height: box.bottom - box.top
  }));
}

export function computeFullRanges(container: HTMLElement, skip?: string) {
  const {segments} = extractText(container, getTextSkip(skip));
  // * an inert part is not shown (a collapsed details): its text is clipped where it is laid out, and its line boxes
  // * would pile up over what is shown there
  const hidden = Array.from(container.querySelectorAll('[inert]'));
  const ranges: Range[] = [];
  let first: TextSegment, last: TextSegment;
  const flush = () => {
    if(!first) {
      return;
    }

    const range = new Range();
    if(first.atomic) range.setStartBefore(first.node);
    else range.setStart(first.node, 0);
    if(last.atomic) range.setEndAfter(last.node);
    else range.setEnd(last.node, last.end - last.start);
    ranges.push(range);
    first = last = undefined;
  };

  for(const segment of segments) {
    if(hidden.some((element) => element.contains(segment.node))) {
      flush();
      continue;
    }

    first ??= segment;
    last = segment;
  }

  flush();
  return ranges;
}

export function computeNarrowing(full: TextLineBox[], targets: TextLineBox[]) {
  const ends: TextLineBox[] = [];
  const claimed = new Set<TextLineBox>();
  const first = targets[0];
  for(const box of full) {
    const bottom = box.top + box.height;
    const onLine = targets.find((target) => {
      const overlap = Math.min(bottom, target.top + target.height) - Math.max(box.top, target.top);
      return overlap >= Math.min(box.height, target.height) / 2;
    });

    if(onLine) {
      claimed.add(onLine);
      ends.push(onLine);
      continue;
    }

    const above = [...targets].reverse().find((target) => target.top < box.top);
    const anchor = above || first;
    const edge = above ? above.top + above.height : first.top;
    ends.push({left: anchor.left, top: edge, width: anchor.width, height: 0});
  }

  return {ends, extra: targets.filter((target) => !claimed.has(target))};
}

const registryHighlights = new Map<HighlightKind, Highlight>();
let releaseSearchSheet: () => void;
let styleRemovalQueued = false;

type SheetHold = {style: HTMLStyleElement, count: number};
const highlightSheets = new WeakMap<Document, SheetHold>();

function retainHighlightSheet(doc: Document) {
  let hold = highlightSheets.get(doc);
  if(!hold) {
    const style = doc.createElement('style');
    style.dataset.textHighlight = '';
    highlightSheets.set(doc, hold = {style, count: 0});
  }

  const {style} = hold;
  if(style.textContent !== highlightCss) style.textContent = highlightCss;
  if(!style.isConnected) doc.head.append(style);
  ++hold.count;
  const held = hold;
  let released = false;
  return () => {
    if(released) return;
    released = true;
    if(!--held.count) held.style.remove();
  };
}

function getRegistryHighlight(type: HighlightKind) {
  let highlight = registryHighlights.get(type);
  if(!highlight) {
    highlight = new Highlight();
    highlight.priority = HIGHLIGHT_PRIORITIES[type];
    registryHighlights.set(type, highlight);
  }

  return highlight;
}

function hasCssRanges() {
  for(const highlight of registryHighlights.values()) {
    if(highlight.size > 0) return true;
  }
  return false;
}

function syncCssHighlights() {
  for(const [type, highlight] of registryHighlights) {
    const name = HIGHLIGHT_NAMES[type];
    if(highlight.size > 0) {
      if(CSS.highlights.get(name) !== highlight) CSS.highlights.set(name, highlight);
    } else if(CSS.highlights.get(name) === highlight) {
      CSS.highlights.delete(name);
    }
  }

  if(hasCssRanges()) {
    releaseSearchSheet ??= retainHighlightSheet(document);
  } else if(releaseSearchSheet && !styleRemovalQueued) {
    // Replacing a query commonly disposes the previous handle before creating the next one.
    // Keep the same sheet for that transaction; remove it before paint if no new match replaced it.
    styleRemovalQueued = true;
    queueMicrotask(() => {
      styleRemovalQueued = false;
      if(hasCssRanges()) return;
      releaseSearchSheet?.();
      releaseSearchSheet = undefined;
    });
  }
}

function createOwnedRanges() {
  let ranges: Range[] = [];
  return (highlight: Highlight | undefined, next: Range[]) => {
    for(const range of ranges) {
      highlight?.delete(range);
    }

    ranges = next.slice();
    for(const range of ranges) {
      highlight?.add(range);
    }
  };
}

function createRegistryRanges(type: HighlightKind) {
  const highlight = getRegistryHighlight(type);
  const replace = createOwnedRanges();
  const set = (next: Range[]) => {
    replace(highlight, next);
    syncCssHighlights();
  };

  return {
    set,
    dispose() {
      set([]);
    }
  };
}

// HMR retains the ranges and their owners; refresh only their CSS, without adding a second sheet.
hotEffect(import.meta.hot, () => {
  syncCssHighlights();
  return () => {
    releaseSearchSheet?.();
    releaseSearchSheet = undefined;
  };
});

// * every live highlight, so the ones whose container silently left the document (a cleared
// * search list, an ejected bubble) can be released without a hook at each call site
const instances = new Set<TextHighlighter>();

/**
 * Finds the text of every highlight inside `root` again. Its ranges collapse when an ancestor of its container
 * is moved to another parent (rows put in from a list built aside, held in a look-alike of what they were in),
 * and the container's own observer sees nothing of that: whoever moves highlighted rows calls this after
 */
export function reapplyTextHighlights(root: Node) {
  for(const instance of instances) {
    if(root.contains(instance.container)) {
      instance.apply();
    }
  }
}
const SWEEP_INTERVAL = 30e3;
// * a container may be detached only briefly (virtual lists reattach rows) — give it time
const DETACHED_GRACE = 10e3;
let sweepTimeout: number;

function scheduleSweep() {
  if(sweepTimeout || !instances.size) {
    return;
  }

  sweepTimeout = window.setTimeout(() => {
    sweepTimeout = undefined;
    const now = Date.now();
    for(const instance of instances) {
      if(instance.container.isConnected) {
        instance.detachedAt = undefined;
      } else if(!instance.detachedAt) {
        instance.detachedAt = now;
      } else if(now - instance.detachedAt >= DETACHED_GRACE) {
        instance.dispose();
      }
    }

    scheduleSweep();
  }, SWEEP_INTERVAL);
}

class TextHighlighter implements TextHighlight {
  public found = false;
  public detachedAt: number;
  public readonly container: HTMLElement;

  private readonly registry: ReturnType<typeof createRegistryRanges>;
  private overlay: HTMLElement;
  private ranges: Range[] = [];
  private mutationObserver: MutationObserver;
  private resizeObserver: ResizeObserver;
  private cancelFade: () => void;
  private introPending: boolean;
  private introTimeout: number;
  private introStale: boolean;
  private disposed = false;

  constructor(private readonly options: TextHighlightOptions) {
    this.container = options.container;
    if(options.lineBoxes) {
      this.overlay = document.createElement('span');
      this.overlay.className = OVERLAY_CLASS;
      this.overlay.setAttribute('aria-hidden', 'true');
      this.container.prepend(this.overlay);
      this.introPending = !!options.animateIn && liteMode.isAvailable('animations');
    } else {
      this.registry = createRegistryRanges(options.match.type);
    }

    this.apply();

    const reapply = throttleWithRaf(() => this.apply());
    if(options.observe !== false) {
      this.mutationObserver = new MutationObserver((records) => {
        // * painting the overlay mutates the container too — do not chase our own changes
        records = records.filter((record) => !this.isOwnMutation(record));
        if(!records.length) {
          return;
        }

        // * the intro is not cut short by what leaves the text as it is (a video or a picture coming in as the jump
        // * lands): it plays on, and the match is measured again as it ends
        if(this.introTimeout && !records.some((record) => this.changesText(record))) {
          this.introStale = true;
          return;
        }

        reapply();
      });
      this.mutationObserver.observe(this.container, {childList: true, characterData: true, subtree: true});
    }

    if(this.overlay) {
      // * boxes are geometry — a narrower container wraps the lines differently. The initial
      // * notification (and any that does not change the size) must not repaint: it would cut
      // * the `animateIn` intro short.
      let lastSize: string;
      this.resizeObserver = new ResizeObserver(([entry]) => {
        const size = `${entry.contentRect.width}x${entry.contentRect.height}`;
        if(lastSize !== undefined && lastSize !== size) {
          reapply();
        }

        lastSize = size;
      });
      this.resizeObserver.observe(this.container);
    }

    instances.add(this);
    scheduleSweep();
  }

  private isOwnMutation(record: MutationRecord) {
    const {overlay} = this;
    if(!overlay) {
      return false;
    }

    if(record.target === overlay || overlay.contains(record.target)) {
      return true;
    }

    return record.type === 'childList' &&
      [...record.addedNodes, ...record.removedNodes].every((node) => node === overlay);
  }

  /**
   * whether the change is to the text looked in (`extractText`'s): text outside `skip`, or an emoji standing for its
   * text — not what is drawn inside such an emoji
   */
  private changesText(record: MutationRecord) {
    const {container} = this;
    const skip = getTextSkip(this.options.skip);
    const target = record.target;
    const unread = (target instanceof Element ? target : target.parentElement)?.closest(`${skip}, ${TEXT_STANDING_SELECTOR}`);
    if(unread && container.contains(unread)) {
      return false;
    }

    if(record.type === 'characterData') {
      return true;
    }

    const carriesText = (node: Node) => {
      if(!(node instanceof Element)) {
        return !!node.textContent;
      }

      return !node.matches(skip) && (
        !!node.textContent ||
        node.matches(TEXT_STANDING_SELECTOR) ||
        !!node.querySelector(TEXT_STANDING_SELECTOR)
      );
    };

    return [...record.addedNodes, ...record.removedNodes].some(carriesText);
  }

  private clearRanges() {
    this.ranges = [];
    this.found = false;
  }

  public apply() {
    if(this.disposed) {
      return;
    }

    this.clearRanges();
    this.clearIntro();
    const {container, match, skip} = this.options;
    this.ranges = computeRanges(container, match, skip);
    this.found = this.ranges.length > 0;

    if(!this.overlay) {
      this.registry.set(this.ranges);
      return;
    }

    const boxes = this.computeLineBoxes(this.ranges);
    if(this.introPending) {
      this.introPending = false;
      // * reduced animations: the match fades in where it is, without narrowing onto it
      if(!liteMode.isAvailable('motion')) {
        this.fadeOverlayIn(boxes.map((box) => this.createLineBox(box)));
        this.introTimeout = window.setTimeout(() => {
          this.introTimeout = undefined;
          this.overlay.classList.remove(OVERLAY_INTRO_CLASS);
          if(this.introStale) this.apply();
        }, NARROW_APPEAR);
        return;
      }

      const full = boxes.length ? this.computeLineBoxes(computeFullRanges(container, skip)) : [];
      if(full.length) {
        this.narrowIn(full, boxes);
        return;
      }
    }

    this.paintLineBoxes(boxes);
  }

  private computeLineBoxes(ranges: Range[]) {
    const {overlay} = this;
    const lineHeight = parseFloat(getComputedStyle(this.container).lineHeight) || 0;
    const origin = overlay.getBoundingClientRect();
    // * the rects are the screen's, the boxes are painted inside the overlay: a scaled ancestor (a bubble zooming in)
    // * is taken out — the transform changes no size, and nothing would measure them again once it is over
    const {width, height} = getComputedStyle(overlay);
    const scale = {x: origin.width / parseFloat(width) || 1, y: origin.height / parseFloat(height) || 1};
    return computeLineBoxes(ranges, origin, lineHeight, scale);
  }

  private createLineBox(box: TextLineBox) {
    const element = document.createElement('span');
    element.className = OVERLAY_BOX_CLASS;
    element.style.cssText = `left:${box.left}px;top:${box.top}px;width:${box.width}px;height:${box.height}px`;
    return element;
  }

  private paintLineBoxes(boxes: TextLineBox[]) {
    this.overlay.replaceChildren(...boxes.map((box) => this.createLineBox(box)));
  }

  /**
   * The whole text is selected (fading in), holds a moment, then every line box slides / scales
   * onto the match (transforms only, so nothing is laid out again); the plain match boxes take
   * over once the transition is through.
   */
  private narrowIn(full: TextLineBox[], targets: TextLineBox[]) {
    const {overlay} = this;
    const elements = full.map((box) => this.createLineBox(box));
    this.fadeOverlayIn(elements);

    this.introTimeout = window.setTimeout(() => {
      const {ends, extra} = computeNarrowing(full, targets);
      const extraElements = extra.map((box) => {
        const element = this.createLineBox(box);
        element.style.opacity = '0';
        return element;
      });
      overlay.append(...extraElements);
      void overlay.offsetWidth; // * commit the start state before transitioning
      overlay.classList.add(OVERLAY_NARROWING_CLASS);

      elements.forEach((element, i) => {
        const from = full[i], to = ends[i];
        element.style.transform = `translate(${to.left - from.left}px, ${to.top - from.top}px) ` +
          `scale(${to.width / from.width}, ${to.height / from.height})`;
      });
      extraElements.forEach((element) => element.style.opacity = '');

      this.introTimeout = window.setTimeout(() => {
        this.introTimeout = undefined;
        overlay.classList.remove(OVERLAY_INTRO_CLASS, OVERLAY_NARROWING_CLASS);
        if(this.introStale) this.apply();
        else this.paintLineBoxes(targets);
      }, NARROW_DURATION);
    }, NARROW_APPEAR + NARROW_HOLD);
  }

  /** puts `elements` into the overlay and fades it in */
  private fadeOverlayIn(elements: HTMLElement[]) {
    const {overlay} = this;
    // * the transparent start state is committed while nothing transitions yet — otherwise the
    // * jump to it would itself animate and the fade-in would reverse from ~1
    overlay.classList.add(OVERLAY_APPEARING_CLASS);
    overlay.replaceChildren(...elements);
    void overlay.offsetWidth;
    overlay.classList.add(OVERLAY_INTRO_CLASS);
    overlay.classList.remove(OVERLAY_APPEARING_CLASS);
  }

  private clearIntro() {
    this.introStale = false;
    if(this.introTimeout) {
      clearTimeout(this.introTimeout);
      this.introTimeout = undefined;
    }

    this.overlay?.classList.remove(OVERLAY_INTRO_CLASS, OVERLAY_APPEARING_CLASS, OVERLAY_NARROWING_CLASS);
  }

  private stopObserving() {
    this.mutationObserver?.disconnect();
    this.mutationObserver = undefined;
    this.resizeObserver?.disconnect();
    this.resizeObserver = undefined;
  }

  public fadeOut(duration = FADE_DURATION) {
    if(this.disposed || this.cancelFade) {
      return;
    }

    if(!liteMode.isAvailable('animations')) {
      this.dispose();
      return;
    }

    // * the text is going away, no point in following its container anymore
    this.stopObserving();

    this.cancelFade = animateValue(1, 0, duration, (value) => {
      this.container.style.setProperty(OPACITY_PROPERTY, '' + value);
    }, {onEnd: () => this.dispose()});
  }

  public dispose() {
    if(this.disposed) {
      return;
    }

    this.disposed = true;
    this.clearRanges();
    this.registry?.dispose();
    this.clearIntro();
    this.stopObserving();
    this.cancelFade?.();
    this.cancelFade = undefined;
    this.container.style.removeProperty(OPACITY_PROPERTY);
    this.overlay?.remove();
    this.overlay = undefined;
    instances.delete(this);
  }
}

const NOOP_HIGHLIGHT: TextHighlight = {
  found: false,
  fadeOut: () => {},
  dispose: () => {}
};

/**
 * Highlights `match` inside `container`. Returns a handle: call `dispose()` (or `fadeOut()`)
 * once the highlight should go; forgetting it is not fatal — a highlight whose container has
 * been removed from the document is collected on its own.
 */
export default function highlightText(options: TextHighlightOptions): TextHighlight {
  if(!options.lineBoxes && !IS_TEXT_HIGHLIGHT_SUPPORTED) {
    return NOOP_HIGHLIGHT;
  }

  return new TextHighlighter(options);
}

export interface TextMask {
  set(ranges: Range[]): void;
  dispose(): void;
}

type MaskRegistry = {highlight: Highlight, releaseSheet: () => void, count: number};
// A Document PiP window has its own CSS.highlights registry, so register ranges in the window that owns them.
const maskRegistries = new WeakMap<Window, Map<TextMaskKind, MaskRegistry>>();

function retainMaskRegistry(win: Window & typeof globalThis, kind: TextMaskKind) {
  let registries = maskRegistries.get(win);
  if(!registries) maskRegistries.set(win, registries = new Map());
  let registry = registries.get(kind);
  if(!registry) {
    const {document} = win;
    const {name, priority} = MASK_HIGHLIGHTS[kind];
    const highlight = new win.Highlight();
    highlight.priority = priority;
    win.CSS.highlights.set(name, highlight);
    registries.set(kind, registry = {highlight, releaseSheet: retainHighlightSheet(document), count: 0});
  }

  ++registry.count;
  return registry;
}

function releaseMaskRegistry(win: Window & typeof globalThis, kind: TextMaskKind) {
  const registries = maskRegistries.get(win);
  const registry = registries?.get(kind);
  if(!registry || --registry.count) return;
  registries.delete(kind);
  const {name} = MASK_HIGHLIGHTS[kind];
  if(win.CSS.highlights.get(name) === registry.highlight) win.CSS.highlights.delete(name);
  registry.releaseSheet();
}

/** Hides the glyphs of given ranges (`kind` 'volatile': draws them at 55 % of their colour) through the CSS Custom Highlight API; `undefined` where it is missing. */
// Callers must refresh the ranges when their text is replaced because the existing ranges can collapse.
export function createTextMask(kind: TextMaskKind = 'hidden'): TextMask | undefined {
  if(!IS_TEXT_HIGHLIGHT_SUPPORTED) {
    return;
  }

  let win: Window & typeof globalThis;
  let registry: MaskRegistry;
  const replace = createOwnedRanges();

  const leave = () => {
    replace(registry?.highlight, []);
    if(win) releaseMaskRegistry(win, kind);
    win = registry = undefined;
  };

  return {
    set(next) {
      const owner = next[0]?.startContainer.ownerDocument?.defaultView as Window & typeof globalThis;
      if(owner && owner !== win && owner.Highlight && owner.CSS?.highlights) {
        leave();
        win = owner;
        registry = retainMaskRegistry(owner, kind);
      }

      if(!registry) return;
      replace(registry.highlight, next.filter((range) => range.startContainer.ownerDocument.defaultView === win));
    },
    dispose: leave
  };
}
