import {test, expect, type Page} from '@playwright/test';
import type {StateSettings} from '../src/config/state';
import {joinDeepPath} from '../src/helpers/object/setDeepProperty';
import {AUTH_KEY} from '../src/tests/fixtures/authKey';
import {broadcastReload, chatsShown, countStartsAgain, mtprotoWorkers, openChats, readCommonStore, signInTo, siteNames, WITHOUT_TELEGRAM} from './siteWorkers.helpers';

// Telegram is out of reach: the session is the one a sign-in stores, with a made-up key, and a change to the account
// is an update the worker is handed as if from the server.

test.use(WITHOUT_TELEGRAM);

const USER_ID = 123456789;
const PASSCODE = '1234';

const lockScreen = (page: Page) => page.getByRole('textbox', {name: 'Enter your passcode'});
const keptInTheClear = (page: Page) => page.evaluate((authKey) => {
  return Object.keys(localStorage).filter((key) => localStorage.getItem(key).includes(authKey)).sort();
}, AUTH_KEY);

const sendOwnUser = (page: Page) => page.evaluate((userId) => (window as any).rootScope.managers.appUsersManager.saveApiUsers([
  {_: 'user', pFlags: {self: true}, id: userId, access_hash: '1', first_name: 'Ann', phone: '15550100'}
]), USER_ID);

const sendNewName = (page: Page, firstName: string) => page.evaluate(([userId, firstName]) => {
  // A tab that stops for the passcode may never answer this update, so leave the request unawaited.
  void (window as any).rootScope?.managers?.apiUpdatesManager.processLocalUpdate({
    _: 'updateUserName', user_id: userId, first_name: firstName, last_name: '', usernames: []
  });
}, [USER_ID, firstName] as const).catch(() => {});

async function turnPasscodeOn(page: Page, whileTurning?: () => Promise<void>) {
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
  await whileTurning?.();
  await expect(page.getByRole('textbox', {name: 'Re-enter the passcode'})).toBeHidden({timeout: 30_000});
}

const makeNewPasscode = (page: Page, passcode: string) => page.evaluate(async(passcode) => {
  const {createEncryptionArtifactsForPasscode} = await (window as any).e2eImport('/src/lib/passcode/utils.ts');
  const {exportEncryptionKey} = await (window as any).e2eImport('/src/lib/passcode/keyStore.ts');
  const {verificationHash, verificationSalt, encryptionSalt, encryptionKey} = await createEncryptionArtifactsForPasscode(passcode);
  (window as any).newPasscode = {
    toStore: {verificationHash, verificationSalt, encryptionSalt},
    encryptionKey: await exportEncryptionKey(encryptionKey)
  };
}, passcode);

async function turnPasscodeOff(page: Page) {
  await page.locator('.sidebar-slider-item.active').getByText('Turn Passcode Off', {exact: true}).click();
  await page.getByRole('button', {name: 'Turn Off', exact: true}).click();
}

const isPasscodeOn = async(page: Page) => ((await readCommonStore(page, 'settings')) as StateSettings)?.passcode?.enabled;

async function openReader(page: Page) {
  const reader = await page.context().newPage();
  await reader.goto('/embed.html');
  await reader.evaluate((names) => (window as any).site = names, await siteNames(page));
  return reader;
}

const takeReadersTurn = (reader: Page) => reader.evaluate(() => new Promise<void>((taken) => {
  navigator.locks.request((window as any).site.passcodeLock, {mode: 'shared'}, () => new Promise<void>((done) => {
    (window as any).letGo = done;
    taken();
  }));
}));

const holdAccountsDatabase = (reader: Page) => reader.evaluate(() => new Promise<void>((held, reject) => {
  const request = indexedDB.open('tweb-account-1');
  request.onerror = () => reject(request.error);
  request.onsuccess = () => {
    const db = request.result;
    const transaction = db.transaction(Array.from(db.objectStoreNames), 'readwrite');
    const store = transaction.objectStore(db.objectStoreNames[0]);
    let holding = true;
    const keepGoing = () => {
      if(holding) store.get('').onsuccess = keepGoing;
    };
    keepGoing();
    (window as any).letGo = () => new Promise<void>((done) => {
      holding = false;
      transaction.oncomplete = () => {
        db.close();
        done();
      };
    });
    held();
  };
}));

const letGo = (reader: Page) => reader.evaluate(() => (window as any).letGo());

const passcodeChange = (reader: Page, state: 'pending' | 'held') => reader.evaluate(async(state) => {
  const locks = (await navigator.locks.query())[state];
  return locks.some((lock) => lock.name === (window as any).site.passcodeLock && lock.mode === 'exclusive');
}, state);

async function turnOffHeldUp(page: Page, reader: Page, at: 'pending' | 'held') {
  await (at === 'pending' ? takeReadersTurn(reader) : holdAccountsDatabase(reader));
  await turnPasscodeOff(page);
  await expect.poll(() => passcodeChange(reader, at), {timeout: 30_000}).toBe(true);
}

async function openFrozenTab(page: Page, silent?: boolean) {
  const tab = await page.context().newPage();
  await tab.goto('/');
  await tab.waitForFunction(() => (window as any).apiManagerProxy);
  await tab.evaluate(async(silent) => {
    const proxy = (window as any).apiManagerProxy;
    await proxy.invoke('isLocked', undefined);
    const handed: string[] = (window as any).handed = [];
    // The message port calls only the first listener, so wrap the original handler in its replacement.
    for(const name of ['toggleUsingPasscode', 'saveEncryptionKey']) {
      const [{callback}] = proxy.listeners[name];
      proxy.listeners[name].clear();
      proxy.addEventListener(name, (...args: any[]) => {
        if(name === 'saveEncryptionKey' ? args[0] : args[0].encryptionKey) handed.push(name);
        return silent && name === 'toggleUsingPasscode' ? new Promise(() => {}) : callback(...args);
      });
    }

    proxy.startAgainForSite = () => {};
  }, silent);
  return tab;
}

const signIn = (page: Page, url: string) => signInTo(page, url, [{userId: USER_ID, authKey: AUTH_KEY}]);

// The site's tabs share one MTProto worker only while their URLs are the same (a SharedWorker is one per URL, and the
// page's query goes into the worker's). A tab of another URL has to stop as well, or its worker writes the account it
// read at its start back in the clear with the next change to it, behind the lock screen too.
test('a tab of another URL stops when the passcode is turned on, and writes no auth key in the clear', async({context}) => {
  test.setTimeout(600_000);

  const first = await context.newPage();
  await signIn(first, '/');

  const second = await openChats(context, '/?utm_source=elsewhere');
  const third = await openChats(context, '/');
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
  await second.addInitScript((authKey) => {
    (window as any).keptAtStart = Object.keys(localStorage).filter((key) => localStorage.getItem(key).includes(authKey));
  }, AUTH_KEY);

  await turnPasscodeOn(first);
  await expect.poll(() => keptInTheClear(first)).toEqual([]);
  expect(await keepsDeletedCache()).toBe(false);

  await first.evaluate(() => (window as any).uiNotificationsManager.addPendingNotification('msg_1_777000_42', 1));
  await expect.poll(() => readCommonStore(first, 'pendingNotificationsCount')).toEqual({1: 1});
  expect(await readCommonStore(first, 'pendingNotifications')).toBe('bytes');

  await sendNewName(first, 'Anna');
  await sendNewName(second, 'Anna');
  await expect.poll(async() => {
    if(await lockScreen(second).isVisible().catch(() => false)) return true;
    return second.evaluate(() => !!localStorage.getItem('account1')?.includes('Anna')).catch(() => false);
  }, {timeout: 30_000}).toBe(true);

  expect(await keptInTheClear(first)).toEqual([]);
  await expect(lockScreen(second)).toBeVisible({timeout: 30_000});
  expect(await second.evaluate(() => (window as any).keptAtStart)).toEqual([]);
  expect(await keptInTheClear(second)).toEqual([]);
});

// With "Network in Background" off the worker's code runs in the tab, which keeps the encrypted store then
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

test('the passcode is on once the accounts are encrypted, and off once they are in the clear', async({context}) => {
  test.setTimeout(600_000);

  const page = await context.newPage();
  await signIn(page, '/');
  const reader = await openReader(page);

  await takeReadersTurn(reader);
  await turnPasscodeOn(page, async() => {
    await expect.poll(() => passcodeChange(reader, 'pending'), {timeout: 30_000}).toBe(true);
    expect(await isPasscodeOn(reader), 'off while the accounts are in the clear').toBeFalsy();
    expect(await keptInTheClear(reader)).toContain('account1');
    await letGo(reader);
  });
  expect(await isPasscodeOn(reader)).toBe(true);
  await expect.poll(() => keptInTheClear(reader)).toEqual([]);

  await turnOffHeldUp(page, reader, 'pending');
  expect(await isPasscodeOn(reader), 'on while the accounts are encrypted').toBe(true);
  expect(await keptInTheClear(reader)).toEqual([]);
  await letGo(reader);
  await expect.poll(() => isPasscodeOn(reader), {timeout: 30_000}).toBe(false);
  expect(await keptInTheClear(reader)).toContain('account1');
});

test('the passcode turned off while every tab starts again is turned off whole', async({browser, context}) => {
  test.setTimeout(600_000);
  const cdp = await browser.newBrowserCDPSession();
  await cdp.send('Target.setDiscoverTargets', {discover: true});

  try {
    const page = await context.newPage();
    await signIn(page, '/');
    await turnPasscodeOn(page);
    await expect.poll(() => keptInTheClear(page)).toEqual([]);
    const reader = await openReader(page);

    await turnOffHeldUp(page, reader, 'held');

    const count = countStartsAgain(page);
    await broadcastReload(page);
    await reader.waitForTimeout(1500);
    expect(count.startsAgain, 'the tab waits for its change').toBe(0);
    expect(await mtprotoWorkers(cdp), 'and so does its worker').toHaveLength(1);

    await letGo(reader);
    await expect.poll(() => count.startsAgain, {timeout: 60_000}).toBeGreaterThan(0);
    await chatsShown(page);
    expect(await isPasscodeOn(reader)).toBe(false);
    expect(await keptInTheClear(reader)).toContain('account1');
  } finally {
    await cdp.detach().catch(() => {});
  }
});

test('the client locked by itself while the passcode is being changed is locked at once, and it is changed whole', async({context}) => {
  test.setTimeout(600_000);
  const NEW_PASSCODE = '5678';
  const page = await context.newPage();
  await signIn(page, '/');
  await turnPasscodeOn(page);
  await expect.poll(() => keptInTheClear(page)).toEqual([]);
  // Set the auto-lock delay before re-encryption because settings writes are held during the passcode change.
  await page.evaluate((key) => (window as any).rootScope.managers.appStateManager.setByKey(key, 0.02), joinDeepPath('settings', 'passcode', 'autoLockTimeoutMins'));
  const reader = await openReader(page);
  await reader.evaluate(() => {
    const channel = new BroadcastChannel((window as any).site.channel);
    (window as any).locked = new Promise<void>((resolve) => {
      channel.onmessage = ({data}) => data?.eventName === 'reload' && resolve();
    });
  });

  const count = countStartsAgain(page);
  await holdAccountsDatabase(reader);
  await makeNewPasscode(page, NEW_PASSCODE);
  await page.evaluate(() => {
    const proxy = (window as any).apiManagerProxy;
    void proxy.changePasscodeInWorker(() => proxy.invoke('changePasscode', (window as any).newPasscode));
  });
  await expect.poll(() => passcodeChange(reader, 'held'), {timeout: 30_000}).toBe(true);

  await page.evaluate(() => {
    (window as any).apiManagerProxy.updateTabStateIdle(false);
    (window as any).apiManagerProxy.updateTabStateIdle(true);
  });
  await reader.evaluate(() => (window as any).locked);
  expect(await page.evaluate(() => (window as any).apiManagerProxy.invoke('isLocked', undefined)), 'locked at once').toBe(true);
  expect(count.startsAgain, 'the tab waits for its change').toBe(0);

  await letGo(reader);
  await expect.poll(() => count.startsAgain, {timeout: 60_000}).toBeGreaterThan(0);
  await lockScreen(page).pressSequentially(NEW_PASSCODE, {timeout: 240_000});
  await lockScreen(page).press('Enter');
  await chatsShown(page);
  expect(await keptInTheClear(reader)).toEqual([]);
});

test('a tab that does not answer holds up nothing once the passcode is turned off while every tab starts again', async({context}) => {
  test.setTimeout(600_000);
  const page = await context.newPage();
  await signIn(page, '/');
  await turnPasscodeOn(page);
  await expect.poll(() => keptInTheClear(page)).toEqual([]);

  await openFrozenTab(page, true);

  const reader = await openReader(page);
  await turnOffHeldUp(page, reader, 'held');
  const count = countStartsAgain(page);
  await broadcastReload(page);
  await letGo(reader);

  await expect.poll(() => isPasscodeOn(reader), {timeout: 60_000}).toBe(false);
  await expect.poll(() => count.startsAgain, {timeout: 5_000}).toBeGreaterThan(0);
  await chatsShown(page);
  expect(await keptInTheClear(reader)).toContain('account1');
});

test('a worker that closes while the passcode is being turned on hands its key to no tab, and takes none', async({context}) => {
  test.setTimeout(600_000);
  const page = await context.newPage();
  await signIn(page, '/');
  const frozen = await openFrozenTab(page);
  await chatsShown(frozen);
  const reader = await openReader(page);

  await holdAccountsDatabase(reader);
  const count = countStartsAgain(page);
  await turnPasscodeOn(page, async() => {
    await expect.poll(() => passcodeChange(reader, 'held'), {timeout: 30_000}).toBe(true);
    await broadcastReload(page);
    expect(await frozen.evaluate(() => (window as any).apiManagerProxy.invoke('saveEncryptionKey', crypto.getRandomValues(new Uint8Array(32))).then(
      () => 'taken',
      () => 'refused'
    )), 'a key handed to it').toBe('refused');
    await letGo(reader);
  });

  await expect.poll(() => count.startsAgain, {timeout: 60_000}).toBeGreaterThan(0);
  expect(await isPasscodeOn(reader)).toBe(true);
  expect(await keptInTheClear(reader)).toEqual([]);
  expect(await frozen.evaluate(() => (window as any).handed)).toEqual([]);
});

test('a worker told to go while the passcode is being turned off goes once it is done, though a tab does not answer', async({context}) => {
  test.setTimeout(600_000);
  const page = await context.newPage();
  await signIn(page, '/');
  await turnPasscodeOn(page);
  await expect.poll(() => keptInTheClear(page)).toEqual([]);
  await openFrozenTab(page, true);

  const reader = await openReader(page);
  await turnOffHeldUp(page, reader, 'held');
  const count = countStartsAgain(page);
  await page.evaluate(() => (window as any).apiManagerProxy.invokeVoid('terminate', undefined));
  await letGo(reader);

  await expect.poll(() => isPasscodeOn(reader), {timeout: 60_000}).toBe(false);
  await expect.poll(() => count.startsAgain, {timeout: 5_000}).toBeGreaterThan(0);
  await chatsShown(page);
  expect(await keptInTheClear(reader)).toContain('account1');
});

test('the passcode turned on in two tabs at once is turned on once, and the accounts stay', async({context}) => {
  test.setTimeout(600_000);
  const page = await context.newPage();
  await signIn(page, '/');
  const other = await openChats(context, '/');
  await makeNewPasscode(other, '5678');
  await turnPasscodeOn(page);

  const turnedOnAgain = await other.evaluate(() => {
    const proxy = (window as any).apiManagerProxy;
    return proxy.changePasscodeInWorker(() => proxy.invoke('toggleUsingPasscode', {
      isUsingPasscode: true,
      ...(window as any).newPasscode,
      accountNumber: 1
    })).then(() => 'turned on', (error: any) => error?.type);
  });
  expect(turnedOnAgain, 'not turned on again').toBe('CANCELED');
  const account = () => page.evaluate(() => (window as any).AccountController.get(1).then((account: any) => account?.userId));
  expect(await account(), 'the account in its place').toBe(USER_ID);

  await other.close();
  await page.reload();
  await lockScreen(page).pressSequentially(PASSCODE, {timeout: 240_000});
  await lockScreen(page).press('Enter');
  await chatsShown(page);
  expect(await keptInTheClear(page)).toEqual([]);
});

test('the passcode is not turned on while whether it is on cannot be read', async({page}) => {
  test.setTimeout(600_000);
  await signIn(page, '/?noWorker=1');
  await makeNewPasscode(page, PASSCODE);

  const turnedOn = await page.evaluate(async() => {
    const {default: commonStateStorage} = await (window as any).e2eImport('/src/lib/commonStateStorage.ts');
    commonStateStorage.useStorage = false;
    const proxy = (window as any).apiManagerProxy;
    return proxy.changePasscodeInWorker(() => proxy.invoke('toggleUsingPasscode', {
      isUsingPasscode: true,
      ...(window as any).newPasscode,
      accountNumber: 1
    })).then(() => 'turned on', (error: any) => error?.type).finally(() => commonStateStorage.useStorage = true);
  });
  expect(turnedOn, 'not turned on').toBe('CANCELED');
  expect(await keptInTheClear(page)).toContain('account1');
});

test('signing out while the passcode is being turned off starts the tab again where the sign-out says', async({context}) => {
  test.setTimeout(600_000);
  const page = await context.newPage();
  await signIn(page, '/');
  await turnPasscodeOn(page);
  const reader = await openReader(page);
  await turnOffHeldUp(page, reader, 'held');

  const signedOutAt = await page.evaluate(() => {
    const win = window as any;
    const proxy = win.apiManagerProxy;
    history.replaceState(null, '', '#signing-out');
    win.startedAgainAt = [];
    win.appNavigationController.reload = (url?: boolean | URL) => {
      win.startedAgainAt.push(url instanceof URL ? url.href : location.href);
    };
    const [{callback}] = proxy.listeners.workerClosing;
    proxy.listeners.workerClosing.clear();
    proxy.addEventListener('workerClosing', () => {
      win.workerClosed = true;
      return callback();
    });
    win.webPushApiManager.unsubscribe = () => new Promise<void>((resolve) => win.letSignOutGo = resolve);
    win.rootScope.dispatchEventSingle('logging_out', {});
    return location.origin + '/';
  });
  await letGo(reader);

  await page.waitForFunction(() => (window as any).workerClosed, undefined, {timeout: 60_000});
  await page.waitForTimeout(1_000);
  await page.evaluate(() => (window as any).letSignOutGo());
  await expect.poll(() => page.evaluate(() => (window as any).startedAgainAt), {timeout: 30_000}).toContain(signedOutAt);
  expect(await page.evaluate(() => (window as any).startedAgainAt), 'only where the sign-out says').toEqual([signedOutAt]);
});

test('a change of the passcode that waits for its turn while every tab starts again is not made, and holds up nothing', async({context}) => {
  test.setTimeout(600_000);
  const page = await context.newPage();
  await signIn(page, '/');
  await turnPasscodeOn(page);
  await expect.poll(() => keptInTheClear(page)).toEqual([]);

  const reader = await openReader(page);
  await turnOffHeldUp(page, reader, 'pending');
  const count = countStartsAgain(page);
  await broadcastReload(page);

  await expect.poll(() => count.startsAgain, {timeout: 5_000}).toBeGreaterThan(0);
  expect(await passcodeChange(reader, 'pending'), 'nor waits').toBe(false);
  expect(await isPasscodeOn(reader)).toBe(true);
  expect(await keptInTheClear(reader)).toEqual([]);
  await letGo(reader);
  await expect(lockScreen(page)).toBeVisible({timeout: 240_000});
});
