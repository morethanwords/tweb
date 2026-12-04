/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2026 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import createAppWindowIntersectionObserver, {type AppWindowIntersectionObserver} from '@helpers/dom/createAppWindowIntersectionObserver';
import clamp from '@helpers/number/clamp';

/**
 * A canvas drawn over a whole box - a message's spoilers, its custom emoji - has as many pixels as the box, seen or
 * not, and a message of a thousand short lines took hundreds of megabytes for one spoiler. A box taller than a band
 * is covered in bands of this height (css px), a canvas each, and a band's canvas has its pixels only while the band
 * is near what its scrollable shows (NEAR_MARGIN). A band's canvas stays where it is: only its size changes, and a
 * canvas a worker draws is shown at the size of the picture drawn for it, so it never stands a frame ahead of its
 * picture somewhere else. A multiple of the height of the tile the spoilers' dust is read from (120 css px), so the
 * dust goes on from one band into the next, and of 1.25, 1.5, 1.75, 2 and 2.625: a band starts on a device pixel
 */
export const BAND_HEIGHT = 1920;

/** As much as the scrollable shows, above it and below */
const NEAR_MARGIN = '100% 0px';

export function getBandCount(height: number) {
  return Math.max(1, Math.ceil(height / BAND_HEIGHT));
}

/** Where band `index` starts, from the box's top, in css px */
export function getBandTop(index: number) {
  return index * BAND_HEIGHT;
}

/** The part of a box `height` tall that band `index` covers, in css px */
export function getBandHeight(index: number, height: number) {
  return clamp(height - getBandTop(index), 0, BAND_HEIGHT);
}

export type NearBands = ReturnType<typeof watchNearBands>;

/**
 * Which bands of a box are near what its scrollable shows. A box of one band is near as a whole; for a taller one
 * each band has an element of its own in `container` (in the box, laid out from its corner) that an
 * IntersectionObserver rooted at the scrollable watches - one of the viewport would not see past what the scrollable
 * shows. `onChange` is called when a band comes near or leaves. A band that comes with a taller box is far until the
 * observer has said, but the first, which the whole box was before: a box growing past one band keeps its pixels
 */
export default function watchNearBands(container: HTMLElement, onChange: () => void) {
  const sentinels: HTMLElement[] = [];
  const near = new Set<number>([0]);
  let observer: AppWindowIntersectionObserver, root: Element, height = 0;
  // * where there is no IntersectionObserver (jsdom) a box is one band, as tall as it is
  const observes = typeof(IntersectionObserver) !== 'undefined';

  const onEntries = (entries: IntersectionObserverEntry[]) => {
    let changed = false;
    for(const {target, isIntersecting} of entries) {
      const index = sentinels.indexOf(target as HTMLElement);
      if(index === -1 || near.has(index) === isIntersecting) continue;
      if(isIntersecting) near.add(index);
      else near.delete(index);
      changed = true;
    }

    if(changed) onChange();
  };

  const clear = () => {
    observer?.disconnect();
    observer = undefined;
    sentinels.splice(0).forEach((sentinel) => sentinel.remove());
  };

  return {
    /** The box is `value` tall (css px) */
    setHeight(value: number) {
      height = value;
      const count = getBandCount(height);
      if(count === 1 || !observes) {
        clear();
        const changed = near.size !== 1 || !near.has(0);
        near.clear();
        near.add(0);
        if(changed) onChange();
        return;
      }

      // * the observer's root is the scrollable the box is in, once it is in one, and the one it is in now: one that is
      // * not the box's never sees it
      if(!container.isConnected) return;
      const scrollable = container.parentElement.closest('.scrollable');
      if(observer && root !== scrollable) clear();
      if(!observer) {
        root = scrollable;
        observer = createAppWindowIntersectionObserver(onEntries, {root, rootMargin: NEAR_MARGIN});
      }

      let changed = false;
      while(sentinels.length > count) {
        const index = sentinels.length - 1;
        const sentinel = sentinels.pop();
        observer.unobserve(sentinel);
        sentinel.remove();
        changed = near.delete(index) || changed;
      }

      for(let index = 0; index < count; ++index) {
        let sentinel = sentinels[index];
        if(!sentinel) {
          sentinel = sentinels[index] = document.createElement('div');
          sentinel.style.cssText = `position:absolute;left:0;width:100%;top:${getBandTop(index)}px;pointer-events:none;visibility:hidden;`;
          container.append(sentinel);
          observer.observe(sentinel);
        }

        sentinel.style.height = getBandHeight(index, height) + 'px';
      }

      if(changed) onChange();
    },

    isNear(index: number) {
      return near.has(index);
    },

    /** How many bands the box has */
    get count() {
      return observes ? getBandCount(height) : 1;
    },

    destroy: clear
  };
}
