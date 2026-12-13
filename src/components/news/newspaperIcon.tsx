const SVG_NS = 'http://www.w3.org/2000/svg';
// * 20 × 18.5 over all, as large as the font's glyphs, with their round corners: the front page, and the back one
// * beside it, whose foot is one round with the front page's curl into it
const STROKES = [
  'M5.83 3.58H13.5a3 3 0 0 1 3 3v11.5a2.33 2.33 0 0 0 2.33 2.33H6.08a3.25 3.25 0 0 1-3.25-3.25V6.58a3 3 0 0 1 3-3Z',
  'M16.5 8.5h2.67a2 2 0 0 1 2 2v7.58a2.33 2.33 0 0 1-4.67 0',
  'M6.42 13.5h6.5M6.42 16.25h4.25'
];
const HEADLINE = {x: '6.42', y: '6.75', width: '6.5', height: '3.5', rx: '1'};
// * struck through as the icon font strikes the bell of the muted
const CROSS = 'M3.5 3.5l17 17';

// * The outline's silhouette, solid: the front page, and the back one a column beside it past a gap, which ends in a
// * bridge at the bottom where the front page curls into the column
const FILLED = 'M5.83 2.75h6.67a3.25 3.25 0 0 1 3.25 3.25v12.08a.75.75 0 0 0 1.5 0V7.67h1.92a2.83 2.83 0 0 1 2.83 2.83v7.58a3.17 3.17 0 0 1-3.17 3.17H6.08A4.08 4.08 0 0 1 2 17.17V6.58a3.83 3.83 0 0 1 3.83-3.83Z';
// * what the front page says, cut out of it: in the middle of the solid page, a little left of the outline's
const FILLED_LINES = 'M5.63 13.5h6.5M5.63 16.25h4.25';
const FILLED_HEADLINE = {...HEADLINE, x: '5.63'};

/** How far what the filled page says goes to scroll by a page, its height: the same again stands this far below. */
export const NEWSPAPER_SCROLL = 18.5;
let masks = 0;

function create<K extends keyof SVGElementTagNameMap>(tag: K, attributes: {[name: string]: string}) {
  const element = document.createElementNS(SVG_NS, tag);
  Object.entries(attributes).forEach(([name, value]) => element.setAttribute(name, value));
  return element;
}

function createCutContent() {
  const content = create('g', {});
  content.append(
    create('rect', {...FILLED_HEADLINE, fill: '#000'}),
    create('path', {'d': FILLED_LINES, 'stroke': '#000', 'stroke-width': '1.66', 'stroke-linecap': 'round'})
  );
  return content;
}

/**
 * The newspaper filled, as the icon font's filled glyphs are (`newchat_filled`), and as the common sets' solid
 * newspapers are drawn: the outline's silhouette solid, the pages parted by a gap, the headline and the lines cut out
 * of the front one. Those stand twice in the mask, a page apart (`NEWSPAPER_SCROLL`), in a group (`[data-scroll]`)
 * that can scroll them by a page and so back into place unseen (`headerToggle.ts`).
 */
function fillNewspaper(svg: SVGSVGElement) {
  const id = 'news-newspaper-cut-' + ++masks;
  const mask = create('mask', {id, maskUnits: 'userSpaceOnUse', x: '0', y: '-24', width: '24', height: '72'});
  const scroll = create('g', {'data-scroll': ''});
  const next = createCutContent();
  next.setAttribute('transform', `translate(0 ${NEWSPAPER_SCROLL})`);
  scroll.append(createCutContent(), next);
  mask.append(create('rect', {y: '-24', width: '24', height: '72', fill: '#fff'}), scroll);

  const defs = create('defs', {});
  defs.append(mask);
  svg.append(defs, create('path', {d: FILLED, fill: 'currentColor', mask: `url(#${id})`}));
  return svg;
}

/**
 * The newspaper of News, in the icon font's line: 1.66 wide at 24, with round ends — or `filled`, as the font's filled
 * glyphs. `crossed` strikes it through, for taking a channel out of News. Made as it is once — nothing in it changes —
 * so a menu can take it too.
 */
export function createNewspaperIcon(options: {class?: string, crossed?: boolean, filled?: boolean} = {}) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  if(options.class) {
    svg.setAttribute('class', options.class);
  }

  if(options.filled) {
    return fillNewspaper(svg);
  }

  const strokes = create('g', {
    'fill': 'none',
    'stroke': 'currentColor',
    'stroke-width': '1.66',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round'
  });
  (options.crossed ? [...STROKES, CROSS] : STROKES).forEach((d) => strokes.append(create('path', {d})));

  svg.append(strokes, create('rect', {...HEADLINE, fill: 'currentColor'}));
  return svg;
}

/** For a menu's item, which takes its icon as an element and sizes it as the font's. */
export const newspaperMenuIcon = (crossed?: boolean) => createNewspaperIcon({crossed}) as Element as HTMLElement;
