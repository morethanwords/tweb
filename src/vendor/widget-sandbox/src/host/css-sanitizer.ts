// CSS sanitizer (security-critical, invariants 3 and 4).
//
// All CSS that reaches the renderer — <style> text, style="" attributes,
// individual style property values and SVG presentation attributes — is parsed
// with css-tree and RE-GENERATED from the AST. Nothing is passed through
// verbatim: any region the parser could not understand (a `Raw` node) is
// dropped, so the renderer never sees text the sanitizer did not understand.
//
// Rules:
//   - at-rules: allowlist only. @import / @namespace / @font-face / unknown
//     at-rules are dropped. No @font-face means widgets render with system
//     fonts only: `font-family` can only name fonts installed on the device.
//   - url(): allowed only for data: images and "#fragment". A declaration with
//     any other URL is dropped entirely.
//   - image-set(), image(), src(), cross-fade(): bare strings are URLs there, so
//     they get the same check; var()/env()/attr() inside them is rejected
//     because the substituted value cannot be checked statically.
//   - env(): the engine's own values never reach the renderer. A safe-area inset
//     becomes the root variable the renderer sets (`env(safe-area-inset-bottom,
//     8px)` → `var(--tg-content-safe-area-inset-bottom, 8px)`, docs/sdk-v1.md
//     §2.17); another name resolves to its fallback, or drops the declaration.
//   - the widget profile (packages/core/profile.json, docs/profile-v1.md): only
//     its properties, functions, units, pseudo-classes, at-rules and media
//     features pass; `@supports` is decided here from the profile; nested rules
//     are dropped; font families are reduced to the generic ones; sticky and
//     scrolling overflow are rewritten. A removal the profile causes is reported
//     as the `profile` diagnostic, one a security rule causes as `css-dropped`
//     or `url-blocked`.

// tweb (Web A 3.3): css-tree without its lexer (css-tree.ts)
import * as csstree from './css-tree';
import { checkUrl, imagesOf, noteImages, noteImagesFor, type ImageNotes, type UrlKind } from './url-policy';
import { PROFILE_TABLES } from '../shared/profile-tables';
import { SAFE_AREA_ENV_VARIABLES } from '../shared/sdk-policy';
import {
  cssFunctionInProfile, cssPropertyInProfile, cssPseudoClassInProfile, cssPseudoElementInProfile, cssUnitInProfile,
  fontShorthandFamilyStart, isGenericFont, supportsCondition, cursorValueIsKeywords, CSS_MAX_NESTING, cssTooDeep,
} from '../shared/css-supports';

export type Diag = (kind: string, detail: string) => void;

/**
 * The host decides the colour scheme (the chat theme), not the renderer's OS
 * setting: `prefers-color-scheme` media queries, `color-scheme: light dark`
 * and `light-dark()` are evaluated here against it.
 */
export interface CssEnv {
  colorScheme: 'light' | 'dark';
  nativeScrolling?: boolean;
  /**
   * 'shadow': the renderer is a shadow root in the host page (ShadowDomRenderer
   * prototype), not a document of its own. Selectors that would reach the host
   * (`:host`, `:host-context`, `::slotted`, `::part`, `:scope`) are dropped,
   * `:root` becomes the renderer's `[data-tw-root]`, width/height media queries
   * become `@container tw` queries on the bubble and viewport units become
   * container units. Default: 'document' (iframe, native WebViews), untouched.
   */
  scope?: 'document' | 'shadow';
  /**
   * Strict policy: `attr()` may only read attributes the validator's text budgets
   * count (`isTextAttr`), so no other attribute can become visible text.
   */
  strict?: boolean;
  /** The client's answer to `prefers-reduced-motion` (the OS setting); default: no preference. */
  reducedMotion?: boolean;
}
export const DEFAULT_ENV: CssEnv = { colorScheme: 'light' };

const VISIBLE_TEXT_ATTRS = new Set(['value', 'placeholder', 'alt', 'label', 'title']);

/**
 * Attributes whose values count against the strict text budgets: the ones a
 * renderer draws as text, plus `data-*` and `aria-*`, which `attr()` may read.
 */
export function isTextAttr(name: string): boolean {
  return VISIBLE_TEXT_ATTRS.has(name) || name.startsWith('data-') || name.startsWith('aria-');
}
export const TEXT_ATTRS = [...VISIBLE_TEXT_ATTRS];
export const TEXT_ATTR_PREFIXES = ['data-', 'aria-'];

/**
 * The contents of the string tokens in sanitized CSS: what `content`, `quotes`,
 * `list-style` or a custom property substituted into them can draw. The input is
 * this sanitizer's output, so escapes are already decoded except `\"` and `\\`.
 * NativeValidator.cssStringText is the same loop over UTF-16 units.
 */
export function cssStringText(css: string): string {
  let out = '';
  for (let i = 0; i < css.length;) {
    const c = css.charCodeAt(i);
    if (c === 0x5c) { i += 2; continue; }
    if (c !== 0x22 && c !== 0x27) { i++; continue; }
    let j = i + 1;
    while (j < css.length && css.charCodeAt(j) !== c) {
      if (css.charCodeAt(j) === 0x5c && j + 1 < css.length) j++;
      out += css[j];
      j++;
    }
    i = j + 1;
  }
  return out;
}
const ALWAYS = '(min-width: 0px)';
const NEVER = '(min-width: 99999px)';

const PROFILE_CSS = PROFILE_TABLES.css;
const ALLOWED_ATRULES = new Set<string>(PROFILE_CSS.atRules);
/** At-rules dropped for security (a URL, a font parser), whatever the profile says. */
const SECURITY_ATRULES = new Set(['import', 'namespace', 'font-face']);
const MEDIA_TYPES = new Set<string>(PROFILE_CSS.mediaTypes);
const MEDIA_FEATURES = new Set<string>(PROFILE_CSS.mediaFeatures);
const VALUE_SETS = PROFILE_CSS.values as Record<string, readonly string[]>;
const REWRITES = PROFILE_CSS.rewrite as Record<string, Record<string, string>>;
const FILTER_FUNCTIONS = new Set<string>(PROFILE_CSS.filterFunctions);
const TRANSFORM_3D = new Set<string>(PROFILE_CSS.transform3d);
const FONT_FALLBACK = PROFILE_CSS.fonts.fallback as Record<string, string>;
const FONT_ALIASES = PROFILE_CSS.fonts.aliases as Record<string, string>;
const PSEUDO_REWRITE = PROFILE_CSS.pseudoRewrite as Record<string, string>;
const GLOBAL_KEYWORDS = new Set(['inherit', 'initial', 'unset', 'revert', 'revert-layer']);
const FONT_SIZE_KEYWORDS = new Set(['xx-small', 'x-small', 'small', 'medium', 'large', 'x-large', 'xx-large', 'xxx-large', 'smaller', 'larger']);
const SUBSTITUTED = (n: csstree.CssNode) => n.type === 'Function' && SUBSTITUTION_NAMES.has(n.name.toLowerCase());
const SUBSTITUTION_NAMES = new Set(['var', 'env', 'attr']);

/** Functions whose string arguments are interpreted as URLs. */
const URL_FUNCTIONS = new Set(['image-set', '-webkit-image-set', 'image', 'src', 'cross-fade', '-webkit-cross-fade']);
const SUBSTITUTION_FUNCTIONS = new Set(['var', 'env', 'attr']);
const FORBIDDEN_PROPERTIES = new Set(['behavior', '-moz-binding']);

/** Secondary check for at-rule preludes css-tree left unparsed (new syntax). */
const SAFE_RAW_PRELUDE = /^[\w\s\-.,:()<>=%/*+!#]*$/;

const PARSE_OPTS = { parseCustomProperty: true, positions: false } as const;

function stripUnicodeControls(s: string): string {
  return s.replace(/\u0000/g, '�');
}

/**
 * Check one declaration value in place. Returns false if the declaration must be dropped.
 * `urlKind` is always 'image' today (the only URL-taking context left in CSS).
 */
function valueIsSafe(value: csstree.CssNode, urlKind: UrlKind, diag: Diag, where: string, env: CssEnv): boolean {
  if (value.type === 'Raw') {
    if (value.value.trim() === '') return true;
    diag('css-dropped', `${where}: unparsable value`);
    return false;
  }
  let ok = true;
  const fnStack: string[] = [];
  const visitor: csstree.WalkOptionsNoVisit = {
    enter(node: csstree.CssNode, item: csstree.ListItem<csstree.CssNode>, list: csstree.List<csstree.CssNode>) {
      if (!ok) return;
      if (node.type === 'Function' && node.name.toLowerCase() === 'light-dark' && list) {
        // light-dark(a, b): pick the branch for the host theme.
        const parts: csstree.CssNode[][] = [[]];
        node.children.forEach((c) => (c.type === 'Operator' && c.value === ',' ? parts.push([]) : parts[parts.length - 1].push(c)));
        const chosen = parts[env.colorScheme === 'dark' ? 1 : 0] ?? parts[0];
        const repl = new csstree.List<csstree.CssNode>();
        for (const c of chosen) repl.appendData(c);
        // The branch takes the function's place behind the walk, which never visits it: it is checked here
        // (a url() in it reached the renderer unchecked).
        csstree.walk({ type: 'Value', children: repl } as csstree.Value, visitor);
        list.replace(item, repl);
        return csstree.walk.skip;
      }
      if (node.type === 'Function' && node.name.toLowerCase() === 'env' && list) {
        if (fnStack.some((f) => URL_FUNCTIONS.has(f))) {
          ok = false;
          diag('css-dropped', `${where}: env() inside a URL-taking function`);
          return;
        }
        const env = resolveEnv(node);
        if (env === null) {
          ok = false;
          diag('profile', `${where}: ${envLabel(node)}`);
          return;
        }
        if (env !== 'var') {
          // Another name: its fallback takes the function's place, checked here as light-dark()'s branch is.
          diag('profile', `${where}: ${envLabel(node)} → its fallback`);
          const repl = new csstree.List<csstree.CssNode>().fromArray(env);
          csstree.walk({ type: 'Value', children: repl } as csstree.Value, visitor);
          list.replace(item, repl);
          return csstree.walk.skip;
        }
        // A safe-area inset is now var(--tg-content-safe-area-inset-…[, fallback]): checked below as a var().
      }
      switch (node.type) {
        case 'Raw':
          ok = false;
          diag('css-dropped', `${where}: unparsable value`);
          break;
        case 'Dimension':
          if (!cssUnitInProfile(node.unit)) {
            ok = false;
            diag('profile', `${where}: unit ${truncate(node.unit)}`);
            break;
          }
          if (env.scope === 'shadow') {
            const unit = CONTAINER_UNITS[node.unit.toLowerCase()];
            if (unit) node.unit = unit;
          }
          break;
        case 'Url': {
          const checked = checkUrl(node.value, urlKind);
          if (checked === null) {
            ok = false;
            diag('url-blocked', `${where}: url(${truncate(node.value)})`);
          } else node.value = checked;
          break;
        }
        case 'Function': {
          const name = node.name.toLowerCase();
          if (name === 'url') {
            // css-tree yields a Function for url() with modifiers; never allow.
            ok = false;
            diag('url-blocked', `${where}: url() with modifiers`);
          } else if (!cssFunctionInProfile(name)) {
            ok = false;
            diag('profile', `${where}: ${truncate(name)}()`);
          } else if (fnStack.some((f) => URL_FUNCTIONS.has(f)) && SUBSTITUTION_FUNCTIONS.has(name)) {
            ok = false;
            diag('css-dropped', `${where}: ${name}() inside a URL-taking function`);
          } else if (name === 'attr' && env.strict) {
            const first = node.children.first;
            const attr = first?.type === 'Identifier' ? first.name.toLowerCase() : '';
            if (!isTextAttr(attr)) {
              ok = false;
              diag('css-dropped', `${where}: attr(${truncate(attr)}) reads an attribute outside the text budget`);
            }
          }
          fnStack.push(name);
          break;
        }
        case 'String':
          if (fnStack.some((f) => URL_FUNCTIONS.has(f))) {
            const checked = checkUrl(node.value, 'image');
            if (checked === null) {
              ok = false;
              diag('url-blocked', `${where}: "${truncate(node.value)}" in ${fnStack[fnStack.length - 1]}()`);
            } else node.value = checked;
          }
          break;
      }
    },
    leave(node: csstree.CssNode) {
      if (node.type === 'Function') fnStack.pop();
    },
  };
  csstree.walk(value, visitor);
  return ok;
}

/**
 * `env()` (docs/sdk-v1.md §2.17). The engine's own values belong to the document (in the shadow renderer, to the chat
 * page) and come from the view's system insets, so none reaches the renderer: `env(safe-area-inset-bottom[, fb])` is
 * renamed in place to `var(--tg-content-safe-area-inset-bottom[, fb])`, the root variable the renderer sets ('var');
 * any other name gives the nodes of its fallback; null drops the declaration (no fallback, or not `env(<name>[, …])`).
 */
function resolveEnv(node: csstree.FunctionNode): 'var' | csstree.CssNode[] | null {
  const args = node.children.toArray();
  const name = args[0]?.type === 'Identifier' ? args[0].name : null;
  if (name === null || (args.length > 1 && !(args[1].type === 'Operator' && args[1].value === ','))) return null;
  const fallback = args.slice(2);
  if (Object.prototype.hasOwnProperty.call(SAFE_AREA_ENV_VARIABLES, name)) {
    node.name = 'var';
    (args[0] as csstree.Identifier).name = SAFE_AREA_ENV_VARIABLES[name];
    return 'var';
  }
  return fallback.length ? fallback : null;
}

function envLabel(node: csstree.FunctionNode): string {
  const first = node.children.first;
  return `env(${truncate(first?.type === 'Identifier' ? first.name : '')})`;
}

function truncate(s: string): string {
  if (s.length <= 80) return s;
  const last = s.charCodeAt(79);
  return s.slice(0, last >= 0xd800 && last <= 0xdbff ? 79 : 80) + '…';
}

function declarationIsSafe(decl: csstree.Declaration, diag: Diag, env: CssEnv): boolean {
  const prop = decl.property.toLowerCase();
  // tweb: the images its value shows are its own (an inline style's property, which a script may set again alone)
  noteImagesFor(prop.startsWith('--') ? decl.property : prop);
  if (FORBIDDEN_PROPERTIES.has(prop)) return false;
  if (!cssPropertyInProfile(prop)) {
    diag('profile', `property ${truncate(prop)}`);
    return false;
  }
  if (prop === 'color-scheme') {
    // `light dark` means "follow the preference": resolve it to the host theme.
    const t = csstree.generate(decl.value).toLowerCase();
    if (/\blight\b/.test(t) && /\bdark\b/.test(t)) decl.value = csstree.parse(env.colorScheme, { context: 'value' }) as csstree.Value;
  }
  // tweb (Web A 1.5): a cursor image is drawn unclipped, outside the widget too, with the hotspot the widget picks
  if (prop === 'cursor' && !cursorIsKeywords(decl.value, diag, prop)) return false;
  // Filter lists lose their out-of-profile functions before the function check would drop the whole list.
  if (FILTER_PROPERTIES.has(prop) && !pruneFilterList(prop, decl, diag)) return false;
  return valueIsSafe(decl.value, 'image', diag, prop, env) && valueInProfile(prop, decl, diag, env);
}

const FILTER_PROPERTIES = new Set(['filter', 'backdrop-filter', '-webkit-backdrop-filter']);

/**
 * tweb (Web A 1.5): `cursor` takes keywords only. An image cursor is drawn unclipped outside the widget with the
 * hotspot the widget picks — an arrow drawn away from the real pointer aims presses meant for the app around it.
 * Any function goes, a substitution too (`var()` could bring a `url()` back).
 */
function cursorIsKeywords(value: csstree.CssNode, diag: Diag, where: string): boolean {
  if (cursorValueIsKeywords(csstree.generate(value))) return true; // tweb: shared with CSS.supports / @supports
  diag('css-dropped', `${where}: cursor image`);
  return false;
}

/** `filter: blur(2px) grayscale(1)` → `filter: blur(2px)`; false when nothing is left. */
function pruneFilterList(prop: string, decl: csstree.Declaration, diag: Diag): boolean {
  if (decl.value.type !== 'Value') return true;
  const items = decl.value.children.toArray();
  const kept = items.filter((n) => {
    if (n.type === 'Url' || (n.type === 'Function' && !FILTER_FUNCTIONS.has(n.name.toLowerCase()) && !SUBSTITUTION_NAMES.has(n.name.toLowerCase()))) {
      diag('profile', `${prop}: ${n.type === 'Url' ? 'url()' : (n as csstree.FunctionNode).name.toLowerCase() + '()'}`);
      return false;
    }
    return true;
  });
  if (kept.length === 0) return false;
  if (kept.length !== items.length) decl.value.children = listOf(kept);
  return true;
}

const ident = (n: csstree.CssNode | undefined) => (n?.type === 'Identifier' ? n.name.toLowerCase() : null);
const listOf = (nodes: csstree.CssNode[]) => new csstree.List<csstree.CssNode>().fromArray(nodes);
const comma = (): csstree.CssNode => ({ type: 'Operator', value: ',' });

/**
 * The profile's rules for one declaration's value (after the security checks):
 * false drops the declaration; rewrites happen in place. A value with var(),
 * env() or attr() is judged only by what is visible here (the substituted text
 * is checked where it is declared, as a custom property).
 */
function valueInProfile(prop: string, decl: csstree.Declaration, diag: Diag, env: CssEnv): boolean {
  if (prop.startsWith('--') || decl.value.type !== 'Value') return true;
  const items = decl.value.children.toArray();
  const substituted = items.some((n) => csstree.find(n, SUBSTITUTED) !== null);
  const only = items.length === 1 ? ident(items[0]) : null;
  if (only && GLOBAL_KEYWORDS.has(only)) return true;
  const drop = (why: string) => { diag('profile', `${prop}: ${truncate(why)}`); return false; };

  const allowed = VALUE_SETS[prop];
  const overflow = prop === 'overflow' || prop === 'overflow-x' || prop === 'overflow-y';
  const rewrite = overflow && env.nativeScrolling ? undefined : REWRITES[overflow ? 'overflow' : prop];
  if (rewrite) {
    for (const n of items) {
      const v = ident(n);
      if (v && Object.prototype.hasOwnProperty.call(rewrite, v)) {
        diag('profile', `${prop}: ${v} → ${rewrite[v]}`);
        (n as csstree.Identifier).name = rewrite[v];
      }
    }
  }
  if (allowed && !substituted) {
    const v = items.length === 1 ? ident(items[0]) : null;
    if (!v || !allowed.includes(v)) return drop(csstree.generate(decl.value));
  }
  switch (prop) {
    case 'background-clip':
      if (items.some((n) => ident(n) === 'text')) return drop('text');
      break;
    case 'transform':
      if (csstree.find(decl.value, (n) => n.type === 'Function' && TRANSFORM_3D.has(n.name.toLowerCase()))) return drop('3D function');
      break;
    case 'rotate':
      if (items.some((n) => ['x', 'y', 'z'].includes(ident(n) ?? '')) || items.filter((n) => n.type === 'Number').length > 1) return drop('3D rotation');
      break;
    case 'translate': case 'scale':
      if (items.filter((n) => n.type !== 'Operator').length > 2) return drop('3D');
      break;
    case 'font-family':
      decl.value.children = listOf(genericFamilies(items, diag));
      break;
    case 'font': {
      const start = fontShorthandFamilyStart(items, fontTokenKind);
      if (start > 0 && start < items.length) decl.value.children = listOf([...items.slice(0, start), ...genericFamilies(items.slice(start), diag)]);
      break;
    }
  }
  return true;
}

function fontTokenKind(n: csstree.CssNode) {
  const size = n.type === 'Dimension' || n.type === 'Percentage' || (n.type === 'Identifier' && FONT_SIZE_KEYWORDS.has(n.name.toLowerCase()))
    || (n.type === 'Function' && ['calc', 'min', 'max', 'clamp'].includes(n.name.toLowerCase()));
  return { size, slash: n.type === 'Operator' && n.value === '/' };
}

/**
 * A font-family list reduced to the profile's generic families (D3b): the
 * vendor names of the system UI font (`-apple-system`, `BlinkMacSystemFont`)
 * become `system-ui`, other named families are removed, `ui-monospace` & co.
 * get their basic generic after them (only WebKit resolves them), an empty
 * list becomes `system-ui`.
 */
function genericFamilies(items: csstree.CssNode[], diag: Diag): csstree.CssNode[] {
  const groups: csstree.CssNode[][] = [[]];
  for (const n of items) {
    if (n.type === 'Operator' && n.value === ',') groups.push([]);
    else groups[groups.length - 1].push(n);
  }
  const kept: csstree.CssNode[][] = [];
  const names = new Set<string>();
  for (const g of groups) {
    if (g.length === 0) continue;
    if (g.some((n) => n.type === 'Function')) { kept.push(g); continue; }
    const name = g.length === 1 ? ident(g[0]) : null;
    const alias = name && Object.prototype.hasOwnProperty.call(FONT_ALIASES, name) ? FONT_ALIASES[name] : null;
    if (alias) {
      diag('profile', `font-family: ${name} → ${alias}`);
      if (!names.has(alias)) kept.push([{ type: 'Identifier', name: alias }]);
      names.add(alias);
      continue;
    }
    if (name && (isGenericFont(name) || GLOBAL_KEYWORDS.has(name))) {
      if (names.has(name)) continue;
      kept.push(g);
      names.add(name);
      continue;
    }
    diag('profile', `font-family: ${truncate(g.map((n) => (n.type === 'String' ? JSON.stringify(n.value) : csstree.generate(n))).join(' '))}`);
  }
  const out: csstree.CssNode[][] = [];
  kept.forEach((g, i) => {
    out.push(g);
    const name = g.length === 1 ? ident(g[0]) : null;
    const fallback = name ? FONT_FALLBACK[name] : undefined;
    // Its fallback goes right after it unless the list already names it later on.
    if (fallback && !kept.slice(i + 1).some((h) => h.length === 1 && ident(h[0]) === fallback) && !out.some((h) => h.length === 1 && ident(h[0]) === fallback)) {
      out.push([{ type: 'Identifier', name: fallback }]);
    }
  });
  if (out.length === 0) out.push([{ type: 'Identifier', name: PROFILE_CSS.fonts.default }]);
  return out.flatMap((g, i) => (i ? [comma(), ...g] : g));
}

/** A font-family list or `font` shorthand outside a stylesheet (SVG `font-family`, canvas `font`, measureText): the same reduction. */
export function sanitizeFontValue(prop: 'font' | 'font-family', value: string, diag: Diag): string | null {
  if (tooDeep(value, diag, prop)) return null; // tweb: the syntax-depth cap
  try {
    const ast = parse(`${prop}:${value}`, 'declaration');
    if (ast.type !== 'Declaration' || !declarationIsSafe(ast, diag, DEFAULT_ENV)) return null;
    return csstree.generate(ast.value);
  } catch {
    return null;
  }
}

/** Shadow scope: viewport units resolve against the bubble (`container-type: inline-size` on the host; the block axis falls back to the small viewport). */
const CONTAINER_UNITS: Record<string, string> = {
  vw: 'cqw', svw: 'cqw', lvw: 'cqw', dvw: 'cqw', vh: 'cqh', svh: 'cqh', lvh: 'cqh', dvh: 'cqh',
  vmin: 'cqmin', svmin: 'cqmin', lvmin: 'cqmin', dvmin: 'cqmin', vmax: 'cqmax', svmax: 'cqmax', lvmax: 'cqmax', dvmax: 'cqmax',
  vi: 'cqi', svi: 'cqi', lvi: 'cqi', dvi: 'cqi', vb: 'cqb', svb: 'cqb', lvb: 'cqb', dvb: 'cqb',
};

// tweb (Web A 1.4): what a size query asks, parsed once and evaluated in one place: the CSS conversion below writes it
// as a container query, and the shadow renderer's matchMedia answers it on the widget's box (`containerMatches`), so
// the two agree. Lengths are px, em, rem (kept as authored in the container query; the evaluator takes the measured sizes) or absolute (in, cm, mm, Q, pt, pc); anything else is no size
// query, and an `@media` that is none is dropped in the shadow scope rather than left for the page's viewport.
type SizeOp = '<' | '<=' | '>' | '>=' | '=';
type SizeDim = 'width' | 'height' | 'aspect-ratio' | 'orientation';
type SizeQuery =
  /** One comparison `dim op v` (orientation: v 1 portrait, 0 landscape); `text` its canonical feature, in parentheses. */
  | { k: 'test'; dim: SizeDim; op: SizeOp; v: number; text: string; rel?: 'em' | 'rem' }
  | { k: 'not'; q: SizeQuery }
  | { k: 'and' | 'or'; qs: SizeQuery[] };

// tweb: a CSS <number>: sign, integer or decimal (a leading dot too), exponent (`3e2`, `.5E-1`)
const NUM = '[+-]?(?:\\d+(?:\\.\\d+)?|\\.\\d+)(?:e[+-]?\\d+)?';
// tweb: px per absolute unit (exact); em is relative to the host's `font-size: medium` (`all: initial`), the browser's default size, and rem to the
// document root's font size; neither is a constant: they stay as authored in the container query and `containerMatches`
// takes the measured sizes
const PX_PER_UNIT: Record<string, number> = {
  px: 1, in: 96, cm: 96 / 2.54, mm: 96 / 25.4, q: 96 / 101.6, pt: 96 / 72, pc: 16
};
/** `font-size: medium` in a browser whose default size was not changed. */
const MEDIUM_PX = 16;
const SIZE_DIMS = new Set(['width', 'height', 'aspect-ratio']);
const FLIP: Record<SizeOp, SizeOp> = { '<': '>', '<=': '>=', '>': '<', '>=': '<=', '=': '=' };

/** A feature's value as a number (px, or a ratio) and its canonical text; null when it is not one this answers. */
function sizeValue(dim: SizeDim, raw: string): { v: number; text: string; rel?: 'em' | 'rem' } | null {
  const t = raw.trim().toLowerCase();
  if (dim === 'aspect-ratio') {
    const m = new RegExp(`^(${NUM})(?:\\s*/\\s*(${NUM}))?$`).exec(t);
    if (!m || +m[1] < 0 || (m[2] !== undefined && !(+m[2] > 0))) return null;
    return { v: +m[1] / (m[2] === undefined ? 1 : +m[2]), text: m[2] === undefined ? m[1] : `${m[1]}/${m[2]}` };
  }
  const m = new RegExp(`^(${NUM})([a-z]*)$`).exec(t);
  // tweb: em and rem stay as authored (v in em), as in upstream: the browser resolves them against the container's font size
  if (m && (m[2] === 'em' || m[2] === 'rem')) return +m[1] < 0 ? null : { v: +m[1], text: t, rel: m[2] };
  const scale = m && (m[2] ? PX_PER_UNIT[m[2]] : +m[1] === 0 ? 1 : undefined);
  if (!m || scale == null) return null;
  const v = +m[1] * scale;
  return v < 0 ? null : { v, text: `${v}px` }; // tweb: a negative length is no valid value: the browser ignores such a query
}

// tweb: upstream's compact form (`(max-width:480px)`); the two constants the preferences are answered with keep their own
const compactText = (text: string) => text === '(min-width:0px)' ? ALWAYS : text === '(min-width:99999px)' ? NEVER : text;
const sizeTest = (dim: SizeDim, op: SizeOp, v: { v: number; text: string; rel?: 'em' | 'rem' }): SizeQuery => ({
  k: 'test', dim, op, v: v.v, rel: v.rel,
  text: compactText(op === '>=' ? `(min-${dim}:${v.text})` : op === '<=' ? `(max-${dim}:${v.text})` : op === '=' ? `(${dim}:${v.text})` : `(${dim} ${op} ${v.text})`),
});

/** The inside of one `( … )` that is a feature: `min-width: 20em`, `orientation: portrait`, `400px <= width < 700px`. */
function sizeFeature(t: string): SizeQuery | null {
  const colon = /^([a-z-]+)\s*:\s*([\s\S]+)$/i.exec(t); // tweb: a value may span lines
  if (colon) {
    const name = colon[1].toLowerCase();
    if (name === 'orientation') {
      const o = colon[2].trim().toLowerCase();
      return o === 'portrait' || o === 'landscape' ? { k: 'test', dim: 'orientation', op: '=', v: o === 'portrait' ? 1 : 0, text: `(orientation:${o})` } : null;
    }
    const prefix = /^(min-|max-)?(.*)$/.exec(name)!;
    if (!SIZE_DIMS.has(prefix[2])) return null;
    const dim = prefix[2] as SizeDim, v = sizeValue(dim, colon[2]);
    return v && sizeTest(dim, prefix[1] === 'min-' ? '>=' : prefix[1] === 'max-' ? '<=' : '=', v);
  }
  // tweb: a Boolean feature is true when its value is not zero; the bubble's orientation is always one of the two
  const bool = t.trim().toLowerCase();
  if (bool === 'width' || bool === 'height') return sizeTest(bool, '>', { v: 0, text: '0px' });
  if (bool === 'aspect-ratio') return sizeTest(bool, '>', { v: 0, text: '0' });
  if (bool === 'orientation') return sizeTest('width', '>=', { v: 0, text: '0px' });
  // Range syntax: `width < 400px`, `400px >= width`, `200px < width <= 700px`.
  const parts = t.split(/(<=|>=|<|>|=)/).map((p) => p.trim());
  const isDim = (p: string) => SIZE_DIMS.has(p.toLowerCase());
  if (parts.length === 3) {
    const [a, op, b] = parts as [string, SizeOp, string];
    if (isDim(a) === isDim(b)) return null;
    const dim = (isDim(a) ? a : b).toLowerCase() as SizeDim, v = sizeValue(dim, isDim(a) ? b : a);
    return v && sizeTest(dim, isDim(a) ? op : FLIP[op], v);
  }
  if (parts.length === 5 && isDim(parts[2]) && !isDim(parts[0]) && !isDim(parts[4])) {
    const [a, op1, name, op2, b] = parts as [string, SizeOp, string, SizeOp, string];
    const less = op1[0] === '<';
    if (op1 === '=' || op2 === '=' || less !== (op2[0] === '<')) return null;
    const dim = name.toLowerCase() as SizeDim, lo = sizeValue(dim, a), hi = sizeValue(dim, b);
    return lo && hi && { k: 'and', qs: [sizeTest(dim, FLIP[op1], lo), sizeTest(dim, op2, hi)] };
  }
  return null;
}

/** A condition of size features with `and`, `or` (never both at one level), `not` and parentheses; null otherwise. */
function parseSizeCondition(s: string, allowOr = true): SizeQuery | null {
  let i = 0;
  const word = () => {
    while (i < s.length && /\s/.test(s[i])) i++;
    return (/^[a-z]+/i.exec(s.slice(i))?.[0] ?? '').toLowerCase();
  };
  const inParens = (): SizeQuery | null => {
    word();
    if (s[i] !== '(') return null;
    let depth = 0, j = i;
    for (; j < s.length; j++) if (s[j] === '(') depth++; else if (s[j] === ')' && --depth === 0) break;
    if (j >= s.length) return null;
    const inner = s.slice(i + 1, j).trim();
    i = j + 1;
    return /^(?:\(|not\b)/i.test(inner) ? parseSizeCondition(inner) : sizeFeature(inner);
  };
  const condition = (): SizeQuery | null => {
    if (word() === 'not') {
      i += 3;
      const q = inParens();
      return q && { k: 'not', q };
    }
    const first = inParens();
    if (!first) return null;
    const qs = [first];
    let op = '';
    for (let w = word(); w === 'and' || w === 'or'; w = word()) {
      if ((op && op !== w) || (w === 'or' && !allowOr)) return null;
      op = w;
      i += w.length;
      const q = inParens();
      if (!q) return null;
      qs.push(q);
    }
    return qs.length === 1 ? first : { k: op as 'and' | 'or', qs };
  };
  const q = condition();
  return q && word() === '' && i === s.length ? q : null;
}

/** The canonical text of a size condition; `nested`: in parentheses unless it is one feature. */
function sizeText(q: SizeQuery, nested = false): string {
  if (q.k === 'test') return q.text;
  const s = q.k === 'not' ? 'not ' + sizeText(q.q, true) : q.qs.map((c) => sizeText(c, true)).join(` ${q.k} `);
  return nested ? `(${s})` : s;
}

function sizeMatches(q: SizeQuery, width: number, height: number, emPx: number, remPx: number): boolean {
  switch (q.k) {
    case 'not': return !sizeMatches(q.q, width, height, emPx, remPx);
    case 'and': return q.qs.every((c) => sizeMatches(c, width, height, emPx, remPx));
    case 'or': return q.qs.some((c) => sizeMatches(c, width, height, emPx, remPx));
  }
  if (q.dim === 'orientation') return (height >= width ? 1 : 0) === q.v;
  const a = q.dim === 'width' ? width : q.dim === 'height' ? height : height > 0 ? width / height : Infinity;
  const v = q.rel ? q.v * (q.rel === 'em' ? emPx : remPx) : q.v; // tweb: em against `font-size: medium`, rem against the root's
  switch (q.op) {
    case '<': return a < v;
    case '<=': return a <= v;
    case '>': return a > v;
    case '>=': return a >= v;
    default: return Math.abs(a - v) <= 1e-9 * Math.max(1, Math.abs(v));
  }
}

/**
 * Shadow scope: a media query list that only asks about the viewport's size
 * (what the iframe's viewport was: the bubble) as a container query on the
 * bubble, e.g. `screen and (max-width: 480px), (orientation: portrait)` →
 * `tw (max-width:480px) or (orientation:portrait)`. Null when it asks
 * anything else (hover, pointer, print, resolution, another unit…).
 * tweb (Web A 1.4): `not`, `only`, `or` and nested conditions too, absolute lengths normalized to px, em and rem as authored.
 */
export function mediaToContainer(text: string): string | null {
  // tweb: parseSizeCondition, sizeText and sizeMatches recurse once a parenthesis (CSS_MAX_NESTING)
  if (cssTooDeep(text)) return null;
  const out: SizeQuery[] = [];
  for (let q of text.split(',')) {
    q = q.trim();
    const type = /^(?:(only|not)\s+)?(?:screen|all)\b\s*/i.exec(q);
    let cond: SizeQuery | null;
    if (type) {
      const rest = q.slice(type[0].length);
      if (rest === '') cond = sizeTest('width', '>=', { v: 0, text: '0px' });
      else if (!/^and\b/i.test(rest)) return null;
      else cond = parseSizeCondition(rest.slice(3), false); // tweb: `screen and (a) or (b)` is no query, `screen and ((a) or (b))` is
      if (cond && type[1]?.toLowerCase() === 'not') cond = { k: 'not', q: cond };
    } else cond = parseSizeCondition(q);
    if (!cond) return null;
    out.push(cond);
  }
  return 'tw ' + sizeText(out.length === 1 ? out[0] : { k: 'or', qs: out });
}

/**
 * tweb (Web A 1.4): does a container query `mediaToContainer` wrote hold for a box of `width` × `height` px? The
 * shadow renderer's matchMedia, on the widget's box: the same answer the `@container tw` rule gets.
 * `emPx`: the size of `font-size: medium`, what the browser resolves an `em` of the query to (the host is `all: initial`);
 * `remPx`: the document root's font size, what it resolves a `rem` to (the renderer measures both).
 */
export function containerMatches(container: string, width: number, height: number, emPx = MEDIUM_PX, remPx = MEDIUM_PX): boolean {
  if (cssTooDeep(container)) return false; // tweb: the syntax-depth cap, as in mediaToContainer
  const q = parseSizeCondition(container.replace(/^\s*tw\s+/i, ''));
  return q !== null && sizeMatches(q, width, height, emPx, remPx);
}

/**
 * The profile's selectors: a selector with a pseudo-class or pseudo-element
 * outside the profile (`:focus`, `:has()`, `::marker`, `:host`, `:scope`, …) or
 * a nesting selector never matches, so it is dropped from its list; `:disabled`
 * and `:enabled` become `[disabled]` and `:not([disabled])` (the `<button>`
 * state, the only form state left). Returns false when nothing is left.
 */
function profileSelectorList(prelude: csstree.SelectorList, diag: Diag): boolean {
  const keep = new csstree.List<csstree.CssNode>();
  prelude.children.forEach((sel) => {
    let bad: string | null = null;
    csstree.walk(sel, {
      enter(node: csstree.CssNode, item: csstree.ListItem<csstree.CssNode>, list: csstree.List<csstree.CssNode>) {
        if (bad) return;
        if (node.type === 'NestingSelector') bad = '&';
        else if (node.type === 'PseudoElementSelector' && !cssPseudoElementInProfile(node.name)) bad = '::' + node.name;
        else if (node.type === 'PseudoClassSelector') {
          const name = node.name.toLowerCase();
          const replacement = Object.prototype.hasOwnProperty.call(PSEUDO_REWRITE, name) ? PSEUDO_REWRITE[name] : null;
          if (replacement && list) {
            const parsed = csstree.parse(replacement, { context: 'selector' }) as csstree.Selector;
            list.replace(item, parsed.children);
          } else if (!cssPseudoClassInProfile(name)) bad = ':' + name;
        }
      },
    });
    if (bad) diag('profile', `selector ${truncate(bad)}`);
    else keep.appendData(sel);
  });
  prelude.children = keep;
  return !keep.isEmpty;
}

/** The renderer's attribute a shadow-scope pseudo-class becomes. */
const SCOPED_PSEUDO: Record<string, string> = {
  root: 'data-tw-root',
  // tweb: the press the renderer marks (core.ts): Firefox applies no `:active` after the mousedown the renderer cancels
  active: 'data-tw-active',
};

/**
 * Shadow scope: `:root` → the renderer's `[data-tw-root]` (the host-reaching selectors are outside the profile on
 * every renderer), `:active` → `[data-tw-active]`.
 */
function scopeSelectorList(prelude: csstree.SelectorList): boolean {
  const keep = new csstree.List<csstree.CssNode>();
  prelude.children.forEach((sel) => {
    csstree.walk(sel, {
      enter(node: csstree.CssNode, item: csstree.ListItem<csstree.CssNode>, list: csstree.List<csstree.CssNode>) {
        if (node.type !== 'PseudoClassSelector' || node.children || !list) return;
        const name = node.name.toLowerCase();
        if (!Object.prototype.hasOwnProperty.call(SCOPED_PSEUDO, name)) return;
        const attr: csstree.AttributeSelector = { type: 'AttributeSelector', name: { type: 'Identifier', name: SCOPED_PSEUDO[name] }, matcher: null, value: null, flags: null };
        list.replace(item, csstree.List.createItem(attr));
      },
    });
    keep.appendData(sel);
  });
  prelude.children = keep;
  return !keep.isEmpty;
}

/**
 * Does a media query list ask only what the profile answers: the media types
 * `all` and `screen`, the bubble's width and orientation, and the two
 * preferences the client answers? (No height: the bubble's height comes from
 * the content; no hover, pointer, print, resolution…)
 */
export function mediaInProfile(text: string): boolean {
  let s = text.toLowerCase();
  const features: string[] = [];
  // Innermost parentheses first: `(hover)`, `(min-width: 1px)`, `(400px <= width < 700px)`, then `(not (…))`.
  for (let guard = 0; /\([^()]*\)/.test(s) && guard < 64; guard++) {
    s = s.replace(/\(([^()]*)\)/g, (_, inner: string) => {
      const t = inner.trim();
      if (t === '' || t === '\u0001' || /^(?:not\s+)?\u0001(?:\s+(?:and|or)\s+\u0001)*$/.test(t)) return ' \u0001 ';
      const colon = t.indexOf(':');
      if (colon >= 0) features.push(t.slice(0, colon).trim());
      else if (/[<>=]/.test(t)) features.push(...(t.match(/[a-z][a-z-]*/g) ?? []));
      else features.push(t);
      return ' \u0001 ';
    });
  }
  if (/[()]/.test(s)) return false;
  for (const f of features) if (!MEDIA_FEATURES.has(f)) return false;
  for (const word of s.match(/[a-z][a-z-]*/g) ?? []) if (!['and', 'or', 'not', 'only'].includes(word) && !MEDIA_TYPES.has(word)) return false;
  return true;
}

/**
 * Evaluate the preferences in a media query list against the client's answers
 * (the chat theme, the OS reduced-motion setting); a query outside the profile
 * never matches.
 */
export function rewriteMediaQuery(text: string, env: CssEnv): string {
  if (!mediaInProfile(text)) return NEVER;
  return text
    // tweb: the Boolean `(prefers-color-scheme)` is true for light and dark alike (Media Queries 5), as `(prefers-reduced-motion)` is true when reduce is on
    .replace(/\(\s*prefers-color-scheme\s*(?::\s*(dark|light)\s*)?\)/gi, (_, v: string | undefined) => (!v || v.toLowerCase() === env.colorScheme ? ALWAYS : NEVER))
    .replace(/\(\s*prefers-reduced-motion\s*(?::\s*(reduce|no-preference)\s*)?\)/gi, (_, v: string | undefined) =>
      ((v ?? 'reduce').toLowerCase() === 'reduce') === !!env.reducedMotion ? ALWAYS : NEVER);
}

/**
 * `@supports` decided from the profile (D23): a block whose condition holds is
 * unwrapped, the others are dropped, before anything reaches the renderer.
 */
function resolveSupports(list: csstree.List<csstree.CssNode>): csstree.List<csstree.CssNode> {
  const out: csstree.CssNode[] = [];
  list.forEach((node) => {
    if (node.type === 'Atrule' && node.name.toLowerCase() === 'supports') {
      if (node.block && node.prelude && supportsCondition(csstree.generate(node.prelude))) out.push(...resolveSupports(node.block.children).toArray());
      return;
    }
    if ((node.type === 'Atrule' || node.type === 'Rule') && node.block) node.block.children = resolveSupports(node.block.children);
    out.push(node);
  });
  return new csstree.List<csstree.CssNode>().fromArray(out);
}

function hasRaw(node: csstree.CssNode | null): boolean {
  return !!node && csstree.find(node, (n) => n.type === 'Raw') !== null;
}

function rawIsSafe(node: csstree.CssNode): boolean {
  let ok = true;
  csstree.walk(node, (n) => {
    if (n.type === 'Raw' && !SAFE_RAW_PRELUDE.test(n.value)) ok = false;
  });
  return ok;
}

function sanitizeTree(ast: csstree.CssNode, diag: Diag, env: CssEnv): void {
  const atruleStack: string[] = [];
  /** Rules entered (outside @keyframes): a rule or at-rule inside one is nested CSS, outside the profile. */
  let ruleDepth = 0;
  if (ast.type === 'StyleSheet') ast.children = resolveSupports(ast.children);
  csstree.walk(ast, {
    enter(node: csstree.CssNode, item: csstree.ListItem<csstree.CssNode>, list: csstree.List<csstree.CssNode>) {
      if ((node.type === 'Atrule' || node.type === 'Rule') && ruleDepth > 0 && list) {
        diag('profile', 'nested rule');
        list.remove(item);
        return csstree.walk.skip;
      }
      if (node.type === 'Atrule') {
        const name = node.name.toLowerCase();
        if (!ALLOWED_ATRULES.has(name)) {
          diag(SECURITY_ATRULES.has(name) ? 'css-dropped' : 'profile', `@${name}`);
          list.remove(item);
          return csstree.walk.skip;
        }
        if (name === 'media' && node.prelude) {
          let text = csstree.generate(node.prelude);
          if (!mediaInProfile(text)) {
            diag('profile', `@media ${truncate(text)}`);
            list.remove(item);
            return csstree.walk.skip;
          }
          if (/prefers-(?:color-scheme|reduced-motion)/i.test(text)) {
            text = rewriteMediaQuery(text, env);
            node.prelude = { type: 'Raw', value: text } as csstree.Raw;
          }
          if (env.scope === 'shadow') {
            const container = mediaToContainer(text);
            // tweb (Web A 1.4): one that is no size query is dropped, never left to the page's viewport
            if (!container) {
              diag('profile', `@media ${truncate(text)}`);
              list.remove(item);
              return csstree.walk.skip;
            }
            node.name = 'container';
            node.prelude = { type: 'Raw', value: container } as csstree.Raw;
          }
        }
        if (node.prelude && hasRaw(node.prelude) && !rawIsSafe(node.prelude)) {
          diag('css-dropped', `@${name}: unparsable prelude`);
          list.remove(item);
          return csstree.walk.skip;
        }
        atruleStack.push(name);
      } else if (node.type === 'Rule') {
        if (hasRaw(node.prelude)) {
          diag('css-dropped', 'rule with unparsable selector');
          list.remove(item);
          return csstree.walk.skip;
        }
        const inKeyframes = /keyframes$/.test(atruleStack[atruleStack.length - 1] ?? '');
        if (!inKeyframes && node.prelude.type === 'SelectorList' && !profileSelectorList(node.prelude, diag)) {
          list.remove(item);
          return csstree.walk.skip;
        }
        if (env.scope === 'shadow' && node.prelude.type === 'SelectorList' && !scopeSelectorList(node.prelude)) {
          diag('css-dropped', 'rule: shadow-host selector');
          list.remove(item);
          return csstree.walk.skip;
        }
        if (!inKeyframes) ruleDepth++;
        atruleStack.push(inKeyframes ? 'keyframe' : 'rule');
      } else if (node.type === 'Declaration') {
        if (!declarationIsSafe(node, diag, env)) list.remove(item);
        return csstree.walk.skip;
      } else if (node.type === 'Raw') {
        // Raw at block level = something that is neither a rule nor a declaration
        // (css-tree leaves `.a { .b { … } }` there: nested CSS, outside the profile).
        if (ruleDepth > 0 && node.value.includes('{')) diag('profile', 'nested rule');
        if (list) list.remove(item);
        return csstree.walk.skip;
      }
    },
    leave(node: csstree.CssNode) {
      if (node.type === 'Atrule') atruleStack.pop();
      else if (node.type === 'Rule' && atruleStack.pop() === 'rule') ruleDepth--;
    },
  });
}

/**
 * tweb: CSS nested past the syntax-depth cap (css-supports.ts, CSS_MAX_NESTING), dropped as out of the profile before
 * css-tree's parser, walker and generator (and the recursion of this file) see it: true when `css` is.
 */
function tooDeep(css: string, diag: Diag, where: string): boolean {
  if (!cssTooDeep(css)) return false;
  diag('profile', `${where}: nested deeper than ${CSS_MAX_NESTING}`);
  return true;
}

function parse(css: string, context: string): csstree.CssNode {
  return csstree.parse(stripUnicodeControls(css), { ...PARSE_OPTS, context } as csstree.ParseOptions);
}

/** Sanitize the text of a <style> element. */
// Sanitized stylesheets by colour scheme, scope and text, with the diagnostics they
// produced (replayed on every use, so a cached result reports exactly what a fresh
// one would). Widgets re-send the same <style> text on re-renders and themes;
// native hosts also warm it while the sandbox boots (`warmStylesheets`).
const SHEET_CACHE_SIZE = 32;
const SHEET_CACHE_MAX_TEXT = 262_144;
const sheetCache = new Map<string, { out: string; diags: [string, string][]; images: ImageNotes }>();

export function clearStylesheetCache(): void {
  sheetCache.clear();
}

export function sanitizeStylesheet(css: string, diag: Diag, env: CssEnv = DEFAULT_ENV): string {
  const key = `${env.colorScheme}\u0001${env.scope ?? ''}\u0001${env.strict ? 1 : 0}${env.reducedMotion ? 1 : 0}${env.nativeScrolling ? 1 : 0}\u0001${css}`;
  let hit = sheetCache.get(key);
  if (!hit) {
    const diags: [string, string][] = [];
    // tweb: and the data: images it shows, replayed like the diagnostics: the validator counts them (`collectImages`)
    const [out, images] = imagesOf(() => sanitizeStylesheetUncached(css, (k, d) => diags.push([k, d]), env));
    hit = { out, diags, images };
    if (css.length < SHEET_CACHE_MAX_TEXT) {
      if (sheetCache.size >= SHEET_CACHE_SIZE) sheetCache.delete(sheetCache.keys().next().value!);
      sheetCache.set(key, hit);
    }
  }
  for (const [k, d] of hit.diags) diag(k, d);
  noteImages(hit.images);
  return hit.out;
}

function sanitizeStylesheetUncached(css: string, diag: Diag, env: CssEnv): string {
  if (tooDeep(css, diag, 'stylesheet')) return ''; // tweb: the syntax-depth cap
  try {
    const ast = parse(css, 'stylesheet');
    sanitizeTree(ast, diag, env);
    return csstree.generate(ast);
  } catch (e) {
    diag('css-dropped', 'stylesheet: ' + (e as Error).message);
    return '';
  }
}

/** Sanitize the value of a style="" attribute. */
export function sanitizeStyleAttribute(css: string, diag: Diag, env: CssEnv = DEFAULT_ENV): string {
  if (tooDeep(css, diag, 'style attribute')) return ''; // tweb: the syntax-depth cap
  try {
    const ast = parse(css, 'declarationList');
    sanitizeTree(ast, diag, env);
    return csstree.generate(ast);
  } catch (e) {
    diag('css-dropped', 'style attribute: ' + (e as Error).message);
    return '';
  }
}

const PROPERTY_NAME = /^-{0,2}[a-zA-Z_][\w-]*$/;

// ───────────── the fast path of a style op ─────────────
//
// A moving widget sends style ops every frame (a transform, a colour, a gradient), and css-tree's parse, walks and
// generate cost ~40 µs per op in the native hosts' QuickJS (docs/decisions.md, "The validator's time counts"). The
// fast path takes the simple values — numbers, lengths, percentages, #colours, keywords and in-profile functions of
// them — in one linear scan over the characters [0-9A-Za-z.%#(),-] and the space, applies the full path's rules for
// them and returns what the full path returns: css-tree's serialisation (its whitespace between tokens,
// tokenBefore.safe). It only ever accepts. Escapes, strings, comments, url(), var(), env(), attr(), light-dark(), `!`,
// `;`, operators (+ - * /), exponents, viewport units (the shadow scope rewrites them), unknown functions or units, the
// properties the full path rewrites or reduces (fonts, filters, color-scheme, sticky, scrolling overflow,
// `background-clip: text`), a keyword outside a property's set and values over FAST_MAX characters all return
// undefined and go through css-tree, which decides and reports. Nothing it accepts depends on the CssEnv.
// tests/unit/css-fast-path.test.ts runs both paths over every declaration of the corpora, the conformance set and the
// stress kit, the shapes moving widgets send and a generated set, in every env.

const FAST_MAX = 256;
const T_IDENT = 1, T_FUNC = 2, T_HASH = 3, T_NUM = 4, T_PCT = 5, T_DIM = 6, T_COMMA = 7, T_CLOSE = 8;
/**
 * css-tree's generator between two tokens: `SPACE_BEFORE[prev]` has bit `next` set when it emits a space (the pairs of
 * tokenBefore.safe among these token types; prev 0 is the start). A number, percentage or dimension that starts with
 * `-` is looked up as the delim `-` instead (`MINUS_SPACE`).
 */
const bits = (...ts: number[]) => ts.reduce((m, t) => m | (1 << t), 0);
const SPACE_BEFORE: number[] = [];
SPACE_BEFORE[0] = 0;
SPACE_BEFORE[T_IDENT] = bits(T_IDENT, T_FUNC, T_NUM, T_PCT, T_DIM, T_HASH);
SPACE_BEFORE[T_FUNC] = 0;
SPACE_BEFORE[T_HASH] = bits(T_IDENT, T_FUNC, T_NUM, T_PCT, T_DIM, T_HASH);
SPACE_BEFORE[T_NUM] = bits(T_IDENT, T_FUNC, T_NUM, T_PCT, T_DIM);
SPACE_BEFORE[T_PCT] = bits(T_PCT, T_DIM, T_FUNC);
SPACE_BEFORE[T_DIM] = bits(T_IDENT, T_FUNC, T_NUM, T_PCT, T_DIM, T_HASH);
SPACE_BEFORE[T_COMMA] = 0;
SPACE_BEFORE[T_CLOSE] = bits(T_IDENT, T_FUNC, T_PCT, T_DIM, T_HASH);
const MINUS_SPACE = bits(T_IDENT, T_HASH, T_DIM, T_PCT, T_CLOSE);

/**
 * The profile's functions less those that substitute, pick a branch or take a URL (the full path rewrites or checks
 * them), and never a 3D transform function (the full path drops them).
 */
const FAST_FUNCTIONS = new Set<string>(PROFILE_CSS.functions.filter((f) => !SUBSTITUTION_FUNCTIONS.has(f) && !URL_FUNCTIONS.has(f) && f !== 'url' && f !== 'light-dark' && !TRANSFORM_3D.has(f)));
/** The profile's units less the viewport units (the shadow scope makes them container units). */
const FAST_UNITS = new Set<string>(PROFILE_CSS.units.filter((u) => !Object.prototype.hasOwnProperty.call(CONTAINER_UNITS, u)));

/** What valueInProfile checks for a property, as far as the fast path takes it. */
interface FastRule {
  keywords?: readonly string[];
  rewrite?: Record<string, string>;
  kind?: 'rotate' | 'translate' | 'clip' | 'cursor';
}
const FAST_CUSTOM: FastRule = {};
/** The profile's properties the fast path takes (lowercase, as written), with their rules; the others always go the full path. */
const FAST_PROPS = new Map<string, FastRule>();
for (const prop of PROFILE_CSS.properties) {
  if (FORBIDDEN_PROPERTIES.has(prop) || FILTER_PROPERTIES.has(prop) || prop === 'color-scheme' || prop === 'font' || prop === 'font-family') continue;
  const overflow = prop === 'overflow' || prop === 'overflow-x' || prop === 'overflow-y';
  FAST_PROPS.set(prop, {
    keywords: VALUE_SETS[prop],
    rewrite: REWRITES[overflow ? 'overflow' : prop],
    // tweb (Web A 1.5): `cursor` keeps keywords only, its functions are the full path's
    kind: prop === 'rotate' ? 'rotate' : prop === 'translate' || prop === 'scale' ? 'translate' : prop === 'background-clip' ? 'clip' : prop === 'cursor' ? 'cursor' : undefined,
  });
}

/**
 * Character classes of the fast alphabet, read as `c < 128 ? CHAR[c] : 0` (charCodeAt past the end is NaN: class 0).
 * C_NAME: the ident code points it has, a letter, a digit or `-` (`_`, escapes and non-ASCII are outside it).
 */
const C_DIGIT = 1, C_LETTER = 2, C_NAME = 4;
const CHAR = new Uint8Array(128);
for (let c = 0x30; c <= 0x39; c++) CHAR[c] = C_DIGIT | C_NAME;
for (let c = 0x41; c <= 0x5a; c++) CHAR[c] = CHAR[c + 0x20] = C_LETTER | C_NAME;
CHAR[0x2d] = C_NAME;

let fastPathOn = true;
/** Tests and benchmarks only: false sends every style op through css-tree (the reference the fast path is checked against). */
export function setCssFastPath(on: boolean): void {
  fastPathOn = on;
}

/**
 * The fast path of `sanitizeStyleProperty` (see above): the clean value of a simple declaration, exactly as the full
 * path would return it with no diagnostic, or undefined when the full path has to decide (an empty value included).
 */
export function fastStyleValue(name: string, value: string): string | undefined {
  const n = value.length;
  if (n === 0 || n > FAST_MAX) return undefined;
  let rule = FAST_PROPS.get(name);
  const custom = rule === undefined && name.charCodeAt(0) === 0x2d && name.charCodeAt(1) === 0x2d && PROPERTY_NAME.test(name);
  if (custom) rule = FAST_CUSTOM;
  if (rule === undefined) return undefined;
  /** The output when the input is not css-tree's serialisation already; undefined while it is (then the input is returned). */
  let out: string | undefined;
  let prev = 0;
  let prevEnd = 0;
  let depth = 0;
  let topItems = 0, topNonComma = 0, topNumbers = 0;
  /** The last top-level ident (the value's only item when `single`), lowercased when the rule reads it. */
  let lastTopIdent = '';
  let lastTopStart = -1;
  const readsIdents = rule.rewrite !== undefined || rule.kind === 'clip' || rule.kind === 'rotate';
  let i = 0;
  while (i < n) {
    const start = i;
    const c = value.charCodeAt(i);
    const k = c < 128 ? CHAR[c] : 0;
    let type: number;
    let minus = false;
    if (c === 0x20) { i++; continue; }
    if (k & C_DIGIT || c === 0x2e || c === 0x2d) {
      const c1 = value.charCodeAt(i + 1);
      const k1 = c1 < 128 ? CHAR[c1] : 0;
      let numeric = (k | k1) & C_DIGIT;
      if (!numeric && c === 0x2d && c1 === 0x2e) { const c2 = value.charCodeAt(i + 2); numeric = c2 < 128 ? CHAR[c2] & C_DIGIT : 0; }
      if (c === 0x2e && !(k1 & C_DIGIT)) numeric = 0;
      if (numeric) {
        // A number: [-] digits [. digits] | [-] . digits; then a unit, `%` or nothing.
        minus = c === 0x2d;
        if (minus) i++;
        let d = value.charCodeAt(i);
        while (d >= 0x30 && d <= 0x39) d = value.charCodeAt(++i);
        if (d === 0x2e) {
          const d1 = value.charCodeAt(i + 1);
          if (d1 >= 0x30 && d1 <= 0x39) {
            i++;
            do d = value.charCodeAt(++i); while (d >= 0x30 && d <= 0x39);
          }
        }
        const u1 = value.charCodeAt(i + 1);
        if (d === 0x65 || d === 0x45) {
          // An exponent (`1e3`, `1e-3`): the full path's.
          if ((u1 >= 0x30 && u1 <= 0x39) || ((u1 === 0x2d || u1 === 0x2b) && (value.charCodeAt(i + 2) >= 0x30 && value.charCodeAt(i + 2) <= 0x39))) return undefined;
        }
        const ku = d < 128 ? CHAR[d] : 0;
        if (d === 0x25) { i++; type = T_PCT; }
        else if (ku & C_LETTER || (d === 0x2d && ((u1 < 128 ? CHAR[u1] : 0) & C_LETTER || u1 === 0x2d))) {
          // A unit: the ident sequence that follows (`10px`, also `10-x`, `10px-2px`).
          const unitStart = i;
          do d = value.charCodeAt(++i); while (d < 128 && CHAR[d] & C_NAME);
          const unit = value.slice(unitStart, i);
          if (!FAST_UNITS.has(unit) && !FAST_UNITS.has(unit.toLowerCase())) return undefined;
          type = T_DIM;
        } else type = T_NUM;
      } else if (c === 0x2d && (k1 & C_LETTER || c1 === 0x2d)) {
        let d = c1;
        do d = value.charCodeAt(++i); while (d < 128 && CHAR[d] & C_NAME);
        type = T_IDENT;
      } else return undefined; // `.` or `-` alone: a delim (an operator)
    } else if (k & C_LETTER) {
      let d = c;
      do d = value.charCodeAt(++i); while (d < 128 && CHAR[d] & C_NAME);
      type = T_IDENT;
    } else if (c === 0x23) {
      let d = c;
      do d = value.charCodeAt(++i); while (d < 128 && CHAR[d] & C_NAME);
      if (i === start + 1) return undefined; // `#` alone
      type = T_HASH;
    } else if (c === 0x2c) {
      i++;
      if (prev === 0 || prev === T_FUNC || prev === T_COMMA) return undefined;
      type = T_COMMA;
    } else if (c === 0x29) {
      i++;
      if (depth === 0 || prev === T_COMMA) return undefined;
      depth--;
      type = T_CLOSE;
    } else return undefined;

    if (type === T_IDENT && i < n && value.charCodeAt(i) === 0x28) {
      // A function token: `name(`.
      const fn = value.slice(start, i);
      if (rule.kind === 'cursor' || (!FAST_FUNCTIONS.has(fn) && !FAST_FUNCTIONS.has(fn.toLowerCase()))) return undefined;
      i++;
      type = T_FUNC;
    }
    if (depth === 0 && type !== T_CLOSE) {
      topItems++;
      if (type !== T_COMMA) topNonComma++;
      if (type === T_NUM) topNumbers++;
      if (type === T_IDENT) {
        lastTopStart = start;
        if (readsIdents) {
          lastTopIdent = value.slice(start, i).toLowerCase();
          if (rule.rewrite && Object.prototype.hasOwnProperty.call(rule.rewrite, lastTopIdent)) return undefined;
          if (rule.kind === 'clip' && lastTopIdent === 'text') return undefined;
          if (rule.kind === 'rotate' && (lastTopIdent === 'x' || lastTopIdent === 'y' || lastTopIdent === 'z')) return undefined;
        }
      }
    }
    // tweb: past the syntax-depth cap the full path decides (it drops the value), as it would without the fast path
    if (type === T_FUNC && ++depth > CSS_MAX_NESTING) return undefined;

    const space = (minus ? MINUS_SPACE >> prev : SPACE_BEFORE[prev] >> type) & 1;
    if (out === undefined) {
      if (start - prevEnd !== space) out = value.slice(0, prevEnd) + (space ? ' ' : '') + value.slice(start, i);
    } else out += (space ? ' ' : '') + value.slice(start, i);
    prev = type;
    prevEnd = i;
  }
  if (prev === 0 || depth !== 0 || prev === T_COMMA) return undefined;
  if (out === undefined && prevEnd !== n) out = value.slice(0, prevEnd); // trailing spaces
  if (!custom) {
    const single = topItems === 1 && prev === T_IDENT;
    if (single && !readsIdents) lastTopIdent = value.slice(lastTopStart, prevEnd).toLowerCase();
    if (!(single && GLOBAL_KEYWORDS.has(lastTopIdent))) {
      if (rule.keywords && !(single && rule.keywords.includes(lastTopIdent))) return undefined;
      if (rule.kind === 'rotate' && topNumbers > 1) return undefined;
      if (rule.kind === 'translate' && topNonComma > 2) return undefined;
    }
  }
  return out ?? value;
}

/** Sanitize a single property set via CSSOM. Returns null if it must be dropped. */
export function sanitizeStyleProperty(name: string, value: string, diag: Diag, env: CssEnv = DEFAULT_ENV): { name: string; value: string } | null {
  if (fastPathOn) {
    const fast = fastStyleValue(name, value);
    if (fast !== undefined) return { name, value: fast };
  }
  return sanitizeStylePropertyFull(name, value, diag, env);
}

/** `sanitizeStyleProperty` through css-tree alone (the reference of the fast path). */
export function sanitizeStylePropertyFull(name: string, value: string, diag: Diag, env: CssEnv = DEFAULT_ENV): { name: string; value: string } | null {
  if (!PROPERTY_NAME.test(name)) return null;
  if (value === '') return { name, value: '' };
  if (tooDeep(value, diag, name)) return null; // tweb: the syntax-depth cap
  try {
    const ast = parse(`${name}:${value}`, 'declaration');
    if (ast.type !== 'Declaration' || !declarationIsSafe(ast, diag, env)) return null;
    return { name, value: csstree.generate(ast.value) };
  } catch {
    return null;
  }
}

/**
 * Sanitize a free-standing CSS value, e.g. an SVG presentation attribute
 * (fill="url(#g)") or a canvas `filter`; `prop`: the attribute or property it is the value of. Returns null if it must be dropped.
 */
export function sanitizeCssValue(value: string, diag: Diag, where = 'value', env: CssEnv = DEFAULT_ENV, prop?: string): string | null {
  if (tooDeep(value, diag, where)) return null; // tweb: the syntax-depth cap
  try {
    const ast = parse(value, 'value');
    if (!valueIsSafe(ast, 'image', diag, where, env)) return null;
    // tweb (Web A 1.5): SVG's `cursor` presentation attribute comes this way, not through declarationIsSafe
    if (prop?.toLowerCase() === 'cursor' && !cursorIsKeywords(ast, diag, where)) return null;
    return csstree.generate(ast);
  } catch {
    return null;
  }
}
