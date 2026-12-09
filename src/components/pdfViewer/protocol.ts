/*
 * The messages between the app and the PDF viewer's frame (frame.ts). The app opens the
 * conversation with `init` on the frame window, handing it one end of a MessageChannel;
 * everything after that goes over the port.
 */
import bytesToHex from '@helpers/bytes/bytesToHex';
import {randomBytes} from '@helpers/random';

/** What pdf.js asks for by name and cannot fetch itself: the frame has no network. */
export type PdfAssetKind = 'cMapUrl' | 'standardFontDataUrl' | 'wasmUrl' | 'imageResourcesPath';

/** Where the reader is: the page, and the point of it at the panel's top left, in the page's own units. */
export type PdfViewPosition = {page: number, top: number, left: number};

/** Where a search stands: the match shown, counted from 1, of how many. */
export type PdfFindCount = {current: number, total: number};

export type PdfFrameInit = {
  type: 'init',
  // * the one the app wrote into the frame's markup, which no other page can read: it is what tells the app's
  // * `init` from anyone else's — not the sender, which is the tab even after the client has moved into a PiP window
  token: string,
  lib: ArrayBuffer,
  viewer: ArrayBuffer,
  worker: ArrayBuffer,
  css: ArrayBuffer,
  data: ArrayBuffer,
  background: string,
  a11y: boolean, // the app's keyboard layer is on (`?a11y=1`)
  // * where the reader was, when the frame loads again (the client moved into or out of a PiP window, a document let go
  // * of out of sight): the place, and the zoom when it was the reader's own rather than fitted
  view?: PdfViewPosition,
  scale?: number
};

export type PdfHostMessage =
  | {type: 'asset', id: number, data?: ArrayBuffer} // no data — there is no such file
  | {type: 'find', query: string, again?: boolean, previous?: boolean}
  | {type: 'theme', background: string}
  | {type: 'zoom', bigger: boolean} // a step, as the menu's A and A make it
  | {type: 'focus'} // the keyboard goes back to the document (it is a tab stop with `a11y`)
  | {type: 'reveal'}; // the match selected while the document was out of sight is gone to (not the next one)

export type PdfFrameMessage =
  | {type: 'asset', id: number, kind: PdfAssetKind, filename: string}
  | {type: 'started'} // `init` taken: the app waits no longer to hear that the frame lives
  | {type: 'ready', pages: number, page: number} // * the pages laid out, and the one the view is on
  | {type: 'rendered'}
  | {type: 'page', page: number}
  | ({type: 'view'} & PdfViewPosition) // where the reader is now
  | {type: 'scale', scale: number, auto: boolean} // 1 — the page at its own size; auto — fitted to the panel
  | {type: 'scroll'}
  | {type: 'imageLeftOut'} // an image too large to draw was left out of a page
  | {type: 'pageFailed'} // a page after the first could not be drawn (the first one's failure is an `error`)
  | {type: 'link', url: string}
  | {type: 'escape'} // pressed in the document and taken by nothing there: the app's own Escape
  | ({type: 'found', query: string, selected?: boolean} & PdfFindCount) // the query counted (`selected`: a match gone to)
  | {type: 'error', message: string, password?: boolean};

/*
 * The messages between a PDF's browser tab of its own (tab.tsx) and the app's tab that opened it (newTab.ts), posted to
 * each other's window. Each names the tab by the token in its address, and each side takes only what comes from the
 * other's window, of this origin. The opener speaks first: the tab has no link back to it (window.opener), and learns of
 * it from its first word.
 */
export type PdfTabFileInfo = {
  title: string, // the file's name, as the tab is called
  fileName: string, // what its Download saves it as
  ipRevealing?: boolean // the file saved reaches the network when opened from the disk: its Download says so
};

export type PdfTabMessage =
  | {type: 'pdfTabHello', token: string} // the tab asks again (back from the back/forward cache)
  | {type: 'pdfTabLoading', token: string} // the file is there, its bytes on their way
  | {type: 'pdfTabInUse', token: string, inUse: boolean} // the tab has the focus, or has lost it: the app is in use
  | ({type: 'pdfTabFile', token: string, data: Blob} & PdfTabFileInfo) // * (the same bytes, not a copy of them)
  | {type: 'pdfTabGone', token: string}; // the file is not there for the tab any more

// * the property of the tab's window that holds its token, once its page listens: the opener answers that page
export const PDF_TAB_TOKEN_KEY = 'tgPdfTabToken';
// * the site's channel a tab says on that its page has come up and listens (`up`, its token), for the opener to answer it
// * then: at the word, which no timer of the opener's waits for - a background tab's are put off up to a minute (the app
// * in a Document PiP window long enough)
export const PDF_TAB_CHANNEL = 'tweb-pdf-tab';
export type PdfTabChannelEvents = {up: string};
// * the property of the opener's window that holds the tokens of the tabs it watches over (a Set): a tab not among them
// * any more - let go of, or its opener gone without a word (a browser unloading it to save memory) - shows its file no
// * more
export const PDF_TAB_WATCHED_KEY = 'tgPdfTabsWatched';

/** A token no other page can guess: a frame's (PdfFrameInit) or a tab's of its own (PdfTabMessage) */
export function makePdfToken() {
  return bytesToHex(randomBytes(16));
}

/** A message of the tab's conversation from `source` (the other side's window), of this origin, about this tab */
export function isPdfTabMessage(e: MessageEvent<PdfTabMessage>, source: Window, token: string) {
  return !!source && e.source === source && e.origin === location.origin && e.data?.token === token;
}
