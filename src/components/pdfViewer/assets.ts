/*
 * pdf.js and the files it asks for by name, as URLs on the app's own origin: the frame has no network, so the app fetches each one and hands the bytes over.
 * The legacy build, not the modern one, which calls the newest built-ins (`Map#getOrInsertComputed`, `Math.sumPrecise`) unguarded.
 */
import libUrl from 'pdfjs-dist/legacy/build/pdf.min.mjs?url';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import viewerUrl from 'pdfjs-dist/legacy/web/pdf_viewer.mjs?url';
import cssUrl from 'pdfjs-dist/legacy/web/pdf_viewer.css?url';
import type {PdfAssetKind} from '@components/pdfViewer/protocol';
import fetchArrayBuffer from '@helpers/fetchArrayBuffer';

// `exhaustive` lets the glob into node_modules, `no-inline` keeps the small files out of this chunk. Of the decoders only the images':
// colour profiles need a synchronous fetch the frame cannot make, and scripting stays off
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

// the dev server rewrites a served module's dynamic imports through `/@vite/client`, which a blob: module in the frame cannot load; `?raw` hands the files over as they ship
const DEV_SOURCES = import.meta.env.DEV ? [
  () => import('pdfjs-dist/legacy/build/pdf.min.mjs?raw'),
  () => import('pdfjs-dist/legacy/web/pdf_viewer.mjs?raw'),
  () => import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?raw'),
  () => import('pdfjs-dist/legacy/web/pdf_viewer.css?raw')
] : undefined;

/** Chromium does not start a module worker from a blob: URL in an opaque origin (a classic one it does), so the worker module becomes a classic script: its one export goes and the decoders' `import.meta.url` becomes the script's own URL */
// pdf.js leaves out an image over `maxImageSize` with only a `console.warn` in the worker: caught there and posted to the frame
// (whose pdf.js takes no message of another shape), so that the reader can be told; an image it cannot decode the same way
export const IMAGE_LEFT_OUT_WARNING = 'Image exceeded maximum allowed size';
export const IMAGE_UNDECODED_WARNING = 'Unable to decode';
const WORKER_PRELUDE = `{const warn = console.warn; console.warn = function(...args) {` +
  `const text = String(args[0]);` +
  `if(text.includes(${JSON.stringify(IMAGE_LEFT_OUT_WARNING)})) self.postMessage({imageLeftOut: true});` +
  `else if(text.includes(${JSON.stringify(IMAGE_UNDECODED_WARNING)})) self.postMessage({partLeftOut: true});` +
  `return warn.apply(this, args);};}\n`;

// The worker starts itself in a static block, so removing its export is safe. The app supplies the decoder files its import.meta.url would locate.
function toClassicWorker(source: string) {
  const classic = WORKER_PRELUDE + source
  .replace(/\bimport\.meta\.url\b/g, 'self.location.href')
  .replace(/\bexport\s*\{\s*WorkerMessageHandler\s*\}\s*;?\s*$/, '');
  if(/\bimport\.meta\b|\bexport\s*\{/.test(classic)) {
    throw new Error('pdf.js worker cannot run as a classic script');
  }

  return classic;
}

export function fetchPdfViewerCode(signal?: AbortSignal) {
  const sources = DEV_SOURCES ?
    DEV_SOURCES.map((load) => load().then(({default: source}) => source)) :
    [libUrl, viewerUrl, workerUrl, cssUrl].map((url) => fetchText(url, signal));
  return Promise.all(sources).then(([lib, viewer, worker, css]) => {
    const encode = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer;
    return {lib: encode(lib), viewer: encode(viewer), worker: encode(toClassicWorker(worker)), css: encode(css)};
  });
}

export function fetchPdfAsset(kind: PdfAssetKind, filename: string, signal?: AbortSignal): Promise<ArrayBuffer | undefined> {
  const url = ASSETS.get(kind)?.get(filename);
  return url ? fetchArrayBuffer(url, signal) : Promise.resolve(undefined);
}
