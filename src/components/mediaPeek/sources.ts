import type {MediaPeekSource} from '@components/mediaPeek';

/**
 * What a peek shows for media with no message of its own (an Instant View page's photos and videos).
 * A module of its own, so the page does not pull in the peek.
 */
const sources: WeakMap<Element, () => MediaPeekSource> = new WeakMap();

export function registerMediaPeekSource(element: HTMLElement, getSource: () => MediaPeekSource) {
  sources.set(element, getSource);
}

export function findRegisteredMediaPeekElement(target: HTMLElement) {
  for(let element = target; element; element = element.parentElement) {
    if(sources.has(element)) {
      return element;
    }
  }
}

export function getRegisteredMediaPeekSource(element: HTMLElement) {
  return sources.get(element)?.();
}
