import noop from '@helpers/noop';
import drawMediaToCanvas from '@helpers/canvas/drawMediaToCanvas';
import shouldSnapshotImage from '@components/mediaViewer/shouldSnapshotImage';
import lottieLoader from '@lib/lottie/lottieLoader';
import type LottiePlayer from '@lib/lottie/lottiePlayer';

export type CopyPairs = Map<Element, Element>;

export default function copyElement<T extends HTMLElement>(source: T, pairs: CopyPairs = new Map()): T {
  const copy = cloneWithPairs(source, pairs);
  const hidden: Element[] = [];
  pairs.forEach((element, original) => {
    if(original === source) {
      return;
    }

    // A detached copy can lose the ancestor rules that hid its descendants, so check visibility on the original.
    if(
      original instanceof HTMLElement &&
      !original.getClientRects().length &&
      getComputedStyle(original).display !== 'contents'
    ) {
      hidden.push(element);
      pairs.delete(original);
    } else if(original instanceof HTMLCanvasElement) {
      const player = original.dataset.offscreen ? lottieLoader.getAnimation(original.parentElement) : undefined;
      if(player?.offscreen) {
        paintPlayerFrame(player, element as HTMLCanvasElement, player.curFrame);
      } else if(original.width && original.height) try {
        (element as HTMLCanvasElement).getContext('2d').drawImage(original, 0, 0);
      } catch{}
    } else if(
      original instanceof HTMLVideoElement ||
      // a picture by a worker's object URL that may be revoked by now: the original shows what it decoded, a copy
      // would load the URL anew
      (original instanceof HTMLImageElement && shouldSnapshotImage(original))
    ) {
      const frame = drawMediaToCanvas(original) || document.createElement('canvas');
      frame.className = original.className;
      frame.style.cssText = original.style.cssText;
      keepStyle(original, frame, ['width', 'height', 'object-fit', 'object-position']);
      element.replaceWith(frame);
      pairs.set(original, frame);
    }
  });
  hidden.forEach((element) => element.remove());

  dropIdentity(copy);
  return copy;
}

// Give registered elements an inert tag so a visual copy cannot mount another component or register as the original.
function cloneShallow(source: Element) {
  if(!source.localName.includes('-') || !customElements.get(source.localName)) {
    return source.cloneNode(false) as Element;
  }

  const copy = document.createElement(source.localName + '-copy');
  for(const {name, value} of Array.from(source.attributes)) {
    copy.setAttribute(name, value);
  }

  copy.style.display = getComputedStyle(source).display;
  return copy;
}

/** A deep copy, and which of its elements is which of the source's */
export function cloneWithPairs<T extends Element>(source: T, pairs: CopyPairs): T {
  const copy = cloneShallow(source) as T;
  pairs.set(source, copy);
  source.childNodes.forEach((child) => {
    copy.appendChild(child instanceof Element ? cloneWithPairs(child, pairs) : child.cloneNode(true));
  });
  return copy;
}

export function dropIdentity(copy: HTMLElement) {
  for(const element of [copy, ...Array.from(copy.querySelectorAll<HTMLElement>('*'))]) {
    for(const name of ['id', 'data-mid', 'data-peer-id', 'data-doc-id', 'contenteditable', 'tabindex', 'role', 'aria-label']) {
      element.removeAttribute(name);
    }
  }
}

export function keepStyle(original: Element, copy: HTMLElement, properties: string[]) {
  const style = getComputedStyle(original);
  for(const property of properties) {
    copy.style.setProperty(property, style.getPropertyValue(property));
  }
}

export function keepContext(original: Element, copy: HTMLElement, context: Element) {
  const originalStyle = getComputedStyle(original);
  const contextStyle = getComputedStyle(context);
  for(let i = 0, length = originalStyle.length; i < length; ++i) {
    const property = originalStyle[i];
    if(!property.startsWith('--')) {
      continue;
    }

    const value = originalStyle.getPropertyValue(property);
    if(value !== contextStyle.getPropertyValue(property)) {
      copy.style.setProperty(property, value);
    }
  }
}

/**
 * Paints a frame of a sticker drawn by a worker on a canvas, once it arrives: the sticker's own canvas, handed
 * over to the worker, cannot be drawn from
 */
export function paintPlayerFrame(player: LottiePlayer, canvas: HTMLCanvasElement, frameNo?: number) {
  player.exportFrame(frameNo).then(({frame}) => {
    canvas.width = frame.width;
    canvas.height = frame.height;
    canvas.getContext('2d').drawImage(frame, 0, 0);
    frame.close?.();
  }).catch(noop);
}
