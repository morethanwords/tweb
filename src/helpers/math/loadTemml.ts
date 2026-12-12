/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import temmlUrl from 'temml/dist/temml.min.js?url';

export type TemmlOptions = {
  displayMode?: boolean,
  throwOnError?: boolean,
  // added by patches/temml.patch: the tokens macro expansions may emit, each by the length of its
  // text, and the nodes the builder may create (MathML and links, and text at a node for every 16
  // characters), in one render
  maxExpandTokens?: number,
  maxNodes?: number
};
export type Temml = {render: (source: string, element: HTMLElement, options?: TemmlOptions) => void};

let temmlPromise: Promise<Temml> | undefined;

// Temml MUST reach the browser as a file no bundler re-printed: its lexer regex holds RAW lone surrogates, which both
// esbuild's dev optimizer and rolldown rewrite to U+FFFD (every control word then lexes as `\f` and `\frac` dies).
// So `?url` (Vite emits the file byte-identical) + a runtime load the bundler cannot see. `temml.min.js` is an IIFE
// (terser escapes the surrogates), loaded by a <script> tag that publishes `window.temml` — a non-configurable `var`
// that stays for the life of the page.
export default function loadTemml(): Promise<Temml> {
  if(!temmlPromise) {
    temmlPromise = Promise.all([
      loadTemmlScript(),
      import('temml/dist/Temml-Local.css')
    ]).then(([temml]) => temml);
  }

  return temmlPromise;
}

function loadTemmlScript(): Promise<Temml> {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = temmlUrl;
    script.onload = () => {
      const temml = (window as any).temml as Temml;
      if(temml) resolve(temml);
      else reject(new Error('temml: loaded but no global'));
    };
    script.onerror = () => reject(new Error('temml: failed to load'));
    document.head.append(script);
  });
}
