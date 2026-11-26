import {expect, Page} from '@playwright/test';
import {test} from './workerContext';
import {closeStory, openStory, preparePopupSandbox} from './popupSandbox.helpers';

type SentGroup = {stars: number, files: {name: string, isMedia: boolean, spoiler: boolean}[]};

/**
 * Sends what the popup holds and tells of the `sendGrouped` calls it made, `count` of them, what each sends: read in
 * the page, since a File comes out of it as `{}`
 */
async function sendGrouped(page: Page, count: number): Promise<SentGroup[]> {
  await page.evaluate(() => window.popupSandbox.calls().splice(0));
  await page.keyboard.press('Enter');
  const getCalls = () => page.evaluate(() => window.popupSandbox.calls()
  .filter(({manager, method}) => manager === 'appMessagesManager' && method === 'sendGrouped')
  .map(({args: [options]}: {args: any[]}): SentGroup => ({
    stars: options.stars,
    files: options.sendFileDetails.map((details: any) => ({
      name: details.file?.name,
      // * what the file goes as: the album's, unless it has its own
      isMedia: 'isMedia' in details ? details.isMedia : options.isMedia,
      spoiler: !!details.spoiler
    }))
  })));
  await expect.poll(async() => (await getCalls()).length).toBe(count);
  return getCalls();
}

/*
 * An image more than 20 times as wide as it is tall (or as tall as it is wide) is no photo to the server: sent as
 * one it came back PHOTO_INVALID_DIMENSIONS and the message never went. Attached as media, it is shown and sent as
 * a file, as tdesktop does (ValidateThumbDimensions), while the photos beside it stay photos.
 */
test('an image too wide for a photo is shown and sent as a file, beside a photo sent as one', async({page}) => {
  await preparePopupSandbox(page, false);
  expect(await openStory(page, 'newMedia/panorama')).toBeNull();
  const popup = page.locator('.popup.active');
  await expect(popup).toBeVisible();

  await expect(popup.locator('.popup-item-document')).toHaveCount(1);
  await expect(popup.locator('.popup-item-document')).toContainText('sandbox-panorama.png');
  await expect(popup.locator('.popup-item-media')).toHaveCount(1);
  // * a photo and a file: "Send 2 Photos" would be wrong
  await expect(popup.locator('.popup-title')).toHaveText('Send 2 Files');

  const sent = (await sendGrouped(page, 2)).map(({files}) => files.map(({name, isMedia}) => ({name, isMedia})));
  expect(sent).toEqual([
    [{name: 'sandbox-photo.jpg', isMedia: true}],
    [{name: 'sandbox-panorama.png', isMedia: false}]
  ]);

  await closeStory(page, {surface: undefined});
});

/*
 * A file cannot be paid for: an image too wide for a photo added to photos put behind a price takes the price off,
 * and the spoilers the price put on, as any file that cannot be paid for does - the moment it is found to be no
 * photo, so that no Send in between posts the priced photos free under a price still shown.
 */
test('an image too wide for a photo added to priced photos takes the price off', async({page}) => {
  await preparePopupSandbox(page, false);
  expect(await openStory(page, 'newMedia/paidPhoto')).toBeNull();
  const popup = page.locator('.popup-new-media.active');
  await expect(popup.locator('.popup-item-media')).toHaveCount(1);

  await popup.locator('.btn-menu-toggle').click();
  await page.locator('.btn-menu.active .btn-menu-item').filter({hasText: 'Make this content paid'}).click();
  const makePaid = page.locator('.popup-make-paid.active');
  await makePaid.locator('.input-field-input').fill('25');
  await makePaid.getByRole('button', {name: 'Make This Media Paid'}).click();
  await expect(makePaid).toHaveCount(0);
  await expect(popup.locator('.extended-media-buy')).toHaveCount(1);
  await expect(popup.locator('.media-spoiler-container')).toHaveCount(1);

  await page.evaluate(async() => {
    const [{getCurrentNewMediaPopup}, {makePanorama}] = await Promise.all([
      window.e2eImport('/src/components/popups/newMedia.tsx'),
      window.e2eImport('/src/components/popupSandbox/stories/misc.ts')
    ]);
    getCurrentNewMediaPopup().addFiles([await makePanorama()]);
  });
  await expect(popup.locator('.popup-item-document')).toContainText('sandbox-panorama.png');
  await expect(popup.locator('.extended-media-buy')).toHaveCount(0);
  await expect(popup.locator('.media-spoiler-container')).toHaveCount(0);

  const sent = (await sendGrouped(page, 2)).map(({stars, files}) => ({stars, files: files.map(({name, spoiler}) => ({name, spoiler}))}));
  expect(sent).toEqual([
    {stars: undefined, files: [{name: 'sandbox-photo.jpg', spoiler: false}]},
    {stars: undefined, files: [{name: 'sandbox-panorama.png', spoiler: false}]}
  ]);

  await closeStory(page, {surface: undefined});
});
