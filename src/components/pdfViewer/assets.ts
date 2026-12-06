/*
 * pdf.js and the files it asks for by name, as URLs on the app's own origin. The frame cannot
 * reach them (it has no network), so the app fetches each one and hands the bytes over.
 *
 * The legacy build, not the modern one: the modern build calls the newest built-ins
 * (`Map#getOrInsertComputed`, `Math.sumPrecise`) unguarded, which only the latest browsers have.
 */
import libUrl from 'pdfjs-dist/legacy/build/pdf.min.mjs?url';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import viewerUrl from 'pdfjs-dist/legacy/web/pdf_viewer.mjs?url';
import cssUrl from 'pdfjs-dist/legacy/web/pdf_viewer.css?url';
import type {PdfAssetKind} from '@components/pdfViewer/protocol';
import fetchArrayBuffer from '@helpers/fetchArrayBuffer';

// The files pdf.js asks for by name, by folder: `exhaustive` lets the glob into node_modules, `no-inline` keeps the
// small ones out of this chunk. Of the decoders only the images': colour profiles need a synchronous fetch the frame
// cannot make, and scripting stays off. The icons are those a note on a page is marked with
const ASSET_URLS = import.meta.glob<string>([
  '/node_modules/pdfjs-dist/cmaps/*.bcmap',
  '/node_modules/pdfjs-dist/standard_fonts/*.{pfb,ttf}',
  '/node_modules/pdfjs-dist/wasm/{jbig2,openjpeg}.wasm',
  '/node_modules/pdfjs-dist/legacy/web/images/annotation-*.svg'
], {
  query: '?url&no-inline',
  import: 'default',
  eager: true,
  exhaustive: true
});

const ASSET_FOLDERS: {[folder: string]: PdfAssetKind} = {
  cmaps: 'cMapUrl',
  standard_fonts: 'standardFontDataUrl',
  wasm: 'wasmUrl',
  images: 'imageResourcesPath'
};

// a Map, not an object: the kind comes from the frame and must not reach `constructor` or `__proto__`
const ASSETS: Map<PdfAssetKind, Map<string, string>> = new Map();
for(const path in ASSET_URLS) {
  const [folder, filename] = path.split('/').slice(-2);
  const kind = ASSET_FOLDERS[folder];
  if(!ASSETS.has(kind)) ASSETS.set(kind, new Map());
  ASSETS.get(kind).set(filename, ASSET_URLS[path]);
}

const fetchText = (url: string, signal?: AbortSignal) => fetchArrayBuffer(url, signal).then((buffer) => new TextDecoder().decode(buffer));

// The dev server rewrites the dynamic imports of a module it serves through `/@vite/client`, which
// a blob: module in the frame cannot load; `?raw` hands the files over as they ship. A build serves
// them untouched, and this branch is gone from it.
const DEV_SOURCES = import.meta.env.DEV ? [
  () => import('pdfjs-dist/legacy/build/pdf.min.mjs?raw'),
  () => import('pdfjs-dist/legacy/web/pdf_viewer.mjs?raw'),
  () => import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?raw'),
  () => import('pdfjs-dist/legacy/web/pdf_viewer.css?raw')
] : undefined;

/**
 * Chromium does not start a module worker from a blob: URL in an opaque origin (a classic one it
 * does), so the worker module becomes a classic script. Its one export goes — the worker starts
 * itself from a static block — and the `import.meta.url` of the decoders' emscripten glue, read
 * only to find files that are handed over instead, becomes the script's own URL.
 */
// pdf.js leaves out an image over `maxImageSize` with only a warning in the worker's console (`console.warn`): caught
// there and posted to the frame (whose pdf.js takes no message of another shape), so that the reader can be told
export const IMAGE_LEFT_OUT_WARNING = 'Image exceeded maximum allowed size';
// and an image it cannot decode (a damaged one, or its decoder not running) the same way: the page is drawn without it
export const IMAGE_UNDECODED_WARNING = 'Unable to decode';
const WORKER_PRELUDE = `{const warn = console.warn; console.warn = function(...args) {` +
  `const text = String(args[0]);` +
  `if(text.includes(${JSON.stringify(IMAGE_LEFT_OUT_WARNING)})) self.postMessage({imageLeftOut: true});` +
  `else if(text.includes(${JSON.stringify(IMAGE_UNDECODED_WARNING)})) self.postMessage({partLeftOut: true});` +
  `return warn.apply(this, args);};}\n`;

function toClassicWorker(source: string) {
  const classic = WORKER_PRELUDE + source
  .replace(/\bimport\.meta\.url\b/g, 'self.location.href')
  .replace(/\bexport\s*\{\s*WorkerMessageHandler\s*\}\s*;?\s*$/, '');
  if(/\bimport\.meta\b|\bexport\s*\{/.test(classic)) {
    throw new Error('pdf.js worker cannot run as a classic script');
  }

  return classic;
}

/** The viewer itself: library, worker, components and their styles; `signal` calls the fetches off. */
export function fetchPdfViewerCode(signal?: AbortSignal) {
  const sources = DEV_SOURCES ?
    DEV_SOURCES.map((load) => load().then(({default: source}) => source)) :
    [libUrl, viewerUrl, workerUrl, cssUrl].map((url) => fetchText(url, signal));
  return Promise.all(sources).then(([lib, viewer, worker, css]) => {
    const encode = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer;
    return {lib: encode(lib), viewer: encode(viewer), worker: encode(toClassicWorker(worker)), css: encode(css)};
  });
}

/** A file pdf.js asked for by name; `undefined` when there is no such file. */
export function fetchPdfAsset(kind: PdfAssetKind, filename: string, signal?: AbortSignal): Promise<ArrayBuffer | undefined> {
  const url = ASSETS.get(kind)?.get(filename);
  return url ? fetchArrayBuffer(url, signal) : Promise.resolve(undefined);
}
