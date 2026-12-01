import {test, expect, type Browser, type Page} from '@playwright/test';
import {AUTH_KEY} from '../src/tests/fixtures/authKey';

// The browser has one push subscription (and one sign-in state at t.me), shared by every account slot and by the tabs
// of the test servers. A tab that starts on its sign-in screen ends them only when no account is signed in at all: a
// tab opened on an empty slot (?account=2) or on the test servers (?test=1) - any link can open one - leaves the
// notifications of the signed-in accounts alone.

// * the browser's push subscription, as the page's own code sees it; a real one needs a push service. What ends it is
// * counted in the tab's storage: the first start registers the service worker and may load the page again
const UNSUBSCRIBED_KEY = 'e2e_push_unsubscribed';
const fakePushSubscription = (key: string) => {
  const endpoint = 'https://push.invalid/e2e';
  const subscription = {
    endpoint,
    options: {},
    getKey: () => new ArrayBuffer(16),
    toJSON: () => ({endpoint, keys: {p256dh: 'AA', auth: 'AA'}}),
    unsubscribe: async() => {
      sessionStorage.setItem(key, '' + (+sessionStorage.getItem(key) + 1));
      return true;
    }
  };
  PushManager.prototype.getSubscription = async() => subscription as any;
  PushManager.prototype.subscribe = async() => subscription as any;
};

const openSignIn = async(browser: Browser, path: string, signedIn: boolean) => {
  const context = await browser.newContext();
  await context.addInitScript(fakePushSubscription, UNSUBSCRIBED_KEY);
  if(signedIn) {
    await context.addInitScript((authKey) => {
      if(!localStorage.getItem('account1')) {
        localStorage.setItem('account1', JSON.stringify({userId: '777000777', dcId: 2, dc2_auth_key: authKey}));
      }
    }, AUTH_KEY);
  }

  const page = await context.newPage();
  const signInMounted = page.waitForEvent('console', {
    predicate: (message) => message.text().startsWith('Will mount auth page'),
    timeout: 180_000
  });
  await page.goto(path, {waitUntil: 'commit', timeout: 120_000});
  await signInMounted;
  return page;
};

const unsubscribed = (page: Page) => page.evaluate((key) => +sessionStorage.getItem(key), UNSUBSCRIBED_KEY);

test('a sign-in screen ends the browser\'s push subscription only when nobody is signed in', async({browser}) => {
  test.setTimeout(600_000);

  // * nobody is signed in: the subscription is nobody's
  const signedOut = await openSignIn(browser, '/', false);
  await expect.poll(() => unsubscribed(signedOut), {timeout: 60_000}).toBeGreaterThan(0);
  await signedOut.context().close();

  for(const path of ['/?account=2', '/?test=1']) {
    const page = await openSignIn(browser, path, true);
    // * the signed-out case above ends it a few seconds after its sign-in screen
    await page.waitForTimeout(15_000);
    expect(await unsubscribed(page), path).toBe(0);
    await page.context().close();
  }
});
