import {vi} from 'vitest';
import {createRenderer, type RendererEnv} from 'widget-sandbox/renderer/core';

/** Puts back what a renderer test stubbed, and empties the page: `afterEach(resetRendererTest)`. */
export function resetRendererTest() {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
}

/** What a renderer posted to its host. */
export type Posted = {type: string, [key: string]: any};
/** The ids of the body and the paragraph `renderWidget` starts the widget with. */
export const ID = {body: 2, p: 3};

/** The `limit` messages a renderer posted: the widget was stopped for a budget. */
export const limitMessages = (posted: Posted[]) => posted.filter((msg) => msg.type === 'limit');

/** A ResizeObserver that keeps nothing it is handed (the setup's mock records every call); `vi.unstubAllGlobals()` undoes it. */
export function stubIdleResizeObserver() {
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
}

/**
 * The renderer core of one widget on a shadow root, as the shadow renderer makes it: a body and a paragraph in it, the
 * viewport 300 × 300. `env` replaces what the renderer asks its environment for (an emoji, an origin). The suite
 * undoes what this stubs with `vi.unstubAllGlobals()`.
 */
export function renderWidget(env: Partial<RendererEnv> = {}) {
  // one that keeps nothing it is handed (the setup's mock records every call)
  stubIdleResizeObserver();
  const host = document.createElement('div');
  document.body.append(host);
  const root = host.attachShadow({mode: 'open'});
  const [html, head, body] = ['div', 'div', 'div'].map((tag) => document.createElement(tag));
  html.append(head, body);
  root.append(html);
  const renderer = createRenderer({
    doc: document, root, roots: () => ({html, head, body}), origin: () => null, docHeight: () => 0, matchMedia: () => false,
    viewport: () => ({innerWidth: 300, innerHeight: 300, dpr: 1}), onViewportResize: () => () => {},
    onColorSchemeChange: () => () => {}, deferSize: true, ...env
  });
  const posted: Posted[] = [];
  renderer.init((msg) => posted.push(msg as Posted));
  const ops = (...list: object[]) => renderer.onMessage({type: 'ops', ops: list});
  ops({op: 'el', id: ID.body, tag: 'body', attrs: [], adopt: 'body'}, {op: 'el', id: ID.p, tag: 'p', attrs: []}, {op: 'ins', parent: ID.body, id: ID.p, before: null});
  return {renderer, ops, root, body, host, posted};
}
