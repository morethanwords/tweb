import {expect, type Page} from '@playwright/test';
import {test} from './workerContext';
import {closeStory, openStory, preparePopupSandbox} from './popupSandbox.helpers';

const STORY = 'payment/invoiceSavedInfo';
const SAVED_ADDRESS = 'Sandboxville, 1 Sandbox Street';

function validations(page: Page) {
  return page.evaluate(() => window.popupSandbox.calls()
  .filter(({manager, method}) => manager === 'appPaymentsManager' && method === 'validateRequestedInfo')
  .length);
}

test.describe('invoice checkout with saved information', () => {
  test('does not validate the saved information before the user pays', async({page}) => {
    await preparePopupSandbox(page, false);
    expect(await openStory(page, STORY)).toBeNull();

    const checkout = page.locator('.popup-payment');
    await expect(checkout).toBeVisible();
    await expect(checkout).toContainText(SAVED_ADDRESS);
    expect(await validations(page)).toBe(0);

    await checkout.locator('.popup-footer-button').click();
    await expect(page.locator('.popup-payment-shipping-methods')).toBeVisible();
    expect(await validations(page)).toBe(1);

    expect(await closeStory(page, {})).toBe(true);
  });
});
