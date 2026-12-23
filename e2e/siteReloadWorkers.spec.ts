import {test, expect, type CDPSession, type Page, type Route} from '@playwright/test';
import {broadcastReload, MTPROTO_WORKER, mtprotoWorkers, onTwoWorkers, workerAnswers} from './siteWorkers.helpers';

const holdNextPage = async(page: Page, held: Route[]) => {
  await page.route('**/*', (route) => {
    if(route.request().isNavigationRequest()) {
      held.push(route);
      return;
    }

    return route.continue();
  });
};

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
  await onTwoWorkersHeld({browser, context}, async({tabs, held, cdp}) => {
    await broadcastReload(tabs[0], 'this build');
    await tabs[0].waitForTimeout(1500);
    expect(held, 'no tab reloads').toHaveLength(0);
    expect(await mtprotoWorkers(cdp), 'no worker closes').toHaveLength(2);

    await broadcastReload(tabs[0]);
    await expect.poll(() => held.length, {timeout: 10_000}).toBe(2);
    await expect.poll(async() => (await mtprotoWorkers(cdp)).map((target) => target.url), {timeout: 5_000}).toEqual([]);
  });
});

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

const onTwoWorkersHeld = async(
  fixtures: Parameters<typeof onTwoWorkers>[0],
  run: (site: {tabs: Page[], held: Route[], cdp: CDPSession}) => Promise<void>,
  beforeSecond?: (tab: Page) => Promise<void>
) => {
  const held: Route[] = [];
  try {
    await onTwoWorkers(fixtures, async(tabs, cdp) => {
      for(const tab of tabs) {
        await holdNextPage(tab, held);
      }

      await run({tabs, held, cdp});
    }, beforeSecond && (([first]) => beforeSecond(first)));
  } finally {
    await Promise.all(held.map((route) => route.abort().catch(() => {})));
  }
};

test('the auto-lock waits while a tab of another MTProto worker is in use', async({browser, context}) => {
  test.setTimeout(120_000);
  const AUTO_LOCK = 3e3;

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
      // Writing the passcode setting alone leaves the worker unlocked. Toggle it in the worker before starting the second tab.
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

  await onTwoWorkersHeld({browser, context}, async({tabs, held}) => {
    await tabs[1].evaluate(async(key) => {
      const {default: apiManagerProxy} = await (window as any).e2eImport('/src/lib/apiManagerProxy.ts');
      await apiManagerProxy.invoke('saveEncryptionKey', new Uint8Array(key));
    }, key);

    await tabs[1].mouse.move(10, 10);
    await tabs[1].mouse.move(20, 20);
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
