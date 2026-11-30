// Prototype renderer without an iframe: the renderer core (src/renderer/core.ts,
// the same code the sandboxed iframe runs) applied to a shadow root inside the
// chat page. Trusted code, validated ops only — the sandbox and the validator
// are untouched; what changes is invariant 6: no opaque origin, no per-widget
// CSP, no frame boundary. The shadow tree gives selector isolation both ways
// and keeps widget ids/names out of `document` and `window` named lookups;
// `contain: layout paint` keeps `position: fixed`, stacking and overflow
// inside the bubble. See docs/shadow-dom-renderer.md for what is lost and what
// this buys in a feed of many bubbles (no per-bubble document, no boot
// round-trip, a tree that can be built before it is attached).

import { createRenderer, type RendererCore, type RendererEnv } from '../renderer/core';
import type { HostToRenderer, RendererToHost } from '../shared/protocol';
import type { Renderer, RendererFactory } from './renderer';
import { containerMatches, mediaToContainer } from './css-sanitizer';

// tweb: the probe `font-size: medium` is read from, one per document (a Document PiP window has its own)
const mediumProbes = new WeakMap<Document, HTMLElement>();

/**
 * Base styles of the shadow tree. `:host { all: initial }` cuts inheritance
 * from the chat page so the widget starts from UA defaults like in a frame;
 * the width/height media queries and viewport units the sanitizer turned into
 * `@container tw` queries / `cq*` units resolve against the host
 * (`container-type: size`: the host's height is explicit, set by WidgetHost
 * from the size reports measured on the inner <html>, so `100cqh` is the
 * bubble height exactly as `100vh` was the frame's — the same fixed point).
 * `:where()` keeps the specificity at zero: the widget's own `html { }` /
 * `body { }` rules always win. `flow-root` on <html> keeps body margins inside
 * the measured height (our <html> is not a root element, its margins would
 * otherwise collapse through). The body's margin and padding, the font and the
 * colours come from the renderer's UA layer (profile.json `uaStylesheet`), as in
 * the iframe: an unlayered rule here would beat that layer. The host element is
 * the canvas: the renderer core paints the root's or the body's background on it
 * (`RendererEnv.canvas`), so a body background covers the body's margins too.
 */
const BASE_CSS =
  // tweb: `all` leaves `direction` alone, and an RTL client would hand the widget its direction; a widget's document
  // starts left to right, as in a frame and on every other client, and its own `dir` changes that
  // tweb (Web A 2.5): no tap highlight — `all` takes away the page's, and the UA layer sets one on <button> only
  ':host{all:initial;direction:ltr;-webkit-tap-highlight-color:transparent;display:block;width:100%;position:relative;contain:layout paint style;container-type:size;container-name:tw}' +
  ':where(html){display:flow-root;position:relative;min-height:0}:where(head){display:none}:where(body){display:block}';

/** tweb: the client's own emoji (RendererEnv.emoji) for every renderer made from now on; none: the platform's font. */
let clientEmoji: RendererEnv['emoji'];
export function setClientEmoji(emoji: RendererEnv['emoji']) {
  clientEmoji = emoji;
}

export class ShadowDomRenderer implements Renderer {
  static readonly factory: RendererFactory = (container, theme) => new ShadowDomRenderer(container, theme);
  /** Tells WidgetHost to run the validator in shadow scope (`:root`, `:host`, `@media`, viewport units). */
  readonly cssScope = 'shadow' as const;

  readonly element: HTMLDivElement;
  onMessage: ((msg: RendererToHost) => void) | null = null;
  onDiag: ((kind: string, detail: string) => void) | null = null;
  readonly shadow: ShadowRoot;
  private readonly html: HTMLElement;
  private core: RendererCore;
  private queued: HostToRenderer[] | null = [];
  private destroyed = false;
  /** tweb (Web A 1.1): `:host { --name: initial !important; … }` for every custom property the page hands the host. */
  private readonly pageVariables: HTMLStyleElement;
  /** The names reset so far: a name once reset stays reset. */
  private readonly pageVariableNames = new Set<string>();
  /** tweb (Web A 1.4): the host's box as the renderer last measured it (`viewport()`), what matchMedia answers on. */
  private box: { width: number; height: number } | null = null;
  /** tweb: the px of `font-size: medium` in the host's document, what an em of a query is (measured, see `viewport()`). */
  private mediumPx = 0;
  /** tweb: the px of the document root's font size, what a rem of a query is. */
  private rootPx = 0;

  constructor(container: HTMLElement, theme: 'light' | 'dark') {
    const el = document.createElement('div');
    el.className = 'widget-frame widget-shadow';
    el.style.colorScheme = theme;
    this.element = el;
    this.shadow = el.attachShadow({ mode: 'open' });
    const base = document.createElement('style');
    base.textContent = BASE_CSS;
    const pageVariables = this.pageVariables = document.createElement('style');
    // Real <html>/<head>/<body> elements: the widget's `html {}` / `body {}` rules and the UA defaults match them as in a document.
    const html = document.createElement('html');
    html.setAttribute('data-tw-root', '');
    const head = document.createElement('head');
    const body = document.createElement('body');
    html.append(head, body);
    this.shadow.append(base, pageVariables, html);
    this.html = html;
    this.core = createRenderer(this.env(head, body));
    container.appendChild(el);
    // while the host is still empty: nothing of the widget's is laid out yet
    this.resetPageVariables();
  }

  /**
   * tweb (Web A 1.1): `all: initial` does not reset custom properties, so the shadow tree inherited every `--*` of the
   * chat page — readable through getComputedStyle, a `var(--x)` without a fallback fell into it, and a reset on the
   * widget's root came undone by `html { --x: inherit }`. They are reset on `:host`, which no widget selector reaches,
   * `!important` against a page rule matching the host. The names come from the computed style of the host's parent,
   * never of the host or below: the host is a size container, and its computed style can be a layout in WebKit (item
   * 14). The renderer's own variables (theme, text, safe area) are set on the widget's root and stay. Called when the
   * host is attached, when the theme changes and when the host moves (`rebind`); the sheet is written only when a name
   * was added.
   */
  private resetPageVariables() {
    const parent = this.element.parentElement;
    const win = this.element.ownerDocument.defaultView;
    if (this.destroyed || !parent?.isConnected || !win) return;
    const style = win.getComputedStyle(parent);
    const names = this.pageVariableNames, before = names.size;
    for (let i = 0; i < style.length; i++) if (style[i].startsWith('--')) names.add(style[i]);
    if (names.size === before) return;
    const escape = win.CSS?.escape ?? ((name: string) => name);
    this.pageVariables.textContent = ':host{' + [...names].map((name) => `${escape(name)}:initial!important`).join(';') + '}';
  }

  private env(head: HTMLElement, body: HTMLElement): RendererEnv {
    const html = this.html;
    const el = this.element;
    // tweb: a transform on the page around the widget (the chat scales while it opens) is in every client rect; a frame's
    // inside never sees it. The widget's own sizes and coordinates are the untransformed ones: a scaled height measured
    // mid-animation stayed the bubble's, and its content was clipped.
    // tweb: Document Picture-in-Picture moves the whole client into another window (`rebind`)
    const ownerWindow = () => el.ownerDocument.defaultView ?? window;
    // the untransformed width as laid out, unrounded: offsetWidth rounds, and a host 200.5 px wide read as 201 was a scale
    // of .9975, a height reported a pixel taller each time — a `100vh` widget grew to the cap. The host has no border or
    // padding (`all: initial`); its computed style is live, one per window
    let layout: { win: Window; style: CSSStyleDeclaration } | null = null;
    const layoutWidth = () => {
      const win = ownerWindow();
      if (layout?.win !== win) layout = { win, style: win.getComputedStyle(el) };
      return parseFloat(layout.style.width);
    };
    const scale = () => {
      const w = layoutWidth();
      const s = w > 0 ? el.getBoundingClientRect().width / w : 1;
      return s > 0 && Math.abs(s - 1) > 1e-3 ? s : 1;
    };
    // tweb: the host is `all: initial`, so its font size is `medium`, the browser's default size (a setting: 16 px is only
    // the usual). A probe of its own in the document, `display: none` so that no layout is needed to read it (the host
    // is `container-type: size`: its computed style may be one in WebKit), made once per document, read after each size
    // report (a layout has just happened) and before the first matchMedia
    const measureMedium = () => {
      const doc = el.ownerDocument;
      let probe = mediumProbes.get(doc);
      if (!probe) {
        probe = doc.createElement('div');
        probe.hidden = true;
        probe.style.cssText = 'all:initial;display:none;font-size:medium';
        (doc.head ?? doc.documentElement).appendChild(probe);
        mediumProbes.set(doc, probe);
      }
      this.mediumPx = parseFloat(ownerWindow().getComputedStyle(probe).fontSize) || 16;
      // a rem is the root's size (the page may set it), a style read of an element that is no container
      this.rootPx = parseFloat(ownerWindow().getComputedStyle(doc.documentElement).fontSize) || 16;
    };
    // tweb (Web A 1.4): what the size reports measure, kept for matchMedia
    const viewport = () => {
      const width = el.clientWidth, height = el.clientHeight;
      this.box = { width, height };
      measureMedium();
      return { innerWidth: width, innerHeight: height, dpr: ownerWindow().devicePixelRatio };
    };
    return {
      doc: document,
      root: this.shadow,
      roots: () => ({ html, head, body }),
      origin: () => { const r = html.getBoundingClientRect(); return { x: r.left, y: r.top, scale: scale() }; },
      viewport,
      docHeight: () => {
        const h = html.getBoundingClientRect().height, s = scale();
        return Math.ceil(s === 1 ? h : h / s - 1e-3);
      },
      // tweb (Web A 1.4): on the widget's box, never the window's — what the `@container tw` rule a widget's `@media`
      // became answers (the query comes with its preferences already answered); anything else does not match. The box
      // is the one the size reports measured, read here only before the first.
      matchMedia: (query) => {
        const container = mediaToContainer(query);
        if (container === null) return false;
        if (!this.box) viewport();
        const box = this.box!;
        return containerMatches(container, box.width, box.height, this.mediumPx, this.rootPx);
      },
      onViewportResize: (cb) => {
        const ro = new (ownerWindow() as Window & { ResizeObserver: typeof ResizeObserver }).ResizeObserver(cb);
        ro.observe(el);
        return () => ro.disconnect();
      },
      onColorSchemeChange: (cb) => {
        const mq = ownerWindow().matchMedia('(prefers-color-scheme: dark)');
        mq.addEventListener('change', cb);
        return () => mq.removeEventListener('change', cb);
      },
      deferSize: true,
      // The host element is the bubble's canvas: a body background reaches the whole bubble, as in a frame.
      canvas: el,
      emoji: clientEmoji,
    };
  }

  load() {
    if (this.destroyed || !this.queued) return;
    this.core.init((msg) => { if (!this.destroyed) this.onMessage?.(msg); });
    const q = this.queued;
    this.queued = null;
    for (const msg of q) this.core.onMessage(msg);
  }

  send(msg: HostToRenderer) {
    if (this.destroyed) return;
    if (this.queued) this.queued.push(msg);
    else this.core.onMessage(msg);
  }

  setTheme(theme: 'light' | 'dark') {
    this.element.style.colorScheme = theme;
    // tweb (Web A 1.1): a page theme can bring variables of its own
    this.resetPageVariables();
  }

  flushSize() {
    if (!this.destroyed && !this.queued) this.core.flushSize();
  }

  rebind() {
    // tweb (Web A 1.1): another place, other ancestors handing the host their variables
    this.resetPageVariables();
    if (!this.destroyed && !this.queued) this.core.rebind();
  }

  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.core.destroy();
    this.element.remove();
  }
}
