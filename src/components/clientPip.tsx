/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import DOCUMENT_PICTURE_IN_PICTURE_SUPPORTED from '@environment/documentPictureInPictureSupport';
import {setAppWindow, getOverlayRoot} from '@helpers/appWindow';
import {canvasToOptionalBlob} from '@helpers/canvas/canvasToBlob';
import drawToCanvas from '@helpers/canvas/drawToCanvas';
import mirrorDocumentStyles from '@helpers/dom/mirrorDocumentStyles';
import onImageSettled from '@helpers/dom/onImageSettled';
import {createObjectURL, revokeObjectURL} from '@helpers/objectUrlScope';
import shouldSnapshotImage from '@components/mediaViewer/shouldSnapshotImage';
import getMediaViewerSnapshotSize from '@components/mediaViewer/snapshotSize';
import appChatBackground from '@components/chat/bubbles/chatBackground';
import {delegateEvents, render} from 'solid-js/web';
import {MOUNT_CLASS_TO} from '@config/debug';
import {logger} from '@lib/logger';
import ClientPipPlaceholder from '@components/clientPipPlaceholder';

const log = logger('CLIENT-PIP');

// The whole IM page (`.whole.page-chats` → #main-columns → the sidebars/list/chat). Moving this whole
// subtree — not just #main-columns — keeps every `.page-chats`-scoped and `body.*`-scoped layout rule
// matching (the columns collapse if #main-columns is orphaned from its .page-chats ancestor).
const APP_ROOT_ID = 'page-chats';
const PIP_WIDTH = 430;
const PIP_HEIGHT = 760;
// How much larger than in the window it leaves an image may be shown in the other: a photo of a chat, in the tab
const IMAGE_GROWTH = 1.5;

type PipState = {
  pipWindow: Window,
  moved: {node: Element, placeholder: Comment}[],
  placeholderScreen: HTMLElement,
  disposePlaceholder: () => void,
  disposeStyles: () => void,
  restoreDelegation: () => void,
  cleanup: () => void
};

let state: PipState | undefined;
const getState = (): PipState | undefined => state;

export function isClientPipOpen() {
  return !!state;
}

function keepImage(image: HTMLImageElement) {
  if(!shouldSnapshotImage(image)) return;

  const {src, naturalWidth, naturalHeight} = image;
  const {width, height} = getMediaViewerSnapshotSize({
    // A hidden image has no box to go by
    width: image.offsetWidth * IMAGE_GROWTH || naturalWidth,
    height: image.offsetHeight * IMAGE_GROWTH || naturalHeight,
    sourceWidth: naturalWidth,
    sourceHeight: naturalHeight,
    devicePixelRatio: window.devicePixelRatio
  });
  const canvas = drawToCanvas(image, width, height);
  onImageSettled(image, async(loaded) => {
    if(loaded) return;

    // WebP: several times faster to encode than PNG, and the image is empty until it is
    const blob = await canvasToOptionalBlob(canvas, 'image/webp', .95);
    if(!blob || image.src !== src) return;
    const url = createObjectURL(blob);
    onImageSettled(image, () => revokeObjectURL(url));
    image.src = url;
  });
}

/**
 * An image loads its `src` again in the document it is moved to, and comes out empty if that is a blob URL revoked since.
 * Called before the images of `win` leave it: the ones that fail to load there are given the picture they showed here.
 * Only while the app's window is the tab: the pictures are drawn in its document, and the PiP one may close while they are encoded.
 */
function keepImages(win: Window) {
  try {
    win.document.querySelectorAll('img').forEach(keepImage);
  } catch(err) {
    log.error('keeping the images failed', err);
  }
}

export function moveAppToWindow(pipWindow: Window, onReturn: () => void = moveAppBack): boolean {
  if(state) return false;
  const appRoot = document.getElementById(APP_ROOT_ID);
  if(!appRoot) return false;

  const doc = pipWindow.document;
  const disposeStyles = mirrorDocumentStyles(document, doc);

  const reset = doc.createElement('style');
  reset.textContent = 'html,body{margin:0;padding:0;width:100%;height:100%;overflow:clip}';
  doc.head.append(reset);
  doc.title = document.title;

  // Solid delegates onClick/onInput/etc. to the MAIN document (`delegateEvents` defaults to
  // `window.document`), running ONE handler that walks up from the target to the node's `$$click`
  // prop. The moved nodes keep those props, but the handler isn't on the pip document — so every
  // Solid `onClick` is dead in the pip until we install the same delegated handlers there. (The
  // event-name Set lives at the documented `_$DX_DELEGATE` key.)
  // Modules loaded later (a lazy popup, a tab) delegate their own events on the main document only, so
  // every name the main document gets from now on is delegated in the pip document too.
  // Before the app's window changes: the listeners that follow it (bindActiveWindowListener) come after these there, as
  // in the tab, where the app delegates as its modules load — Electron's link opener acts on a click nothing took.
  delegateEvents([], document);
  const delegated = (document as any)['_$DX_DELEGATE'] as Set<string>;
  delegateEvents([...delegated], doc);
  const mainAdd = delegated.add;
  delegated.add = function(this: Set<string>, name: string) {
    const result = mainAdd.call(this, name);
    delegateEvents([name], doc);
    return result;
  };
  const restoreDelegation = () => {
    delete (delegated as any).add;
  };

  keepImages(window);

  // Point the metrics layer (windowSize / mediaSizes / updateColumnWidths / --vh) at the pip window
  // BEFORE the move, so the very first layout pass sizes for the pip viewport instead of the tab's.
  setAppWindow(pipWindow);

  const moved: {node: Element, placeholder: Comment}[] = [];
  // Move the body-level overlay roots with the chat shell so menus and popups have their hosts in the PiP document.
  Array.from(document.body.children).forEach((node) => {
    if(node.tagName === 'SCRIPT') return;
    if((node as HTMLIFrameElement).contentWindow === pipWindow) return;
    const placeholder = document.createComment('client-pip');
    node.before(placeholder);
    doc.body.append(node);
    moved.push({node, placeholder});
  });

  const placeholderScreen = document.createElement('div');
  document.body.append(placeholderScreen);
  const disposePlaceholder = render(() => <ClientPipPlaceholder onReturn={onReturn} />, placeholderScreen);

  state = {pipWindow, moved, placeholderScreen, disposePlaceholder, disposeStyles, restoreDelegation, cleanup: () => {}};

  // Rebuild the wallpaper renderer after crossing documents because its canvas does not survive the move.
  appChatBackground.reRender();

  return true;
}

/**
 * A link's inline `onclick` (`showMaskedAlert(this)`) first pressed in the pip was compiled as the pip window's code,
 * which goes with that window, and the browser would leave the click to the link from then on. Set anew, it compiles as
 * the tab's at its next press.
 */
function rearmInlineClickHandlers(root: Element) {
  root.querySelectorAll('[onclick]').forEach((element) => {
    const onclick = element.getAttribute('onclick');
    if(onclick !== null) element.setAttribute('onclick', onclick);
  });
}

export function moveAppBack(): void {
  if(!state) return;
  const {pipWindow, moved, placeholderScreen, disposePlaceholder, disposeStyles, restoreDelegation, cleanup} = state;
  const movedNodes = new Set(moved.map(({node}) => node));
  // Collect overlays created after entering PiP so open UI returns with the app instead of being lost with the window.
  let transientNodes: Element[] = [];
  try {
    transientNodes = Array.from(pipWindow.document.body.children)
    .filter((node) => !movedNodes.has(node));
  } catch{}

  cleanup();
  restoreDelegation();
  disposePlaceholder();
  placeholderScreen.remove();
  setAppWindow(window);
  keepImages(pipWindow);
  moved.forEach(({node, placeholder}) => {
    placeholder.replaceWith(node);
    rearmInlineClickHandlers(node);
  });
  // only what is still there: a root torn down by the window change above (a closing peek) stays gone
  transientNodes.forEach((node) => {
    if(node.isConnected) {
      document.body.append(node);
      rearmInlineClickHandlers(node);
    }
  });

  appChatBackground.reRender();

  disposeStyles();
  state = undefined;
}

export function closeClientPip(): void {
  const pipWindow = state?.pipWindow;
  moveAppBack();
  try {
    pipWindow?.close();
  } catch{}
}

/**
 * Pop the whole client out into an always-on-top Document Picture-in-Picture window. MUST be called
 * from a user gesture (the topbar button) so `requestWindow` is permitted. Auto-returns: once the tab
 * has actually been left and is then re-shown, the app moves back and the pip closes.
 */
export default async function openClientPip(): Promise<void> {
  if(!DOCUMENT_PICTURE_IN_PICTURE_SUPPORTED) return;
  if(state) {
    try {
      state.pipWindow.focus();
    } catch{}
    return;
  }

  let pipWindow: Window;
  try {
    pipWindow = await window.documentPictureInPicture!.requestWindow({width: PIP_WIDTH, height: PIP_HEIGHT});
  } catch(err) {
    log.error('requestWindow failed', err);
    return;
  }

  const closePip = () => {
    moveAppBack();
    try {
      pipWindow.close();
    } catch{}
  };

  const currentState = moveAppToWindow(pipWindow, closePip) ? getState() : undefined;
  if(!currentState) {
    try {
      pipWindow.close();
    } catch{}
    return;
  }

  let leftTab = false;
  const onVisibility = () => {
    if(document.visibilityState === 'hidden') leftTab = true;
    else if(leftTab) closePip();
  };

  currentState.cleanup = () => {
    document.removeEventListener('visibilitychange', onVisibility);
    pipWindow.removeEventListener('pagehide', closePip);
  };

  document.addEventListener('visibilitychange', onVisibility);
  pipWindow.addEventListener('pagehide', closePip);
}

MOUNT_CLASS_TO && ((MOUNT_CLASS_TO as any).clientPip = {moveAppToWindow, moveAppBack, closeClientPip, openClientPip, isClientPipOpen, getOverlayRoot});
