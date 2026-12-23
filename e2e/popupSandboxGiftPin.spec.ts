import {expect} from '@playwright/test';
import {test} from './workerContext';
import {openStory, preparePopupSandbox} from './popupSandbox.helpers';

test('a pinned collectible opened from its notice offers to unpin it, and unpins it', async({page}) => {
  await preparePopupSandbox(page, false);
  expect(await openStory(page, 'gift/info-pinned')).toBeNull();
  const popup = page.locator('.popup-star-gift-info.active');
  await popup.getByRole('button', {name: 'More', exact: true}).click();
  const item = (text: string) => page.locator('.btn-menu.active .btn-menu-item')
  .filter({has: page.locator('.btn-menu-item-text').getByText(text, {exact: true})});
  await expect(item('Unpin')).toBeVisible();
  await expect(item('Pin')).toHaveCount(0);
  await item('Unpin').click();

  const gift = await page.evaluate(async() => (await window.e2eImport('/src/components/popupSandbox/fixtures.ts')).myUniqueStarGift);
  await expect.poll(() => page.evaluate(() => window.popupSandbox.calls()
  .filter(({manager, method}) => manager === 'appGiftsManager' && method === 'togglePinnedGift')
  .map(({args}) => [args[0], args[2]]))).toEqual([[{_: 'inputSavedStarGiftUser', msg_id: gift.saved.msg_id + 100}, false]]);
});
