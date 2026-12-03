/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2026 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

/** `document.visibilityState` as the test has it; `dispatch` tells the document's listeners too */
export function setDocumentVisibility(state: DocumentVisibilityState, dispatch?: boolean) {
  Object.defineProperty(document, 'visibilityState', {configurable: true, get: () => state});
  if(dispatch) document.dispatchEvent(new Event('visibilitychange'));
}

/** jsdom's own again */
export function resetDocumentVisibility() {
  delete (document as any).visibilityState;
}
