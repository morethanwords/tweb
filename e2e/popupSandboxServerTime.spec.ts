import {expect, type Page} from '@playwright/test';
import {test} from './workerContext';
import {openStarsReceipt, openStory, preparePopupSandbox, setServerTimeOffset} from './popupSandbox.helpers';
import {oneDayInSeconds as DAY, oneHourInSeconds as HOUR} from '../src/lib/constants';

const OFFSET = 2 * HOUR;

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
  expect(await openStory(page, 'auth/codeEmailResetPending')).toBeNull();

  await expect.poll(() => page.evaluate(() => window.popupSandbox.calls()
  .some((call) => call.manager === 'appAccountManager' && call.method === 'resetLoginEmail'))).toBe(true);
  await expect(page.locator('body')).not.toContainText('Email will be reset in');
});

test('a Stars subscription whose end the server\'s clock is past reads as expired', async({page}) => {
  await openSandboxWithServerAhead(page, 2 * DAY);
  const receipt = await openSubscription(page);
  await expect(receipt).toContainText('Expired');
  await expect(receipt).not.toContainText('Renews');
});

test('fixtures put in over an account whose clock is off are by the device\'s clock, as they are dated', async({page}) => {
  await openSandboxWithServerAhead(page, 2 * DAY, false);
  const receipt = await openSubscription(page);
  await expect(receipt).toContainText('Renews');
  await expect(receipt).not.toContainText('Expired');
});
