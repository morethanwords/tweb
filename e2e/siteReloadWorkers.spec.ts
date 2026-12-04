import {test, expect, type CDPSession, type Page, type Route} from '@playwright/test';
import {broadcastReload, MTPROTO_WORKER, mtprotoWorkers} from './siteWorkers.helpers';

// The site may run more than one MTProto worker: a SharedWorker is one per URL, and a tab's query string goes into
// its worker's. When every tab of the site is told to start again (a passcode lock above all), each of those workers
// closes at once rather than when its last tab has gone: a tab that came back while another one was still on its
// old page would find the worker as it was before, unlocked.

// * the page's worker answers: it has started, its listeners are on
const workerAnswers = async(page: Page) => {
  await page.waitForFunction(() => !!(window as any).e2eImport, null, {timeout: 30_000});
  return page.evaluate(async() => {
    const {default: apiManagerProxy} = await (window as any).e2eImport('/src/lib/apiManagerProxy.ts');
    return Array.isArray(await apiManagerProxy.invoke('getLogs', undefined));
  });
};

const openClient = async(page: Page, path: string) => {
  await page.goto(path);
  expect(await workerAnswers(page)).toBe(true);
};

// * the next page of a tab is held back, so the tab stays on its old one and keeps its worker
const holdNextPage = async(page: Page, held: Route[]) => {
  await page.route('**/*', (route) => {
    if(route.request().isNavigationRequest()) {
      held.push(route);
      return;
    }

    return route.continue();
  });
};

// * the first MTProto worker of the page is one that closes as the page comes to it: `answering`, after it has answered
// * the page's first question (it tells the page it closes then), or else before it heard the page at all
const closingWorkerFirst = (page: Page, answering: boolean) => page.addInitScript(({marker, answering}) => {
  const key = 'e2e-closing-worker';
  if(sessionStorage.getItem(key)) return;
  sessionStorage.setItem(key, '1');
  const RealSharedWorker = window.SharedWorker;
  (window as any).SharedWorker = function(url: string | URL, options?: WorkerOptions) {
    if(!String(url).includes(marker)) {
      return new RealSharedWorker(url, options);
    }

    const {port1, port2} = new MessageChannel();
    port2.onmessage = (event) => {
      const tasks: any[] = event.data.type === 'batch' ? event.data.payload : [event.data];
      if(answering && tasks.some((task) => task.type === 'ping')) {
        port2.postMessage({type: 'pong', id: 1});
        port2.postMessage({type: 'invoke', id: 2, payload: {type: 'workerClosing', void: true}});
      }
    };

    return {port: port1, addEventListener() {}, removeEventListener() {}};
  };
}, {marker: MTPROTO_WORKER, answering});

test('every MTProto worker of the site closes when every tab is told to start again', async({browser, context}) => {
  test.setTimeout(120_000);
  await onTwoWorkers({browser, context}, async({tabs, held, cdp}) => {
    // * a newer build asking the older ones to reload is not for this one: its tabs and workers stay
    await broadcastReload(tabs[0], 'this build');
    await tabs[0].waitForTimeout(1500);
    expect(held, 'no tab reloads').toHaveLength(0);
    expect(await mtprotoWorkers(cdp), 'no worker closes').toHaveLength(2);

    await broadcastReload(tabs[0]);
    await expect.poll(() => held.length, {timeout: 10_000}).toBe(2);
    // * both tabs are still on their old pages, each connected to its worker
    await expect.poll(async() => (await mtprotoWorkers(cdp)).map((target) => target.url), {timeout: 5_000}).toEqual([]);
  });
});

// A worker closes on that message at once, and a page reloading by the same message may get to it before it has heard
// it: the page is then on a worker that never answers, or that answers and closes right after. It starts again, and
// finds a new one.
for(const answering of [false, true]) {
  test(`a page on a worker that closes under it${answering ? ' after answering' : ''} starts again, and finds a new one`, async({page}) => {
    test.setTimeout(90_000);
    await closingWorkerFirst(page, answering);

    let loads = 0;
    page.on('load', () => ++loads);
    await page.goto('/');
    await expect.poll(() => loads, {timeout: 40_000, intervals: [1000]}).toBe(2);
    expect(await workerAnswers(page)).toBe(true);
  });
}

// * a tab of the site on each of two MTProto workers, whose next pages are held: the tabs stay on their old pages and keep
// * their workers. `beforeSecond` runs once the first tab is open
const onTwoWorkers = async(
  {browser, context}: {browser: import('@playwright/test').Browser, context: import('@playwright/test').BrowserContext},
  run: (site: {tabs: Page[], held: Route[], cdp: CDPSession}) => Promise<void>,
  beforeSecond?: (tab: Page) => Promise<void>
) => {
  const cdp = await browser.newBrowserCDPSession();
  await cdp.send('Target.setDiscoverTargets', {discover: true});
  const held: Route[] = [];

  try {
    const tabs = [await context.newPage(), await context.newPage()];
    await openClient(tabs[0], '/');
    await beforeSecond?.(tabs[0]);
    await openClient(tabs[1], '/?e2eSecondWorker=1');
    await expect.poll(async() => (await mtprotoWorkers(cdp)).length, {timeout: 30_000}).toBe(2);

    for(const tab of tabs) {
      await holdNextPage(tab, held);
    }

    await run({tabs, held, cdp});
  } finally {
    await Promise.all(held.map((route) => route.abort().catch(() => {})));
    await cdp.detach().catch(() => {});
  }
};

// The lock for want of use (auto-lock) starts every tab of the site again, those of the other workers too: it waits
// while a tab of any of them is in use, and comes once none has been for the time.
test('the auto-lock waits while a tab of another MTProto worker is in use', async({browser, context}) => {
  test.setTimeout(120_000);
  const AUTO_LOCK = 3e3;

  // * the passcode on, with an auto-lock of a few seconds - before the second worker starts, which reads the settings
  // * at its start. Turned on by its change in the worker, which alone turns it (a write of the setting does not): the
  // * client is not signed in, and nothing else of turning it on in a tab (its own data, the service worker) is needed.
  // * Its key is kept for the second worker
  let key: number[];
  const turnAutoLockOn = async(tab: Page) => {
    key = await tab.evaluate(async(minutes) => {
      const {default: rootScope} = await (window as any).e2eImport('/src/lib/rootScope.ts');
      const {default: apiManagerProxy} = await (window as any).e2eImport('/src/lib/apiManagerProxy.ts');
      const {joinDeepPath} = await (window as any).e2eImport('/src/helpers/object/setDeepProperty.ts');
      const {createEncryptionArtifactsForPasscode} = await (window as any).e2eImport('/src/lib/passcode/utils.ts');
      const {exportEncryptionKey} = await (window as any).e2eImport('/src/lib/passcode/keyStore.ts');
      const {verificationHash, verificationSalt, encryptionSalt, encryptionKey} = await createEncryptionArtifactsForPasscode('1234');
      const keyBytes: Uint8Array = await exportEncryptionKey(encryptionKey);
      await apiManagerProxy.invoke('toggleUsingPasscode', {
        isUsingPasscode: true,
        encryptionKey: keyBytes,
        toStore: {verificationHash, verificationSalt, encryptionSalt},
        accountNumber: 1
      });
      await rootScope.managers.appStateManager.setByKey(joinDeepPath('settings', 'passcode', 'autoLockTimeoutMins'), minutes);
      return Array.from(keyBytes);
    }, AUTO_LOCK / 60e3);
  };

  await onTwoWorkers({browser, context}, async({tabs, held}) => {
    // * the second worker, started with the passcode on, is unlocked as the passcode's screen would unlock it: with the
    // * accounts encrypted, it reads nothing without the key
    await tabs[1].evaluate(async(key) => {
      const {default: apiManagerProxy} = await (window as any).e2eImport('/src/lib/apiManagerProxy.ts');
      await apiManagerProxy.invoke('saveEncryptionKey', new Uint8Array(key));
    }, key);

    // * the second tab is in use; the first one, never touched, is idle, and its worker unlocked counts the time
    await tabs[1].mouse.move(10, 10);
    await tabs[1].mouse.move(20, 20);
    // * once it counts itself in use, which it tells its worker at once
    await expect.poll(() => tabs[1].evaluate(async() => {
      const {default: idleController} = await (window as any).e2eImport('/src/helpers/idleController.ts');
      return idleController.isIdle;
    })).toBe(false);
    await tabs[0].evaluate(async() => {
      const {default: apiManagerProxy} = await (window as any).e2eImport('/src/lib/apiManagerProxy.ts');
      apiManagerProxy.invokeVoid('toggleLockOthers', false);
    });

    await tabs[0].waitForTimeout(AUTO_LOCK * 3);
    expect(held, 'no tab reloads while one is in use').toHaveLength(0);

    // * the second tab is left
    let reloadAt: number;
    for(const tab of tabs) {
      tab.on('request', (request) => request.isNavigationRequest() && (reloadAt ??= performance.now()));
    }

    const leftAt = performance.now();
    await tabs[1].evaluate(() => window.dispatchEvent(new Event('blur')));
    await expect.poll(() => held.length, {timeout: AUTO_LOCK * 4}).toBe(2);
    expect(reloadAt - leftAt, 'counted from the tab being left').toBeGreaterThanOrEqual(AUTO_LOCK);
  }, turnAutoLockOn);
});
