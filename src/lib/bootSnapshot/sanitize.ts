/*
 * The boot snapshot's markup allowlist: what of the chat list's column may be kept and painted again (see ./index.ts).
 * The writer's markup goes through it on the way into storage, and the reader's (./reader.inline.ts) on the way out of
 * it: whatever got into storage somehow is held to the same. Nothing it keeps runs a script, loads anything from
 * anywhere, or takes the place of the app's own elements: only drawings, and pictures as data URLs.
 */

import {HTML_NS, SVG_NS} from '@helpers/dom/namespaces';
import {parseHtmlFragment} from '@helpers/dom/htmlToDocumentFragment';
import {LIST_HELD_CLASS} from '@lib/bootSnapshot/pageMarks';

export const SNAPSHOT_HOST_CLASS = 'boot-snapshot';
/** The attribute of a row of the snapshot with its chat's id: the real list's row of it is matched at the hand-off */
export const SNAPSHOT_PEER_ATTRIBUTE = 'data-snapshot-peer';
/** The first folder's tab over the list, in the column (All Chats' is there, hidden, without folders of one's own) */
export const FIRST_FOLDER_TAB = '.menu-horizontal-div > *';

/** The chat list while it is held unseen till the folders are in (appDialogsManager): no row of it is on the screen */
export const HELD_LIST = '#folders-container.' + LIST_HELD_CLASS;

/** The first folder's tab the column shows: none while the folders' strip is hidden, as it is without folders */
export function getShownFolderTab(column: ParentNode) {
  const tab = column?.querySelector(FIRST_FOLDER_TAB);
  return tab?.checkVisibility() ? tab : undefined;
}

/** How deep the markup it keeps goes */
export const MAX_DEPTH = 64;

/** An element the allowlist keeps with no content: what is inside it, if anything, is not taken */
export function isVoidTag(name: string) {
  return name === 'img' || name === 'input' || name === 'br';
}

const set = (list: string) => new Set(list.split(' '));
const HTML_TAGS = set('div span i b strong em u s a img ul ol li p br button input style');
const SVG_TAGS = set('svg g path use circle rect ellipse line polyline polygon defs linearGradient radialGradient stop clipPath');
const SVG_ATTRS = set('viewBox d fill stroke stroke-width stroke-linecap stroke-linejoin stroke-dasharray stroke-dashoffset ' +
  'fill-rule clip-rule opacity fill-opacity stroke-opacity transform x y x1 y1 x2 y2 cx cy r rx ry width height points ' +
  'offset stop-color stop-opacity gradientUnits gradientTransform preserveAspectRatio clip-path');
// * the stylesheets select these: the column's own, and the ancestors put around it
const IDS = set('column-left chatlist-container folders-container search-container chats-archived-container');
const CUSTOM_ELEMENT = /^[a-z][a-z0-9]*(-[a-z0-9]+)+$/;
// * a raster picture as a data URL: an image's source, or one in styles
const RASTER_DATA_URL = /data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+=*/;
const DATA_IMAGE = new RegExp(`^${RASTER_DATA_URL.source}$`);
// * in styles: a raster picture, or a drawing (an image never runs a script nor loads anything)
const DATA_IMAGE_URLS = new RegExp(String.raw`url\(\s*(["']?)(?:${RASTER_DATA_URL.source}|data:image\/svg\+xml(?:;base64)?,[^"'\\<>\s]*)\1\s*\)`, 'gi');
const CLASS_NAME = /^[A-Za-z0-9_-]{1,100}$/;

const isSafeValue = (value: string, allowDataImages: boolean) => {
  if(value.length > 300000 || /[\\<>{}@]|expression\s*\(|javascript:/i.test(value)) return false;
  const rest = allowDataImages ? value.replace(DATA_IMAGE_URLS, '') : value;
  return !/url\s*\(|image-set\s*\(|image\s*\(|src\s*\(/i.test(rest);
};

// * declarations split on the semicolons outside of brackets and quotes (a data URL has one)
const splitDeclarations = (text: string) => {
  const out: string[] = [];
  let depth = 0, quote = '', start = 0;
  for(let i = 0; i < text.length; ++i) {
    const c = text[i];
    if(quote) {
      if(c === quote) quote = '';
    } else if(c === '"' || c === '\'') quote = c;
    else if(c === '(') ++depth;
    else if(c === ')') depth = Math.max(0, depth - 1);
    else if(c === ';' && !depth) {
      out.push(text.slice(start, i));
      start = i + 1;
    }
  }

  out.push(text.slice(start));
  return out;
};

/** The declarations of a `style` kept: nothing that loads, and with `customOnly` custom properties alone */
export function sanitizeDeclarations(text: string, customOnly?: boolean) {
  const out: string[] = [];
  splitDeclarations(text).forEach((declaration) => {
    const index = declaration.indexOf(':');
    if(index < 0) return;
    const property = declaration.slice(0, index).trim();
    let value = declaration.slice(index + 1).trim();
    const important = /!\s*important$/i.test(value);
    if(important) value = value.replace(/!\s*important$/i, '').trim();
    const isCustom = /^--[A-Za-z0-9_-]{1,100}$/.test(property);
    if(customOnly ? !isCustom : !isCustom && !/^-?[a-z][a-z-]{0,60}$/.test(property)) return;
    if(/^(behavior|-moz-binding)$/i.test(property) || !value || !isSafeValue(value, !customOnly)) return;
    out.push(property + ': ' + value + (important ? ' !important' : ''));
  });

  return out.join('; ');
}

/**
 * A style element of the column, or the rules the page's own put on it: plain rules, kept to the snapshot - nothing
 * that loads, and no `<` (it is the text of a style element as it is)
 */
export function sanitizeStyleSheet(text: string) {
  const out: string[] = [], rule = /([^{}]+)\{([^{}]*)\}/g;
  let match: RegExpExecArray, consumed = 0;
  while((match = rule.exec(text))) {
    if(text.slice(consumed, match.index).trim()) return '';
    consumed = rule.lastIndex;
    const selector = match[1].trim();
    const body = sanitizeDeclarations(match[2]);
    if(!/^[A-Za-z0-9_\-.#:>+~*\s,]{1,500}$/.test(selector) || !body) continue;
    out.push(selector.split(',').map((part) => {
      part = part.trim();
      return part.indexOf('.' + SNAPSHOT_HOST_CLASS + ' ') === 0 ? part : '.' + SNAPSHOT_HOST_CLASS + ' ' + part;
    }).join(', ') + ' {' + body + '}');
  }

  return text.slice(consumed).trim() ? '' : out.join('\n');
}

/** The markup of a style element of `css`, rules the allowlist has kept */
export function styleElementMarkup(css: string) {
  return `<style>${css}</style>`;
}

/** A style element of the rules of `text` the allowlist keeps, or nothing when none is */
export function sanitizeStyleElement(text: string) {
  const css = sanitizeStyleSheet(text);
  return css ? styleElementMarkup(css) : '';
}

/**
 * An attribute of an element `name` (a drawing's part with `isSvg`) as the snapshot keeps it - its name and value,
 * either of them changed - or nothing: of the app's attributes only those that make the column look as it does
 */
export function keepAttribute(name: string, isSvg: boolean, key: string, value: string): [key: string, value: string] {
  let ok = false;
  if(key === 'class') ok = value.length <= 2000;
  else if(key === 'dir') ok = /^(ltr|rtl|auto)$/.test(value);
  else if(key === 'aria-hidden') ok = /^(true|false)$/.test(value);
  else if(key === 'id') ok = !isSvg && IDS.has(value);
  else if(key === 'style') ok = !!(value = sanitizeDeclarations(value));
  else if(key === SNAPSHOT_PEER_ATTRIBUTE) ok = !isSvg && /^-?\d{1,20}$/.test(value);
  // * what the stylesheets select of the app's data attributes: an avatar's colour, a ring of stories
  else if(key === 'data-color') ok = !isSvg && /^[a-z]{1,20}$/.test(value);
  else if(key === 'data-stories-count') ok = !isSvg && /^\d{1,3}$/.test(value);
  else if(isSvg) {
    if(key === 'href' || key === 'xlink:href') {
      ok = name === 'use' && /^#[A-Za-z0-9_-]{1,100}$/.test(value);
      key = 'href';
    } else {
      ok = SVG_ATTRS.has(key) && value.length <= 20000 && !/javascript:|data:|[<>\\]/i.test(value) &&
        (value.indexOf('url(') < 0 || /^url\(["']?#[A-Za-z0-9_-]{1,100}["']?\)$/.test(value));
    }
  } else if(name === 'img') {
    if(key === 'src') ok = value.length <= 200000 && DATA_IMAGE.test(value);
    else if(key === 'alt') ok = value.length <= 100;
    else if(key === 'width' || key === 'height') ok = /^\d{1,4}$/.test(value);
  } else if(name === 'input') {
    ok = key === 'type' && value === 'text';
  }

  return ok ? [key, value] : undefined;
}

/** The element's name in the snapshot (the app's custom elements become inert boxes), or nothing for one not kept */
export function keepElement(element: Element, inSvg: boolean): string {
  let name = element.localName;
  if(element.namespaceURI === SVG_NS) {
    return SVG_TAGS.has(name) && (inSvg || name === 'svg') ? name : undefined;
  }

  if(element.namespaceURI !== HTML_NS || inSvg) return;
  // * nothing upgrades them
  if(CUSTOM_ELEMENT.test(name)) name = 'span';
  return HTML_TAGS.has(name) ? name : undefined;
}

/**
 * What a walk of markup through the allowlist makes of what it keeps (`walkAllowlisted`): the writer's markup of the
 * live column, the reader's elements of a stored one. `S` is what the walk carries down to an element's content
 */
export type AllowlistBuilder<T, S> = {
  text: (data: string, state: S) => T,
  /** a style element of `css`, the rules the allowlist keeps of one */
  style: (css: string) => T,
  /** an element kept, with its attributes kept, and what it holds - nothing for an element that holds nothing */
  element: (name: string, isSvg: boolean, attributes: [key: string, value: string][], children: T[] | undefined) => T,
  /** the text of a style element's rules: by default its own */
  rules?: (element: HTMLStyleElement) => string,
  /**
   * An element the allowlist keeps, `inSvg` its parent's being a drawing, before its attributes: nothing to leave it out
   * with all it holds, or the state its content is walked in and the attributes it has in place of its own of those
   * names (through the allowlist as well)
   */
  enter?: (element: Element, name: string, inSvg: boolean, state: S) => {state: S, attributes?: Record<string, string>} | void
};

/** What the allowlist keeps of `node` and all it holds, made by `builder`; nothing for what it does not keep */
export function walkAllowlisted<T, S>(node: Node, builder: AllowlistBuilder<T, S>, state: S, inSvg = false, depth = 0): T | undefined {
  if(node.nodeType === Node.TEXT_NODE) {
    return builder.text((node as Text).data, state);
  }

  if(node.nodeType !== Node.ELEMENT_NODE || depth >= MAX_DEPTH) return;
  const element = node as Element;
  const name = keepElement(element, inSvg);
  if(!name) return;
  if(name === 'style') {
    const css = sanitizeStyleSheet(builder.rules ? builder.rules(element as HTMLStyleElement) : element.textContent || '');
    return css ? builder.style(css) : undefined;
  }

  const entered = builder.enter ? builder.enter(element, name, inSvg, state) : {state};
  if(!entered) return;
  const isSvg = element.namespaceURI === SVG_NS;
  const own = entered.attributes || {};
  const attributes: [string, string][] = [];
  const add = (key: string, value: string) => {
    const kept = keepAttribute(name, isSvg, key, value);
    kept && attributes.push(kept);
  };
  for(const key in own) add(key, own[key]);
  for(const {name: key, value} of Array.from(element.attributes)) {
    if(!Object.prototype.hasOwnProperty.call(own, key)) add(key, value);
  }

  // * a picture is its source: one without is nothing
  if(name === 'img' && !attributes.some(([key]) => key === 'src')) return;
  const children = isVoidTag(name) ? undefined : walkAllowlistedChildren(element, builder, entered.state, isSvg, depth + 1);
  return builder.element(name, isSvg, attributes, children);
}

/** What the allowlist keeps of what `parent` holds (`walkAllowlisted`) */
export function walkAllowlistedChildren<T, S>(parent: Node, builder: AllowlistBuilder<T, S>, state: S, inSvg = false, depth = 0) {
  const out: T[] = [];
  for(let node = parent.firstChild; node; node = node.nextSibling) {
    const result = walkAllowlisted(node, builder, state, inSvg, depth);
    result !== undefined && out.push(result);
  }

  return out;
}

/** The markup kept, as elements of `doc`: only what the allowlist names, of what it was parsed into inertly */
export function sanitizeSnapshot(html: string, doc: Document) {
  const content = parseHtmlFragment(String(html), document.implementation.createHTMLDocument(''));
  const fragment = doc.createDocumentFragment();
  fragment.append(...walkAllowlistedChildren<Node, void>(content, {
    text: (data) => doc.createTextNode(data),
    style: (css) => {
      const style = doc.createElement('style');
      style.textContent = css;
      return style;
    },
    element: (name, isSvg, attributes, children) => {
      const element = isSvg ? doc.createElementNS(SVG_NS, name) : doc.createElement(name);
      attributes.forEach(([key, value]) => element.setAttribute(key, value));
      children && element.append(...children);
      return element;
    }
  }, undefined));
  return fragment;
}

/** The markup kept, as markup */
export function sanitizeSnapshotToString(html: string) {
  const inert = document.implementation.createHTMLDocument('');
  const container = inert.createElement('div');
  container.appendChild(sanitizeSnapshot(html, inert));
  return container.innerHTML;
}

/** The class names of `value` the snapshot keeps on its root and body */
export function sanitizeClassList(value: string) {
  return String(value || '').split(/\s+/).filter((name) => CLASS_NAME.test(name)).join(' ');
}
