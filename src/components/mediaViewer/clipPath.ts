import findUpClassName from '@helpers/dom/findUpClassName';
import getVisibleRect from '@helpers/dom/getVisibleRect';
import windowSize from '@helpers/windowSize';
import {insetClipPathOf} from '@helpers/dom/boxGeometry';

type MediaViewerVisibleRect = {
  rect: {
    top: number,
    right: number,
    bottom: number,
    left: number
  },
  overflow: {
    top: boolean,
    right: boolean,
    bottom: boolean,
    left: boolean
  }
};

export function getMediaViewerClipInsets(options: {
  visibleRect: MediaViewerVisibleRect,
  viewportWidth: number,
  viewportHeight: number
}) {
  const {visibleRect, viewportWidth, viewportHeight} = options;
  const {rect, overflow} = visibleRect;

  // mask only the sides a clipping ancestor hides: the thumbnail's other edges would trap the growing mover inside its source rect
  return {
    top: overflow.top ? Math.max(0, rect.top) : 0,
    right: overflow.right ? Math.max(0, viewportWidth - rect.right) : 0,
    bottom: overflow.bottom ? Math.max(0, viewportHeight - rect.bottom) : 0,
    left: overflow.left ? Math.max(0, rect.left) : 0
  };
}

export default function getMediaViewerClipPath(options: Parameters<typeof getMediaViewerClipInsets>[0]) {
  return insetClipPathOf(getMediaViewerClipInsets(options));
}

function isClippedAway(element: HTMLElement, rect: DOMRectMinified, boundary: HTMLElement) {
  for(let ancestor = element; ancestor && ancestor !== boundary; ancestor = ancestor.parentElement) {
    // * a box clips at its padding edge, inside the borders: a slideshow's next slide starts on its border
    const {left, top} = ancestor.getBoundingClientRect();
    const clipLeft = left + ancestor.clientLeft;
    const clipTop = top + ancestor.clientTop;
    const shownWidth = Math.min(rect.right, clipLeft + ancestor.clientWidth) - Math.max(rect.left, clipLeft);
    const shownHeight = Math.min(rect.bottom, clipTop + ancestor.clientHeight) - Math.max(rect.top, clipTop);
    if(shownWidth >= 1 && shownHeight >= 1) {
      continue;
    }

    if(window.getComputedStyle(ancestor).overflow !== 'visible') {
      return true;
    }
  }

  return false;
}

/** `fade` is the distance in viewport pixels from the top edge to full visibility. */
export type MediaSourceViewport = DOMRectMinified & {fade?: number};

/** A scrollable can extend underneath a chat's top bar and composer or the News header. */
const sourceViewports: WeakMap<HTMLElement, () => MediaSourceViewport> = new WeakMap();
export function setMediaSourceViewport(scrollable: HTMLElement, getRect: () => MediaSourceViewport) {
  sourceViewports.set(scrollable, getRect);
}

/**
 * An ancestor inside the viewport can hide the entire source. In the header fade, `insets` cuts at the start of
 * the fade but `clipPath` leaves the top edge to the mask.
 */
export function getMediaSourceClip(element: HTMLElement, rect: DOMRectMinified = element.getBoundingClientRect()) {
  const overflowElement = findUpClassName(element, 'scrollable');
  if(!overflowElement) {
    return {};
  }

  let overflowRect: DOMRectMinified, fadeFrom: number;
  const viewportRect = sourceViewports.get(overflowElement)?.();
  if(viewportRect) {
    const baseRect = overflowElement.getBoundingClientRect();
    if(viewportRect.fade && viewportRect.top >= baseRect.top) fadeFrom = viewportRect.top;
    overflowRect = {
      top: Math.max(baseRect.top, viewportRect.top),
      right: Math.min(baseRect.right, viewportRect.right),
      bottom: Math.min(baseRect.bottom, viewportRect.bottom),
      left: Math.max(baseRect.left, viewportRect.left)
    };
  }

  let visibleRect = getVisibleRect(element, overflowElement, true, rect, overflowRect);
  if(visibleRect && isClippedAway(element, rect, overflowElement)) {
    visibleRect = null;
  }

  const fade = visibleRect && fadeFrom !== undefined && rect.top < fadeFrom + viewportRect.fade ?
    {top: fadeFrom, size: viewportRect.fade} :
    undefined;
  const insets = visibleRect && (fade || visibleRect.overflow.vertical || visibleRect.overflow.horizontal) ?
    getMediaViewerClipInsets({visibleRect, viewportWidth: windowSize.width, viewportHeight: windowSize.height}) :
    undefined;
  const clipPath = insets && insetClipPathOf(fade ? {...insets, top: 0} : insets);
  const canCloseInto = !!visibleRect && visibleRect.overflow.vertical !== 2 && visibleRect.overflow.horizontal !== 2;
  return {overflowElement, visibleRect, insets, clipPath, fade, canCloseInto};
}

export function setMediaSourceClip(element: HTMLElement, clipPath = '', fade?: {top: number, size: number}, open?: boolean) {
  element.style.clipPath = clipPath;
  element.classList.toggle('is-faded', !!fade);
  if(!fade) {
    element.style.removeProperty('--media-viewer-fade-top');
    element.style.removeProperty('--media-viewer-fade-size');
    return;
  }

  element.style.setProperty('--media-viewer-fade-size', fade.size + 'px');
  element.style.setProperty('--media-viewer-fade-top', (open ? -fade.size : fade.top) + 'px');
}
