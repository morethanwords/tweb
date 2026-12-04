import {test, expect, type Page} from '@playwright/test';
import type {StateSettings} from '../src/config/state';
import {joinDeepPath} from '../src/helpers/object/setDeepProperty';
import {AUTH_KEY} from '../src/tests/fixtures/authKey';
import {broadcastReload, mtprotoWorkers, siteNames} from './siteWorkers.helpers';

// What turning the passcode on keeps out of localStorage: the accounts with their auth keys go into the encrypted store.
//
// Telegram is out of reach: the session is the one a sign-in stores, with a made-up key, and a change to the account
// is an update the worker is handed as if from the server.

// * kept out of reach wherever the browser runs: a made-up key that reached Telegram would be refused, and the client
// * would sign itself out
test.use({launchOptions: {args: ['--host-resolver-rules=MAP *.telegram.org ~NOTFOUND']}});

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

// * `whileTurning`: once it is asked for, before it is waited for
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

// * what the passcode's screen hands the worker for a new passcode - what checks it, and its key - kept in the page
const makeNewPasscode = (page: Page, passcode: string) => page.evaluate(async(passcode) => {
  const {createEncryptionArtifactsForPasscode} = await (window as any).e2eImport('/src/lib/passcode/utils.ts');
  const {exportEncryptionKey} = await (window as any).e2eImport('/src/lib/passcode/keyStore.ts');
  const {verificationHash, verificationSalt, encryptionSalt, encryptionKey} = await createEncryptionArtifactsForPasscode(passcode);
  (window as any).newPasscode = {
    toStore: {verificationHash, verificationSalt, encryptionSalt},
    encryptionKey: await exportEncryptionKey(encryptionKey)
  };
}, passcode);

// * on the passcode's screen, which turning it on leaves open; not waited for
async function turnPasscodeOff(page: Page) {
  await page.locator('.sidebar-slider-item.active').getByText('Turn Passcode Off', {exact: true}).click();
  await page.getByRole('button', {name: 'Turn Off', exact: true}).click();
}

const isPasscodeOn = async(page: Page) => ((await readCommonStore(page, 'settings')) as StateSettings)?.passcode?.enabled;

// * A page of the site that reads the accounts, as a tab does as it starts: beside other readers, while no worker of
// * the site changes the passcode (the Web Lock `tweb-passcode-change`, shared). Not the client, and none of its workers:
// * a page of its origin that does nothing, with the names the site meets by (`site`) taken from the client (`page`)
async function openReader(page: Page) {
  const reader = await page.context().newPage();
  await reader.goto('/embed.html');
  await reader.evaluate((names) => (window as any).site = names, await siteNames(page));
  return reader;
}

// * The reader holds up a change of the passcode till it lets go (`letGo`). Before it begins: the reader takes its turn
// * to read, and the change waits for it (`pending`)
const takeReadersTurn = (reader: Page) => reader.evaluate(() => new Promise<void>((taken) => {
  navigator.locks.request((window as any).site.passcodeLock, {mode: 'shared'}, () => new Promise<void>((done) => {
    (window as any).letGo = done;
    taken();
  }));
}));

// * Or begun, as it moves the accounts (`held`): the reader holds their database, in a transaction it keeps going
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

// * a change of the passcode has been asked for and waits for its turn (`pending`), or has it (`held`)
const passcodeChange = (reader: Page, state: 'pending' | 'held') => reader.evaluate(async(state) => {
  const locks = (await navigator.locks.query())[state];
  return locks.some((lock) => lock.name === (window as any).site.passcodeLock && lock.mode === 'exclusive');
}, state);

// * the passcode asked to be turned off, on the passcode's screen, and the change held up by the reader (`at`, see above)
async function turnOffHeldUp(page: Page, reader: Page, at: 'pending' | 'held') {
  await (at === 'pending' ? takeReadersTurn(reader) : holdAccountsDatabase(reader));
  await turnPasscodeOff(page);
  await expect.poll(() => passcodeChange(reader, at), {timeout: 30_000}).toBe(true);
}

// * Another tab of the client, on its worker, that does not start again - a page the browser froze - and keeps what
// * it is handed with the passcode's key (`handed`). `silent`: nor does it answer a change of the passcode
async function openFrozenTab(page: Page, silent?: boolean) {
  const tab = await page.context().newPage();
  await tab.goto('/');
  await tab.waitForFunction(() => (window as any).apiManagerProxy);
  await tab.evaluate(async(silent) => {
    const proxy = (window as any).apiManagerProxy;
    await proxy.invoke('isLocked', undefined);
    const handed: string[] = (window as any).handed = [];
    // * what is asked of a tab goes to its first listener alone: the tab's own is taken into this one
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

// * the page asks for its next one
function countStartsAgain(page: Page) {
  const count = {startsAgain: 0};
  page.on('request', (request) => request.isNavigationRequest() && request.frame() === page.mainFrame() && ++count.startsAgain);
  return count;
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

// * Whether the passcode is on says to whoever reads the accounts - a tab as it starts - where they are: in the clear or
// * encrypted. It turns with them, while nobody reads: read turned before they moved, the accounts were not where it
// * said, and the tab took the first one for signed out and wrote the keys kept the old way into its slot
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

// * Every tab of the site starts again (a lock in another tab, say) while the passcode is being turned off: the tab
// * that turns it off and its worker wait for it to be done. Gone at once, they left the setting turned and the
// * accounts where they were, or half moved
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

    // * the change begun, and held up by the reader
    await turnOffHeldUp(page, reader, 'held');

    const count = countStartsAgain(page);
    await broadcastReload(page);
    await reader.waitForTimeout(1500);
    expect(count.startsAgain, 'the tab waits for its change').toBe(0);
    expect(await mtprotoWorkers(cdp), 'and so does its worker').toHaveLength(1);

    await letGo(reader);
    // * it starts again once the change is done, signed in, with the passcode off
    await expect.poll(() => count.startsAgain, {timeout: 60_000}).toBeGreaterThan(0);
    await chatsShown(page);
    expect(await isPasscodeOn(reader)).toBe(false);
    expect(await keptInTheClear(reader)).toContain('account1');
  } finally {
    await cdp.detach().catch(() => {});
  }
});

// * The client locks itself (Auto-lock) while the passcode is being changed: it is locked from that moment on, though
// * its worker stays till the change is done. Left unlocked till then, it handed a tab coming back to it the passcode's
// * key
test('the client locked by itself while the passcode is being changed is locked at once, and it is changed whole', async({context}) => {
  test.setTimeout(600_000);
  const NEW_PASSCODE = '5678';
  const page = await context.newPage();
  await signIn(page, '/');
  await turnPasscodeOn(page);
  await expect.poll(() => keptInTheClear(page)).toEqual([]);
  // * Auto-lock after a moment of every tab idle - set before: nothing of the settings is written while the accounts
  // * are encrypted anew
  await page.evaluate((key) => (window as any).rootScope.managers.appStateManager.setByKey(key, 0.02), joinDeepPath('settings', 'passcode', 'autoLockTimeoutMins'));
  const reader = await openReader(page);
  // * a lock tells every tab of the site to start again
  await reader.evaluate(() => {
    const channel = new BroadcastChannel((window as any).site.channel);
    (window as any).locked = new Promise<void>((resolve) => {
      channel.onmessage = ({data}) => data?.eventName === 'reload' && resolve();
    });
  });

  const count = countStartsAgain(page);
  await holdAccountsDatabase(reader);
  // * as the passcode's screen changes it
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

// * Every tab of the site starts again while the passcode is being turned off, and another tab of the same worker does
// * not answer what it is told of the change (a page the browser froze answers only once it is back): the tab that
// * turns it off starts again once the change is done all the same. Waiting for that answer, the worker did not close,
// * and the tab started again only when it gave up waiting for its change - to come back to that worker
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

  // * the change is done - the passcode is turned off last - and the tab starts again right after, not once it gives
  // * up waiting for its change (half a minute)
  await expect.poll(() => isPasscodeOn(reader), {timeout: 60_000}).toBe(false);
  await expect.poll(() => count.startsAgain, {timeout: 5_000}).toBeGreaterThan(0);
  await chatsShown(page);
  expect(await keptInTheClear(reader)).toContain('account1');
});

// * Every tab of the site starts again while the passcode is being turned on: its worker, locked from that moment on,
// * waits for the change, and hands the passcode's key to no tab meanwhile, nor takes one. A tab that came back to it,
// * or one that does not start again, held the key of a client locked; a key handed to it was the one the change read
// * with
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

  // * the change is done, and the tab that asked for it starts again
  await expect.poll(() => count.startsAgain, {timeout: 60_000}).toBeGreaterThan(0);
  expect(await isPasscodeOn(reader)).toBe(true);
  expect(await keptInTheClear(reader)).toEqual([]);
  expect(await frozen.evaluate(() => (window as any).handed)).toEqual([]);
});

// * The worker is told to go (signing out) while it changes the passcode, and another tab of it does not answer what it
// * is told of the change: it goes once the change is done all the same, as it does when every tab starts again.
// * Waiting for that answer, it stayed, with what it held of the accounts, for the tabs starting again to come back to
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
  // * its tabs told that it goes, which start again
  await expect.poll(() => count.startsAgain, {timeout: 5_000}).toBeGreaterThan(0);
  await chatsShown(page);
  expect(await keptInTheClear(reader)).toContain('account1');
});

// * Two tabs turn the passcode on, the second one entering it while the first one did: turned on again, the plain copy
// * of the accounts' slots - emptied the first time - went over the encrypted one, and every account was signed out
test('the passcode turned on in two tabs at once is turned on once, and the accounts stay', async({context}) => {
  test.setTimeout(600_000);
  const page = await context.newPage();
  await signIn(page, '/');
  const other = await context.newPage();
  await other.goto('/');
  await chatsShown(other);
  await makeNewPasscode(other, '5678');
  await turnPasscodeOn(page);

  // * as the other tab's passcode screen turns it on, entered there meanwhile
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

  // * the last tab of the worker gone, the next one is locked
  await other.close();
  await page.reload();
  await lockScreen(page).pressSequentially(PASSCODE, {timeout: 240_000});
  await lockScreen(page).press('Enter');
  await chatsShown(page);
  expect(await keptInTheClear(page)).toEqual([]);
});

// * The store of whether the passcode is on failed to be read, and is no longer written: turned on then, what checks the
// * passcode and the setting stayed in memory while the accounts were encrypted - gone with the page, and the accounts
// * with them. The worker's code runs in the tab here, which reaches its store
test('the passcode is not turned on while whether it is on cannot be read', async({page}) => {
  test.setTimeout(600_000);
  await signIn(page, '/?noWorker=1');
  await makeNewPasscode(page, PASSCODE);

  const turnedOn = await page.evaluate(async() => {
    const {default: commonStateStorage} = await (window as any).e2eImport('/src/lib/commonStateStorage.ts');
    // * as a failed read leaves it (`AppStorage`)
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

// * Signing out tells the worker to go as well, and says itself where the tab starts again (the accounts' places may
// * shift): the worker closing once its change of the passcode is done does not take the tab anywhere before it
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
    // * a page of the client as it was when signing out, and where it is taken to (not taken there)
    history.replaceState(null, '', '#signing-out');
    win.startedAgainAt = [];
    win.appNavigationController.reload = (url?: boolean | URL) => {
      win.startedAgainAt.push(url instanceof URL ? url.href : location.href);
    };
    // * what is asked of a tab goes to its first listener alone: the tab's own is taken into this one
    const [{callback}] = proxy.listeners.workerClosing;
    proxy.listeners.workerClosing.clear();
    proxy.addEventListener('workerClosing', () => {
      win.workerClosed = true;
      return callback();
    });
    // * the sign-out's own steps held up till the change is done (one of them let go of here): otherwise the tab lets
    // * go of its worker first, and hears nothing of its closing
    win.webPushApiManager.unsubscribe = () => new Promise<void>((resolve) => win.letSignOutGo = resolve);
    win.rootScope.dispatchEventSingle('logging_out', {});
    return location.origin + '/';
  });
  await letGo(reader);

  await page.waitForFunction(() => (window as any).workerClosed, undefined, {timeout: 60_000});
  // * past the moment a tab its closing worker tells starts again
  await page.waitForTimeout(1_000);
  await page.evaluate(() => (window as any).letSignOutGo());
  await expect.poll(() => page.evaluate(() => (window as any).startedAgainAt), {timeout: 30_000}).toContain(signedOutAt);
  expect(await page.evaluate(() => (window as any).startedAgainAt), 'only where the sign-out says').toEqual([signedOutAt]);
});

// * Every tab of the site starts again while a change of the passcode waits for its turn - behind a page that reads the
// * accounts as it starts and does not finish (frozen by the browser): the change is not made, and the tab that asked
// * for it starts again at once. Waited for, it kept the worker from closing, and the tabs from starting again, till
// * that page was back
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
