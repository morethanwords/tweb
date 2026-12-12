import {BrowserContext, BrowserContextOptions, Page, test as base} from '@playwright/test';

/**
 * One browser context per worker instead of one per test: it keeps the HTTP cache of the client's ~1600 modules
 * (30–50% less time). localStorage, sessionStorage and cookies are cleared after each test.
 *
 * IndexedDB is not: deleting a database waits until every connection to it has closed, which the client's own never
 * do on request (idb.ts ignores `versionchange`), so a service worker holding one would stall the next test. A test
 * that boots the real client asks for a context of its own with `test.use({freshContext: true})`.
 *
 * `samePage`, for a suite whose every test opens its page by navigating: the worker keeps one page and each test
 * navigates it again (a fixture page opened in 220 ms instead of 780). What a test sets on the page itself (listeners,
 * routes, the viewport, the mouse) is put back after it, and a failed test takes its worker down with it. The session
 * history stays: a document that went back further than it pushed would land in the previous test's.
 */
export const test = base.extend<
  {freshContext: boolean},
  {workerContext: BrowserContext, samePage: boolean, workerPage: {get(): Promise<Page>}}
>({
  freshContext: [false, {option: true}],
  samePage: [false, {option: true, scope: 'worker'}],

  workerContext: [async({browser}, use, workerInfo) => {
    const {viewport, userAgent, deviceScaleFactor, isMobile, hasTouch, baseURL, locale, colorScheme} = workerInfo.project.use;
    const options: BrowserContextOptions = {viewport, userAgent, deviceScaleFactor, hasTouch, baseURL, locale, colorScheme};
    // only when set: Firefox does not support the option at all
    if(isMobile) options.isMobile = true;
    const context = await browser.newContext(options);
    await use(context);
    await context.close();
  }, {scope: 'worker'}],

  workerPage: [async({workerContext}, use) => {
    let page: Promise<Page>;
    await use({get: () => page ??= workerContext.newPage()});
  }, {scope: 'worker'}],

  context: async({context, freshContext, workerContext}, use) => {
    await use(freshContext ? context : workerContext);
  },

  // Not built on the stock `page`, which would leave a blank page behind in the shared context on
  // every test (it counts on the context closing).
  page: async({context, freshContext, samePage, workerPage, viewport}, use) => {
    const shared = samePage && !freshContext;
    const own = shared ? await workerPage.get() : await context.newPage();
    await use(own);
    if(freshContext) return;

    await own.evaluate(() => {
      localStorage.clear();
      sessionStorage.clear();
    }).catch(() => {});
    await context.clearCookies();
    if(!shared) {
      await own.close();
      return;
    }

    await own.removeAllListeners();
    await own.unrouteAll({behavior: 'ignoreErrors'});
    const size = own.viewportSize();
    if(viewport && (size?.width !== viewport.width || size?.height !== viewport.height)) {
      await own.setViewportSize(viewport);
    }
    // the next document would open under a pointer left hovering whatever this test pointed at
    await own.mouse.move(0, 0);
  }
});
