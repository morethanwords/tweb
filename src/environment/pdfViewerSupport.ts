// The PDF viewer: pdf.js sizes each page by CSS `round()` (Chrome 125+, Firefox 118+, Safari 15.4+), its touch handling
// joins signals by `AbortSignal.any` (Chrome 116+, Firefox 124+, Safari 17.4+), and it decodes a scan's images (JBIG2,
// JPEG 2000) by WebAssembly, whose script fallbacks the frame cannot load (a policy or iOS's Lockdown Mode turns it off).
// Where one is missing the pages keep the stylesheet's own size whatever the zoom, the viewer does not start, or a scan
// shows blank: a PDF is downloaded there, as any other file is.
const IS_PDF_VIEWER_SUPPORTED = typeof CSS !== 'undefined' && !!CSS.supports?.('width', 'round(down, 1px, 1px)') &&
  typeof AbortSignal !== 'undefined' && typeof AbortSignal.any === 'function' &&
  typeof WebAssembly === 'object' && typeof WebAssembly.instantiate === 'function';

export default IS_PDF_VIEWER_SUPPORTED;
