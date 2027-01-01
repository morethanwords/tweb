import {hasMarks, readMarks, stripMarks, type PluralForm} from '@lib/langMarks/codec';
import getTextWidth from '@helpers/canvas/getTextWidth';

export type Rect = {x: number, y: number, w: number, h: number};

export type Occurrence = {
  key: string,
  form?: PluralForm,
  kind: 'text' | 'attr',
  attr?: string,
  text: string,
  // * page coordinates, CSS px: the line boxes of a text, the element's box for an attribute
  rects: Rect[],
  bbox: Rect,
  // * the text's (an attribute's: its element's) box is shown; what clicks find a control by
  visible: boolean,
  // * of an attribute, whether its text is painted (a placeholder over an empty field) or only names its element
  drawn?: boolean,
  // * page coordinates: the part of the first line on the screen, past every box that cuts it
  shown?: Rect,
  inViewport: boolean,
  // * another layer (a popup, a menu, a tab over a tab) stands over a part of it
  covered?: boolean,
  // * set by the runner: it stood elsewhere once the picture was taken
  moved?: boolean,
  parentKey?: string,
  slot: {
    path: string,
    // * the element the formatted string was put in: the slot may be a box far above it (a scroller), which does not
    // * say what kind of text it is, and a name put into the string has a box of its own
    textPath?: string,
    width: number,
    height: number,
    fontSize: number,
    fontFamily: string,
    fontWeight: string,
    lineHeight: number,
    whiteSpace: string,
    textOverflow: string,
    textTransform: string,
    lineClamp: number | null,
    lines: number,
    // * how wide a line of this text can get before it is cut or wraps; visible texts that no other key holds only
    availableWidth?: number,
    // * the same with the room the boxes beside it do not use: a box as wide as its text (a row's value, a button)
    // * grows into that before anything is cut; what it has past `availableWidth` depends on the neighbours' own text
    growWidth?: number
  },
  truncated: boolean,
  truncation?: 'ellipsis' | 'clip' | 'clamp' | 'overflow',
  overflowPx?: number
};

type Open = {
  key: string,
  form?: PluralForm,
  code: number,
  node: Text,
  offset: number,
  // * where its end mark has to be: the element its start mark was put in holds the rest of what was formatted
  container: Node,
  index: number
};

type Level = {
  element: Element,
  style: CSSStyleDeclaration,
  // * false above an absolutely positioned, fixed or transformed box: what is up there does not say where it stands
  inFlow: boolean,
  // * the containing block of such a box: it is placed in it, and a line of it ends at its edge (a field's label)
  contains?: boolean
};

type Bound = 'content' | 'padding' | undefined;

type Limits = {
  slot: Element,
  truncation?: Occurrence['truncation'],
  overflowPx?: number,
  // * the text got past the cutting box by the flow of the layout, not by being put there (a transform, a position)
  pushed?: boolean,
  // * what no ancestor cuts away; a scroller cuts nothing away, it scrolls
  seen: DOMRectMinified,
  // * what the screen shows of it: the scrollers' ports too
  view: DOMRectMinified,
  // * the scrollers' ports alone: a text half scrolled out of one is not on the screen whole (one cut by a clip still is)
  port: DOMRectMinified,
  // * per level: the box a line of the text cannot get past, if it is held there
  bounds: Bound[]
};

type Probe = {
  index: number,
  // * where the string starts: the probe goes after its longest part, the line is measured from its start
  from: Text,
  fromOffset: number,
  node: Text,
  end: number,
  levels: Level[],
  bounds: Bound[],
  // * the boxes that share a row with the text or with a box around it, where they stand, by parent; `slack` is
  // * the width a box has past its own content
  mates: {element: Element, left: number, width: number, slack: number}[][]
};

const VISIBILITY_OPTIONS = {opacityProperty: true, visibilityProperty: true};
const CLIPS = new Set(['hidden', 'clip']);
const SCROLLS = new Set(['auto', 'scroll']);
const STATE_CLASS = /^(is-|has-|active$|hide$|disable|i18n$|rp$)/;
const HASHED_CLASS = /^_(.+)_[\w-]{5,}$/;
const PATH_DEPTH = 4;
// * short words, so a wrapped line ends within a letter of where it has to
const PROBE = ' n'.repeat(300);
// * of a 1px box (.sr-only) nothing is seen
const SEEN_MIN = 2;
const SHARES_ROW = /^(inline-)?(flex|grid)$|^table-row$/;
const MATES_DEPTH = 10;
const MATES_MAX = 40;
const LAYERS = '.popup, .btn-menu, .toast, .tooltip, .sidebar-slider-item, #column-left, #column-center, #column-right';
const FLOATING = '.toast, .tooltip';
const MENU_OVERLAY = '.btn-menu-overlay';
// * what stands over a chat's messages
const CHAT_BARS = '.chat .topbar, .chat .chat-input-wrapper';
// * a chat's date out of use is kept at .00001
const OPACITY_MIN = .05;
const FIELDS = 'input:not([type=checkbox], [type=radio], [type=range]), textarea, [contenteditable=true]';
const REPLACED = new Set(['IMG', 'CANVAS', 'VIDEO', 'INPUT', 'TEXTAREA', 'SELECT', 'IFRAME', 'OBJECT']);
const NO_CONTENT = new Set(['none', 'normal', '']);

function beyond(rects: DOMRect[], edges: DOMRectMinified) {
  let left = 0, right = 0, y = 0;
  for(const rect of rects) {
    left = Math.max(left, edges.left - rect.left);
    right = Math.max(right, rect.right - edges.right);
    y = Math.max(y, rect.bottom - edges.bottom, edges.top - rect.top);
  }

  return {x: Math.max(left, right), left, right, y};
}

const overlaps = (rect: DOMRectMinified, box: DOMRectMinified) => rect.right > box.left && rect.left < box.right && rect.bottom > box.top && rect.top < box.bottom;
const within = (rect: DOMRectMinified, box: DOMRectMinified) => rect.left >= box.left - 1 && rect.right <= box.right + 1 && rect.top >= box.top - 1 && rect.bottom <= box.bottom + 1;

function lastIndexOfCode(stack: {code: number}[], code: number) {
  for(let i = stack.length - 1; i >= 0; --i) {
    if(stack[i].code === code) return i;
  }

  return -1;
}

class Scan {
  private styles: Map<Element, CSSStyleDeclaration> = new Map();
  private boxes: Map<Element, ReturnType<Scan['measureBox']>> = new Map();
  private rects: Map<Element, DOMRect> = new Map();
  private slacks: Map<Element, number> = new Map();
  private probes: Probe[] = [];
  private floating: {toast: Element, rect: DOMRect}[];
  private bars: DOMRect[];
  private viewport = {w: innerWidth, h: innerHeight, x: scrollX, y: scrollY};
  public out: Occurrence[] = [];

  constructor(private measureWidths: boolean) {}

  private style(element: Element) {
    let style = this.styles.get(element);
    if(!style) this.styles.set(element, style = getComputedStyle(element));
    return style;
  }

  // * the part of its first line the screen shows: where a click on it lands on it
  private shown(rects: DOMRect[], view: DOMRectMinified): Rect | undefined {
    const [rect] = rects.filter((rect) => overlaps(rect, view));
    if(!rect) return;
    const left = Math.max(rect.left, view.left, 0), top = Math.max(rect.top, view.top, 0);
    const right = Math.min(rect.right, view.right, this.viewport.w), bottom = Math.min(rect.bottom, view.bottom, this.viewport.h);
    return right > left && bottom > top ? {x: left + this.viewport.x, y: top + this.viewport.y, w: right - left, h: bottom - top} : undefined;
  }

  private toRect(rect: DOMRect): Rect {
    return {x: rect.left + this.viewport.x, y: rect.top + this.viewport.y, w: rect.width, h: rect.height};
  }

  private inViewport(bbox: Rect) {
    const x = bbox.x - this.viewport.x, y = bbox.y - this.viewport.y;
    return bbox.w > 0 && bbox.h > 0 && x < this.viewport.w && y < this.viewport.h && x + bbox.w > 0 && y + bbox.h > 0;
  }

  private isFilled(element: Element) {
    return [this.style(element), getComputedStyle(element, '::before'), getComputedStyle(element, '::after')].some((style, i) => {
      if(i && NO_CONTENT.has(style.content)) return false;
      const alpha = /rgba\(.*,\s*([\d.]+)\)$/.exec(style.backgroundColor)?.[1] ?? '1';
      return +alpha > .5 || style.backgroundImage !== 'none' || (style.backdropFilter || 'none') !== 'none';
    });
  }

  private isCovered(element: Element, rects: DOMRect[], view: DOMRectMinified) {
    const seen = rects.map((rect) => this.shown([rect], view)).filter(Boolean);
    if(!seen.length) return false;
    const layer = element.closest(LAYERS);
    // * a toast takes no pointer, so a point never finds it: it is known by its box
    this.floating ??= [...document.querySelectorAll(FLOATING)].filter((toast) => toast.checkVisibility(VISIBILITY_OPTIONS)).map((toast) => ({toast, rect: toast.getBoundingClientRect()}));
    if(this.floating.some(({toast, rect}) => !toast.contains(element) && rects.some((own) => overlaps(own, rect)))) return true;
    if(layer?.matches(FLOATING)) return false;
    if(element.closest('.bubbles')) {
      this.bars ??= [...document.querySelectorAll(CHAT_BARS)].filter((bar) => bar.checkVisibility(VISIBILITY_OPTIONS)).map((bar) => bar.getBoundingClientRect());
      if(this.bars.some((bar) => rects.some((own) => overlaps(own, bar)))) return true;
    }

    // * the same of a text that takes none: what stands behind it is found in its place, unless that sticks over the
    // * list the text scrolls in or is past it
    const isPassed = this.style(element).pointerEvents === 'none';
    let scroller = element.parentElement;
    while(scroller && !SCROLLS.has(this.style(scroller).overflowY)) scroller = scroller.parentElement;

    const points = [.03, .25, .5, .75, .97].flatMap((x) => [.25, .75].map((y) => [x, y]));
    return [seen[0]!, seen[seen.length - 1]!].some((line) => points.some(([x, y]) => {
      // * a popup on its way out still takes the pointer with nothing of it drawn, and so does what lies under an open menu
      const hit = element.ownerDocument.elementsFromPoint(line.x - this.viewport.x + line.w * x, line.y - this.viewport.y + line.h * y)
      .find((hit) => hit.checkVisibility(VISIBILITY_OPTIONS) && !hit.matches(MENU_OVERLAY));
      if(!hit || element.contains(hit) || hit.contains(element)) return false;
      const over = hit.closest(LAYERS);
      if(over && over !== layer && !over.contains(element)) return true;

      // * a chat's header over the messages scrolled under it, a search field over its list; a field is drawn by a box beside it
      let filled = hit.matches(FIELDS), sticks = !!scroller && !scroller.contains(hit);
      for(let e: Element | null = hit; e && !e.contains(element); e = e.parentElement) {
        filled ||= this.isFilled(e);
        sticks ||= /sticky|fixed/.test(this.style(e).position);
      }
      return filled && (sticks || !isPassed);
    }));
  }

  private isVisible(element: Element, rects: Rect[]) {
    if(!rects.length || !(element.checkVisibility?.(VISIBILITY_OPTIONS) ?? true)) return false;
    let opacity = 1;
    for(let e: Element | null = element; e; e = e.parentElement) opacity *= +this.style(e).opacity;
    return opacity > OPACITY_MIN;
  }

  private describe(element: Element) {
    let segment = element.tagName.toLowerCase();
    // * an id with a number in it is a counter's (popup-title-tsx-2), and another run counts differently
    if(element.id && !/\d/.test(element.id)) return segment + '#' + element.id;
    const classes: string[] = [];
    for(const className of element.classList) {
      const local = className.match(HASHED_CLASS)?.[1] ?? className;
      if(!STATE_CLASS.test(local)) classes.push(local);
      if(classes.length === 3) break;
    }

    if(classes.length) segment += '.' + classes.join('.');
    return segment;
  }

  private path(element: Element) {
    const segments: string[] = [];
    for(let e: Element | null = element; e && segments.length < PATH_DEPTH && e !== document.body; e = e.parentElement) {
      const segment = this.describe(e);
      segments.unshift(segment);
      if(segment.includes('#')) break;
    }

    return segments.join(' > ');
  }

  /*
   * The boxes the text is laid out in, from its own block up. Between an absolutely positioned or fixed box and its
   * containing block nothing holds or clips it, so those are left out.
   */
  private levels(element: Element) {
    const levels: Level[] = [];
    let escaping: string | undefined;
    let inFlow = true;
    for(let e: Element | null = element; e && e !== document.documentElement; e = e.parentElement) {
      const style = this.style(e);
      let contains = false;
      if(escaping) {
        contains = style.transform !== 'none' || style.filter !== 'none' || style.contain.includes('paint') ||
          style.contain.includes('layout') || style.contain === 'strict' || style.contain === 'content' ||
          (escaping === 'absolute' && style.position !== 'static');
        if(!contains) continue;
        escaping = undefined;
      }

      if(style.display !== 'contents' && style.display !== 'inline') {
        levels.push({element: e, style, inFlow, ...(contains && {contains})});
        if(style.position === 'absolute' || style.position === 'fixed') {
          escaping = style.position;
          inFlow = false;
        } else if(style.transform !== 'none') {
          inFlow = false;
        }
      }

      if(e === document.body) break;
    }

    return levels;
  }

  /*
   * A text is cut by the nearest box it sticks out of that hides what sticks out (overflow hidden or clip, with an
   * ellipsis or a line clamp or without). Out of a scroller it is not cut, it is scrolled to, and nothing above the
   * scroller cuts it on that axis either. With no such box, a text out of a box that was to hold it overflows.
   */
  private limits(levels: Level[], rects: DOMRect[]): Limits {
    const seen: DOMRectMinified = {left: -Infinity, top: -Infinity, right: Infinity, bottom: Infinity};
    const view = {...seen}, port = {...seen};
    const bounds: Bound[] = [];
    let slot: Element | undefined, truncation: Occurrence['truncation'], overflowPx: number | undefined, pushed: boolean | undefined;
    let openX = true, openY = true, flowing = true;
    levels.forEach(({element, style, inFlow, contains}, i) => {
      const box = this.box(element);
      const clipsX = CLIPS.has(style.overflowX), clipsY = CLIPS.has(style.overflowY);
      const scrollsX = SCROLLS.has(style.overflowX), scrollsY = SCROLLS.has(style.overflowY);
      for(const [cuts, scrolls, from, to] of [[clipsX, scrollsX, 'left', 'right'], [clipsY, scrollsY, 'top', 'bottom']] as const) {
        if(!cuts && !scrolls) continue;
        view[from] = Math.max(view[from], box.padding[from]);
        view[to] = Math.min(view[to], box.padding[to]);
        if(scrolls) {
          port[from] = Math.max(port[from], box.padding[from]);
          port[to] = Math.min(port[to], box.padding[to]);
        }
      }

      const clamp = clipsY && this.lineClamp(style) !== null;
      const ellipsis = clipsX && style.textOverflow === 'ellipsis';
      // * an ellipsis and a clamp keep the text to the content box, a plain clip hides what is out of the padding box
      const out = beyond(rects, clamp || ellipsis || (!i && !clipsX && !clipsY) ? box.content : box.padding);
      // * children are laid out in the content box; a text that stands in the padding as it is was put there
      const inPadding = beyond(rects, box.padding).x <= 1;
      const held = clipsX || scrollsX || ((inFlow || contains) && inPadding);
      bounds.push(held ? (inPadding && beyond(rects, box.content).x > 1 ? 'padding' : 'content') : undefined);

      const cutX = openX && clipsX && out.x > 1 && element.scrollWidth > element.clientWidth + 1;
      const cutY = openY && clipsY && out.y > 1 && element.scrollHeight > element.clientHeight + 1;
      if(!truncation && (cutX || cutY)) {
        slot = element;
        truncation = clamp && cutY ? 'clamp' : (ellipsis && cutX ? 'ellipsis' : 'clip');
        overflowPx = Math.max(cutX ? out.x : 0, cutY ? out.y : 0);
        pushed = inFlow;
      }

      if((openX && clipsX) || (openY && clipsY)) slot ??= element;
      flowing &&= inFlow && !clipsX && !scrollsX && openX;
      if(flowing && !truncation) {
        // * scrollWidth tells of what sticks out at the end of the line only: a text out at its start (a block
        // * with a negative margin) was put there
        const outEnd = style.direction === 'rtl' ? out.left : out.right;
        const overflowsX = outEnd > 1 && element.scrollWidth > element.clientWidth + 1;
        const overflowsY = !i && out.y > 1 && element.scrollHeight > element.clientHeight + 1;
        if(overflowsX || overflowsY) {
          slot ??= element;
          truncation = 'overflow';
          overflowPx = Math.max(overflowsX ? outEnd : 0, overflowsY ? out.y : 0);
        }
      }

      if(openX) {
        if(clipsX) {
          seen.left = Math.max(seen.left, box.padding.left);
          seen.right = Math.min(seen.right, box.padding.right);
        } else if(scrollsX && out.x > 1) {
          openX = false;
        }
      }

      if(openY) {
        if(clipsY) {
          seen.top = Math.max(seen.top, box.padding.top);
          seen.bottom = Math.min(seen.bottom, box.padding.bottom);
        } else if(scrollsY && out.y > 1) {
          openY = false;
        }
      }
    });

    return {slot: slot ?? levels[0]?.element, truncation, overflowPx, pushed, seen, view, port, bounds};
  }

  /*
   * What a box can give up before its own content is cut: its content box less what stands in it. Read before any
   * probe, while the layout is the page's own. A box with nothing in it is a spacer and gives up all of itself,
   * but one drawn by a pseudo-element (an icon) or by the browser (an image, a field) gives up nothing.
   */
  private slack(element: Element, rect: DOMRect) {
    let slack = this.slacks.get(element);
    if(slack !== undefined) return slack;
    const style = this.style(element);
    const inner = rect.width - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0) -
      (parseFloat(style.borderLeftWidth) || 0) - (parseFloat(style.borderRightWidth) || 0);
    let content = inner;
    if(element.childNodes.length) {
      const range = document.createRange();
      range.selectNodeContents(element);
      let left = Infinity, right = -Infinity;
      for(const part of range.getClientRects()) {
        if(!part.width) continue;
        left = Math.min(left, part.left);
        right = Math.max(right, part.right);
      }

      if(right > left) content = right - left;
    } else if(element instanceof HTMLElement && !REPLACED.has(element.tagName) &&
      NO_CONTENT.has(getComputedStyle(element, '::before').content) && NO_CONTENT.has(getComputedStyle(element, '::after').content)) {
      content = 0;
    }

    this.slacks.set(element, slack = Math.max(0, Math.floor(inner - content)));
    return slack;
  }

  private mates(node: Text) {
    const mates: Probe['mates'] = [];
    const add = (parent: Element, but?: Element) => {
      if(parent.children.length > MATES_MAX || !SHARES_ROW.test(this.style(parent).display)) return;
      const group: Probe['mates'][number] = [];
      for(const element of parent.children) {
        if(element === but) continue;
        let rect = this.rects.get(element);
        if(!rect) this.rects.set(element, rect = element.getBoundingClientRect());
        if(rect.width > 0) group.push({element, left: rect.left, width: rect.width, slack: this.slack(element, rect)});
      }

      if(group.length) mates.push(group.sort((a, b) => a.left - b.left));
    };

    let element = node.parentElement!;
    add(element);
    for(let depth = 0; depth < MATES_DEPTH && element.parentElement && element !== document.body; ++depth) {
      add(element.parentElement, element);
      element = element.parentElement;
    }

    return mates;
  }

  // * boxes one over another (the lines of a row beside its value) give up the same room: the most of them counts.
  // * `used` is the part of it that was not theirs to spare
  private static taken(group: Probe['mates'][number]) {
    let taken = 0, used = 0, most = 0, mostUsed = 0, right = -Infinity;
    for(const mate of group) {
      if(mate.left >= right) {
        taken += most;
        used += mostUsed;
        most = mostUsed = 0;
      }

      const lost = mate.width - mate.element.getBoundingClientRect().width;
      most = Math.max(most, lost);
      mostUsed = Math.max(mostUsed, lost - mate.slack);
      right = Math.max(right, mate.left + mate.width);
    }

    return {taken: taken + most, used: used + mostUsed};
  }

  /*
   * The width a line of the text gets when the text is long: the text is made long for a moment, and what its boxes
   * and the screen leave of its widest line is measured, less what the boxes beside it lost to it. Asking the layout
   * is the only way that holds for every way a box is sized by its content (a button as wide as its label, a flex row
   * sharing its width).
   */
  private probe({index, from, fromOffset, node, end, levels, bounds, mates}: Probe) {
    // * inserted and deleted in place, not the node's data replaced: a selection in the text keeps its ends
    node.insertData(end, PROBE);
    let width = 0, grow = 0;
    try {
      const range = document.createRange();
      range.setStart(from, fromOffset);
      range.setEnd(node, end + PROBE.length);
      const lines = Scan.lines(Array.from(range.getClientRects(), (rect) => ({x: rect.left, y: rect.top, w: rect.width, h: rect.height})));
      let left = 0, right = this.viewport.w;
      levels.forEach(({element}, i) => {
        if(!bounds[i]) return;
        const edges = this.measureBox(element)[bounds[i]];
        left = Math.max(left, edges.left);
        right = Math.min(right, edges.right);
      });

      for(const line of lines) {
        width = Math.max(width, Math.min(line.x + line.w, right) - Math.max(line.x, left));
      }

      // * what the long text took from its neighbours is not its own: they give way down to nothing, and are cut then
      grow = width;
      for(const group of mates) {
        const {taken, used} = Scan.taken(group);
        width -= taken;
        grow -= used;
      }
    } finally {
      node.deleteData(end, PROBE.length);
    }

    const slot = this.out[index].slot;
    slot.availableWidth = Math.max(0, Math.round(width));
    slot.growWidth = Math.max(slot.availableWidth, Math.round(grow));
  }

  private font(element: Element) {
    const style = this.style(element);
    const fontSize = parseFloat(style.fontSize);
    // * 'normal' depends on the font's metrics; 1.2 is what the common fonts give
    const lineHeight = style.lineHeight === 'normal' ? fontSize * 1.2 : parseFloat(style.lineHeight);
    return {
      fontSize,
      fontFamily: style.fontFamily,
      fontWeight: style.fontWeight,
      lineHeight,
      whiteSpace: style.whiteSpace,
      textTransform: style.textTransform
    };
  }

  private measureBox(slot: Element) {
    const style = this.style(slot);
    const padding = {
      left: parseFloat(style.paddingLeft) || 0,
      right: parseFloat(style.paddingRight) || 0,
      top: parseFloat(style.paddingTop) || 0,
      bottom: parseFloat(style.paddingBottom) || 0
    };
    const rect = slot.getBoundingClientRect();
    let {clientWidth, clientHeight} = slot;
    if(!clientWidth && !clientHeight) {
      clientWidth = rect.width;
      clientHeight = rect.height;
    }

    const left = rect.left + slot.clientLeft, top = rect.top + slot.clientTop;
    return {
      style,
      padding: {left, top, right: left + clientWidth, bottom: top + clientHeight},
      content: {
        left: left + padding.left,
        top: top + padding.top,
        right: left + clientWidth - padding.right,
        bottom: top + clientHeight - padding.bottom
      },
      width: Math.max(0, clientWidth - padding.left - padding.right),
      height: Math.max(0, clientHeight - padding.top - padding.bottom)
    };
  }

  private box(element: Element) {
    let box = this.boxes.get(element);
    if(!box) this.boxes.set(element, box = this.measureBox(element));
    return box;
  }

  private slot(slot: Element, textElement: Element, lines: number): Occurrence['slot'] {
    const box = this.box(slot);
    return {
      path: this.path(slot),
      width: box.width,
      height: box.height,
      ...this.font(textElement),
      textOverflow: box.style.textOverflow,
      lineClamp: this.lineClamp(box.style),
      lines
    };
  }

  private lineClamp(style: CSSStyleDeclaration) {
    // @ts-ignore
    const clamp = parseInt(style.webkitLineClamp);
    return Number.isNaN(clamp) ? null : clamp;
  }

  private static union(rects: Rect[]): Rect {
    if(!rects.length) return {x: 0, y: 0, w: 0, h: 0};
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    for(const r of rects) {
      left = Math.min(left, r.x);
      top = Math.min(top, r.y);
      right = Math.max(right, r.x + r.w);
      bottom = Math.max(bottom, r.y + r.h);
    }

    return {x: left, y: top, w: right - left, h: bottom - top};
  }

  // * the fragments of one line overlap vertically; nested inline boxes make several rects per line
  private static lines(rects: Rect[]) {
    const lines: Rect[] = [];
    for(const rect of [...rects].sort((a, b) => a.y - b.y || a.x - b.x)) {
      if(!rect.w) continue;
      const center = rect.y + rect.h / 2;
      const line = lines.find((l) => center > l.y && center < l.y + l.h);
      if(line) Object.assign(line, Scan.union([line, rect]));
      else lines.push({...rect});
    }

    return lines;
  }

  private pushText(open: Open, parentKey: string, endNode: Node, endOffset: number) {
    const range = document.createRange();
    range.setStart(open.node, open.offset);
    range.setEnd(endNode, endOffset);

    const common = range.commonAncestorContainer;
    // * and the line breaks the formatter made of the string's newlines
    const textNodes: (Text | HTMLBRElement)[] = [];
    if(common.nodeType === Node.TEXT_NODE) {
      textNodes.push(common as Text);
    } else {
      const walker = document.createTreeWalker(common, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
        acceptNode: (node) => node.nodeType === Node.TEXT_NODE || node.nodeName === 'BR' ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP
      });
      for(let node = walker.nextNode(); node; node = walker.nextNode()) {
        if(range.intersectsNode(node)) textNodes.push(node as Text | HTMLBRElement);
      }
    }

    let text = '';
    // * the longest part is the string's own words: a number or a name put into it may stand in a box of its own
    let longest: {node: Text, start: number, end: number, length: number} | undefined;
    let textElement: Element | undefined;
    const clientRects: DOMRect[] = [];
    const segment = document.createRange();
    for(const node of textNodes) {
      // Text created in the PiP window isn't an instance of this window's Text.
      if(!('data' in node)) {
        text += '\n';
        continue;
      }

      const start = node === range.startContainer ? range.startOffset : 0;
      const end = node === range.endContainer ? range.endOffset : node.length;
      if(end <= start) continue;
      const part = stripMarks(node.data.slice(start, end));
      text += part;
      if(!part.trim()) continue;
      textElement ??= node.parentElement!;
      const length = part.trim().length;
      if(!longest || length > longest.length) longest = {node, start, end, length};

      segment.setStart(node, start);
      segment.setEnd(node, end);
      for(const rect of segment.getClientRects()) {
        if(rect.width > 0 && rect.height > 0) clientRects.push(rect);
      }
    }

    textElement ??= open.node.parentElement!;
    const ownElement = open.container instanceof Element ? open.container : textElement;
    const rects = Scan.lines(clientRects.map((rect) => this.toRect(rect)));
    const bbox = Scan.union(rects);
    const levels = this.levels(textElement);
    const {slot, truncation, overflowPx, pushed, seen, view, port, bounds} = this.limits(levels, clientRects);
    const inSight = clientRects.some((rect) => {
      return Math.min(rect.right, seen.right) - Math.max(rect.left, seen.left) >= SEEN_MIN &&
        Math.min(rect.bottom, seen.bottom) - Math.max(rect.top, seen.top) >= SEEN_MIN;
    });
    // * with nothing of it in sight a text is hidden, not cut (a 1px box, a folded block, a slide beside the shown
    // * one), but for the one that what stands before it on its line pushed out whole: that one is cut to nothing
    const cutWhole = !inSight && !!pushed && seen.right - seen.left >= SEEN_MIN && seen.bottom - seen.top >= SEEN_MIN;
    const visible = this.isVisible(textElement, rects) && (inSight || cutWhole);
    const truncated = visible && !!truncation;
    if(this.measureWidths && visible && !parentKey) {
      const {node, end} = longest!;
      this.probes.push({index: open.index, from: open.node, fromOffset: open.offset, node, end, levels, bounds, mates: this.mates(node)});
    }

    this.out[open.index] = {
      key: open.key,
      form: open.form,
      kind: 'text',
      text,
      rects,
      bbox,
      visible,
      inViewport: this.inViewport(bbox) && clientRects.some((rect) => overlaps(rect, view)) && clientRects.every((rect) => within(rect, port)),
      shown: this.shown(clientRects, view),
      covered: visible && this.isCovered(textElement, clientRects, view),
      parentKey,
      slot: {
        ...this.slot(slot, textElement, rects.length),
        textPath: ownElement === slot ? undefined : this.path(ownElement)
      },
      truncated,
      truncation: truncated ? truncation : undefined,
      overflowPx: truncated ? Math.round(overflowPx!) : undefined
    };
  }

  public texts(root: ParentNode) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const stack: Open[] = [];
    const parentKey = (depth: number) => depth > 0 ? stack[depth - 1].key : undefined;
    const closeUnended = () => {
      const open = stack.pop();
      this.pushText(open!, parentKey(stack.length)!, open!.container, open!.container.childNodes.length);
    };

    for(let node = walker.nextNode() as Text; node; node = walker.nextNode() as Text) {
      while(stack.length && !stack[stack.length - 1].container.contains(node)) {
        closeUnended();
      }

      if(!hasMarks(node.data)) continue;
      for(const mark of readMarks(node.data)) {
        if(mark.kind === 'start') {
          stack.push({
            key: mark.key,
            form: mark.form,
            code: mark.code,
            node,
            offset: mark.index + mark.length,
            container: node.parentNode ?? root,
            index: this.out.push(undefined!) - 1
          });
          continue;
        }

        const depth = lastIndexOfCode(stack, mark.code);
        if(depth === -1) continue;
        // * starts left open inside this one were cut off by whoever shortened the string: they end where it does
        while(stack.length > depth) {
          const open = stack.pop();
          this.pushText(open!, parentKey(stack.length)!, node, mark.index);
        }
      }
    }

    while(stack.length) {
      closeUnended();
    }

    // * after everything is measured: a probe changes the layout the measures were taken in
    this.probes.forEach((probe) => this.probe(probe));
  }

  // * how much wider the line of `text` is, in the element's font, than the box it is drawn in: an <input>'s, whose
  // * value and placeholder never wrap; anything else drawn of an attribute (a textarea's, generated content) may
  private overflowOf(element: Element, text: string) {
    if(!(element instanceof HTMLInputElement)) return 0;
    const style = this.style(element);
    return getTextWidth(text, style.font || `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`) - this.box(element).width;
  }

  // * what of an attribute is painted: a field's value, a placeholder over an empty field (the editor's
  // * `data-placeholder` by its stylesheet, over an empty block that does not centre it: a centred one is drawn by a
  // * label of its own, `data-placeholder-label`, whose text is scanned as text). A name or a tooltip (`aria-label`,
  // * `title`) is not, whatever its element's box
  private isDrawn(element: Element, attr: string) {
    switch(attr) {
      case 'value':
        return true;
      case 'placeholder':
        return !(element as HTMLInputElement).value;
      case 'data-placeholder':
        return element.classList.contains('chat-input-context-placeholder-empty') &&
          !element.classList.contains('chat-input-context-placeholder-centered');
      default:
        return false;
    }
  }

  private pushAttribute(element: Element, attr: string, value: string) {
    const domRect = element.getBoundingClientRect();
    const rect = this.toRect(domRect);
    const rects = rect.w > 0 && rect.h > 0 ? [rect] : [];
    // * as for a text: a scroller's port cuts it out of the screen too
    const {view, port} = this.limits(this.levels(element), [domRect]);
    const base = {
      kind: 'attr' as const,
      attr,
      rects,
      bbox: rect,
      visible: this.isVisible(element, rects),
      drawn: this.isDrawn(element, attr),
      inViewport: this.inViewport(rect) && overlaps(domRect, view) && within(domRect, port),
      shown: this.shown([domRect], view),
      covered: this.isCovered(element, [domRect], view),
      slot: this.slot(element, element, 1),
      truncated: false
    };

    const stack: {key: string, form?: PluralForm, code: number, from: number, index: number}[] = [];
    const close = (end: number) => {
      const open = stack.pop();
      const text = stripMarks(value.slice(open!.from, end));
      // * a painted one on a line of its own (a field's value, a placeholder) is cut where it is wider than its box
      const overflow = base.drawn && base.visible ? this.overflowOf(element, text) : 0;
      this.out[open!.index] = {
        ...base,
        key: open!.key,
        form: open!.form,
        text,
        parentKey: stack[stack.length - 1]?.key,
        ...(overflow > 1 && {truncated: true, truncation: 'clip' as const, overflowPx: Math.round(overflow)})
      };
    };

    for(const mark of readMarks(value)) {
      if(mark.kind === 'start') {
        stack.push({key: mark.key, form: mark.form, code: mark.code, from: mark.index + mark.length, index: this.out.push(undefined!) - 1});
        continue;
      }

      const depth = lastIndexOfCode(stack, mark.code);
      if(depth === -1) continue;
      while(stack.length > depth) close(mark.index);
    }

    while(stack.length) close(value.length);
  }

  public attributes(root: ParentNode) {
    const elements = root instanceof Element ? [root, ...root.querySelectorAll('*')] : [...root.querySelectorAll('*')];
    for(const element of elements) {
      for(const attr of element.attributes) {
        if(hasMarks(attr.value)) this.pushAttribute(element, attr.name, attr.value);
      }

      if((element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) && hasMarks(element.value)) {
        this.pushAttribute(element, 'value', element.value);
      }
    }
  }
}

export default function scan(root: ParentNode = document.body, measureWidths = true): Occurrence[] {
  const run = new Scan(measureWidths);
  run.texts(root);
  run.attributes(root);
  return run.out.filter(Boolean);
}
