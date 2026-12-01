import {expect} from '@playwright/test';
import {test} from './workerContext';
import {openStory, preparePopupSandbox} from './popupSandbox.helpers';

/**
 * The password card of a sign-in has a way back to the number, as tdesktop's password step has its Back: the account
 * asking for the password may not be the user's, and the card is what every start shows until the sign-in ends.
 */
for(const dir of ['ltr', 'rtl'] as const) {
  test(`the password card leads back to the number (${dir})`, async({page}) => {
    await preparePopupSandbox(page, false, {a11y: true});
    await page.evaluate((dir) => window.popupSandbox.setDirection(dir), dir);
    expect(await openStory(page, 'auth/password')).toBeNull();

    const pages = page.locator('#auth-pages');
    const password = pages.locator('.input-field-input[type="password"]');
    await expect(password).toBeVisible();

    const back = pages.getByRole('button', {name: 'Cancel', exact: true});
    await expect(back).toBeVisible();
    await back.focus();
    await page.keyboard.press('Enter');

    await expect(pages.locator('.input-field-phone')).toBeVisible();
    await expect(password).toHaveCount(0);
  });

  test(`a recovery asked for before Cancel does not take the number's place (${dir})`, async({page}) => {
    await preparePopupSandbox(page, false, {a11y: true});
    await page.evaluate((dir) => window.popupSandbox.setDirection(dir), dir);
    expect(await openStory(page, 'auth/password')).toBeNull();

    const pages = page.locator('#auth-pages');
    await expect(pages.locator('.input-field-input[type="password"]')).toBeVisible();
    // * the story's server answers the recovery a second later
    await pages.locator('a', {hasText: /forgot/i}).click();
    await pages.getByRole('button', {name: 'Cancel', exact: true}).click();
    const phone = pages.locator('.input-field-phone');
    await expect(phone).toBeVisible();

    await page.waitForTimeout(1500);
    await expect(phone).toBeVisible();
    await expect(pages.getByText('jo**@gm***.com')).toHaveCount(0);
  });
}
