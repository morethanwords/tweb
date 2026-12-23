/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2026 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import createAppWindowIntersectionObserver, {type AppWindowIntersectionObserver} from '@helpers/dom/createAppWindowIntersectionObserver';
import clamp from '@helpers/number/clamp';

/**
 * A canvas drawn over a whole box (spoilers, custom emoji) has as many pixels as the box, seen or not: a box taller than a band is covered in bands of this height (css px), a canvas each, with pixels only while near what its scrollable shows (NEAR_MARGIN). A band's canvas stays where it is and only its size changes, so it never stands a frame ahead of its picture. A multiple of 120 css px (the spoiler dust tile) so dust continues across bands, and of 1.25, 1.5, 1.75, 2 and 2.625: a band starts on a device pixel.
 */
export const BAND_HEIGHT = 1920;

const NEAR_MARGIN = '100% 0px';

export function getBandCount(height: number) {
  return Math.max(1, Math.ceil(height / BAND_HEIGHT));
}

export function getBandTop(index: number) {
  return index * BAND_HEIGHT;
}

export function getBandHeight(index: number, height: number) {
  return clamp(height - getBandTop(index), 0, BAND_HEIGHT);
}

export type NearBands = ReturnType<typeof watchNearBands>;

/**
 * Which bands of a box are near what its scrollable shows. Each band of a taller box has an element in `container` watched by an IntersectionObserver rooted at the scrollable (a viewport one would not see past it). A new band is far until the observer says, except the first: a box growing past one band keeps its pixels.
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

    get count() {
      return observes ? getBandCount(height) : 1;
    },

    destroy: clear
  };
}
