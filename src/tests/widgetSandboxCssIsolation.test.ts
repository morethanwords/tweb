import fs from 'node:fs';
import path from 'node:path';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {containerMatches, fastStyleValue, mediaInProfile, mediaToContainer, rewriteMediaQuery, sanitizeCssValue, sanitizeStyleAttribute, sanitizeStyleProperty, sanitizeStylePropertyFull, sanitizeStylesheet} from 'widget-sandbox/host/css-sanitizer';
import type {CssDiag as Diag} from 'widget-sandbox/host/css-sanitizer';
import {cssSupports, supportsDeclaration} from 'widget-sandbox/shared/css-supports';
import * as shadowModule from 'widget-sandbox/host/shadow-renderer';
import {Validator} from 'widget-sandbox/host/validator';
import createSeededRandom from '@/tests/helpers/seededRandom';
import walkSources from '@/tests/helpers/walkSources';
import {referenceMediaToContainer, referenceRewritePreferences} from '@/tests/helpers/widgetSandboxMediaReference';
import {WIDGET_FIXTURES} from '@/tests/helpers/widgetFixtures';

// vendor.d.ts declares what the client uses; this is the part of the renderer this file tests
interface ShadowRenderer {
  readonly element: HTMLDivElement,
  readonly shadow: ShadowRoot,
  load(): void,
  send(msg: unknown): void,
  setTheme(theme: 'light' | 'dark'): void,
  flushSize(): void,
  rebind(): void,
  destroy(): void
}
const {ShadowDomRenderer} = shadowModule as unknown as {ShadowDomRenderer: new(container: HTMLElement, theme: 'light' | 'dark') => ShadowRenderer};

const VENDOR = path.resolve(__dirname, '../vendor/widget-sandbox/src');

const collect = () => {
  const diags: [string, string][] = [];
  const diag: Diag = (kind, detail) => {
    diags.push([kind, detail]);
  };
  return {diags, diag};
};
const SHADOW = {colorScheme: 'light' as const, scope: 'shadow' as const};

/** jsdom has no matchMedia: the renderer asks the window only for the colour scheme's change events. */
const windowMatchMedia = vi.fn(() => ({matches: false, addEventListener() {}, removeEventListener() {}}) as unknown as MediaQueryList);
beforeEach(() => {
  windowMatchMedia.mockClear();
  window.matchMedia = windowMatchMedia;
});
afterEach(() => {
  delete (window as Partial<Window>).matchMedia;
});

// ───────────── Web A 1.1: the page's custom properties stop at the host ─────────────

describe('the page\'s custom properties are reset on the shadow host', () => {
  /** The computed style the page gives an element: these custom properties, beside an ordinary one. */
  const computed = (names: string[]) => Object.assign(['color', ...names], {getPropertyValue: () => ''}) as unknown as CSSStyleDeclaration;
  let pageVariables: string[] = [];
  const reads: Element[] = [];

  const mount = () => {
    reads.length = 0;
    const real = window.getComputedStyle.bind(window);
    vi.spyOn(window, 'getComputedStyle').mockImplementation((el: Element, pseudo?: string) => {
      reads.push(el);
      return el.classList?.contains('page-parent') ? computed(pageVariables) : real(el, pseudo);
    });
    const parent = document.createElement('div');
    parent.className = 'page-parent';
    document.body.append(parent);
    const renderer = new ShadowDomRenderer(parent, 'light');
    const sheet = () => renderer.shadow.querySelectorAll('style')[1];
    return {parent, renderer, sheet};
  };

  afterEach(() => {
    vi.restoreAllMocks();
    document.body.textContent = '';
  });

  it('writes `:host { --name: initial !important }` for every name the parent has, when the host is attached', () => {
    pageVariables = ['--leak', '--accent-color'];
    const {sheet, renderer} = mount();
    expect(sheet().textContent).toBe(':host{--leak:initial!important;--accent-color:initial!important}');
    // before the widget's own root, which keeps the renderer's variables (inline on it)
    expect(sheet().nextElementSibling?.hasAttribute('data-tw-root')).toBe(true);
    renderer.destroy();
  });

  it('reads the host\'s parent only, never the host or anything in the shadow root', () => {
    pageVariables = ['--leak'];
    const {parent, renderer} = mount();
    renderer.setTheme('dark');
    renderer.rebind();
    expect(reads.length).toBeGreaterThan(0);
    expect(reads.every((el) => el === parent)).toBe(true);
    renderer.destroy();
  });

  it('keeps the union of the names seen, and does not rewrite the sheet when none was added', () => {
    pageVariables = ['--a'];
    const {sheet, renderer, parent} = mount();
    const style = sheet();
    const writes = vi.fn();
    const text = Object.getOwnPropertyDescriptor(Node.prototype, 'textContent')!;
    Object.defineProperty(style, 'textContent', {get: () => text.get!.call(style), set: (v) => { writes(v); text.set!.call(style, v); }});

    renderer.setTheme('dark');
    expect(writes).not.toHaveBeenCalled();

    pageVariables = ['--b'];
    renderer.setTheme('light');
    expect(writes).toHaveBeenCalledTimes(1);
    expect(style.textContent).toBe(':host{--a:initial!important;--b:initial!important}');

    // moved under other ancestors (staging → bubble): their names are read again, the old ones stay reset
    const bubble = document.createElement('div');
    bubble.className = 'page-parent';
    document.body.append(bubble);
    bubble.append(renderer.element);
    parent.remove();
    pageVariables = ['--c'];
    renderer.rebind();
    expect(writes).toHaveBeenCalledTimes(2);
    expect(style.textContent).toBe(':host{--a:initial!important;--b:initial!important;--c:initial!important}');

    renderer.rebind();
    expect(writes).toHaveBeenCalledTimes(2);
    renderer.destroy();
  });

  it('refreshes on attachment, setTheme and rebind only — not per batch of ops', () => {
    pageVariables = ['--a'];
    const {parent, renderer} = mount();
    expect(reads.filter((el) => el === parent)).toHaveLength(1);
    renderer.load();
    renderer.send({type: 'ops', ops: [{op: 'el', id: 2, tag: 'p', attrs: []}, {op: 'ins', id: 2, parent: 1, before: null}]} as never);
    renderer.flushSize();
    expect(reads.filter((el) => el === parent)).toHaveLength(1);
    renderer.setTheme('dark');
    renderer.rebind();
    expect(reads.filter((el) => el === parent)).toHaveLength(3);
    renderer.destroy();
  });

  it('reads nothing while the host is out of the document', () => {
    pageVariables = ['--a'];
    const spy = vi.spyOn(window, 'getComputedStyle');
    const renderer = new ShadowDomRenderer(document.createElement('div'), 'light');
    expect(spy).not.toHaveBeenCalled();
    expect(renderer.shadow.querySelectorAll('style')[1].textContent).toBe('');
    renderer.destroy();
  });
});

// ───────────── Web A 1.4: @media in the shadow scope ─────────────

describe('@media in the shadow scope is a container query on the widget, or nothing', () => {
  const sheet = (css: string) => {
    const {diag, diags} = collect();
    return {out: sanitizeStylesheet(css, diag, SHADOW), diags};
  };

  it('converts size queries, `not`, `only`, `or` and nested conditions', () => {
    expect(mediaToContainer('(min-width: 200px)')).toBe('tw (min-width:200px)');
    expect(mediaToContainer('screen and (min-width:200px) and (max-width:2000px)')).toBe('tw (min-width:200px) and (max-width:2000px)');
    expect(mediaToContainer('screen and (max-width: 480px), (orientation: portrait)')).toBe('tw (max-width:480px) or (orientation:portrait)');
    expect(mediaToContainer('only screen and (min-width: 1px)')).toBe('tw (min-width:1px)');
    expect(mediaToContainer('not screen and (max-width: 500px)')).toBe('tw not (max-width:500px)');
    expect(mediaToContainer('not all and (min-width: 1px) and (max-width: 2px)')).toBe('tw not ((min-width:1px) and (max-width:2px))');
    expect(mediaToContainer('(not (min-width: 300px))')).toBe('tw not (min-width:300px)');
    expect(mediaToContainer('(min-width: 1px) or ((max-width: 9px) and (orientation: landscape))'))
    .toBe('tw (min-width:1px) or ((max-width:9px) and (orientation:landscape))');
    expect(mediaToContainer('screen')).toBe('tw (min-width: 0px)');
    expect(mediaToContainer('(width > 0)')).toBe('tw (width > 0px)');
  });

  it('lengths are px, em, rem or absolute, anything else is no size query; em and rem stay as authored', () => {
    expect(mediaToContainer('(min-width: 20em)')).toBe('tw (min-width:20em)');
    expect(mediaToContainer('(max-width: 2.5REM)')).toBe('tw (max-width:2.5rem)');
    expect(mediaToContainer('(1.5em <= width < 3rem)')).toBe('tw (min-width:1.5em) and (width < 3rem)');
    expect(mediaToContainer('(min-width: 1in)')).toBe('tw (min-width:96px)');
    for(const q of ['(min-width: 50vw)', '(min-width: 300)', '(min-width: calc(1px))']) {
      expect(mediaToContainer(q)).toBeNull();
    }
  });

  it('em is measured in the size of `font-size: medium`, rem in the root\'s: two different browser sizes', () => {
    const em = mediaToContainer('(min-width: 20em)')!;
    const rem = mediaToContainer('(min-width: 20rem)')!;
    expect(containerMatches(em, 400, 100)).toBe(true); // 16 px by default: 320
    expect(containerMatches(em, 400, 100, 24)).toBe(false); // medium 24 px: 480
    expect(containerMatches(em, 480, 100, 24)).toBe(true);
    // medium 24 px (the browser's default), root 16 px (the page's own): 20em is 480, 20rem is 320
    expect(containerMatches(em, 400, 100, 24, 16)).toBe(false);
    expect(containerMatches(rem, 400, 100, 24, 16)).toBe(true);
    expect(containerMatches(em, 480, 100, 24, 16)).toBe(true);
    expect(containerMatches(rem, 319, 100, 24, 16)).toBe(false);
    expect(containerMatches(rem, 320, 100, 24, 16)).toBe(true);
    expect(containerMatches(mediaToContainer('(max-width: 10rem)')!, 241, 100, 16, 24)).toBe(false); // root 24 px: 240
    expect(containerMatches(mediaToContainer('(min-width: 200px)')!, 200, 100, 24, 24)).toBe(true); // px is not scaled
  });

  it('is null for what is no size query, or not well formed', () => {
    for(const q of [
      '(hover: hover)', '(pointer: coarse)', 'print', 'only (min-width: 1px)', 'screen (min-width: 1px)',
      'screen and (min-width: 1px) or (max-width: 2px)', '(min-width: 1px) and (max-width: 2px) or (orientation: portrait)',
      '(min-width: 1px),', '(orientation: sideways)', '(min-resolution: 2dppx)', '(min-width: 1px'
    ]) expect(mediaToContainer(q)).toBeNull();
  });

  it('drops an @media it cannot convert (profile diagnostic) and never leaves one for the page\'s viewport', () => {
    const {out, diags} = sheet('@media (min-width: 50vw){a{color:red}}@media (min-width:200px){b{color:red}}');
    expect(out).not.toContain('@media');
    expect(out).toContain('@container tw (min-width:200px){b{color:red}}');
    expect(out).not.toContain('a{');
    expect(diags).toContainEqual(['profile', '@media (min-width:50vw)']);
  });

  it('the examples: (pointer: coarse) dropped, `not screen and (max-width)` a container query', () => {
    expect(sheet('@media (pointer: coarse){a{color:red}}').out).toBe('');
    expect(sheet('@media not screen and (max-width:500px){a{color:red}}').out).toBe('@container tw not (max-width:500px){a{color:red}}');
  });

  it('keeps preferences resolved by the client\'s answers, as before', () => {
    expect(sanitizeStylesheet('@media (prefers-color-scheme:dark){a{color:red}}', () => {}, {...SHADOW, colorScheme: 'dark'}))
    .toBe('@container tw (min-width: 0px){a{color:red}}');
    expect(sanitizeStylesheet('@media (prefers-color-scheme:dark){a{color:red}}', () => {}, SHADOW))
    .toBe('@container tw (min-width: 99999px){a{color:red}}');
  });

  it('leaves the document scope alone', () => {
    expect(sanitizeStylesheet('@media not screen and (max-width:500px){a{color:red}}', () => {})).toContain('@media');
  });

  it('containerMatches: min/max/exact width, aspect-ratio, orientation, range syntax, and/or/not', () => {
    const at = (q: string, w: number, h: number) => containerMatches(mediaToContainer(q)!, w, h);
    expect(at('(min-width: 300px)', 300, 10)).toBe(true);
    expect(at('(min-width: 300px)', 299, 10)).toBe(false);
    expect(at('(max-width: 300px)', 300, 10)).toBe(true);
    expect(at('(max-width: 300px)', 301, 10)).toBe(false);
    expect(at('(width: 300px)', 300, 10)).toBe(true);
    expect(at('(width: 300px)', 301, 10)).toBe(false);
    expect(at('(min-width: 20em)', 320, 10)).toBe(true);
    expect(at('(min-width: 20em)', 319, 10)).toBe(false);
    expect(at('(aspect-ratio: 16/9)', 1600, 900)).toBe(true);
    expect(at('(min-aspect-ratio: 2)', 300, 200)).toBe(false);
    expect(at('(max-aspect-ratio: 3/2)', 300, 200)).toBe(true);
    expect(at('(orientation: portrait)', 100, 100)).toBe(true);
    expect(at('(orientation: portrait)', 101, 100)).toBe(false);
    expect(at('(orientation: landscape)', 101, 100)).toBe(true);
    expect(at('(200px < width <= 300px)', 300, 0)).toBe(true);
    expect(at('(200px < width <= 300px)', 200, 0)).toBe(false);
    expect(at('(400px > width)', 399, 0)).toBe(true);
    expect(at('(width > 0)', 0, 0)).toBe(false);
    expect(at('not screen and (max-width: 500px)', 600, 0)).toBe(true);
    expect(at('not screen and (max-width: 500px)', 500, 0)).toBe(false);
    expect(at('(max-width: 100px), (min-width: 500px)', 300, 0)).toBe(false);
    expect(at('(max-width: 100px), (min-width: 500px)', 600, 0)).toBe(true);
    expect(at('(min-width: 1px) and (max-width: 2px)', 3, 0)).toBe(false);
    expect(at('not all', 300, 0)).toBe(false);
    expect(at('screen', 0, 0)).toBe(true);
    expect(containerMatches('tw (hover: hover)', 300, 300)).toBe(false);
  });

  it('the shadow renderer\'s matchMedia answers on the widget\'s box and never asks the window', () => {
    const container = document.createElement('div');
    document.body.append(container);
    const renderer = new ShadowDomRenderer(container, 'light');
    Object.defineProperty(renderer.element, 'clientWidth', {configurable: true, get: () => 320});
    Object.defineProperty(renderer.element, 'clientHeight', {configurable: true, get: () => 200});
    const env = (renderer as unknown as {env(head: HTMLElement, body: HTMLElement): {matchMedia(q: string): boolean; viewport(): unknown}})
    .env(document.createElement('head'), document.createElement('body'));
    expect(env.matchMedia('(min-width: 300px)')).toBe(true);
    expect(env.matchMedia('(min-width: 400px)')).toBe(false);
    expect(env.matchMedia('(orientation: landscape) and (max-width: 20em)')).toBe(true);
    expect(env.matchMedia('(hover: hover)')).toBe(false);
    expect(env.matchMedia('print')).toBe(false);
    // the size the renderer measured last: no layout per call
    Object.defineProperty(renderer.element, 'clientWidth', {configurable: true, get: () => { throw new Error('layout'); }});
    expect(env.matchMedia('(min-width: 300px)')).toBe(true);
    expect(windowMatchMedia).not.toHaveBeenCalled();
    renderer.destroy();
    container.remove();
  });

  it('the conformance set\'s at-rules convert, the rest are dropped', () => {
    // the fixture's own stylesheet (the one after the harness's): width probes #mw1-3, hover #hh, print #pr
    const html = fs.readFileSync(path.join(WIDGET_FIXTURES, 'conformance/auto/08-at-rules.html'), 'utf8');
    const styles = [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)].map((m) => m[1]);
    const css = styles[styles.length - 1];
    const {out} = sheet(css);
    expect(out).toContain('@container tw (min-width:200px){#mw1');
    expect(out).toContain('@container tw (max-width:100px){#mw2');
    expect(out).toContain('@container tw (min-width:200px) and (max-width:2000px){#mw3');
    expect(out).not.toMatch(/#hh|#pr|@media/);
  });
});

// ───────────── Web A 1.4, differential: every query upstream v0.6.3 converted still converts ─────────────

describe('@media conversion against upstream v0.6.3\'s, over generated queries', () => {
  // The expected answers come from CSS's own grammar (Media Queries 4 and CSS Values 4), written out below beside each
  // generated query: a feature is a test on the box (w × h), a condition is `and` / `or` / `not` of them. Neither the
  // reference nor the vendored converter is asked what a query means.
  type Test = (w: number, h: number) => boolean;
  interface Gen {
    text: string,
    test: Test,
    /** Boxes where this one is about to change its answer. */
    edges: [number, number][],
    /** The reference (upstream v0.6.3) does not convert it: a form it never knew, the vendored converter goes further. */
    extension: boolean
  }

  // CSS <number> tokens: integers, decimals, a leading dot, exponents with sign and case, a sign.
  const NUMBERS: [string, number][] = [
    ['0', 0], ['1', 1], ['16', 16], ['300', 300], ['480', 480], ['300.5', 300.5], ['0.5', 0.5], ['12.25', 12.25], ['.5', 0.5],
    ['.25', 0.25], ['3e2', 300], ['3E2', 300], ['3e+2', 300], ['30e1', 300], ['3e-1', 0.3], ['.3e3', 300], ['1.5e2', 150],
    ['1e0', 1], ['+300', 300], ['+3e2', 300], ['+.5', 0.5], ['4.8e1', 48], ['2.5E+1', 25], ['5e-1', 0.5]
  ];
  // CSS pixels per unit as CSS defines them (1in = 2.54cm = 96px = 72pt = 6pc, 1Q = 1/40cm); em and rem are the host's `medium` (16px unless set)
  const UNITS: [string, number, boolean][] = [
    ['px', 1, true], ['PX', 1, true], ['Px', 1, true], ['em', 16, true], ['EM', 16, true], ['rem', 16, true], ['Rem', 16, true],
    ['in', 96, true], ['cm', 96 / 2.54, false], ['mm', 96 / 25.4, false], ['Q', 96 / 101.6, false], ['pt', 96 / 72, false], ['pc', 16, true]
  ];
  interface Length {text: string, px: number, exact: boolean}
  const LENGTHS: Length[] = [
    {text: '0', px: 0, exact: true}, {text: '+0', px: 0, exact: true}, {text: '-0', px: 0, exact: true},
    ...NUMBERS.flatMap(([text, n]) => UNITS.map(([unit, factor, exact]): Length => ({text: text + unit, px: n * factor, exact})))
  ];
  interface Ratio {text: string, value: number}
  const RATIOS: Ratio[] = [
    ...NUMBERS.map(([text, value]): Ratio => ({text, value})),
    {text: '16/9', value: 16 / 9}, {text: '16 / 9', value: 16 / 9}, {text: '4/ 3', value: 4 / 3}, {text: '3 /2', value: 1.5},
    {text: '1.5e0/1', value: 1.5}, {text: '.5/.25', value: 2}, {text: '1/3e0', value: 1 / 3}, {text: '0/1', value: 0}, {text: '+2/1', value: 2}
  ];

  const WIDTHS = [0, 1, 15, 16, 17, 100, 113, 114, 299.5, 300, 300.5, 301, 479, 480, 481, 1000];
  const HEIGHTS = [1, 50, 100, 200, 300, 600];
  const near = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b));
  const cmp = (a: number, op: string, b: number) =>
    op === '<' ? a < b : op === '<=' ? a <= b : op === '>' ? a > b : op === '>=' ? a >= b : near(a, b);
  const flip = (op: string) => op.replace('<', '>').replace('>', '<').replace(/^(.)/, op[0] === '<' ? '>' : op[0] === '>' ? '<' : '=') .slice(0, op.length);
  const widthEdges = (px: number, exact: boolean): [number, number][] =>
    [px - 0.5, px + 0.5, ...(exact ? [px] : [])].map((w) => [Math.max(0, w), 100]);
  const ratioEdges = (r: number): [number, number][] => [100, 1000].flatMap((h): [number, number][] => [[r * h, h], [r * h - 1, h], [r * h + 1, h]]);
  const ratioOf = (w: number, h: number) => w / h;

  /** Every width feature of one length (and a second for the two-sided range): plain, min-, max-, and the range syntax. */
  const widthFeatures = (L: Length, L2: Length): Gen[] => {
    const edges = widthEdges(L.px, L.exact);
    const one = (text: string, test: Test, extension = false): Gen => ({text, test, edges, extension});
    const out: Gen[] = [
      one(`(width: ${L.text})`, (w) => near(w, L.px)),
      one(`(min-width: ${L.text})`, (w) => w >= L.px),
      one(`(max-width: ${L.text})`, (w) => w <= L.px)
    ];
    for(const op of ['<', '<=', '>', '>=', '=']) {
      // `width op L` and `L op width`; the reference only knows `width < L` and `width > L` and the ones that follow
      out.push(one(`(width ${op} ${L.text})`, (w) => cmp(w, op, L.px), op === '='));
      // the reference's pattern wants the `<` or `>` after the name: `(300px <= width)` it never converted
      out.push(one(`(${L.text} ${op} width)`, (w) => cmp(L.px, op, w), true));
    }
    // `L1 < width < L2` ascending and `L2 > width > L1` descending (both operators point the same way)
    for(const [a, b] of [['<', '<'], ['<', '<='], ['<=', '<'], ['<=', '<=']]) {
      out.push({text: `(${L.text} ${a} width ${b} ${L2.text})`, test: (w) => cmp(L.px, a, w) && cmp(w, b, L2.px), edges: [...edges, ...widthEdges(L2.px, L2.exact)], extension: false});
      const [c, d] = [a.replace('<', '>'), b.replace('<', '>')];
      out.push({text: `(${L2.text} ${c} width ${d} ${L.text})`, test: (w) => cmp(L2.px, c, w) && cmp(w, d, L.px), edges: [...edges, ...widthEdges(L2.px, L2.exact)], extension: false});
    }
    return out;
  };
  const aspectFeatures = (R: Ratio, R2: Ratio): Gen[] => {
    const edges = ratioEdges(R.value);
    const one = (text: string, test: Test, extension = false): Gen => ({text, test, edges, extension});
    const out: Gen[] = [
      one(`(aspect-ratio: ${R.text})`, (w, h) => near(ratioOf(w, h), R.value)),
      one(`(min-aspect-ratio: ${R.text})`, (w, h) => ratioOf(w, h) >= R.value),
      one(`(max-aspect-ratio: ${R.text})`, (w, h) => ratioOf(w, h) <= R.value)
    ];
    // the range syntax with aspect-ratio: the reference's pattern only knew it for width and height
    for(const op of ['<', '<=', '>', '>=', '=']) {
      out.push(one(`(aspect-ratio ${op} ${R.text})`, (w, h) => cmp(ratioOf(w, h), op, R.value), true));
      out.push(one(`(${R.text} ${op} aspect-ratio)`, (w, h) => cmp(R.value, op, ratioOf(w, h)), true));
    }
    out.push({text: `(${R.text} <= aspect-ratio < ${R2.text})`, test: (w, h) => R.value <= ratioOf(w, h) && ratioOf(w, h) < R2.value, edges: [...edges, ...ratioEdges(R2.value)], extension: true});
    return out;
  };
  const noEdges: [number, number][] = [];
  const BOOLEANS: Gen[] = [
    // a Boolean feature is true when its value is not zero: the width, the ratio (width over height) ...
    {text: '(width)', test: (w) => w !== 0, edges: [[0, 100], [1, 100]], extension: true},
    {text: '(aspect-ratio)', test: (w) => w !== 0, edges: [[0, 100], [1, 100]], extension: true},
    // ... and the orientation, which is always portrait or landscape
    {text: '(orientation)', test: () => true, edges: noEdges, extension: true}
  ];
  const ORIENTATION: Gen[] = ['portrait', 'landscape', 'PORTRAIT', 'Landscape'].map((o) => ({
    text: `(orientation: ${o})`, test: (w, h) => (o.toLowerCase() === 'portrait') === (h >= w), edges: [[100, 100], [101, 100], [99, 100]], extension: false
  }));

  // Preferences (Media Queries 5): the answer is the client's, per environment. A Boolean preference feature is true
  // unless its value is `none` / `no-preference`: `(prefers-color-scheme)` is true for light and dark alike,
  // `(prefers-reduced-motion)` is true exactly when reduced motion is on. `reduce` is that same condition, `no-preference` its negation.
  const ENVS = [
    {scheme: 'light', reduce: false}, {scheme: 'light', reduce: true}, {scheme: 'dark', reduce: false}, {scheme: 'dark', reduce: true}
  ] as const;
  let ENV: {scheme: 'light' | 'dark', reduce: boolean} = ENVS[0];
  const pref = (text: string, test: () => boolean, extension = false): Gen => ({text, test, edges: noEdges, extension});
  const PREFERENCES: Gen[] = [
    // the Boolean colour scheme is a form upstream never rewrote
    pref('(prefers-color-scheme)', () => true, true),
    ...['light', 'dark', 'LIGHT', 'Dark'].map((v) => pref(`(prefers-color-scheme: ${v})`, () => v.toLowerCase() === ENV.scheme)),
    pref('(prefers-reduced-motion)', () => ENV.reduce),
    ...['reduce', 'REDUCE'].map((v) => pref(`(prefers-reduced-motion: ${v})`, () => ENV.reduce)),
    ...['no-preference', 'No-Preference'].map((v) => pref(`(prefers-reduced-motion: ${v})`, () => !ENV.reduce))
  ];

  /** The same feature in other spellings: spaces inside, none around the operators, upper case, newlines. */
  const dress = (f: Gen, variant: number): Gen => {
    const text = [
      f.text,
      f.text.replace(/^\(/, '( ').replace(/\)$/, ' )').replace(/:/, ' : '),
      f.text.replace(/\s*([<>=:])\s*/g, '$1').replace(/\s*\/\s*/g, '/'),
      f.text.toUpperCase(),
      f.text.replace(/ /g, '\n\t ').replace(/^\(/, '(\n').replace(/\)$/, '\n)')
    ][variant % 5];
    return {...f, text};
  };

  // a preference answered "never" is written as `(min-width: 99999px)`: no widget is that wide, so the boxes stay below it
  const grid = (g: Gen): [number, number][] => [...WIDTHS.flatMap((w) => HEIGHTS.map((h): [number, number] => [w, h])), ...g.edges].filter(([w]) => w < 99999);

  const queries: Gen[] = [];
  const add = (q: Gen) => queries.push(q);

  // every feature, bare and after a media type, in a spelling of its own
  const features: Gen[] = [];
  LENGTHS.forEach((L, i) => features.push(...widthFeatures(L, LENGTHS[(i * 7 + 3) % LENGTHS.length].px >= L.px ? LENGTHS[(i * 7 + 3) % LENGTHS.length] : LENGTHS[LENGTHS.length - 1 - i % 5])));
  RATIOS.forEach((R, i) => features.push(...aspectFeatures(R, RATIOS[(i * 5 + 2) % RATIOS.length])));
  features.push(...BOOLEANS, ...ORIENTATION);
  features.forEach((f, i) => add(dress(f, i)));
  PREFERENCES.forEach((f) => [0, 1, 2, 3, 4].forEach((v) => add(dress(f, v))));

  // compound queries from a fixed seed: lists, media types, and / or / not, nesting
  const rand = createSeededRandom(20261113);
  const pick = <T>(list: T[]) => list[rand(list.length)];
  const word = (w: string) => pick([w, w.toUpperCase(), w[0].toUpperCase() + w.slice(1)]);
  const space = () => pick([' ', '  ', '\n', '\t', ' \n ']);
  const feature = () => dress(rand(4) === 0 ? pick(PREFERENCES) : pick(features), rand(5));
  const join = (op: 'and' | 'or', cs: Gen[]): Gen => ({
    text: cs.map((c) => c.text).join(`${space()}${word(op)}${space()}`),
    test: op === 'and' ? (w, h) => cs.every((c) => c.test(w, h)) : (w, h) => cs.some((c) => c.test(w, h)),
    edges: cs.flatMap((c) => c.edges),
    extension: cs.some((c) => c.extension) || op === 'or'
  });
  const parens = (c: Gen): Gen => ({...c, text: `(${pick(['', ' '])}${c.text}${pick(['', ' '])})`, extension: true});
  const notOf = (c: Gen): Gen => ({...c, text: `${word('not')}${space()}${c.text}`, test: (w, h) => !c.test(w, h), extension: true});
  const flat = (n: number) => join('and', Array.from({length: n}, feature));

  /** A condition as `<media-condition>` allows: features joined by one operator, `not`, nested in parentheses. */
  const condition = (depth: number): Gen => {
    switch(rand(depth ? 6 : 4)) {
      case 0: return feature();
      case 1: return flat(2 + rand(2));
      case 2: return join('or', [feature(), feature(), ...(rand(2) ? [feature()] : [])]);
      case 3: return notOf(feature());
      case 4: return join(pick(['and', 'or'] as const), [parens(condition(depth - 1)), parens(condition(depth - 1))]);
      default: return notOf(parens(condition(depth - 1)));
    }
  };
  /** One entry of a media query list: a condition alone, or a media type with `and` and a condition without a top-level `or`. */
  const entry = (): Gen => {
    const type = pick(['screen', 'all']);
    switch(rand(6)) {
      case 0: return condition(2);
      case 1: return {text: `${word('only')} ${word(type)}`, test: () => true, edges: noEdges, extension: false};
      case 2: return {text: word(type), test: () => true, edges: noEdges, extension: false};
      case 3: {
        const c = flat(1 + rand(3));
        return {...c, text: `${rand(2) ? word('only') + ' ' : ''}${word(type)}${space()}${word('and')}${space()}${c.text}`};
      }
      case 4: {
        // `screen and (a or b)` takes the `or` in parentheses, and `not` before a condition
        const c = rand(2) ? parens(join('or', [feature(), feature()])) : notOf(feature());
        return {...c, text: `${word(type)}${space()}${word('and')}${space()}${c.text}`, extension: true};
      }
      default: {
        // `not screen and (a)` negates the whole query; `not all` matches nothing
        const c = flat(1 + rand(2));
        return {text: `${word('not')} ${word(type)}${space()}${word('and')}${space()}${c.text}`, test: (w, h) => !c.test(w, h), edges: c.edges, extension: true};
      }
    }
  };
  for(let i = 0; i < 1500; i++) {
    const entries = Array.from({length: 1 + (rand(4) === 0 ? 1 + rand(2) : 0)}, entry);
    add({
      text: entries.map((e) => e.text).join(pick([',', ', ', ' , ', ',\n'])),
      test: (w, h) => entries.some((e) => e.test(w, h)),
      edges: entries.flatMap((e) => e.edges),
      extension: entries.some((e) => e.extension)
    });
  }
  add({text: 'not all', test: () => false, edges: noEdges, extension: true});
  add({text: 'not screen', test: () => false, edges: noEdges, extension: true});

  it('has the queries it should', () => {
    expect(queries.length).toBeGreaterThan(5000);
    expect(queries.filter((q) => !q.extension).length).toBeGreaterThan(2000);
    expect(queries.filter((q) => q.extension).length).toBeGreaterThan(1500);
  });

  const hasPreference = (text: string) => /prefers-/i.test(text);
  /** The gate (`mediaInProfile`) is upstream's: a query it refuses (range syntax with units) becomes "never" before any conversion. */
  const gated = (q: Gen) => hasPreference(q.text) && !mediaInProfile(q.text);
  const cssEnv = () => ({colorScheme: ENV.scheme, scope: 'shadow' as const, reducedMotion: ENV.reduce});
  /** What the sanitizer and the validator do to a query before the size conversion. */
  const converted = (text: string) => mediaToContainer(hasPreference(text) ? rewriteMediaQuery(text, cssEnv()) : text);

  it('has preference queries in every form', () => {
    const withPrefs = queries.filter((q) => hasPreference(q.text) && !gated(q));
    expect(withPrefs.length).toBeGreaterThan(150);
    for(const q of PREFERENCES) expect(queries.some((x) => x.text.toLowerCase().includes(q.text.toLowerCase().slice(0, -1))), q.text).toBe(true);
  });

  for(const e of ENVS) describe(`with ${e.scheme} and reduced motion ${e.reduce ? 'on' : 'off'}`, {timeout: 60000}, () => {
    beforeEach(() => { ENV = e; });

    it('converts every query the reference converted, and answers as CSS does', () => {
      const wrong: string[] = [];
      for(const q of queries) {
        if(gated(q)) continue;
        const where = JSON.stringify(q.text);
        const container = converted(q.text);
        if(!container) {
          wrong.push(`null: ${where}`);
          continue;
        }
        for(const [w, h] of grid(q)) {
          if(containerMatches(container, w, h) !== q.test(w, h)) {
            wrong.push(`${where} -> ${container} at ${w}x${h}`);
            break;
          }
        }
      }
      expect(wrong.slice(0, 20)).toEqual([]);
    });

    it('keeps every rule the reference kept (preferences answered first, as upstream did)', () => {
      const wrong: string[] = [];
      for(const q of queries) {
        if(gated(q)) continue;
        const text = hasPreference(q.text) ? referenceRewritePreferences(q.text, ENV.scheme, ENV.reduce) : q.text;
        if(referenceMediaToContainer(text) !== null && converted(q.text) === null) wrong.push(JSON.stringify(q.text));
        if(!q.extension && referenceMediaToContainer(text) === null) wrong.push(`the reference drops it: ${JSON.stringify(q.text)}`);
      }
      expect(wrong.slice(0, 20)).toEqual([]);
    });

    it('matchMedia answers the same as the rule: the validator answers the preferences, the renderer the box', () => {
      const container = document.createElement('div');
      document.body.append(container);
      const renderer = new ShadowDomRenderer(container, e.scheme);
      Object.defineProperty(renderer.element, 'clientWidth', {configurable: true, get: () => 320});
      Object.defineProperty(renderer.element, 'clientHeight', {configurable: true, get: () => 200});
      const env = (renderer as unknown as {env(head: HTMLElement, body: HTMLElement): {matchMedia(q: string): boolean}})
      .env(document.createElement('head'), document.createElement('body'));
      const validator = new Validator(() => {}, cssEnv());
      const wrong: string[] = [];
      for(const q of queries) {
        if(!mediaInProfile(q.text)) continue; // the gate answers "never" for these, in a rule and in matchMedia alike
        const asked = env.matchMedia(validator.rewriteMediaQuery(q.text));
        if(asked !== q.test(320, 200)) wrong.push(`${JSON.stringify(q.text)}: matchMedia ${asked}`);
      }
      renderer.destroy();
      container.remove();
      expect(wrong.slice(0, 20)).toEqual([]);
    });

    it('keeps the rule: the @media survives sanitizeStylesheet as the same container query', () => {
      const wrong: string[] = [];
      for(const q of queries) {
        const where = JSON.stringify(q.text);
        // the profile gate is upstream's: range syntax with units or exponents (`(400px <= width)`) is outside profile 1
        const rangeWithUnits = (q.text.toLowerCase().match(/\([^()]*[<>=][^()]*\)/g) ?? []).some((g) => /[a-z]/.test(g.replace(/aspect-ratio|width|orientation/g, '')));
        if(rangeWithUnits) {
          if(mediaInProfile(q.text)) wrong.push(`passed the profile gate: ${where}`);
          continue;
        }
        if(!mediaInProfile(q.text)) {
          wrong.push(`outside the profile gate: ${where}`);
          continue;
        }
        const out = sanitizeStylesheet(`@media ${q.text}{a{color:red}}`, () => {}, cssEnv());
        const m = /^@container (tw [^{]*)\{a\{color:red\}\}$/.exec(out);
        if(!m) {
          wrong.push(`${where} -> ${out}`);
          continue;
        }
        for(const [w, h] of grid(q)) {
          if(containerMatches(m[1], w, h) !== q.test(w, h)) {
            wrong.push(`${where} -> ${m[1]} at ${w}x${h}`);
            break;
          }
        }
      }
      expect(wrong.slice(0, 20)).toEqual([]);
    });
  });

  it('em and rem survive as authored in the container query (the browser resolves them against the real medium size)', () => {
    const wrong: string[] = [];
    let seen = 0;
    for(const q of queries) {
      if(gated(q)) continue;
      const container = converted(q.text)!;
      for(const token of q.text.toLowerCase().match(/[+-]?[\d.][\d.e+-]*r?em\b/g) ?? []) {
        seen++;
        if(!container.includes(token)) wrong.push(`${JSON.stringify(q.text)} -> ${container} lost ${token}`);
      }
    }
    expect(seen).toBeGreaterThan(1000);
    expect(wrong.slice(0, 20)).toEqual([]);
  });

  it('agrees with the reference on which queries are the reference\'s: it converts all of them, and the others are extensions', () => {
    const missed = queries.filter((q) => !q.extension && !hasPreference(q.text) && referenceMediaToContainer(q.text) === null).map((q) => q.text);
    expect(missed.slice(0, 20)).toEqual([]);
  });

  it('what the reference passed on that is no size query (another unit, a calc, a bare number) is dropped, as before 1.4', () => {
    for(const q of ['(min-width: 50vw)', '(min-width: 10ch)', '(min-width: 300)', '(min-width: calc(1px + 2px))', '(aspect-ratio: 16:9)']) {
      expect(mediaToContainer(q), q).toBeNull();
    }
    // a negative length is no valid feature value: the browser ignores such a query (it matches nothing), so does this
    for(const q of ['(min-width: -5px)', '(max-width: -1em)', '(width: -3e2px)']) {
      const converted = mediaToContainer(q);
      expect(converted === null || WIDTHS.every((w) => !containerMatches(converted, w, 100)), q).toBe(true);
    }
  });

  it('`screen and (a) or (b)` is no query, `screen and ((a) or (b))` is', () => {
    expect(mediaToContainer('screen and (min-width: 1px) or (max-width: 2px)')).toBeNull();
    expect(mediaToContainer('screen and ((min-width: 1px) or (max-width: 2px))')).toBe('tw (min-width:1px) or (max-width:2px)');
  });
});

// ───────────── Web A 1.5: cursor keywords only ─────────────

describe('cursor takes keywords only', () => {
  const IMAGE = 'url(data:image/png;base64,iVBORw0KGgo=) 4 4, auto';

  it('in a stylesheet and a style attribute', () => {
    const {diag, diags} = collect();
    expect(sanitizeStylesheet(`a{cursor:${IMAGE}}b{cursor:pointer}`, diag)).toBe('a{}b{cursor:pointer}');
    expect(diags).toContainEqual(['css-dropped', 'cursor: cursor image']);
    expect(sanitizeStyleAttribute(`cursor:image-set("data:image/png;base64,iVBORw0KGgo=" 1x), auto;color:red`, () => {})).toBe('color:red');
    expect(sanitizeStylesheet('a{cursor:var(--c)}', () => {})).toBe('a{}');
  });

  it('in a style op and an animation\'s keyframes (both sanitizeStyleProperty), on the fast path too', () => {
    expect(sanitizeStyleProperty('cursor', IMAGE, () => {})).toBeNull();
    expect(sanitizeStyleProperty('cursor', 'linear-gradient(red, blue)', () => {})).toBeNull();
    expect(fastStyleValue('cursor', 'linear-gradient(red, blue)')).toBeUndefined();
    expect(sanitizeStylePropertyFull('cursor', 'linear-gradient(red, blue)', () => {})).toBeNull();
    expect(sanitizeStyleProperty('cursor', 'pointer', () => {})).toEqual({name: 'cursor', value: 'pointer'});
    expect(fastStyleValue('cursor', 'grab')).toBe('grab');
  });

  it('in the generic value sanitizer when the value is a cursor\'s', () => {
    expect(sanitizeCssValue(IMAGE, () => {}, 'g[cursor]', undefined, 'cursor')).toBeNull();
    expect(sanitizeCssValue('pointer', () => {}, 'g[cursor]', undefined, 'cursor')).toBe('pointer');
    expect(sanitizeCssValue('url(#g)', () => {}, 'rect[fill]', undefined, 'fill')).toBe('url(#g)');
  });

  it('in SVG\'s cursor presentation attribute', () => {
    const validator = new Validator(() => {});
    const out = validator.processOps([
      {op: 'el', id: 2, tag: 'svg', ns: 'svg', attrs: {cursor: IMAGE}},
      {op: 'el', id: 3, tag: 'rect', ns: 'svg', attrs: {cursor: 'pointer', fill: 'url(#g)'}}
    ]) as {op: string, id: number, attrs: [string, string][]}[];
    const attrs = (id: number) => Object.fromEntries(out.find((op) => op.id === id)!.attrs);
    expect(attrs(2).cursor).toBeUndefined();
    expect(attrs(3)).toMatchObject({cursor: 'pointer', fill: 'url(#g)'});
    // and through `attr` ops
    const set = validator.processOps([{op: 'attr', id: 3, name: 'cursor', value: IMAGE}]);
    expect(JSON.stringify(set)).not.toContain('url(');
  });
});

// ───────────── feature detection answers false for exactly what the change's rules drop ─────────────

describe('CSS.supports and @supports agree with the sanitizer on the change\'s declaration rules', () => {
  const nested = (n: number) => 'calc('.repeat(n) + '1px' + ')'.repeat(n);
  // [property, value, kept]: what the rules say (cursor keywords only, UPSTREAM.md 17; syntax depth cap 32, item 18)
  const TABLE: [string, string, boolean][] = [
    ['cursor', 'pointer', true],
    ['cursor', 'not-allowed', true],
    ['cursor', 'url(data:image/png;base64,iVBORw0KGgo=) 4 4, auto', false],
    ['cursor', 'var(--cursor, pointer)', false],
    ['cursor', 'image-set("data:image/png;base64,iVBORw0KGgo=" 1x), auto', false],
    ['cursor', 'linear-gradient(red, blue)', false],
    ['width', nested(5), true],
    ['width', nested(20), true],
    ['width', nested(40), false],
    ['color', 'var(--a, var(--b, red))', true]
  ];

  for(const [prop, value, kept] of TABLE) {
    it(`${prop}: ${value.slice(0, 40)} is ${kept ? 'kept' : 'dropped'} by all three`, () => {
      // dropped = no declaration left (the whole sheet goes when it nests too deeply)
      expect(sanitizeStylesheet(`a{${prop}:${value}}`, () => {}).includes(`${prop}:`)).toBe(kept);
      expect(supportsDeclaration(prop, value)).toBe(kept);
      expect(cssSupports(prop, value)).toBe(kept);
      expect(cssSupports(`(${prop}: ${value})`)).toBe(kept);
      const resolved = sanitizeStylesheet(`@supports (${prop}: ${value}){b{color:red}}`, () => {});
      expect(resolved).toBe(kept ? 'b{color:red}' : '');
    });
  }

  it('a fallback behind @supports not() survives exactly when the declaration is dropped', () => {
    const css = '@supports not (cursor: url(data:image/png;base64,iVBORw0KGgo=), auto){a{cursor:pointer}}';
    expect(sanitizeStylesheet(css, () => {})).toBe('a{cursor:pointer}');
    expect(sanitizeStylesheet('@supports not (cursor: pointer){a{cursor:grab}}', () => {})).toBe('');
  });
});

// ───────────── Web A 2.5, 3.3 ─────────────

describe('the shadow host and css-tree', () => {
  it('the host has no tap highlight and stays left to right', () => {
    const renderer = new ShadowDomRenderer(document.createElement('div'), 'light');
    const base = renderer.shadow.querySelector('style')!.textContent!;
    expect(base).toMatch(/:host\{[^}]*-webkit-tap-highlight-color:transparent/);
    expect(base).toMatch(/:host\{[^}]*direction:ltr/);
    renderer.destroy();
  });

  it('nothing in the vendored tree imports css-tree\'s main entry (its lexer)', () => {
    const files = walkSources(VENDOR).filter((file) => file.endsWith('.ts') && !file.endsWith('.d.ts'));
    const importers = files.filter((f) => /from\s+['"]css-tree['"]/.test(fs.readFileSync(f, 'utf8')));
    expect(importers.map((f) => path.relative(VENDOR, f))).toEqual(['host/css-tree.ts']);
    expect(fs.readFileSync(path.join(VENDOR, 'host/css-tree.ts'), 'utf8')).toMatch(/^export type \* from 'css-tree';$/m);
  });
});
