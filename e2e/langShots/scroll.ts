import type {Page} from '@playwright/test';
import {isShowable, overlapped} from '../../scripts/langShots/places.mjs';
import type {Occurrence} from './output';

/*
 * A phone shows a part of a long screen: what stands below its edge is scrolled to and photographed as well.
 */

declare global {
  interface Window {
    __langShotsScroll?: {
      /**
       * Scrolls to the nearest place not seen yet of a key not in `seen` (of `only` when it is given), in the scroller
       * it stands in; answers the keys it went for, nothing when there are none left
       */
      toUnseen: (roots: string[], seen: string[], only?: string[]) => string[] | undefined,
      /** Every scroller `toUnseen` moved goes back */
      restore: () => void
    };
  }
}

/** Runs in the page: installs `window.__langShotsScroll` */
export const installScroll = () => {
  if(window.__langShotsScroll) return;
  const scrolled = new Map<HTMLElement, number>();

  window.__langShotsScroll = {
    toUnseen: (roots, seen, only) => {
      const known = new Set(seen);
      // * what stands under an open popup or menu is not the screen that was asked for
      const modal = [...document.querySelectorAll('.popup.active, .btn-menu.active')].pop();
      const scrollers = [...document.querySelectorAll<HTMLElement>('.scrollable-y, .scrollable, .popup-body, .popup')].filter((element) => {
        if(modal && !modal.contains(element)) return false;
        const {width, height} = element.getBoundingClientRect();
        return width > 150 && height > 100 && element.scrollHeight - element.clientHeight > 8 && /auto|scroll/.test(getComputedStyle(element).overflowY) &&
          element.checkVisibility({visibilityProperty: true, opacityProperty: true}) && element.getBoundingClientRect().left < innerWidth && element.getBoundingClientRect().right > 0;
      });
      let best: {scroller: HTMLElement, top: number, distance: number, key: string} | undefined;
      for(const root of window.__langMarks!.roots(roots)) {
        for(const {key, bbox, kind} of window.__langMarks!.lookup(root)) {
          if((only && !only.includes(key)) || known.has(key) || kind !== 'text' || !bbox.w || !bbox.h) continue;
          for(const scroller of scrollers) {
            if(root !== scroller && !root.contains(scroller) && !scroller.contains(root)) continue;
            const rect = scroller.getBoundingClientRect();
            const x = bbox.x - scrollX, y = bbox.y - scrollY;
            const at = y - rect.top + scroller.scrollTop;
            if(x < rect.left - 1 || x + bbox.w > rect.right + 1 || at < 0 || at > scroller.scrollHeight) continue;
            const away = Math.max(rect.top - y, y + bbox.h - rect.bottom);
            // * in sight and not seen: under the date of a chat or under another text, so to the middle with it
            const distance = Math.max(away, 0);
            if(best && best.distance <= distance) continue;
            // * going down it stands near the top and what follows it is on the picture too, going up near the bottom
            best = {scroller, key, distance, top: away <= 0 ? at - rect.height / 2 : y < rect.top ? at + bbox.h + 80 - rect.height : at - 120};
          }
        }
      }
      if(!best) return;
      if(!scrolled.has(best.scroller)) scrolled.set(best.scroller, best.scroller.scrollTop);
      best.scroller.scrollTo({top: best.top, behavior: 'instant'});
      return [best.key];
    },
    restore: () => {
      for(const [scroller, top] of scrolled) scroller.scrollTo({top, behavior: 'instant'});
      scrolled.clear();
    }
  };
};

// * what the export would take a key's place from: a text the date over a chat, or another text, lies on is not seen yet
export function seenOn(occurrences: Occurrence[], {width: w, height: h}: {width: number, height: number}) {
  const under = overlapped(occurrences.filter(({visible, inViewport, covered, kind}) => kind === 'text' && visible && inViewport && !covered));
  return occurrences.filter((occurrence) => occurrence.kind === 'text' && isShowable(occurrence, {w, h}) && !under.has(occurrence)).map(({key}) => key);
}

/**
 * Hands `write` a scan per place scrolled to that shows keys `seen` lacks, `most` times at most, and adds them to it.
 * Throws when a part was not written: the screen is not whole then.
 */
export async function walkBelow(page: Page, {roots, seen, only, most, write}: {
  roots: string[],
  seen: Set<string>,
  only?: string[],
  most: number,
  write: (occurrences: Occurrence[], part: number) => Promise<boolean>
}) {
  await page.evaluate(installScroll);
  const tried = new Set<string>();
  for(let part = 2; part < most + 2 && tried.size <= 60;) {
    const went = await page.evaluate(({roots, seen, only}) => window.__langShotsScroll!.toUnseen(roots, seen, only), {roots, seen: [...seen, ...tried], only});
    if(!went) break;
    went.forEach((key) => tried.add(key));
    await page.waitForTimeout(350);
    const occurrences: Occurrence[] = await page.evaluate((roots) => {
      return window.__langMarks!.roots(roots).flatMap((root) => window.__langMarks!.scan(root));
    }, roots);
    const fresh = seenOn(occurrences, page.viewportSize()!).filter((key) => !seen.has(key) && (!only || only.includes(key)));
    if(!fresh.length) continue;
    if(!await write(occurrences, part)) throw new Error(`the screenshot of part ${part} failed`);
    seenOn(occurrences, page.viewportSize()!).forEach((key) => seen.add(key));
    ++part;
  }

  await page.evaluate(() => window.__langShotsScroll!.restore());
}
