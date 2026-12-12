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

/**
 * How much of `element` its scrolling area shows and, when the area cuts it, the clip (viewport px) that lets what
 * opens from it grow out from under the edges. In a chat the area is the bubbles' viewport between the topbar and
 * the input, not the scrollable. An element a box inside the area hides whole counts as off screen.
 */
export function getMediaSourceClip(element: HTMLElement, rect: DOMRectMinified = element.getBoundingClientRect()) {
  const overflowElement = findUpClassName(element, 'scrollable');
  if(!overflowElement) {
    return {};
  }

  let overflowRect: DOMRectMinified;
  // only the bubbles run on under the topbar and the input; the chat's panels scroll in areas of their own
  const bubblesViewport = findUpClassName(overflowElement, 'bubbles') &&
    findUpClassName(element, 'chat')?.querySelector<HTMLElement>(':scope > .bubbles-viewport');
  if(bubblesViewport) {
    const baseRect = overflowElement.getBoundingClientRect();
    const viewportRect = bubblesViewport.getBoundingClientRect();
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

  const insets = visibleRect && (visibleRect.overflow.vertical || visibleRect.overflow.horizontal) ?
    getMediaViewerClipInsets({visibleRect, viewportWidth: windowSize.width, viewportHeight: windowSize.height}) :
    undefined;
  const clipPath = insets && insetClipPathOf(insets);
  const canCloseInto = !!visibleRect && visibleRect.overflow.vertical !== 2 && visibleRect.overflow.horizontal !== 2;
  return {overflowElement, visibleRect, insets, clipPath, canCloseInto};
}
