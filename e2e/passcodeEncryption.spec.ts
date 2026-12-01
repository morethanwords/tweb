import {test, expect, type Page} from '@playwright/test';
import {AUTH_KEY} from '../src/tests/fixtures/authKey';

// What turning the passcode on keeps out of localStorage: the accounts with their auth keys go into the encrypted store.
//
// Telegram is out of reach: the session is the one a sign-in stores, with a made-up key, and a change to the account
// is an update the worker is handed as if from the server.

const USER_ID = 123456789;
const PASSCODE = '1234';

const chatsShown = (page: Page) => page.locator('.sidebar-tools-button').waitFor({timeout: 240_000}); // * the dev server's first start of the client takes a while
const lockScreen = (page: Page) => page.getByRole('textbox', {name: 'Enter your passcode'});
// * the entries of localStorage that hold the account's auth key
const keptInTheClear = (page: Page) => page.evaluate((authKey) => {
  return Object.keys(localStorage).filter((key) => localStorage.getItem(key).includes(authKey)).sort();
}, AUTH_KEY);

// * a value of the store the settings are in, which is read before the passcode is entered
const readCommonStore = (page: Page, key: string) => page.evaluate((key) => new Promise((resolve, reject) => {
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

const sendOwnUser = (page: Page) => page.evaluate((userId) => (window as any).rootScope.managers.appUsersManager.saveApiUsers([
  {_: 'user', pFlags: {self: true}, id: userId, access_hash: '1', first_name: 'Ann', phone: '15550100'}
]), USER_ID);

const sendNewName = (page: Page, firstName: string) => page.evaluate(([userId, firstName]) => {
  // * not awaited: a tab that stops for the passcode answers nothing
  void (window as any).rootScope?.managers?.apiUpdatesManager.processLocalUpdate({
    _: 'updateUserName', user_id: userId, first_name: firstName, last_name: '', usernames: []
  });
}, [USER_ID, firstName] as const).catch(() => {}); // * or it is reloading just now

async function turnPasscodeOn(page: Page) {
  await page.bringToFront();
  await page.locator('.sidebar-tools-button').click();
  await page.getByRole('menuitem', {name: 'Settings'}).click();
  await page.locator('.sidebar-slider-item.active .sidebar-header').getByRole('button', {name: 'Search'}).click();
  await page.locator('.sidebar-slider-item.active:not(.item-main) .input-search-input').fill('passcode');
  await page.locator('.sidebar-slider-item.active').getByText('Turn Passcode On', {exact: true}).click();
  await page.locator('button.btn-primary', {hasText: 'Turn Passcode On'}).click();
  await page.getByRole('textbox', {name: 'Enter a passcode'}).fill(PASSCODE);
  await page.getByRole('button', {name: 'Next', exact: true}).click();
  await page.getByRole('textbox', {name: 'Re-enter the passcode'}).fill(PASSCODE);
  await page.getByRole('button', {name: 'Set passcode'}).click();
  await expect(page.getByRole('textbox', {name: 'Re-enter the passcode'})).toBeHidden({timeout: 30_000});
}

async function signIn(page: Page, url: string) {
  await page.goto(url);
  await page.waitForFunction(() => (window as any).AccountController, undefined, {timeout: 60_000});
  await page.evaluate(([userId, authKey]) => (window as any).AccountController.update(1, {
    userId, dcId: 2, dc2_auth_key: authKey, dc2_server_salt: 'cd'.repeat(8)
  }), [USER_ID, AUTH_KEY] as const);
  await page.reload();
  await chatsShown(page);
}

// * The site's tabs share one MTProto worker only while their URLs are the same: a SharedWorker is one per URL, and the
// * page's query goes into the worker's. A tab of another URL has to stop as well, or its worker writes the account it
// * read at its start back in the clear - auth key and all - with the next change to it, behind the lock screen too
test('a tab of another URL stops when the passcode is turned on, and writes no auth key in the clear', async({context}) => {
  test.setTimeout(600_000);

  const first = await context.newPage();
  await signIn(first, '/');

  const second = await context.newPage();
  await second.goto('/?utm_source=elsewhere');
  await chatsShown(second);
  // * and one more of the first tab's URL, which goes on with the same worker
  const third = await context.newPage();
  await third.goto('/');
  await chatsShown(third);
  // * whether it still has open the cache of media that turning the passcode on deletes, where nothing saved would stay
  const keepsDeletedCache = () => third.evaluate(async() => {
    const {default: CacheStorageController} = await (window as any).e2eImport('/src/lib/files/cacheStorage.ts');
    const storage = CacheStorageController.getOpenEncryptableStorages().find((storage: any) => storage.dbName === 'cachedFiles');
    const cache = await storage.openDbPromise;
    (window as any).cacheBefore ??= cache;
    return cache === (window as any).cacheBefore;
  });
  expect(await keepsDeletedCache()).toBe(true);
  await sendOwnUser(first);
  await sendOwnUser(second);
  // * what the other tab finds as it starts again: only once the passcode is on, never half way
  await second.addInitScript((authKey) => {
    (window as any).keptAtStart = Object.keys(localStorage).filter((key) => localStorage.getItem(key).includes(authKey));
  }, AUTH_KEY);

  await turnPasscodeOn(first);
  await expect.poll(() => keptInTheClear(first)).toEqual([]);
  expect(await keepsDeletedCache()).toBe(false);

  // * a notification not read yet names its chat and its message: that store keeps only how many there are
  await first.evaluate(() => (window as any).uiNotificationsManager.addPendingNotification('msg_1_777000_42', 1));
  await expect.poll(() => readCommonStore(first, 'pendingNotificationsCount')).toEqual({1: 1});
  expect(await readCommonStore(first, 'pendingNotifications')).toBe('bytes');

  // * the user's name changes on another device: every worker gets the update
  await sendNewName(first, 'Anna');
  await sendNewName(second, 'Anna');
  // * until that tab has written the new name in the clear, or has stopped for the passcode
  await expect.poll(async() => {
    if(await lockScreen(second).isVisible().catch(() => false)) return true;
    return second.evaluate(() => !!localStorage.getItem('account1')?.includes('Anna')).catch(() => false);
  }, {timeout: 30_000}).toBe(true);

  expect(await keptInTheClear(first)).toEqual([]);
  await expect(lockScreen(second)).toBeVisible({timeout: 30_000});
  expect(await second.evaluate(() => (window as any).keptAtStart)).toEqual([]);
  // * nothing came back to the clear while it started again
  expect(await keptInTheClear(second)).toEqual([]);
});

// * With "Network in Background" off the worker's code runs in the tab, which keeps the encrypted store then
test('with the network in the tab the keys go out of localStorage too, and the passcode opens the client', async({page}) => {
  test.setTimeout(600_000);

  await signIn(page, '/?noWorker=1');
  await turnPasscodeOn(page);
  await expect.poll(() => keptInTheClear(page)).toEqual([]);

  await page.reload();
  await lockScreen(page).pressSequentially(PASSCODE);
  await lockScreen(page).press('Enter');
  await chatsShown(page);
  expect(await keptInTheClear(page)).toEqual([]);
});
