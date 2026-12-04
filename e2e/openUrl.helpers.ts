import {expect, Page} from '@playwright/test';
import {test as base} from './workerContext';

/*
 * The question before a link whose address was not shown (a masked link, a widget's link): `confirmOpenUrl`.
 */

export const MASKED_URL_POPUP = '.popup-masked-url';

/** The question's Open, while it is up */
export function maskedUrlOpenButton(page: Page) {
  return page.locator(`${MASKED_URL_POPUP}.active .popup-button`, {hasText: /open/i});
}

/**
 * Waits for as long as Open's hold lasts, by a timer of the page's own: set after every press so far, it comes due
 * after the hold's timer however late the page runs (a page on a loaded machine is handed a press before a timer long
 * overdue, so a wait by the clock of the test runner may end with the hold still on)
 */
export function holdLength(page: Page) {
  return page.evaluate(async() => {
    const [{PRESS_HOLD_DURATION}, {default: pause}] = await Promise.all([
      window.e2eImport('/src/helpers/dom/pressHold.ts'),
      window.e2eImport('/src/helpers/schedulers/pause.ts')
    ]);
    await pause(PRESS_HOLD_DURATION);
  });
}

/**
 * `recordFollowedLinks(target = page)` writes down the addresses `target` (the page, or a window it opened: a Document
 * PiP window) follows from then on instead of following them, so that nothing leaves for the network, and gives what it
 * has written so far: the click of a link that nothing in it stopped (a press on it, or the click the code gives it),
 * taken at its window, its last stop before the browser follows the link, and `window.open`. Whatever goes for another
 * site past it (a new tab) is stopped there, and fails the test.
 */
export const test = base.extend<{recordFollowedLinks: (target?: Page) => Promise<() => Promise<string[]>>}>({
  recordFollowedLinks: async({page, freshContext}, use) => {
    // * the route is the context's, where a new tab opens: one of the test's own goes with it, and with its tabs
    if(!freshContext) throw new Error('recordFollowedLinks routes the browser context: the test needs one of its own');
    const elsewhere: string[] = [];
    let routed = false;
    await use(async(target = page) => {
      if(!routed) {
        routed = true;
        await page.context().route((url) => url.origin !== new URL(page.url()).origin, (route) => {
          elsewhere.push(route.request().url());
          return route.abort();
        });
      }

      await target.evaluate(() => {
        const followed: string[] = (window as any).followedLinks = [];
        window.addEventListener('click', (e) => {
          const anchor = (e.target as Element).closest?.<HTMLAnchorElement>('a[href]');
          if(!anchor || e.defaultPrevented) return;
          followed.push(anchor.href);
          e.preventDefault();
        });
        window.open = (url) => {
          followed.push(String(url));
          return null;
        };
      });

      return () => target.evaluate(() => (window as any).followedLinks as string[]);
    });
    expect(elsewhere, 'what went for another site past the link\'s click').toEqual([]);
  }
});
