import {expect} from '@playwright/test';
import {test} from './workerContext';
import {closeStory, openStory, preparePopupSandbox} from './popupSandbox.helpers';

test('an empty file attached is left out, and said to be', async({page}) => {
  await preparePopupSandbox(page, false);
  expect(await openStory(page, 'newMedia/empty')).toBeNull();
  await expect(page.locator('.popup.active')).toBeVisible();
  await expect(page.locator('.toast')).toContainText('empty.txt');
  await expect(page.locator('.popup.active .popup-title')).toHaveText('Send Photo');
  await closeStory(page, {surface: undefined});
});
