import {expect, type Page} from '@playwright/test';
import {test} from './workerContext';
import {openStarsReceipt, openStory, preparePopupSandbox, setServerTimeOffset} from './popupSandbox.helpers';
import {oneDayInSeconds as DAY, oneHourInSeconds as HOUR} from '../src/lib/constants';

/*
 * The dates the server sends are compared with the server's clock, not with this device's: a boost's cooldown, the
 * day a login email is reset on, a Stars subscription's end. The device's clock here is two hours BEHIND the
 * server's, which the tab learns the ways it does from the worker - the account answers with the offset, and reports
 * it (`server_time_offset`) - and each date is set an hour ahead of the device's clock, so it is already an
 * hour past by the server's.
 */
const OFFSET = 2 * HOUR;

/** The sandbox, its tab told the server's clock is `offset` ahead - as the fixtures' managers answer too, unless they
 * keep to their own (of the device's clock), as over a signed-in account */
async function openSandboxWithServerAhead(page: Page, offset = OFFSET, managersAnswer = true) {
  await preparePopupSandbox(page);
  if(managersAnswer) {
    await page.evaluate(async(offset) => {
      const {getMockManagers} = await window.e2eImport('/src/components/popupSandbox/environment.ts');
      getMockManagers().override({apiManager: {getServerTimeOffset: () => offset}});
    }, offset);
  }
  await setServerTimeOffset(page, offset);
}

/** The receipt of a Stars subscription whose end is a day ahead of the device's clock: its table */
async function openSubscription(page: Page) {
  return (await openStarsReceipt(page, 'transaction/subscription-minute')).locator('table');
}

test('a boost whose cooldown the server\'s clock is past can be moved', async({page}) => {
  await openSandboxWithServerAhead(page);
  await page.evaluate(async(hour) => {
    const {myBoosts} = await window.e2eImport('/src/components/popupSandbox/fixtures.ts');
    myBoosts.my_boosts[0].cooldown_until_date = Math.floor(Date.now() / 1000) + hour;
  }, HOUR);
  expect(await openStory(page, 'reassignBoost')).toBeNull();

  const popup = page.locator('.popup.active');
  await expect(popup.locator('.row, .chatlist-chat').first()).toBeVisible();
  await expect(popup).toContainText('boost expires on');
  await expect(popup).not.toContainText('available in');
  await expect(popup.locator('.is-unavailable')).toHaveCount(0);
});

test('a login email whose reset date the server\'s clock is past is reset', async({page}) => {
  await openSandboxWithServerAhead(page);
  // * the story's reset date is an hour ahead of the device's clock
  expect(await openStory(page, 'auth/codeEmailResetPending')).toBeNull();

  await expect.poll(() => page.evaluate(() => window.popupSandbox.calls()
  .some((call) => call.manager === 'appAccountManager' && call.method === 'resetLoginEmail'))).toBe(true);
  await expect(page.locator('body')).not.toContainText('Email will be reset in');
});

test('a Stars subscription whose end the server\'s clock is past reads as expired', async({page}) => {
  // * a day ahead of the device's clock in the story: two days of offset put it a day past by the server's
  await openSandboxWithServerAhead(page, 2 * DAY);
  const receipt = await openSubscription(page);
  await expect(receipt).toContainText('Expired');
  await expect(receipt).not.toContainText('Renews');
});

// * over a signed-in tab the account has told the tab its clock offset; a story of the fixtures, dated by this device's
// * clock, is shown by it all the same
test('fixtures put in over an account whose clock is off are by the device\'s clock, as they are dated', async({page}) => {
  await openSandboxWithServerAhead(page, 2 * DAY, false);
  // * a day ahead of the device's clock in the story
  const receipt = await openSubscription(page);
  await expect(receipt).toContainText('Renews');
  await expect(receipt).not.toContainText('Expired');
});
