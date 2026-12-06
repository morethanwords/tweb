/*
 * The messages between the app and the PDF viewer's frame (frame.ts). The app opens the
 * conversation with `init` on the frame window, handing it one end of a MessageChannel;
 * everything after that goes over the port.
 */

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
