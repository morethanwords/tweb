import bytesToHex from '@helpers/bytes/bytesToHex';
import {randomBytes} from '@helpers/random';

export type PdfAssetKind = 'cMapUrl' | 'standardFontDataUrl' | 'wasmUrl' | 'imageResourcesPath';

// left and top locate the panel's upper-left corner in the PDF page's own coordinate system, independent of zoom.
export type PdfViewPosition = {page: number, top: number, left: number};

export type PdfFindCount = {current: number, total: number};

export type PdfFrameInit = {
  type: 'init',
  // the token written into the frame's markup, which no other page can read: it tells the app's `init` from anyone else's (not the sender,
  // which is the tab even after the client has moved into a PiP window)
  token: string,
  lib: ArrayBuffer,
  viewer: ArrayBuffer,
  worker: ArrayBuffer,
  css: ArrayBuffer,
  data: ArrayBuffer,
  background: string,
  a11y: boolean,
  view?: PdfViewPosition,
  scale?: number
};

export type PdfHostMessage =
  | {type: 'asset', id: number, data?: ArrayBuffer} // no data — there is no such file
  | {type: 'find', query: string, again?: boolean, previous?: boolean}
  | {type: 'theme', background: string}
  | {type: 'zoom', bigger: boolean}
  | {type: 'focus'}
  | {type: 'reveal'}; // the match selected while the document was out of sight is gone to (not the next one)

export type PdfFrameMessage =
  | {type: 'asset', id: number, kind: PdfAssetKind, filename: string}
  | {type: 'started'}
  | {type: 'ready', pages: number, page: number}
  | {type: 'rendered'}
  | {type: 'page', page: number}
  | ({type: 'view'} & PdfViewPosition)
  | {type: 'scale', scale: number, auto: boolean} // 1 — the page at its own size; auto — fitted to the panel
  | {type: 'scroll'}
  | {type: 'imageLeftOut'}
  | {type: 'pageFailed'} // a page after the first could not be drawn (the first one's failure is an `error`)
  | {type: 'link', url: string}
  | {type: 'escape'} // pressed in the document and taken by nothing there: the app's own Escape
  | {type: 'search'} // Ctrl+F pressed in the document: the browser's own find sees only the pages drawn
  | ({type: 'found', query: string, selected?: boolean} & PdfFindCount) // the query counted (`selected`: a match gone to)
  | {type: 'error', message: string, password?: boolean};

/*
 * The messages between a PDF's browser tab (tab.tsx) and the app's tab that opened it (newTab.ts), posted to each other's window; each names the
 * tab by the token in its address and takes only what comes from the other's window, of this origin. The opener speaks first: the tab has no link
 * back to it (window.opener).
 */
export type PdfTabFileInfo = {
  title: string,
  fileName: string,
  ipRevealing?: boolean // the file saved reaches the network when opened from the disk: its Download says so
};

export type PdfTabMessage =
  | {type: 'pdfTabHello', token: string}
  | {type: 'pdfTabLoading', token: string}
  | {type: 'pdfTabInUse', token: string, inUse: boolean}
  | ({type: 'pdfTabFile', token: string, data: Blob} & PdfTabFileInfo)
  | {type: 'pdfTabGone', token: string};

export const PDF_TAB_TOKEN_KEY = 'tgPdfTabToken';
// answered at the word, which no timer of the opener's waits for: a background tab's are put off up to a minute
export const PDF_TAB_CHANNEL = 'tweb-pdf-tab';
export type PdfTabChannelEvents = {up: string};
// a tab not among them any more (let go of, or its opener gone without a word) shows its file no more
export const PDF_TAB_WATCHED_KEY = 'tgPdfTabsWatched';

export function makePdfToken() {
  return bytesToHex(randomBytes(16));
}

export function isPdfTabMessage(e: MessageEvent<PdfTabMessage>, source: Window, token: string) {
  return !!source && e.source === source && e.origin === location.origin && e.data?.token === token;
}
