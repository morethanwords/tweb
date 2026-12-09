/*
 * The two documents the PDF viewer lives in.
 *
 * The viewer (frame.ts) runs in a sandboxed srcdoc frame: an opaque origin, so whatever runs there
 * — pdf.js, or code a malicious file manages to run through a pdf.js bug — reaches nothing of the
 * app's. Its own CSP takes away the network (no fetch, image, font or style from anywhere) and
 * lets only the inline bootstrap and the blob: modules it builds run.
 *
 * One way out is left that neither the sandbox nor the frame's own CSP closes: the frame may
 * navigate ITSELF (`location = …`, a meta refresh), and that request would carry the user's IP to
 * whoever wrote the file. Only the `frame-src` of the document that holds the frame governs that,
 * and the app's own policy (index.html) leaves frames open: mini apps, games and payment forms need
 * them. Hence the jail: a document between the two that holds nothing but that policy.
 *
 * Both documents are srcdoc ones, so each holds the app's policy as well as its own, and a load
 * passes only if every one of them lets it: whatever the viewer loads must pass the app's too.
 * `src/tests/pdfViewerFrame.test.ts` checks that it still does.
 *
 * What it does not close, measured in all three engines: WebKit opens a connection for a
 * `<link rel=preconnect>` whatever the CSP says (Chromium and Firefox do not). Reaching it takes a
 * pdf.js bug that lets a file put markup or code into the frame; pdf.js itself never writes one.
 */
import pdfFrameMain from '@components/pdfViewer/frame';
import sha256 from '@lib/crypto/utils/sha256';
import bytesToBase64 from '@helpers/bytes/bytesToBase64';
import {escapeHtmlQuotes} from '@helpers/string/encodeEntities';

const INNER_CSP = [
  `default-src 'none'`,
  `script-src %SCRIPT_HASH% blob: 'wasm-unsafe-eval'`, // the worker inherits it: wasm decoders
  `worker-src blob:`,
  `style-src 'unsafe-inline'`, // pdf.js positions every glyph of the text layer inline; its stylesheet goes in as text
  `img-src blob: data:`,
  `font-src blob: data:`,
  `base-uri 'none'`,
  `form-action 'none'`
].join('; ');

const INNER_STYLE = `
html, body {
  margin: 0;
  height: 100%;
  overflow: hidden;
  background: var(--viewer-background);
}

#viewerContainer {
  position: absolute;
  inset: 0;
  overflow: auto;
  outline: none;
  touch-action: pan-x pan-y;
  scrollbar-width: thin;
}

/* a tab stop with the app's keyboard layer on: seen holding the focus, within the frame's bounds */
#viewerContainer:focus-visible {
  outline: 2px solid Highlight;
  outline-offset: -2px;
}

/* pdf.js leaves room for its page borders when it fits the width; a shadow takes their place. As much room above the
   first page as below the last one (its margin and this). The id outranks pdf_viewer.css, which comes later. */
#viewerContainer .pdfViewer {
  padding: 20px 0 8px;
}

#viewerContainer .pdfViewer .page {
  margin: 0 auto 12px;
  border: none;
  box-shadow: 0 1px 4px rgba(0, 0, 0, .2);
}

/* a link's preview (iOS Safari's long press) would load the destination before the app has asked about it */
.annotationLayer a {
  -webkit-touch-callout: none;
}

/* its spinner is an image by URL, which the frame may not load; the app shows its own */
#viewerContainer .pdfViewer .page.loadingIcon::after {
  background: none;
}
`;

// where each viewer's token goes into the markup built once for all of them; the script reads it from there, so
// its hash stays the same
const TOKEN_PLACEHOLDER = '%VIEWER_TOKEN%';

let innerPromise: Promise<string>;
/** The viewer's own document: built once — it only depends on the code. */
function getInnerHtml() {
  return innerPromise ??= (async() => {
    // `</script` cannot end up inside the script by accident: only in a string or a regex, where
    // `<\/` means the same
    const script = `(${pdfFrameMain.toString()})();`.replace(/<\/(script)/gi, '<\\/$1');
    const hash = bytesToBase64(await sha256(script));

    return `<!doctype html><html><head><meta charset="utf-8">` +
      `<meta http-equiv="Content-Security-Policy" content="${INNER_CSP.replace('%SCRIPT_HASH%', `'sha256-${hash}'`)}">` +
      // a link on the page must not have its host looked up just for being there
      `<meta http-equiv="x-dns-prefetch-control" content="off">` +
      `<meta name="viewer-token" content="${TOKEN_PLACEHOLDER}">` +
      `<style>${INNER_STYLE}</style></head>` +
      `<body><div id="viewerContainer"><div id="viewer" class="pdfViewer"></div></div>` +
      `<script>${script}</script></body></html>`;
  })();
}

/**
 * The jail's markup, with the viewer's inside; `title` names the nested frame too, and `token` is what the viewer takes
 * its `init` by (`PdfFrameInit`).
 */
export default async function getPdfJailHtml(title: string, token: string) {
  const inner = (await getInnerHtml()).replace(TOKEN_PLACEHOLDER, escapeHtmlQuotes(token));
  return `<!doctype html><html><head><meta charset="utf-8">` +
    `<meta http-equiv="Content-Security-Policy" content="frame-src 'none'">` +
    `<style>html, body, iframe { display: block; margin: 0; border: 0; width: 100%; height: 100%; overflow: hidden; }</style></head>` +
    `<body><iframe sandbox="allow-scripts" title="${escapeHtmlQuotes(title)}" srcdoc="${escapeHtmlQuotes(inner)}"></iframe></body></html>`;
}
