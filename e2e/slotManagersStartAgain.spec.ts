import {test, expect, type Page} from '@playwright/test';
import {AUTH_KEY, OTHER_AUTH_KEY, slotRecord} from '../src/tests/fixtures/authKey';
import {CURRENT_ACCOUNT_QUERY_PARAM} from '../src/lib/accounts/constants';
import {chatsShown, countStartsAgain, openChats, signInTo, WITHOUT_TELEGRAM} from './siteWorkers.helpers';

// The site's tabs share one MTProto worker, which makes the managers of every slot once, for the account each slot holds
// as it starts. Web A signs accounts in and out of the same slots meanwhile: an account it signs out leaves its slot
// free, or to another one, while the worker's managers of the slot still hold all of it. A tab about to use them lets
// them go first, as a session the server refused goes but with nothing signed out: every tab of the worker starts again,
// with a worker that reads the slot as it is, and the tab goes on with what it was doing once it is back - adding an
// account to the free slot, or switching to the one Web A has put there.
//
// Telegram is out of reach: the sessions are made up, and what the account before has is handed to the worker as if
// it had come from the server.

// * kept out of reach wherever the browser runs
test.use(WITHOUT_TELEGRAM);
// * the dev server's first start of the client takes a while
test.describe.configure({timeout: 600_000});

const OWN = 111111111;
const ALICE = 222222222;
// * someone only Alice knows
const ALICES_CONTACT = 333333333;
const BOB = 444444444;

// * what the worker's managers of the second slot hold of the account before: whom they act for, and its contact
const heldOfAlice = (page: Page) => page.evaluate(async(contactId: number) => {
  const managers = (window as any).createProxiedManagersForAccount(2);
  return {
    actsFor: await managers.rootScope.getMyId(),
    knowsContact: !!(await managers.appUsersManager.getUser(contactId))
  };
}, ALICES_CONTACT);

// * how many times the tab has let the service worker go - over its restarts: with it go the push subscriptions of the
// * accounts signed in
const countUnregisters = (page: Page) => page.evaluate(() => {
  const {unregister} = ServiceWorkerRegistration.prototype;
  ServiceWorkerRegistration.prototype.unregister = function() {
    sessionStorage.setItem('e2e-unregisters', '' + (+sessionStorage.getItem('e2e-unregisters') + 1));
    return unregister.call(this);
  };
});
const unregisters = (page: Page) => page.evaluate(() => +sessionStorage.getItem('e2e-unregisters'));

// * this client signed in to two accounts: its own in the first slot, Alice in the second
test.beforeEach(({page}) => signInTo(page, '/', [{userId: OWN, authKey: AUTH_KEY}, {userId: ALICE, authKey: OTHER_AUTH_KEY}]));

test('an account added to a slot Web A signed the account before out of is signed in to with a worker that knows nothing of that one', async({page: first, context}) => {
  // * the worker's managers of the second slot have what Alice has, and those of the first one their own user
  await first.evaluate(async([own, alice, contactId]) => {
    const {createProxiedManagersForAccount} = window as any;
    await createProxiedManagersForAccount(1).appUsersManager.saveApiUsers([
      {_: 'user', pFlags: {self: true}, id: own, access_hash: '3', first_name: 'Own'}
    ]);
    await createProxiedManagersForAccount(2).appUsersManager.saveApiUsers([
      {_: 'user', pFlags: {self: true}, id: alice, access_hash: '1', first_name: 'Alice'},
      {_: 'user', pFlags: {contact: true}, id: contactId, access_hash: '2', first_name: 'Zed'}
    ]);
  }, [OWN, ALICE, ALICES_CONTACT] as const);
  expect(await heldOfAlice(first)).toEqual({actsFor: ALICE, knowsContact: true});

  // * Web A signs Alice out: her slot is free, and this client's worker has not heard of it
  await first.evaluate(() => localStorage.removeItem('account2'));

  // * a tab opened since sees the slot free, and adds an account to it
  const second = await openChats(context, '/');
  const firstStarts = countStartsAgain(first);
  const secondStarts = countStartsAgain(second);
  await countUnregisters(second);
  // * a page out of sight draws no frames, which the sign-in screens wait for as they come
  await second.bringToFront();
  // * what the menu's item does: the menu itself waits for the server's settings, out of reach here
  await second.evaluate(() => (window as any).appSidebarLeft.addAccount());

  // * the sign-in comes over the app, as adding an account always shows it - with every tab of the worker started again
  // * before it, so a worker of now has the slot's managers
  await expect(second.locator('#auth-pages')).toBeVisible({timeout: 240_000});
  expect(await heldOfAlice(second)).toEqual({actsFor: 0, knowsContact: false});
  expect(secondStarts.startsAgain).toBeGreaterThan(0);
  await expect.poll(() => firstStarts.startsAgain).toBeGreaterThan(0);
  // * the tab stays on its account underneath
  expect(new URL(second.url()).searchParams.get(CURRENT_ACCOUNT_QUERY_PARAM)).not.toBe('2');
  expect(await second.evaluate(() => (window as any).rootScope.myId)).toBe(OWN);
  // * nobody was signed out: what the accounts signed in have of the site stays
  expect(await unregisters(second)).toBe(0);
});

test('a switch to a slot Web A has put another user in since goes there with a worker that knows nothing of the account before', async({page}) => {
  expect((await heldOfAlice(page)).actsFor).toBe(ALICE);

  // * Web A signs Alice out and Bob in, into her slot: this client's worker has not heard of it
  const bob = slotRecord(BOB, {dc2_auth_key: 'ef'.repeat(256), dc2_server_salt: 'ef'.repeat(8)});
  await page.evaluate((bob) => localStorage.setItem('account2', JSON.stringify(bob)), bob);

  const starts = countStartsAgain(page);
  // * the page the tab starts again with
  const startedAgain = page.waitForEvent('domcontentloaded', {timeout: 120_000});
  // * not waited for in the page: it starts again on the way
  await page.evaluate(() => {
    (window as any).switchAccount(2);
  });

  // * the tab starts again, into the account switched to, and shows Bob
  await expect.poll(() => starts.startsAgain, {timeout: 60_000}).toBeGreaterThan(0);
  await startedAgain;
  await chatsShown(page);
  expect(new URL(page.url()).searchParams.get(CURRENT_ACCOUNT_QUERY_PARAM)).toBe('2');
  expect(await page.evaluate(() => (window as any).rootScope.myId)).toBe(BOB);
  expect((await heldOfAlice(page)).actsFor).toBe(BOB);
});
