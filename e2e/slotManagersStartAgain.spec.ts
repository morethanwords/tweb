import {test, expect, type Page} from '@playwright/test';
import {AUTH_KEY, OTHER_AUTH_KEY, slotRecord} from '../src/tests/fixtures/authKey';
import {CURRENT_ACCOUNT_QUERY_PARAM} from '../src/lib/accounts/constants';
import {chatsShown, countStartsAgain, openChats, signInTo, WITHOUT_TELEGRAM} from './siteWorkers.helpers';

test.use(WITHOUT_TELEGRAM);
// * the dev server's first start of the client takes a while
test.describe.configure({timeout: 600_000});

const OWN = 111111111;
const ALICE = 222222222;
const ALICES_CONTACT = 333333333;
const BOB = 444444444;

const heldOfAlice = (page: Page) => page.evaluate(async(contactId: number) => {
  const managers = (window as any).createProxiedManagersForAccount(2);
  return {
    actsFor: await managers.rootScope.getMyId(),
    knowsContact: !!(await managers.appUsersManager.getUser(contactId))
  };
}, ALICES_CONTACT);

const countUnregisters = (page: Page) => page.evaluate(() => {
  const {unregister} = ServiceWorkerRegistration.prototype;
  ServiceWorkerRegistration.prototype.unregister = function() {
    sessionStorage.setItem('e2e-unregisters', '' + (+sessionStorage.getItem('e2e-unregisters') + 1));
    return unregister.call(this);
  };
});
const unregisters = (page: Page) => page.evaluate(() => +sessionStorage.getItem('e2e-unregisters'));

test.beforeEach(({page}) => signInTo(page, '/', [{userId: OWN, authKey: AUTH_KEY}, {userId: ALICE, authKey: OTHER_AUTH_KEY}]));

test('an account added to a slot Web A signed the account before out of is signed in to with a worker that knows nothing of that one', async({page: first, context}) => {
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

  await first.evaluate(() => localStorage.removeItem('account2'));

  const second = await openChats(context, '/');
  const firstStarts = countStartsAgain(first);
  const secondStarts = countStartsAgain(second);
  await countUnregisters(second);
  // * a page out of sight draws no frames, which the sign-in screens wait for as they come
  await second.bringToFront();
  // * what the menu's item does: the menu itself waits for the server's settings, out of reach here
  await second.evaluate(() => (window as any).appSidebarLeft.addAccount());

  await expect(second.locator('#auth-pages')).toBeVisible({timeout: 240_000});
  expect(await heldOfAlice(second)).toEqual({actsFor: 0, knowsContact: false});
  expect(secondStarts.startsAgain).toBeGreaterThan(0);
  await expect.poll(() => firstStarts.startsAgain).toBeGreaterThan(0);
  expect(new URL(second.url()).searchParams.get(CURRENT_ACCOUNT_QUERY_PARAM)).not.toBe('2');
  expect(await second.evaluate(() => (window as any).rootScope.myId)).toBe(OWN);
  expect(await unregisters(second)).toBe(0);
});

test('a switch to a slot Web A has put another user in since goes there with a worker that knows nothing of the account before', async({page}) => {
  expect((await heldOfAlice(page)).actsFor).toBe(ALICE);

  const bob = slotRecord(BOB, {dc2_auth_key: 'ef'.repeat(256), dc2_server_salt: 'ef'.repeat(8)});
  await page.evaluate((bob) => localStorage.setItem('account2', JSON.stringify(bob)), bob);

  const starts = countStartsAgain(page);
  const startedAgain = page.waitForEvent('domcontentloaded', {timeout: 120_000});
  // Call the switch without returning its promise because the reload destroys the page context.
  await page.evaluate(() => {
    (window as any).switchAccount(2);
  });

  await expect.poll(() => starts.startsAgain, {timeout: 60_000}).toBeGreaterThan(0);
  await startedAgain;
  await chatsShown(page);
  expect(new URL(page.url()).searchParams.get(CURRENT_ACCOUNT_QUERY_PARAM)).toBe('2');
  expect(await page.evaluate(() => (window as any).rootScope.myId)).toBe(BOB);
  expect((await heldOfAlice(page)).actsFor).toBe(BOB);
});
