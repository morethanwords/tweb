import {AUTH_KEY} from '../src/tests/fixtures/authKey';
import {joinDeepPath} from '../src/helpers/object/setDeepProperty';
import {TargetLink} from './memory.helpers';
import {expect, type Browser, type BrowserContext, type CDPSession, type Page} from '@playwright/test';

// * Telegram is out of reach (`test.use(WITHOUT_TELEGRAM)`): the specs sign in with a made-up key, which Telegram would
// * refuse, and the client would sign itself out
export const WITHOUT_TELEGRAM = {launchOptions: {args: ['--host-resolver-rules=MAP *.telegram.org ~NOTFOUND']}};

export const MTPROTO_WORKER = 'index.worker';

export const mtprotoWorkers = async(cdp: CDPSession) => {
  const {targetInfos} = await cdp.send('Target.getTargets');
  return targetInfos.filter((target) => target.type === 'shared_worker' && target.url.includes(MTPROTO_WORKER));
};

/** The browser's own view of its workers, whatever tabs there are */
export async function withTargets<T>(browser: Browser, run: (cdp: CDPSession, link: TargetLink) => Promise<T>) {
  const link = await TargetLink.open(browser);
  const {cdp} = link;
  await cdp.send('Target.setDiscoverTargets', {discover: true});
  try {
    return await run(cdp, link);
  } finally {
    await cdp.detach().catch(() => {});
  }
}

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

export const USER_ID = 123456789;
export const signIn = (page: Page, url: string) => signInTo(page, url, [{userId: USER_ID, authKey: AUTH_KEY}]);

export const SECOND_WORKER_FLAG = 'e2eSecondWorker';

export const onTwoWorkers = async(
  {browser, context}: {browser: Browser, context: BrowserContext},
  run: (tabs: Page[], cdp: CDPSession) => Promise<void>,
  beforeSecond?: (tabs: Page[]) => Promise<unknown>
) => withTargets(browser, async(cdp) => {
  const tabs = [await context.newPage(), await context.newPage()];
  await openClient(tabs[0], '/');
  await beforeSecond?.(tabs);
  // The client includes the tab's query string in its SharedWorker URL, so this tab gets a separate worker.
  await openClient(tabs[1], `/?${SECOND_WORKER_FLAG}=1`);
  await expect.poll(async() => (await mtprotoWorkers(cdp)).length, {timeout: 30_000}).toBe(2);
  await run(tabs, cdp);
});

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

export const sendOwnUser = (page: Page, userId: number) => page.evaluate((userId) => (window as any).rootScope.managers.appUsersManager.saveApiUsers([
  {_: 'user', pFlags: {self: true}, id: userId, access_hash: '1', first_name: 'Ann', phone: '15550100'}
]), userId);

export const PASSCODE = '1234';
export const lockScreen = (page: Page) => page.getByRole('textbox', {name: 'Enter your passcode'});

export async function enterPasscode(page: Page, passcode = PASSCODE, timeout?: number) {
  await lockScreen(page).pressSequentially(passcode, {timeout});
  await lockScreen(page).press('Enter');
}

/** The client locks itself 1.2 seconds after it was last used */
export const setShortAutoLock = (page: Page) => page.evaluate(
  (key) => (window as any).rootScope.managers.appStateManager.setByKey(key, 0.02),
  joinDeepPath('settings', 'passcode', 'autoLockTimeoutMins')
);

export const leaveIdle = (page: Page) => page.evaluate(() => {
  (window as any).apiManagerProxy.updateTabStateIdle(false);
  (window as any).apiManagerProxy.updateTabStateIdle(true);
});

export async function turnPasscodeOn(page: Page, whileTurning?: () => Promise<void>) {
  await page.bringToFront();
  await page.locator('.sidebar-tools-button').click();
  await page.getByRole('menuitem', {name: 'Settings'}).click();
  await page.locator('.sidebar-slider-item.active .sidebar-header').getByRole('button', {name: 'Search'}).click();
  await page.locator('.sidebar-slider-item.active:not(.item-main) .input-search-input').fill('passcode');
  await page.locator('.sidebar-slider-item.active').getByText('Turn Passcode On', {exact: true}).click();
  await page.locator('button.btn-primary', {hasText: 'Turn Passcode On'}).click();
  await page.getByRole('textbox', {name: 'Enter a passcode'}).fill(PASSCODE);
  await page.getByRole('button', {name: 'Next', exact: true}).click();
  const setPasscode = page.getByRole('button', {name: 'Set passcode'});
  // now and then what is filled in as the tab slides in is not taken, and the button stays off
  await expect(async() => {
    await page.getByRole('textbox', {name: 'Re-enter the passcode'}).fill(PASSCODE);
    await expect(setPasscode).toBeEnabled({timeout: 1000});
  }).toPass({timeout: 30_000});
  await setPasscode.click();
  await whileTurning?.();
  await expect(page.getByRole('textbox', {name: 'Re-enter the passcode'})).toBeHidden({timeout: 30_000});
}
