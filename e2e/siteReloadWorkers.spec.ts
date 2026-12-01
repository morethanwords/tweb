import {test, expect, type CDPSession, type Page, type Route} from '@playwright/test';

// The site may run more than one MTProto worker: a SharedWorker is one per URL, and a tab's query string goes into
// its worker's. When every tab of the site is told to start again (a passcode lock above all), each of those workers
// closes at once rather than when its last tab has gone: a tab that came back while another one was still on its
// old page would find the worker as it was before, unlocked.

// * what the MTProto worker's URL has, of the site's workers
const MTPROTO_WORKER = 'index.worker';

const mtprotoWorkers = async(cdp: CDPSession) => {
  const {targetInfos} = await cdp.send('Target.getTargets');
  return targetInfos.filter((target) => target.type === 'shared_worker' && target.url.includes(MTPROTO_WORKER));
};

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

const broadcastReload = (page: Page, olderThan?: 'this build') => page.evaluate(async(olderThan) => {
  const {default: App} = await (window as any).e2eImport('/src/config/app.ts');
  const {unversionedMainBroadcastChannelName} = await (window as any).e2eImport('/src/config/broadcastChannel.ts');
  const {createBroadcastChannelWrapper} = await (window as any).e2eImport('/src/lib/broadcastChannelWrapper.ts');
  const channel = createBroadcastChannelWrapper(unversionedMainBroadcastChannelName);
  channel.emit('reload', {dropFlags: [], ...(olderThan ? {olderThan: App.build} : {})});
  channel.close();
}, olderThan);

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
  const cdp = await browser.newBrowserCDPSession();
  await cdp.send('Target.setDiscoverTargets', {discover: true});
  const held: Route[] = [];

  try {
    const tabs = [await context.newPage(), await context.newPage()];
    await openClient(tabs[0], '/');
    await openClient(tabs[1], '/?e2eSecondWorker=1');
    await expect.poll(async() => (await mtprotoWorkers(cdp)).length, {timeout: 30_000}).toBe(2);

    for(const tab of tabs) {
      await holdNextPage(tab, held);
    }

    // * a newer build asking the older ones to reload is not for this one: its tabs and workers stay
    await broadcastReload(tabs[0], 'this build');
    await tabs[0].waitForTimeout(1500);
    expect(held, 'no tab reloads').toHaveLength(0);
    expect(await mtprotoWorkers(cdp), 'no worker closes').toHaveLength(2);

    await broadcastReload(tabs[0]);
    await expect.poll(() => held.length, {timeout: 10_000}).toBe(2);
    // * both tabs are still on their old pages, each connected to its worker
    await expect.poll(async() => (await mtprotoWorkers(cdp)).map((target) => target.url), {timeout: 5_000}).toEqual([]);
  } finally {
    await Promise.all(held.map((route) => route.abort().catch(() => {})));
    await cdp.detach().catch(() => {});
  }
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
