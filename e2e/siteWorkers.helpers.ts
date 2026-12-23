import {expect, type Browser, type BrowserContext, type CDPSession, type Page} from '@playwright/test';

// * Telegram is out of reach (`test.use(WITHOUT_TELEGRAM)`): the specs sign in with a made-up key, which Telegram would
// * refuse, and the client would sign itself out
export const WITHOUT_TELEGRAM = {launchOptions: {args: ['--host-resolver-rules=MAP *.telegram.org ~NOTFOUND']}};

export const MTPROTO_WORKER = 'index.worker';

export const mtprotoWorkers = async(cdp: CDPSession) => {
  const {targetInfos} = await cdp.send('Target.getTargets');
  return targetInfos.filter((target) => target.type === 'shared_worker' && target.url.includes(MTPROTO_WORKER));
};

export const workerAnswers = async(page: Page) => {
  await page.waitForFunction(() => !!(window as any).e2eImport, null, {timeout: 30_000});
  return page.evaluate(async() => {
    const {default: apiManagerProxy} = await (window as any).e2eImport('/src/lib/apiManagerProxy.ts');
    return Array.isArray(await apiManagerProxy.invoke('getLogs', undefined));
  });
};

export const openClient = async(page: Page, path: string) => {
  await page.goto(path);
  expect(await workerAnswers(page)).toBe(true);
};

// * the client is up with an account's chats; the dev server's first start of it takes a while
export const chatsShown = (page: Page) => page.locator('.sidebar-tools-button').waitFor({timeout: 240_000});

export async function openChats(context: BrowserContext, url: string) {
  const page = await context.newPage();
  await page.goto(url);
  await chatsShown(page);
  return page;
}

export function countStartsAgain(page: Page) {
  const count = {startsAgain: 0};
  page.on('request', (request) => request.isNavigationRequest() && request.frame() === page.mainFrame() && ++count.startsAgain);
  return count;
}

export async function signInTo(page: Page, url: string, sessions: {userId: number, authKey: string}[]) {
  await page.goto(url);
  await page.waitForFunction(() => (window as any).AccountController, undefined, {timeout: 240_000});
  await page.evaluate(async(sessions) => {
    for(const [idx, {userId, authKey}] of sessions.entries()) {
      await (window as any).AccountController.update(idx + 1, {userId, dcId: 2, dc2_auth_key: authKey, dc2_server_salt: 'cd'.repeat(8)});
    }
  }, sessions);
  await page.reload();
  await chatsShown(page);
}

export const SECOND_WORKER_FLAG = 'e2eSecondWorker';

export const onTwoWorkers = async(
  {browser, context}: {browser: Browser, context: BrowserContext},
  run: (tabs: Page[], cdp: CDPSession) => Promise<void>,
  beforeSecond?: (tabs: Page[]) => Promise<unknown>
) => {
  const cdp = await browser.newBrowserCDPSession();
  await cdp.send('Target.setDiscoverTargets', {discover: true});
  try {
    const tabs = [await context.newPage(), await context.newPage()];
    await openClient(tabs[0], '/');
    await beforeSecond?.(tabs);
    // The client includes the tab's query string in its SharedWorker URL, so this tab gets a separate worker.
    await openClient(tabs[1], `/?${SECOND_WORKER_FLAG}=1`);
    await expect.poll(async() => (await mtprotoWorkers(cdp)).length, {timeout: 30_000}).toBe(2);
    await run(tabs, cdp);
  } finally {
    await cdp.detach().catch(() => {});
  }
};

export const readCommonStore = (page: Page, key: string) => page.evaluate((key) => new Promise<any>((resolve, reject) => {
  const request = indexedDB.open('tweb-common');
  request.onerror = () => reject(request.error);
  request.onsuccess = () => {
    const db = request.result;
    const get = db.transaction('session').objectStore('session').get(key);
    get.onerror = () => reject(get.error);
    get.onsuccess = () => {
      db.close();
      resolve(get.result instanceof Uint8Array ? 'bytes' : get.result);
    };
  };
}), key);

export const siteNames = (page: Page) => page.evaluate(async() => {
  const {PASSCODE_CHANGE_LOCK, unversionedMainBroadcastChannelName} = await (window as any).e2eImport('/src/config/broadcastChannel.ts');
  return {passcodeLock: PASSCODE_CHANGE_LOCK as string, channel: unversionedMainBroadcastChannelName as string};
});

export const broadcastReload = (page: Page, olderThan?: 'this build') => page.evaluate(async(olderThan) => {
  const {default: App} = await (window as any).e2eImport('/src/config/app.ts');
  const {unversionedMainBroadcastChannelName} = await (window as any).e2eImport('/src/config/broadcastChannel.ts');
  const {createBroadcastChannelWrapper} = await (window as any).e2eImport('/src/lib/broadcastChannelWrapper.ts');
  const channel = createBroadcastChannelWrapper(unversionedMainBroadcastChannelName);
  channel.emit('reload', {dropFlags: [], ...(olderThan ? {olderThan: App.build} : {})});
  channel.close();
}, olderThan);
