import '@/tests/helpers/cssHighlightMock';
import {afterAll, afterEach, beforeAll, describe, expect, it, vi} from 'vitest';

vi.mock('@helpers/liteMode', () => ({
  default: {isAvailable: vi.fn(() => false)}
}));
// Vitest stubs stylesheet imports; browser coverage compiles and checks the real inline SCSS.
vi.mock('@helpers/dom/textHighlight.scss?inline', () => ({default: '::highlight(tg-search) {}'}));

import liteMode from '@helpers/liteMode';
import type {TextHighlight, TextHighlightOptions, TextLineBox} from '@helpers/dom/textHighlight';
import createHighlight, {
  computeFullRanges,
  computeLineBoxes,
  computeNarrowing,
  computeRanges,
  extractText,
  findQuoteSpan,
  findSearchSpans,
  reapplyTextHighlights,
  createTextMask
} from '@helpers/dom/textHighlight';

const highlights = new Set<TextHighlight>();
const highlightText = (options: TextHighlightOptions) => {
  const highlight = createHighlight(options);
  highlights.add(highlight);
  return highlight;
};

const html = (markup: string) => {
  const element = document.createElement('div');
  element.innerHTML = markup;
  document.body.append(element);
  return element;
};

const registered = (name: string) => [...(CSS.highlights.get(name) as any as Set<Range> || [])];
const highlightSheet = () => document.head.querySelector<HTMLStyleElement>('style[data-text-highlight]');

afterEach(async() => {
  highlights.forEach(highlight => highlight.dispose());
  highlights.clear();
  document.body.replaceChildren();
  await Promise.resolve();
});

describe('findSearchSpans', () => {
  it('matches the whole query as a phrase at word boundaries', () => {
    expect(findSearchSpans('say hello world, hello worlds', 'hello world')).toEqual([[4, 15]]);
  });

  it('is case-insensitive', () => {
    expect(findSearchSpans('Hello HELLO hello', 'hello')).toEqual([[0, 5], [6, 11], [12, 17]]);
  });

  it('extends every query word to the end of the word it starts', () => {
    expect(findSearchSpans('hello world, hell no', 'hel wor')).toEqual([[0, 5], [6, 11], [13, 17]]);
  });

  it('does not match inside a word', () => {
    expect(findSearchSpans('othello shell', 'hell')).toEqual([]);
  });

  it('falls back to a shorter prefix of a word, but not below half of it', () => {
    expect(findSearchSpans('runners run', 'running')).toEqual([[0, 7]]);
    expect(findSearchSpans('runs and runes', 'running')).toEqual([]);
  });

  it('handles non-latin scripts and regexp characters', () => {
    expect(findSearchSpans('Привет, мир! привет', 'прив')).toEqual([[0, 6], [13, 19]]);
    expect(findSearchSpans('a (b) c', '(b)')).toEqual([[2, 5]]);
  });

  it('merges overlapping matches', () => {
    expect(findSearchSpans('foobar foo', 'foo foobar')).toEqual([[0, 6], [7, 10]]);
  });

  it('ignores an empty query', () => {
    expect(findSearchSpans('text', '   ')).toEqual([]);
  });
});

describe('findQuoteSpan', () => {
  const text = 'one two three two one';

  it('finds the exact quote closest to the offset', () => {
    expect(findQuoteSpan(text, 'two', 0)).toEqual([4, 7]);
    expect(findQuoteSpan(text, 'two', 13)).toEqual([14, 17]);
    expect(findQuoteSpan(text, 'two', 12)).toEqual([14, 17]);
    expect(findQuoteSpan(text, 'two', 9)).toEqual([4, 7]);
  });

  it('tolerates an offset past the end and a missing offset', () => {
    expect(findQuoteSpan(text, 'one', 100)).toEqual([18, 21]);
    expect(findQuoteSpan(text, 'three')).toEqual([8, 13]);
  });

  it('retries ignoring whitespace differences', () => {
    expect(findQuoteSpan('quoted line\nnext line', 'quoted line next', 0)).toEqual([0, 16]);
    expect(findQuoteSpan('a  b', 'a b')).toEqual([0, 4]);
  });

  it('retries ignoring variation selectors, an emoji completed in one and not the other', () => {
    expect(findQuoteSpan('a ❤ b', '❤\ufe0f b')).toEqual([2, 5]);
  });

  it('takes the nearer of an exact quote and one that differs by a variation selector', () => {
    const text = '❤\ufe0f example\n❤ example';
    expect(findQuoteSpan(text, '❤\ufe0f example', 11)).toEqual([11, 20]);
    expect(findQuoteSpan(text, '❤\ufe0f example', 0)).toEqual([0, 10]);
  });

  it('gives up when the text is not there', () => {
    expect(findQuoteSpan(text, 'four', 0)).toBeUndefined();
    expect(findQuoteSpan(text, '', 0)).toBeUndefined();
  });
});

describe('extractText', () => {
  it('collects text nodes, emoji alt texts and skips icons', () => {
    const element = html('hi <img class="emoji" alt="😀"><span class="tgico">X</span> <b>there</b>');
    const {text, segments} = extractText(element);
    expect(text).toBe('hi 😀 there');
    expect(segments.map((s) => [s.start, s.end, s.atomic])).toEqual([
      [0, 3, false],
      [3, 5, true],
      [5, 6, false],
      [6, 11, false]
    ]);
  });

  it('honours the skip selector', () => {
    const element = html('text <span class="time">12:00</span>');
    expect(extractText(element, '.time').text).toBe('text ');
  });
});

describe('computeRanges', () => {
  it('spans element boundaries and lines', () => {
    const element = html('Hello <b>wonderful</b>\nworld and <i>more</i>');
    const [range] = computeRanges(element, {type: 'quote', text: 'wonderful\nworld'});
    expect(range.toString()).toBe('wonderful\nworld');
    expect(range.startContainer).toBe(element.querySelector('b').firstChild);
    expect(range.endContainer).toBe(element.querySelector('b').nextSibling);
  });

  it('snaps around atomic elements', () => {
    const element = html('a <img class="emoji" alt="😀"> b');
    const [range] = computeRanges(element, {type: 'quote', text: '😀 b'});
    expect(range.startContainer).toBe(element);
    expect(range.startOffset).toBe(1);
    expect(range.toString()).toBe(' b');
  });

  it('finds a quote in what a formula stands for, not in what it draws', () => {
    const element = html('a <span data-inline-math="" data-source="x^2"><math><mi>x</mi><mn>2</mn></math></span> b');
    const [range] = computeRanges(element, {type: 'quote', text: 'a x^2 b'});
    expect(range.toString()).toBe('a x2 b');
  });

  it('never reaches into skipped subtrees', () => {
    const element = html('12 <span class="time">12:00</span>');
    const ranges = computeRanges(element, {type: 'search', query: '12'}, '.time');
    expect(ranges.map((r) => r.toString())).toEqual(['12']);
  });
});

describe('computeLineBoxes', () => {
  // * jsdom does not lay out, so ranges are stood in for by objects with client rects
  const rect = (left: number, top: number, width: number, height: number) => ({left, top, width, height, right: left + width, bottom: top + height}) as DOMRect;
  const rangeOf = (...rects: DOMRect[]) => ({getClientRects: () => rects}) as any as Range;
  const origin = rect(100, 50, 400, 300);

  it('stretches glyph rects to the line height and unions the fragments of a line', () => {
    const boxes = computeLineBoxes([rangeOf(rect(110, 51, 40, 19), rect(150, 51, 60, 19), rect(100, 72, 90, 19))], origin, 21);
    expect(boxes).toEqual([
      {left: 10, top: 0, width: 100, height: 21},
      {left: 0, top: 21, width: 90, height: 21}
    ]);
  });

  it('keeps separate matches on one line apart', () => {
    const boxes = computeLineBoxes([rangeOf(rect(110, 51, 20, 19)), rangeOf(rect(200, 51, 30, 19))], origin, 21);
    expect(boxes.map((b) => [b.left, b.width])).toEqual([[10, 20], [100, 30]]);
  });

  it('closes hairline gaps between consecutive lines and skips empty rects', () => {
    const boxes = computeLineBoxes([rangeOf(rect(100, 51, 50, 19), rect(100, 60, 0, 19), rect(100, 73, 50, 24))], origin, 21);
    expect(boxes).toHaveLength(2);
    expect(boxes[0].top + boxes[0].height).toBeCloseTo(boxes[1].top);
  });

  it('leaves real gaps (an empty paragraph line) alone', () => {
    const boxes = computeLineBoxes([rangeOf(rect(100, 51, 50, 19), rect(100, 93, 50, 19))], origin, 21);
    expect(boxes.map((b) => b.top)).toEqual([0, 42]);
  });

  it('measures in the overlay\'s own pixels when an ancestor is scaled', () => {
    const scaled = rect(100, 50, 320, 240);
    const at = (left: number, top: number, width: number, height: number) => rect(100 + left * .8, 50 + top * .8, width * .8, height * .8);
    const boxes = computeLineBoxes([rangeOf(at(10, 1, 40, 19), at(50, 1, 60, 19), at(0, 22, 90, 19))], scaled, 21, {x: .8, y: .8});
    expect(boxes.map((b) => [b.left, b.top, b.width, b.height].map((v) => +v.toFixed(3) + 0))).toEqual([
      [10, 0, 100, 21],
      [0, 21, 90, 21]
    ]);
  });
});

describe('computeFullRanges', () => {
  it('spans all the searchable text, skipped subtrees at the ends excluded', () => {
    const element = html('<span>hello</span> <b>world</b><span class="time">12:00</span>');
    const ranges = computeFullRanges(element, '.time');
    expect(ranges.length).toBe(1);
    const [range] = ranges;
    expect(range.toString()).toBe('hello world');
    expect(range.startContainer).toBe(element.querySelector('span').firstChild);
    expect(range.endContainer).toBe(element.querySelector('b').firstChild);
    expect(computeFullRanges(html('<span class="time">12:00</span>'), '.time')).toEqual([]);
  });

  it('leaves out what an inert part (a collapsed details) holds', () => {
    const element = html('<p>before</p><div inert><p>hidden</p></div><p>after</p>');
    expect(computeFullRanges(element).map((range) => range.toString())).toEqual(['before', 'after']);
  });
});

describe('computeNarrowing', () => {
  const line = (index: number, left = 0, width = 300): TextLineBox => ({left, top: index * 21, width, height: 21});
  const full = [line(0), line(1), line(2), line(3), line(4)];

  it('lands every whole-text line on the match of its line or collapses it onto the nearest edge', () => {
    const t1 = line(1, 120, 180), t2 = line(2, 0, 90), t2b = line(2, 150, 40);
    const {ends, extra} = computeNarrowing(full, [t1, t2, t2b]);
    expect(ends).toEqual([
      {left: 120, top: 21, width: 180, height: 0},
      t1,
      t2,
      {left: 150, top: 63, width: 40, height: 0},
      {left: 150, top: 63, width: 40, height: 0}
    ]);
    expect(extra).toEqual([t2b]);
  });
});

describe('highlightText', () => {
  beforeAll(() => {
    // * fastRaf → requestAnimationFrame; timers are faked so the re-find and the sweep can be
    // * driven deterministically (the sweep timer is module-global, so this must come first)
    vi.useFakeTimers();
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => setTimeout(() => cb(0), 0));
    Range.prototype.getClientRects ??= () => [] as any as DOMRectList;
  });

  afterAll(() => {
    vi.useRealTimers();
  });

  it('registers ranges under the highlight name and removes them on dispose', () => {
    const element = html('find me and find me again');
    const highlight = highlightText({container: element, match: {type: 'search', query: 'find'}});
    expect(highlight.found).toBe(true);
    expect(registered('tg-search').map((r) => r.toString())).toEqual(['find', 'find']);

    highlight.dispose();
    expect(registered('tg-search')).toEqual([]);
  });

  it('keeps highlights of different containers apart', () => {
    const a = highlightText({container: html('alpha'), match: {type: 'search', query: 'alpha'}});
    const b = highlightText({container: html('beta'), match: {type: 'search', query: 'beta'}});
    expect(registered('tg-search').map((r) => r.toString())).toEqual(['alpha', 'beta']);
    a.dispose();
    expect(registered('tg-search').map((r) => r.toString())).toEqual(['beta']);
    b.dispose();
  });

  it('re-finds the text after the container is re-rendered', async() => {
    const element = html('<span>old text</span>');
    const highlight = highlightText({container: element, match: {type: 'search', query: 'text'}});
    expect(registered('tg-search')[0].startContainer).toBe(element.firstChild.firstChild);

    element.replaceChildren('brand new text');
    await vi.advanceTimersByTimeAsync(10);
    const [range] = registered('tg-search');
    expect(range.startContainer).toBe(element.firstChild);
    expect(range.toString()).toBe('text');
    highlight.dispose();
  });

  it('gives quotes a higher priority than search matches', () => {
    const element = html('quoted words');
    const search = highlightText({container: element, match: {type: 'search', query: 'quoted'}});
    const quote = highlightText({container: element, match: {type: 'quote', text: 'quoted words'}});
    expect((CSS.highlights.get('tg-quote') as any).priority).toBeGreaterThan((CSS.highlights.get('tg-search') as any).priority);
    search.dispose();
    quote.dispose();
  });

  it('reports nothing found for a text that is not there', () => {
    const highlight = highlightText({container: html('nothing here'), match: {type: 'quote', text: 'absent'}});
    expect(highlight.found).toBe(false);
    highlight.dispose();
  });

  it('keeps CSS rules and empty registry entries absent when there are no CSS matches', () => {
    expect(highlightSheet()).toBeNull();
    const empty = highlightText({container: html('unmatched'), match: {type: 'search', query: 'absent'}});
    const boxes = highlightText({container: html('boxed'), match: {type: 'quote', text: 'boxed'}, lineBoxes: true});
    expect(empty.found).toBe(false);
    expect(boxes.found).toBe(true);
    expect(CSS.highlights.size).toBe(0);
    expect(highlightSheet()).toBeNull();
    empty.dispose();
    boxes.dispose();
  });

  it('shares one stylesheet across search and quote ranges until the last owner disposes', async() => {
    const search = highlightText({container: html('search'), match: {type: 'search', query: 'search'}});
    const sheet = highlightSheet();
    expect(sheet?.textContent).toContain('::highlight(tg-search)');
    const quote = highlightText({container: html('quote'), match: {type: 'quote', text: 'quote'}});
    expect(highlightSheet()).toBe(sheet);
    expect(document.head.querySelectorAll('style[data-text-highlight]')).toHaveLength(1);
    search.dispose();
    await Promise.resolve();
    expect(CSS.highlights.has('tg-search')).toBe(false);
    expect(CSS.highlights.has('tg-quote')).toBe(true);
    expect(highlightSheet()).toBe(sheet);
    quote.dispose();
    await Promise.resolve();
    expect(CSS.highlights.size).toBe(0);
    expect(highlightSheet()).toBeNull();
  });

  it('does not toggle the stylesheet while replacing a query handle in the same task', async() => {
    const element = html('alpha beta');
    const first = highlightText({container: element, match: {type: 'search', query: 'alpha'}});
    const sheet = highlightSheet();
    const remove = vi.spyOn(sheet, 'remove');
    first.dispose();
    const second = highlightText({container: element, match: {type: 'search', query: 'beta'}});
    await Promise.resolve();
    expect(highlightSheet()).toBe(sheet);
    expect(remove).not.toHaveBeenCalled();
    expect(registered('tg-search').map(range => range.toString())).toEqual(['beta']);
    remove.mockRestore();
    second.dispose();
  });

  it('keeps the sheet during matching re-renders and removes it when the last match disappears', async() => {
    const element = html('matched text');
    const highlight = highlightText({container: element, match: {type: 'search', query: 'text'}});
    const sheet = highlightSheet();
    const remove = vi.spyOn(sheet, 'remove');
    element.textContent = 'new text';
    await vi.advanceTimersByTimeAsync(10);
    expect(highlightSheet()).toBe(sheet);
    expect(remove).not.toHaveBeenCalled();
    element.textContent = 'absent';
    await vi.advanceTimersByTimeAsync(10);
    expect(highlight.found).toBe(false);
    expect(CSS.highlights.size).toBe(0);
    expect(highlightSheet()).toBeNull();
    expect(remove).toHaveBeenCalledOnce();
    element.textContent = 'text restored';
    await vi.advanceTimersByTimeAsync(10);
    expect(highlight.found).toBe(true);
    expect(registered('tg-search').map(range => range.toString())).toEqual(['text']);
    expect(highlightSheet()).toBe(sheet);
    remove.mockRestore();
    highlight.dispose();
  });

  it('retains the stylesheet throughout fade-out and releases it on completion', async() => {
    const animations = vi.spyOn(liteMode, 'isAvailable').mockReturnValue(true);
    const element = html('fading text');
    const highlight = highlightText({container: element, match: {type: 'quote', text: 'fading'}});
    const sheet = highlightSheet();
    highlight.fadeOut(50);
    expect(highlightSheet()).toBe(sheet);
    expect(registered('tg-quote')).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(100);
    expect(CSS.highlights.size).toBe(0);
    expect(highlightSheet()).toBeNull();
    expect(element.style.getPropertyValue('--text-highlight-opacity')).toBe('');
    animations.mockRestore();
  });

  it('paints line boxes through an overlay prepended to the container', () => {
    const element = html('<span>boxed text</span>');
    element.style.position = 'relative';
    const highlight = highlightText({container: element, match: {type: 'search', query: 'boxed'}, lineBoxes: true});
    const overlay = element.firstElementChild as HTMLElement;
    expect(overlay.classList.contains('text-highlight-overlay')).toBe(true);
    expect(highlight.found).toBe(true);
    expect(registered('tg-search')).toEqual([]);
    expect(extractText(element).text).toBe('boxed text');

    highlight.dispose();
    expect(element.querySelector('.text-highlight-overlay')).toBeNull();
    expect(element.textContent).toBe('boxed text');
  });

  it('paints the match straight away when the narrowing intro cannot animate', () => {
    const element = html('<span>plain text</span>');
    const highlight = highlightText({container: element, match: {type: 'search', query: 'plain'}, lineBoxes: true, animateIn: true});
    const overlay = element.querySelector('.text-highlight-overlay');
    expect(overlay.classList.contains('is-narrowing')).toBe(false);
    vi.advanceTimersByTime(1000);
    expect(overlay.classList.contains('is-narrowing')).toBe(false);
    highlight.dispose();
  });

  it('finds its text again once a row moved to another list is reapplied', () => {
    const draft = document.createElement('div');
    const row = document.createElement('div');
    row.innerHTML = '<span>moved text</span>';
    draft.append(row);
    const highlight = highlightText({container: row, match: {type: 'search', query: 'moved'}});
    const texts = () => registered('tg-search').map((range) => range.toString());
    expect(texts()).toEqual(['moved']);

    const list = html('');
    list.append(row);
    expect(texts()).toEqual(['']);

    reapplyTextHighlights(list);
    expect(texts()).toEqual(['moved']);
    highlight.dispose();
  });

  it('collects a highlight whose container has left the document', async() => {
    const element = html('gone soon');
    highlightText({container: element, match: {type: 'search', query: 'gone'}});
    expect(registered('tg-search').map((r) => r.toString())).toEqual(['gone']);

    element.remove();
    vi.advanceTimersByTime(30e3);
    expect(registered('tg-search')).toHaveLength(1);
    vi.advanceTimersByTime(30e3);
    await Promise.resolve();
    expect(registered('tg-search')).toEqual([]);
    expect(CSS.highlights.size).toBe(0);
    expect(highlightSheet()).toBeNull();
  });
});

describe('createTextMask', () => {
  function makeWindow() {
    const doc = document.implementation.createHTMLDocument('');
    const win = {document: doc, Highlight, CSS: {highlights: new Map<string, any>()}} as any;
    Object.defineProperty(doc, 'defaultView', {value: win});
    return win;
  }

  const rangeIn = (doc: Document, text: string) => {
    const node = doc.createTextNode(text);
    doc.body.append(node);
    const range = doc.createRange();
    range.setStart(node, 0);
    range.setEnd(node, text.length);
    return range;
  };

  it('registers in the registry of the window that owns the text, and in no other', () => {
    const pip = makeWindow();
    const mask = createTextMask();
    mask.set([rangeIn(pip.document, 'dear')]);
    expect([...pip.CSS.highlights.get('tg-mask')]).toHaveLength(1);
    expect(CSS.highlights.has('tg-mask')).toBe(false);
    expect(pip.document.head.querySelector('style[data-text-highlight]')).toBeTruthy();
    expect(document.head.querySelector('style[data-text-highlight]')).toBeNull();

    mask.dispose();
    expect(pip.CSS.highlights.has('tg-mask')).toBe(false);
    expect(pip.document.head.querySelector('style[data-text-highlight]')).toBeNull();
  });

  it('follows the text into another window, leaving nothing in the first', () => {
    const pip = makeWindow();
    const mask = createTextMask();
    mask.set([rangeIn(document, 'dear')]);
    expect([...CSS.highlights.get('tg-mask') as any]).toHaveLength(1);

    mask.set([rangeIn(pip.document, 'dear')]);
    expect(CSS.highlights.has('tg-mask')).toBe(false);
    expect([...pip.CSS.highlights.get('tg-mask')]).toHaveLength(1);

    mask.set([rangeIn(document, 'dear')]);
    expect(pip.CSS.highlights.has('tg-mask')).toBe(false);
    expect([...CSS.highlights.get('tg-mask') as any]).toHaveLength(1);
    mask.dispose();
    expect(CSS.highlights.has('tg-mask')).toBe(false);
  });

  it('shares one sheet with the search highlights of the same document: it goes only when neither holds it', async() => {
    const element = html('matched dear text');
    const highlight = highlightText({container: element, match: {type: 'search', query: 'text'}});
    const mask = createTextMask();
    mask.set([rangeIn(document, 'dear')]);
    expect(document.head.querySelectorAll('style[data-text-highlight]')).toHaveLength(1);

    highlight.dispose();
    await Promise.resolve();
    await Promise.resolve();
    expect(document.head.querySelectorAll('style[data-text-highlight]')).toHaveLength(1);
    mask.dispose();
    expect(highlightSheet()).toBeNull();
  });

  it('masks nothing in a window without the Highlight API', () => {
    const bare = makeWindow();
    delete bare.Highlight;
    const mask = createTextMask();
    mask.set([rangeIn(bare.document, 'dear')]);
    expect(bare.CSS.highlights.size).toBe(0);
    expect(CSS.highlights.has('tg-mask')).toBe(false);
    mask.dispose();
  });
});
