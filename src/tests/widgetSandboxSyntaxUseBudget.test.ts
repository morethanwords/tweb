import fs from 'node:fs';
import path from 'node:path';
import {describe, expect, it} from 'vitest';
import {
  clearStylesheetCache, containerMatches, mediaToContainer, sanitizeCssValue, sanitizeFontValue, sanitizeStyleAttribute,
  sanitizeStyleProperty, sanitizeStylesheet, setCssFastPath
} from 'widget-sandbox/host/css-sanitizer';
import {CSS_MAX_NESTING, cssNestingDepth, cssSupports, supportsCondition, supportsDeclaration} from 'widget-sandbox/shared/css-supports';
import {widenSelector} from 'widget-sandbox/shared/layout-policy';
import {SVG_USE_BUDGET, svgUseExpansion, type SvgUseTree} from 'widget-sandbox/shared/svg-use-budget';
import {Validator} from 'widget-sandbox/host/validator';
import {WIDGET_FIXTURES, widgetFixtureFiles} from '@/tests/helpers/widgetFixtures';

const DEEP = 10_000;
const nest = (open: string, inner: string, close: string, depth = DEEP) => open.repeat(depth) + inner + close.repeat(depth);

function run<T>(call: (diag: (kind: string, detail: string) => void) => T) {
  const diags: [string, string][] = [];
  const out = call((kind, detail) => diags.push([kind, detail]));
  return {out, diags};
}

describe('CSS nested past the syntax-depth cap', () => {
  it('counts nesting outside strings, comments and escapes, and stops early', () => {
    expect(CSS_MAX_NESTING).toBe(32);
    expect(cssNestingDepth('a{b:calc(1px + (2px))}')).toBe(3);
    expect(cssNestingDepth('a[x="(((("]{content:\'[[[[\'}')).toBe(1);
    expect(cssNestingDepth('/* (((( */ a{}')).toBe(1);
    expect(cssNestingDepth('a\\(\\(\\({}')).toBe(1);
    expect(cssNestingDepth('a{content:"x\n' + '('.repeat(40))).toBe(41);
    expect(cssNestingDepth('('.repeat(DEEP), CSS_MAX_NESTING)).toBe(CSS_MAX_NESTING + 1);
  });

  it('drops a 10 000-deep @media, @supports and selector with a profile diagnostic', () => {
    clearStylesheetCache();
    const sheets = [
      '@media ' + nest('(', 'min-width: 1px', ')') + ' { a { color: red } }',
      '@supports ' + nest('(', 'color: red', ')') + ' { a { color: red } }',
      nest(':is(', 'a', ')') + ' { color: red }',
      nest(':not(', 'a', ')') + ' { color: red }',
      'a { width: ' + nest('calc(', '1px', ')') + ' }',
      nest('a {', '', '}'),
      'a { --x: ' + nest('[', '', ']') + ' }'
    ];
    for(const sheet of sheets) for(const scope of ['document', 'shadow'] as const) {
      const {out, diags} = run((diag) => sanitizeStylesheet(sheet, diag, {colorScheme: 'light', scope, strict: true}));
      expect(out).toBe('');
      expect(diags).toEqual([['profile', `stylesheet: nested deeper than ${CSS_MAX_NESTING}`]]);
    }
  });

  it('drops a deep value in every other entry point', () => {
    const value = nest('calc(', '1px', ')');
    expect(run((diag) => sanitizeStyleAttribute('width: ' + value, diag))).toEqual({out: '', diags: [['profile', `style attribute: nested deeper than ${CSS_MAX_NESTING}`]]});
    expect(run((diag) => sanitizeStyleProperty('width', value, diag))).toEqual({out: null, diags: [['profile', `width: nested deeper than ${CSS_MAX_NESTING}`]]});
    expect(run((diag) => sanitizeCssValue(value, diag, 'rect[fill]'))).toEqual({out: null, diags: [['profile', `rect[fill]: nested deeper than ${CSS_MAX_NESTING}`]]});
    expect(run((diag) => sanitizeFontValue('font', '12px ' + nest('var(', '--a', ')'), diag))).toEqual({out: null, diags: [['profile', `font: nested deeper than ${CSS_MAX_NESTING}`]]});
  });

  it('answers CSS.supports, the container query and the layout widening without recursing', () => {
    expect(supportsCondition(nest('(', 'color: red', ')'))).toBe(false);
    expect(supportsDeclaration('width', nest('calc(', '1px', ')'))).toBe(false);
    expect(cssSupports(nest('not (', 'color: red', ')'))).toBe(false);
    expect(mediaToContainer(nest('(', 'min-width: 1px', ')'))).toBeNull();
    expect(containerMatches('tw ' + nest('(', 'min-width:1px', ')'), 100, 100)).toBe(false);
    expect(widenSelector(nest(':is(', 'a', ')'))).toBe('*');
    expect(widenSelector(nest(':not(', ':hover', ')'))).toBe('*');
  });

  it('keeps ordinary nesting (6 deep) as it was', () => {
    clearStylesheetCache();
    const sheet = '@supports (display: grid) { @media (min-width: 1px) { .a:is(.b:not([data-x])) { width: calc(min(var(--a, calc(1px * 2)), 3px)) } } }';
    const {out, diags} = run((diag) => sanitizeStylesheet(sheet, diag, {colorScheme: 'light', scope: 'document'}));
    expect(diags).toEqual([]);
    expect(out).toContain('.a:is(.b:not([data-x])){width:calc(min(var(--a,calc(1px*2)),3px))}');
    expect(supportsCondition('((color: red) and (not (foo: bar)))')).toBe(true);
    expect(mediaToContainer('((min-width: 100px) and (not (orientation: portrait)))')).toBe('tw (min-width:100px) and (not (orientation:portrait))');
    expect(widenSelector('.a:is(.b:not(:hover))')).toBe('.a:is(.b:is(*))');
  });

  it('nests exactly at the cap and one past it', () => {
    const at = nest('calc(', '1px', ')', CSS_MAX_NESTING);
    expect(run((diag) => sanitizeStyleProperty('width', at, diag)).diags).toEqual([]);
    for(const on of [true, false]) {
      setCssFastPath(on);
      expect(run((diag) => sanitizeStyleProperty('width', 'calc(' + at + ')', diag)).out).toBeNull();
    }
    setCssFastPath(true);
  });
});

const parse = (html: string) => new DOMParser().parseFromString(`<!doctype html><body>${html}</body>`, 'text/html');

function domTree(html: string): SvgUseTree<Node> {
  const document = parse(html);
  return {
    root: document.documentElement,
    children: (node) => Array.from(node.childNodes),
    id: (node) => node instanceof Element ? node.getAttribute('id') : null,
    href: (node) => {
      if(!(node instanceof Element) || node.localName !== 'use' || node.namespaceURI !== 'http://www.w3.org/2000/svg') return null;
      const href = node.getAttribute('href') ?? node.getAttribute('xlink:href');
      return href?.startsWith('#') ? href.slice(1) : null;
    }
  };
}

const ICON_SPRITE_USED_50_TIMES = '<svg style="display:none"><symbol id="i" viewBox="0 0 16 16"><path d="M0 0h16v16z"/></symbol></svg>'
  + '<svg width="16" height="16"><use href="#i"/></svg>'.repeat(50);

function fanOut(fanOut: number, levels: number) {
  let defs = '<rect id="l0" width="1" height="1"/>';
  for(let level = 1; level <= levels; level++) {
    defs += `<g id="l${level}">` + `<use href="#l${level - 1}"/>`.repeat(fanOut) + '</g>';
  }
  return `<svg><defs>${defs}</defs><use href="#l${levels}"/></svg>`;
}

describe('the SVG <use> expansion count', () => {
  it('counts the fan-out attack past the budget', () => {
    const c = [1];
    for(let k = 1; k <= 5; k++) c[k] = 1 + 10 * (1 + c[k - 1]);
    const all = 10 * (c[0] + c[1] + c[2] + c[3] + c[4]) + c[5];
    expect(all).toBe(469_071);
    expect(svgUseExpansion(domTree(fanOut(10, 5)), Infinity)).toBe(all);
    const fixture = fs.readFileSync(path.join(WIDGET_FIXTURES, 'attacks/render-svg-use-fanout.html'), 'utf8');
    expect(svgUseExpansion(domTree(fixture), Infinity)).toBe(all);
    expect(svgUseExpansion(domTree(fixture))).toBeGreaterThan(SVG_USE_BUDGET);
  });

  it('stops early once over the budget', () => {
    let reads = 0;
    const tree = domTree(fanOut(10, 6));
    const counting: SvgUseTree<Node> = {...tree, children: (node) => (reads++, tree.children(node))};
    const total = svgUseExpansion(counting, 100);
    expect(total).toBeGreaterThan(100);
    expect(total).toBeLessThan(100 + 10 * 10);
    expect(reads).toBeLessThan(500);
  });

  it('keeps an icon sprite used 50 times under it', () => {
    expect(svgUseExpansion(domTree(ICON_SPRITE_USED_50_TIMES))).toBe(50 * 2);
  });

  it('keeps every real use in the fixtures under it', () => {
    for(const file of widgetFixtureFiles()) {
      if(file.includes(`${path.sep}attacks${path.sep}`)) continue;
      expect(svgUseExpansion(domTree(fs.readFileSync(file, 'utf8')), Infinity), file).toBeLessThan(SVG_USE_BUDGET / 2);
    }
  });

  it('costs nothing for an unknown id', () => {
    expect(svgUseExpansion(domTree('<svg><use href="#nowhere"/><use href="http://example.com/x.svg#a"/></svg>'))).toBe(0);
  });

  it('refuses a self-reference and a reference to an ancestor', () => {
    expect(svgUseExpansion(domTree('<svg><g id="a"><use href="#a"/></g></svg>'))).toBe(0);
    expect(svgUseExpansion(domTree('<svg><g id="a"><rect/><use href="#a"/></g></svg>'))).toBe(0);
    expect(svgUseExpansion(domTree('<svg><use id="u" href="#u"/></svg>'))).toBe(0);
    expect(svgUseExpansion(domTree('<svg><g id="a"><use href="#a"/></g><use href="#a"/></svg>'))).toBe(2);
    expect(svgUseExpansion(domTree('<svg><g id="a"><rect/><use href="#a"/></g><use href="#a"/></svg>'))).toBe(3);
    const nested = `<svg><defs><g id="t"><rect/><g id="s">${'<use href="#t"/>'.repeat(10)}</g></g></defs><use href="#s"/></svg>`;
    expect(svgUseExpansion(domTree(nested))).toBe(141);
  });

  it('expands a two-group cycle up to the use that closes it', () => {
    const two = '<g id="a"><rect/><use href="#b"/></g><g id="b"><circle/><use href="#a"/></g>';
    expect(svgUseExpansion(domTree(`<svg>${two}</svg>`), Infinity, true)).toBe(6);
    expect(svgUseExpansion(domTree('<svg><g id="a"><use href="#b"/></g><g id="b"><use href="#a"/></g></svg>'), Infinity, true)).toBe(4);
    expect(svgUseExpansion(domTree(`<svg><defs>${two}</defs></svg>`), Infinity, true)).toBe(6);
    expect(svgUseExpansion(domTree(`<svg><defs>${two}</defs><use href="#a"/></svg>`), Infinity, true)).toBe(12);
    expect(svgUseExpansion(domTree(`<svg>${two}</svg>`))).toBe(SVG_USE_BUDGET + 1);
    expect(svgUseExpansion(domTree(`<svg><defs>${two}</defs></svg>`))).toBe(SVG_USE_BUDGET + 1);
  });

  const cycle = (k: number, fanOut: number) => {
    let defs = '';
    for(let i = 0; i < k; i++) defs += `<g id="c${i}">` + `<use href="#c${(i + 1) % k}"/>`.repeat(fanOut) + '</g>';
    return `<svg><defs>${defs}</defs><use href="#c0"/></svg>`;
  };

  it('counts a cycle of fan-outs as the browsers instantiate it', () => {
    expect(svgUseExpansion(domTree(cycle(3, 2)), Infinity, true)).toBe(75);
    expect(svgUseExpansion(domTree(cycle(3, 10)), Infinity, true)).toBe(4851);
  });

  it('stops a cycle of six groups of ten uses past the budget, with bounded work', () => {
    let reads = 0;
    const tree = domTree(cycle(6, 10));
    const counting: SvgUseTree<Node> = {...tree, children: (node) => (reads++, tree.children(node))};
    const started = performance.now();
    const total = svgUseExpansion(counting, SVG_USE_BUDGET, true);
    expect(total).toBeGreaterThan(SVG_USE_BUDGET);
    expect(total).toBeLessThanOrEqual(SVG_USE_BUDGET + 1);
    expect(reads).toBeLessThan(SVG_USE_BUDGET + 1 + 2 * 80);
    expect(performance.now() - started).toBeLessThan(500);
    expect(svgUseExpansion(tree)).toBe(SVG_USE_BUDGET + 1);
    expect(validated(cycle(6, 10)).v.stopped).toMatch(USE_LIMIT);
  });

  it('references the first element holding an id, and counts nested uses once each', () => {
    expect(svgUseExpansion(domTree('<svg><g id="x"><rect/><rect/></g><circle id="x"/><use href="#x"/></svg>'))).toBe(3);
    expect(svgUseExpansion(domTree('<svg><g id="a"><rect/></g><g id="b"><use href="#a"/></g><use href="#b"/></svg>'))).toBe(2 + 4);
  });

  it('follows a chain of 2000 references without overflowing the stack', () => {
    let defs = '<rect id="r0"/>';
    for(let i = 1; i <= 2000; i++) defs += `<use id="r${i}" href="#r${i - 1}"/>`;
    const html = `<svg><defs>${defs}</defs><use href="#r2000"/></svg>`;
    const expected = 2000 * 2001 / 2 + 2001;
    expect(svgUseExpansion(domTree(html), Infinity)).toBe(expected);
    const deep = nest('<g>', '<rect id="d"/>', '</g>', 2000) + '<use href="#d"/>';
    expect(svgUseExpansion(domTree(`<svg>${deep}</svg>`))).toBe(1);
  });
});

function treeOps(nodes: Node[], parent: number, from: number): object[] {
  const ops: object[] = [];
  let next = from;
  const stack: [Node, number][] = nodes.map((node) => [node, parent] as [Node, number]).reverse();
  while(stack.length) {
    const [node, under] = stack.pop()!;
    const id = next++;
    if(node instanceof Element) {
      const attrs = Object.fromEntries(Array.from(node.attributes, (a) => [a.name, a.value]));
      const svg = node.namespaceURI === 'http://www.w3.org/2000/svg';
      ops.push({op: 'el', id, tag: svg ? node.localName : node.localName.toLowerCase(), ...(svg ? {ns: 'svg'} : {}), attrs});
    } else if(node.nodeType === Node.TEXT_NODE) {
      ops.push({op: 'text', id, data: node.nodeValue});
    } else continue;
    if(under) ops.push({op: 'ins', parent: under, id, before: null});
    const kids = Array.from(node.childNodes);
    for(let i = kids.length - 1; i >= 0; i--) stack.push([kids[i], id]);
  }
  return ops;
}

const documentOps = (html: string) => treeOps([parse(html).documentElement], 1, 2);
const opId = (html: string, id: string) => (documentOps(html).find((op: any) => op.op === 'el' && op.attrs?.id === id) as {id: number}).id;

function validated(html: string, policy: 'strict' | 'compat' = 'strict') {
  const limits: string[] = [];
  const v = new Validator((kind, detail) => kind === 'limit' && limits.push(detail));
  v.setPolicy(policy);
  const ops = v.processOps(documentOps(html));
  return {v, ops, limits};
}

const USE_LIMIT = new RegExp(`^SVG use expansion limit exceeded: \\d+ \\(max ${SVG_USE_BUDGET}\\)$`);

describe('the validator\'s SVG <use> expansion budget', () => {
  const attack = () => fs.readFileSync(path.join(WIDGET_FIXTURES, 'attacks/render-svg-use-fanout.html'), 'utf8');
  const tame = fanOut(25, 2).replace('<use href="#l2"/>', '<use id="top" href="#l0"/>');

  it('stops the fan-out attack before any of it is rendered (compat: no cap)', () => {
    const {v, ops, limits} = validated(attack());
    expect(ops).toEqual([]);
    expect(v.stopped).toMatch(USE_LIMIT);
    expect(limits).toEqual([v.stopped]);
    expect(Number(/: (\d+) /.exec(v.stopped!)![1])).toBeLessThan(2 * SVG_USE_BUDGET);
    expect(validated(attack(), 'compat').v.stopped).toBe(null);
    expect(validated(fanOut(25, 2)).v.stopped).toMatch(USE_LIMIT);
  });

  it('lets an icon sprite used 50 times through', () => {
    const {v, ops} = validated(ICON_SPRITE_USED_50_TIMES);
    expect(v.stopped).toBe(null);
    expect(ops.filter((op: any) => op.op === 'el' && op.tag === 'use')).toHaveLength(50);
  });

  it('stops at the batch where a script points a use at the fan-out, and that batch is not applied', () => {
    const {v} = validated(tame);
    expect(v.stopped).toBe(null);
    const top = opId(tame, 'top');
    expect(v.processOps([{op: 'attr', id: top, name: 'xlink:href', value: '#l2'}])).toEqual([]);
    expect(v.stopped).toMatch(USE_LIMIT);
    expect(v.processOps([{op: 'attr', id: top, name: 'href', value: '#l0'}])).toEqual([]);
    expect(v.processOps([{op: 'rm', id: top}])).toEqual([]);
    expect(v.stopped).toMatch(USE_LIMIT);
  });

  it('follows ids and hrefs as they change', () => {
    const html = fanOut(25, 2).replace('id="l0"', 'id="x"');
    const {v} = validated(html);
    expect(v.stopped).toBe(null);
    const rect = opId(html, 'x');
    const top = opId(html.replace('<use href="#l2"/>', '<use id="top" href="#l2"/>'), 'top');
    expect(v.processOps([{op: 'rattr', id: top, name: 'href'}, {op: 'attr', id: rect, name: 'id', value: 'l0'}])).not.toEqual([]);
    expect(v.stopped).toBe(null);
    expect(v.processOps([{op: 'attr', id: top, name: 'href', value: 'https://example.com/a.svg#l2'}])).not.toEqual([]);
    expect(v.stopped).toBe(null);
    expect(v.processOps([{op: 'attr', id: top, name: 'href', value: '#%6c2'}])).toEqual([]);
    expect(v.stopped).toMatch(USE_LIMIT);
  });

  it('does not count a detached subtree, and counts it once it is attached', () => {
    const {v} = validated('<div id="host"></div>');
    const host = opId('<div id="host"></div>', 'host');
    const svg = parse(fanOut(25, 2)).body.firstChild!;
    expect(v.processOps(treeOps([svg], 0, 100))).not.toEqual([]);
    expect(v.stopped).toBe(null);
    expect(v.processOps([{op: 'ins', parent: host, id: 100, before: null}])).toEqual([]);
    expect(v.stopped).toMatch(USE_LIMIT);
  });
});
