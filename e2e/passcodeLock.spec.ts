import {test, expect, type Page} from '@playwright/test';
import {isPageOrWorker, type TargetLink} from './memory.helpers';
import {chatsShown, countStartsAgain, enterPasscode as typePasscode, leaveIdle, lockScreen, mtprotoWorkers, openChats, SECOND_WORKER_FLAG, sendOwnUser, setShortAutoLock, signIn, turnPasscodeOn, USER_ID, WITHOUT_TELEGRAM, withTargets} from './siteWorkers.helpers';

// The lock takes the passcode's key and the accounts away from the tabs and the workers, and leaves the pages be.

test.use(WITHOUT_TELEGRAM);
test.describe.configure({timeout: 300_000});

// the settings the passcode was turned on in are still open over the button
const lock = async(page: Page) => {
  await page.bringToFront();
  await page.locator('.sidebar-lock-button').dispatchEvent('click');
};

const enterPasscode = async(page: Page) => {
  await page.bringToFront();
  await typePasscode(page);
};

const isLocked = (page: Page) => expect.poll(() => page.evaluate(() => (window as any).apiManagerProxy.isLockedInPlace()), {timeout: 30_000}).toBe(true);
const isUnlocked = (page: Page) => expect(lockScreen(page)).toBeHidden({timeout: 30_000});

const mirrored = (page: Page) => page.evaluate(() => {
  const {mirrors} = (window as any).apiManagerProxy;
  return Object.keys(mirrors.peers).length + Object.keys(mirrors.messages).length;
});

// longer than a page or a worker is given to answer (`TargetLink.send`): one that does not is named in the error then
const LOOK_FOR_KEY = {timeout: 40_000};

// every page and worker of the site that has a key of the local data in its heap, garbage collected
async function holdersOfKey(link: TargetLink) {
  const {targetInfos} = await link.cdp.send('Target.getTargets');
  const targets = targetInfos.filter((target) => isPageOrWorker(target) && /^(blob:)?http/.test(target.url));
  const holders = await link.forEachTarget(targets, async({targetId, type, url}) => {
    const {result: {objectId: prototypeObjectId}} = await link.send(targetId, 'Runtime.evaluate', {expression: 'CryptoKey.prototype'});
    const {objects} = await link.send(targetId, 'Runtime.queryObjects', {prototypeObjectId});
    const {result} = await link.send(targetId, 'Runtime.callFunctionOn', {
      objectId: objects.objectId,
      functionDeclaration: `function() {return this.some((key) => key.algorithm.name === 'AES-GCM')}`,
      returnByValue: true
    });
    // what was found would be kept for DevTools otherwise, and found again next time
    await link.send(targetId, 'Runtime.releaseObject', {objectId: objects.objectId});
    return result.value && `${type} ${url}`;
  });
  return holders.filter(Boolean) as string[];
}

// whether a crypto worker answers the service worker, through the port a tab has given it
async function serviceWorkerHasCrypto(link: TargetLink) {
  const {targetInfos} = await link.cdp.send('Target.getTargets');
  const {targetId} = targetInfos.find(({type}) => type === 'service_worker')!;
  const {result} = await link.send(targetId, 'Runtime.evaluate', {
    expression: `Promise.race([
      cryptoMessagePort.invokeCrypto('sha1', new Uint8Array(1)).then((hash) => hash.length),
      new Promise((resolve) => setTimeout(resolve, 5000, 'no answer'))
    ])`,
    awaitPromise: true,
    returnByValue: true
  });
  return result.value;
}

const inServiceWorker = async(link: TargetLink) => (await holdersOfKey(link)).some((holder) => holder.startsWith('service_worker'));

// the members the crypto pool has grown by run from a blob of the MTProto worker's
async function grownCryptoWorkers(link: TargetLink) {
  const {targetInfos} = await link.cdp.send('Target.getTargets');
  const targets = targetInfos.filter(({type, url}) => ['shared_worker', 'worker'].includes(type) && url.startsWith('blob:'));
  const areCrypto = await link.forEachTarget(targets, async({targetId}) => {
    const {result} = await link.send(targetId, 'Runtime.evaluate', {expression: '!!self.cryptoMessagePort', returnByValue: true});
    return result.value;
  });
  return areCrypto.filter(Boolean).length;
}

const ownName = (page: Page) => page.evaluate(() => (window as any).rootScope.managers.appUsersManager.getSelf().then((self: any) => self?.first_name));

async function signInWithPasscode(page: Page) {
  await signIn(page, '/');
  await sendOwnUser(page, USER_ID);
  await turnPasscodeOn(page);
}

test('every tab is locked and unlocked in its page, with nothing of the accounts kept while it is locked', async({browser, context}) => {
  await withTargets(browser, async(cdp, link) => {
    const first = await context.newPage();
    await signInWithPasscode(first);
    const second = await openChats(context, '/');
    const elsewhere = await context.newPage();
    await elsewhere.goto(`/?${SECOND_WORKER_FLAG}=1`);
    await enterPasscode(elsewhere);
    await chatsShown(elsewhere);
    expect(await ownName(first)).toBe('Ann');

    const tabs = [first, second, elsewhere];
    const counts = tabs.map(countStartsAgain);
    for(let i = 0; i < 2; ++i) {
      await lock(first);
      for(const tab of tabs) {
        await isLocked(tab);
        await expect(lockScreen(tab)).toBeVisible();
        expect(await mirrored(tab)).toBe(0);
      }
      await expect.poll(async() => (await mtprotoWorkers(cdp)).length, {timeout: 15_000}).toBe(2);
      await expect.poll(() => holdersOfKey(link), LOOK_FOR_KEY).toEqual([]);

      await enterPasscode(first);
      await isUnlocked(first);
      await isUnlocked(second);
      await expect(lockScreen(elsewhere), 'its worker has not been given the passcode').toBeVisible();
      await enterPasscode(elsewhere);
      for(const tab of tabs) {
        await isUnlocked(tab);
        expect(await ownName(tab)).toBe('Ann');
      }
    }

    expect(await holdersOfKey(link), 'the key is there to be found once unlocked').not.toEqual([]);
    expect(counts.map(({startsAgain}) => startsAgain)).toEqual([0, 0, 0]);
    expect(await mtprotoWorkers(cdp)).toHaveLength(2);
  });
});

for(const flags of ['', '?noSharedWorker=1']) {
  test(`the service worker has a crypto worker after the lock${flags && ', ' + flags}`, async({browser, page}) => {
    await withTargets(browser, async(cdp, link) => {
      await signIn(page, '/' + flags);
      await turnPasscodeOn(page);
      await expect.poll(() => serviceWorkerHasCrypto(link), {timeout: 30_000}).toBe(20);
      const grows = await page.evaluate(() => navigator.hardwareConcurrency > 1);
      if(grows) {
        await expect.poll(() => page.evaluate(() => (window as any).apiManagerProxy.ensureThreadedWorkers('crypto', 2)), {timeout: 15_000}).toBe(2);
        await expect.poll(() => grownCryptoWorkers(link), {timeout: 15_000}).toBe(1);
      }

      const count = countStartsAgain(page);
      await lock(page);
      await isLocked(page);
      await expect.poll(() => holdersOfKey(link), LOOK_FOR_KEY).toEqual([]);
      await expect.poll(() => grownCryptoWorkers(link), {timeout: 15_000}).toBe(0);
      await enterPasscode(page);
      await isUnlocked(page);
      expect(await serviceWorkerHasCrypto(link)).toBe(20);

      await expect.poll(() => inServiceWorker(link), LOOK_FOR_KEY).toBe(true);
      const workerType = flags ? 'worker' : 'shared_worker';
      expect((await holdersOfKey(link)).some((holder) => holder.startsWith(workerType + ' ')), 'the MTProto worker is looked into').toBe(true);
      await page.evaluate(() => (window as any).apiManagerProxy.serviceMessagePort.invokeVoid('forgetEncryptionKey', undefined));
      await page.waitForTimeout(1000);
      expect(await inServiceWorker(link), 'given back after a tab that was late to the lock').toBe(true);
      expect(count.startsAgain).toBe(0);
    });
  });
}

test('a tab that waits to start again for the lock gives the key back to no service worker', async({browser, context}) => {
  await withTargets(browser, async(cdp, link) => {
    const first = await context.newPage();
    await signInWithPasscode(first);
    const second = await openChats(context, '/');
    await expect.poll(() => inServiceWorker(link), LOOK_FOR_KEY).toBe(true);
    // it starts again only once a change of the passcode it is in the middle of is over
    await second.evaluate(() => {
      (window as any).apiManagerProxy.changePasscodeInWorker(() => new Promise((resolve) => (window as any).endChange = resolve));
    });
    const count = countStartsAgain(second);
    await lock(first);
    await isLocked(first);
    await expect.poll(() => inServiceWorker(link), LOOK_FOR_KEY).toBe(false);
    await first.waitForTimeout(1000);
    expect(await inServiceWorker(link)).toBe(false);
    expect(count.startsAgain).toBe(0);
    await second.evaluate(() => (window as any).endChange());
    await expect(lockScreen(second)).toBeVisible({timeout: 60_000});
    expect(await inServiceWorker(link)).toBe(false);
  });
});

test('a tab left for the auto-lock time is locked in its page, however long its lock screen takes to load', async({page}) => {
  await signInWithPasscode(page);
  const count = countStartsAgain(page);
  let load!: () => void;
  const loading = new Promise<void>((resolve) => load = resolve);
  await page.route('**/passcodeLockScreen.tsx*', (route) => loading.then(() => route.continue()));
  await setShortAutoLock(page);
  await leaveIdle(page);
  await isLocked(page);
  expect(await mirrored(page)).toBe(0);
  await expect(lockScreen(page)).toBeHidden();
  load();
  await enterPasscode(page);
  await isUnlocked(page);
  expect(count.startsAgain).toBe(0);
});

test('the passcode entered as the lock screen comes in unlocks the client once it is locked', async({page}) => {
  await signInWithPasscode(page);
  const count = countStartsAgain(page);
  await lock(page);
  await enterPasscode(page);
  await isUnlocked(page);
  expect(await page.evaluate(() => (window as any).apiManagerProxy.isLockedInPlace())).toBe(false);
  expect(await ownName(page)).toBe('Ann');
  expect(count.startsAgain).toBe(0);
});

test('a tab locked as a newer version starts in another one starts again unlocked, and leaves its data be', async({page}) => {
  // a worker of this tab alone: the passcode's key has to come to the next one from the page
  await signIn(page, '/?noSharedWorker=1');
  await turnPasscodeOn(page);
  await lock(page);
  await isLocked(page);
  await page.evaluate(() => localStorage.setItem('k_build', '99999999'));
  const count = countStartsAgain(page);
  await enterPasscode(page);
  await expect.poll(() => count.startsAgain, {timeout: 30_000}).toBe(1);
  await expect(page.locator('body.deactivated')).toBeVisible({timeout: 240_000});
  await expect(lockScreen(page)).toBeHidden();
  expect(await page.evaluate(() => localStorage.getItem('k_build'))).toBe('99999999');
});

test('a chat link opened in the locked tab is where the app opens once unlocked', async({page}) => {
  await signInWithPasscode(page);
  await lock(page);
  await isLocked(page);
  await page.evaluate((hash) => void (location.hash = hash), '#' + USER_ID);
  await enterPasscode(page);
  await isUnlocked(page);
  await expect.poll(() => page.evaluate(() => (window as any).appImManager.chat?.peerId), {timeout: 30_000}).toBe(USER_ID);
});

test('stars that can still be taken back are sent as the lock comes, and the worker stays till the server has answered for what is on its way', async({page}) => {
  await signInWithPasscode(page);
  await page.evaluate(async(userId) => {
    const [{PENDING_PAID_REACTIONS}, {default: pause}] = await Promise.all([
      (window as any).e2eImport('/src/components/chat/reactions.ts'),
      (window as any).e2eImport('/src/helpers/schedulers/pause.ts')
    ]);
    const {rootScope, apiManagerProxy} = window as any;
    const {appMessagesManager} = rootScope.managers;
    PENDING_PAID_REACTIONS.set('post', {send: async() => {
      PENDING_PAID_REACTIONS.delete('post');
      // * a message the worker waits for the server to answer for, longer than the screens take to close
      await appMessagesManager.createGramTransferDraft({peerId: userId, randomId: '1', amount: '1', address: 'a'});
      void pause(2500).then(() => {
        (window as any).answeredWhenLocked = apiManagerProxy.isLockedInPlace();
        appMessagesManager.finalizePendingMessage('1', {_: 'message', id: 1, mid: 1, peerId: userId, pFlags: {}});
      });
    }});
  }, USER_ID);
  await lock(page);
  await isLocked(page);
  await expect.poll(() => page.evaluate(() => (window as any).answeredWhenLocked)).toBe(false);
});

test('a tab with a call in it starts again to be locked: the call goes with the worker', async({page}) => {
  await signInWithPasscode(page);
  await page.evaluate(async() => {
    const {holdCall} = await (window as any).e2eImport('/src/lib/calls/callAccount.ts');
    holdCall(1).setId('1');
  });
  const count = countStartsAgain(page);
  await lock(page);
  await expect.poll(() => count.startsAgain, {timeout: 30_000}).toBe(1);
  await expect(lockScreen(page)).toBeVisible({timeout: 240_000});
});
