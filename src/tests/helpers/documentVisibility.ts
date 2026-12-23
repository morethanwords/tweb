/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2026 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

export function setDocumentVisibility(state: DocumentVisibilityState, dispatch?: boolean) {
  Object.defineProperty(document, 'visibilityState', {configurable: true, get: () => state});
  if(dispatch) document.dispatchEvent(new Event('visibilitychange'));
}

export function resetDocumentVisibility() {
  delete (document as any).visibilityState;
}
