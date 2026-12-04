import {expect, type Locator, type Page} from '@playwright/test';
import {test} from './workerContext';
import {closeStory, openStory, preparePopupSandbox} from './popupSandbox.helpers';

type SentGroup = {stars: number, files: {name: string, size: number, type: string, isMedia: boolean, spoiler: boolean}[]};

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
      size: details.file?.size,
      type: details.file?.type,
      // * what the file goes as: the album's, unless it has its own
      isMedia: 'isMedia' in details ? details.isMedia : options.isMedia,
      spoiler: !!details.spoiler
    }))
  })));
  await expect.poll(async() => (await getCalls()).length).toBe(count);
  return getCalls();
}

// * the popup shows a photo and a file named `name` beside it, and counts both as files: "Send 2 Photos" would be wrong
async function expectFileBesidePhoto(popup: Locator, name: string) {
  await expect(popup.locator('.popup-item-document')).toHaveCount(1);
  await expect(popup.locator('.popup-item-document')).toContainText(name);
  await expect(popup.locator('.popup-item-media')).toHaveCount(1);
  await expect(popup.locator('.popup-title')).toHaveText('Send 2 Files');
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

  await expectFileBesidePhoto(popup, 'sandbox-panorama.png');

  const sent = (await sendGrouped(page, 2)).map(({files}) => files.map(({name, isMedia}) => ({name, isMedia})));
  expect(sent).toEqual([
    [{name: 'sandbox-photo.jpg', isMedia: true}],
    [{name: 'sandbox-panorama.png', isMedia: false}]
  ]);

  await closeStory(page, {surface: undefined});
});

/*
 * A photo is one still picture: an animated WebP sent as one went out as its first frame, made a JPEG. It is shown and
 * sent as a file, every byte of it, as tdesktop does with a picture of more than one frame, while a still WebP beside it
 * stays a photo. Told by the file's bytes: the browser's own decoder takes the one for an animation, the other for none.
 */
test('an animated WebP is shown and sent as a file, a still one as a photo', async({page}) => {
  await preparePopupSandbox(page, false);
  expect(await openStory(page, 'newMedia/animatedWebp')).toBeNull();
  const popup = page.locator('.popup.active');
  await expect(popup).toBeVisible();

  const [still, animation] = await page.evaluate(async() => {
    const {WEBP_PICTURE_URLS} = await window.e2eImport('/src/tests/fixtures/webpPictures.ts');
    return Promise.all([WEBP_PICTURE_URLS.still, WEBP_PICTURE_URLS.animation].map(async(url: string) => {
      const blob = await (await fetch(url)).blob();
      if(!('ImageDecoder' in window)) return {size: blob.size};
      const decoder = new (window as any).ImageDecoder({data: blob.stream(), type: 'image/webp'});
      await decoder.completed;
      return {size: blob.size, frames: decoder.tracks.selectedTrack.frameCount as number};
    }));
  });
  if(animation.frames !== undefined) {
    expect([still.frames, animation.frames]).toEqual([1, 2]);
  }

  await expectFileBesidePhoto(popup, 'sandbox-animation.webp');

  // * the still one as a photo, made of it as of any; the animation as it is
  const [stillSent, animationSent] = await sendGrouped(page, 2);
  expect(stillSent.files.map(({isMedia}) => isMedia)).toEqual([true]);
  expect(animationSent.files).toEqual([{name: 'sandbox-animation.webp', size: animation.size, type: 'image/webp', isMedia: false, spoiler: false}]);

  await closeStory(page, {surface: undefined});
});

/**
 * Adds to the open popup an animated WebP named `name` whose bytes come only once `window.releaseAddedImage()` lets
 * them, as from a slow disk
 */
async function addHeldBackAnimation(page: Page, name: string) {
  await page.evaluate(async(name) => {
    const [{getCurrentNewMediaPopup}, {WEBP_PICTURE_URLS}] = await Promise.all([
      window.e2eImport('/src/components/popups/newMedia.tsx'),
      window.e2eImport('/src/tests/fixtures/webpPictures.ts')
    ]);
    const file = new File([await (await fetch(WEBP_PICTURE_URLS.animation)).blob()], name, {type: 'image/webp'});
    let release: VoidFunction;
    const released = new Promise<void>((resolve) => release = resolve);
    (window as any).releaseAddedImage = release;
    file.slice = (...args: Parameters<Blob['slice']>) => {
      const part = Blob.prototype.slice.apply(file, args);
      return {arrayBuffer: () => released.then(() => part.arrayBuffer())} as Blob;
    };
    getCurrentNewMediaPopup().addFiles([file]);
  }, name);
}

/*
 * What an image added to the open popup goes as is known once a few bytes of it are read. Send pressed before that
 * sends nothing - it would have sent an animation as a photo - and pressed again sends it as a file.
 */
test('Send pressed while an added image is still being read sends nothing until it is known', async({page}) => {
  await preparePopupSandbox(page, false);
  expect(await openStory(page, 'newMedia/animatedWebp')).toBeNull();
  const popup = page.locator('.popup.active');
  await expect(popup.locator('.popup-item-document')).toHaveCount(1);

  await page.evaluate(() => window.popupSandbox.calls().splice(0));
  await addHeldBackAnimation(page, 'sandbox-animation-2.webp');

  await page.keyboard.press('Enter');
  // * time for a send that should not happen
  await page.waitForTimeout(500);
  await page.evaluate(() => (window as any).releaseAddedImage());
  await expect(popup.locator('.popup-item-document')).toHaveCount(2);
  expect(await page.evaluate(() => window.popupSandbox.calls().filter(({method}) => method === 'sendGrouped').length)).toBe(0);

  const [stillSent, animationsSent] = await sendGrouped(page, 2);
  expect(stillSent.files.map(({isMedia}) => isMedia)).toEqual([true]);
  expect(animationsSent.files.map(({name, isMedia}) => ({name, isMedia}))).toEqual([
    {name: 'sandbox-animation.webp', isMedia: false},
    {name: 'sandbox-animation-2.webp', isMedia: false}
  ]);

  await closeStory(page, {surface: undefined});
});

/*
 * The same for an image added while a send asks what may be sent: it is sent as nothing until it is known, and then as
 * a file.
 */
test('an image added while Send is on its way is not sent before it is known', async({page}) => {
  await preparePopupSandbox(page, false);
  expect(await openStory(page, 'newMedia/paidPhoto')).toBeNull();
  const popup = page.locator('.popup-new-media.active');
  await expect(popup.locator('.popup-item-media')).toHaveCount(1);

  // * the channel's rights are answered only once the test lets them
  await page.evaluate(async() => {
    const {getMockManagers} = await window.e2eImport('/src/components/popupSandbox/environment.ts');
    let release: VoidFunction;
    const released = new Promise<void>((resolve) => release = resolve);
    (window as any).releaseRights = release;
    getMockManagers().override({appChatsManager: {hasRights: () => {
      (window as any).rightsAsked = true;
      return released.then(() => true);
    }}});
  });
  await page.evaluate(() => window.popupSandbox.calls().splice(0));
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => (window as any).rightsAsked);

  await addHeldBackAnimation(page, 'sandbox-animation.webp');
  await page.evaluate(() => (window as any).releaseRights());
  // * time for a send that should not happen
  await page.waitForTimeout(500);
  await page.evaluate(() => (window as any).releaseAddedImage());
  await expect(popup.locator('.popup-item-document')).toHaveCount(1);
  expect(await page.evaluate(() => window.popupSandbox.calls().filter(({method}) => method === 'sendGrouped').length)).toBe(0);

  const sent = (await sendGrouped(page, 2)).map(({files}) => files.map(({name, isMedia}) => ({name, isMedia})));
  expect(sent).toEqual([
    [{name: 'sandbox-photo.jpg', isMedia: true}],
    [{name: 'sandbox-animation.webp', isMedia: false}]
  ]);

  await closeStory(page, {surface: undefined});
});

/*
 * An album holds pictures only, and one of its pictures is replaced by a picture: an animated WebP put in its place
 * stays a picture there, of its first frame, as it was - a file there would be refused.
 */
test('an animated WebP put in place of a picture of an album stays a picture', async({page}) => {
  await preparePopupSandbox(page, false);
  expect(await openStory(page, 'newMedia/animatedWebpInAlbum')).toBeNull();
  const popup = page.locator('.popup.active');
  await expect(popup.locator('.popup-item-media')).toHaveCount(1);
  await expect(popup.locator('.popup-item-document')).toHaveCount(0);

  await page.evaluate(() => window.popupSandbox.calls().splice(0));
  await page.keyboard.press('Enter');
  const getEdits = () => page.evaluate(() => window.popupSandbox.calls()
  .filter(({manager, method}) => manager === 'appMessagesManager' && method === 'editMessageMedia')
  .map(({args: [{options}]}: {args: any[]}) => ({isMedia: options.isMedia})));
  await expect.poll(getEdits).toEqual([{isMedia: true}]);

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
