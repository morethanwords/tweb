import {readFileSync} from 'fs';
import {expect, type Locator, type Page} from '@playwright/test';
import {test} from './workerContext';
import {ANIMATION_GIF_PATH, closeStory, getSentGroups, openStory, preparePopupSandbox, putBehindPrice, sendGrouped} from './popupSandbox.helpers';

async function openPaidPhoto(page: Page) {
  await preparePopupSandbox(page, false);
  expect(await openStory(page, 'newMedia/paidPhoto')).toBeNull();
  const popup = page.locator('.popup-new-media.active');
  await expect(popup.locator('.popup-item-media')).toHaveCount(1);
  return popup;
}

async function expectFileBesidePhoto(popup: Locator, name: string) {
  await expect(popup.locator('.popup-item-document')).toHaveCount(1);
  await expect(popup.locator('.popup-item-document')).toContainText(name);
  await expect(popup.locator('.popup-item-media')).toHaveCount(1);
  await expect(popup.locator('.popup-title')).toHaveText('Send 2 Files');
}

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

  const [stillSent, animationSent] = await sendGrouped(page, 2);
  expect(stillSent.files.map(({isMedia}) => isMedia)).toEqual([true]);
  expect(animationSent.files.map(({name, size, type, isMedia, spoiler}) => ({name, size, type, isMedia, spoiler}))).toEqual([
    {name: 'sandbox-animation.webp', size: animation.size, type: 'image/webp', isMedia: false, spoiler: false}
  ]);

  await closeStory(page, {surface: undefined});
});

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

test('Send pressed while an added image is still being read sends nothing until it is known', async({page}) => {
  await preparePopupSandbox(page, false);
  expect(await openStory(page, 'newMedia/animatedWebp')).toBeNull();
  const popup = page.locator('.popup.active');
  await expect(popup.locator('.popup-item-document')).toHaveCount(1);

  await page.evaluate(() => window.popupSandbox.calls().splice(0));
  await addHeldBackAnimation(page, 'sandbox-animation-2.webp');

  await page.keyboard.press('Enter');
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

async function holdRights(page: Page, allowed = true) {
  await page.evaluate(async(allowed) => {
    const {getMockManagers} = await window.e2eImport('/src/components/popupSandbox/environment.ts');
    let release: VoidFunction;
    const released = new Promise<void>((resolve) => release = resolve);
    (window as any).releaseRights = release;
    getMockManagers().override({appChatsManager: {hasRights: () => {
      (window as any).rightsAsked = true;
      return released.then(() => allowed);
    }}});
  }, allowed);
  await page.evaluate(() => window.popupSandbox.calls().splice(0));
}

async function sendWithRightsHeld(page: Page, popup: Locator) {
  await holdRights(page);
  await popup.locator('.simple-message-input-confirm').click();
  await page.waitForFunction(() => (window as any).rightsAsked);
}

function getSentSilent(page: Page) {
  return page.evaluate(() => window.popupSandbox.calls()
  .filter(({manager, method}) => manager === 'appMessagesManager' && method === 'sendGrouped')
  .map(({args: [options]}: {args: any[]}) => !!options.silent));
}

test('an image added while Send is on its way does not go with it, nor change how its files go', async({page}) => {
  const popup = await openPaidPhoto(page);
  await putBehindPrice(page, popup);

  await sendWithRightsHeld(page, popup);
  await addHeldBackAnimation(page, 'sandbox-animation.webp');
  await page.evaluate(() => (window as any).releaseAddedImage());
  await expect(popup.locator('.popup-item')).toHaveCount(1);
  await expect(popup.locator('.extended-media-buy')).toHaveCount(1);

  await page.evaluate(() => (window as any).releaseRights());
  const sent = (await getSentGroups(page, 1)).map(({stars, files}) => ({stars, files: files.map(({name, isMedia}) => ({name, isMedia}))}));
  expect(sent).toEqual([{stars: 25, files: [{name: 'sandbox-photo.jpg', isMedia: true}]}]);
  await expect(popup).toHaveCount(0);

  await closeStory(page, {surface: undefined});
});

test('Send pressed twice sends the files once', async({page}) => {
  const popup = await openPaidPhoto(page);

  await sendWithRightsHeld(page, popup);
  await popup.locator('.simple-message-input-confirm').click();
  await page.waitForTimeout(100);

  await page.evaluate(() => (window as any).releaseRights());
  await expect(popup).toHaveCount(0);
  const sent = (await getSentGroups(page, 1)).map(({files}) => files.map(({name}) => name));
  expect(sent).toEqual([['sandbox-photo.jpg']]);

  await closeStory(page, {surface: undefined});
});

test('the popup closed while Send is on its way sends nothing', async({page}) => {
  const popup = await openPaidPhoto(page);

  await sendWithRightsHeld(page, popup);
  await popup.locator('.popup-close').click();
  await expect(popup).toHaveCount(0);

  await page.evaluate(() => (window as any).releaseRights());
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => window.popupSandbox.calls().filter(({method}) => method === 'sendGrouped').length)).toBe(0);

  await closeStory(page, {surface: undefined});
});

test('the popup offers no changes while Send is on its way', async({page}) => {
  const popup = await openPaidPhoto(page);

  await sendWithRightsHeld(page, popup);
  await popup.locator('.btn-menu-toggle').click();
  await page.waitForTimeout(1000);
  await expect(page.locator('.btn-menu.active')).toHaveCount(0);
  await popup.locator('.popup-item-media').hover();
  await page.waitForTimeout(1000);
  await expect(page.locator('.popup-item-media-action-menu')).toHaveCount(0);

  await page.evaluate(() => (window as any).releaseRights());
  const sent = (await getSentGroups(page, 1)).map(({files}) => files.map(({name}) => name));
  expect(sent).toEqual([['sandbox-photo.jpg']]);

  await closeStory(page, {surface: undefined});
});

test('the send button offers no other way to send while Send is on its way', async({page}) => {
  const popup = await openPaidPhoto(page);

  await sendWithRightsHeld(page, popup);
  await popup.locator('.simple-message-input-confirm').click({button: 'right'});
  await page.waitForTimeout(1000);
  await expect(page.locator('.btn-menu.active')).toHaveCount(0);

  await page.evaluate(() => (window as any).releaseRights());
  await expect(popup).toHaveCount(0);
  expect(await getSentSilent(page)).toEqual([false]);

  await closeStory(page, {surface: undefined});
});

test('Send pressed before a GIF is known to be converted sends nothing until it is', async({page}) => {
  const popup = await openPaidPhoto(page);
  test.skip(!(await page.evaluate(async() => {
    const {canConvertGifToVideo} = await window.e2eImport('/src/helpers/gifToVideo.ts');
    return canConvertGifToVideo();
  })), 'this browser cannot make a video of a GIF: it goes as one');
  const gif = readFileSync(ANIMATION_GIF_PATH).toString('base64');

  await page.evaluate(async(gif) => {
    const {createObjectURL} = URL;
    const {decode} = HTMLImageElement.prototype;
    const drawn = new Promise<void>((resolve) => (window as any).releaseGifPicture = resolve);
    let gifUrl: string;
    URL.createObjectURL = (object) => {
      const url = createObjectURL(object);
      if((object as File).name === 'sandbox-animation.gif') gifUrl = url;
      return url;
    };
    HTMLImageElement.prototype.decode = function(this: HTMLImageElement) {
      return this.src === gifUrl ? drawn.then(() => decode.call(this)) : decode.call(this);
    };

    const {getCurrentNewMediaPopup} = await window.e2eImport('/src/components/popups/newMedia.tsx');
    const bytes = Uint8Array.from(atob(gif), (char) => char.charCodeAt(0));
    window.popupSandbox.calls().splice(0);
    getCurrentNewMediaPopup().addFiles([new File([bytes], 'sandbox-animation.gif', {type: 'image/gif'})]);
  }, gif);
  const sendButton = popup.locator('.simple-message-input-confirm');
  await sendButton.click();
  await page.waitForTimeout(1000);
  expect(await getSentGroups(page)).toEqual([]);

  await page.evaluate(() => (window as any).releaseGifPicture());
  await expect(popup.locator('.popup-item-media video')).toHaveCount(1, {timeout: 30_000});
  await expect(sendButton).toBeEnabled();
  await sendButton.click();
  await expect(popup).toHaveCount(0);
  const sent = (await getSentGroups(page)).flatMap(({files}) => files.map(({name, type}) => ({name, type})));
  expect(sent).toEqual([{name: 'sandbox-photo.jpg', type: 'image/jpeg'}, {name: 'sandbox-animation.mp4', type: 'video/mp4'}]);

  await closeStory(page, {surface: undefined});
});

test('a bot\'s command typed while Send is on its way takes off none of the files it sends', async({page}) => {
  await preparePopupSandbox(page, false);
  await page.evaluate(async() => {
    const {chatStub} = await window.e2eImport('/src/components/popupSandbox/fixtures.ts');
    chatStub.input.getEphemeralCommandResolution = (caption: string) => {
      return caption.startsWith('/secret') ? {state: 'resolved', receiverId: chatStub.peerId} : {state: 'none'};
    };
  });
  expect(await openStory(page, 'newMedia/paidPhoto')).toBeNull();
  const popup = page.locator('.popup-new-media.active');
  await expect(popup.locator('.popup-item-media')).toHaveCount(1);
  await page.evaluate(async() => {
    const {getCurrentNewMediaPopup} = await window.e2eImport('/src/components/popups/newMedia.tsx');
    getCurrentNewMediaPopup().addFiles([new File(['sandbox'], 'sandbox.txt', {type: 'text/plain'})]);
  });
  await expect(popup.locator('.popup-item')).toHaveCount(2);

  await sendWithRightsHeld(page, popup);
  await popup.locator('[data-chat-input-editor]').first().focus();
  await page.keyboard.type('/secret');
  await page.waitForTimeout(500);
  await expect(popup.locator('.popup-item')).toHaveCount(2);

  await page.evaluate(() => (window as any).releaseRights());
  await expect(popup).toHaveCount(0);
  const sent = (await getSentGroups(page)).flatMap(({files}) => files.map(({name}) => name));
  expect(sent).toEqual(['sandbox-photo.jpg', 'sandbox.txt']);

  await closeStory(page, {surface: undefined});
});

test('a bot\'s command typed while Send is on its way applies once the send has stopped', async({page}) => {
  await preparePopupSandbox(page, false);
  await page.evaluate(async() => {
    const {chatStub} = await window.e2eImport('/src/components/popupSandbox/fixtures.ts');
    chatStub.input.getEphemeralCommandResolution = (caption: string) => {
      return caption.startsWith('/secret') ? {state: 'resolved', receiverId: chatStub.peerId} : {state: 'none'};
    };
  });
  expect(await openStory(page, 'newMedia/paidPhoto')).toBeNull();
  const popup = page.locator('.popup-new-media.active');
  await expect(popup.locator('.popup-item-media')).toHaveCount(1);
  await page.evaluate(async() => {
    const {getCurrentNewMediaPopup} = await window.e2eImport('/src/components/popups/newMedia.tsx');
    getCurrentNewMediaPopup().addFiles([new File(['sandbox'], 'sandbox.txt', {type: 'text/plain'})]);
  });
  await expect(popup.locator('.popup-item')).toHaveCount(2);

  await holdRights(page, false);
  await popup.locator('.simple-message-input-confirm').click();
  await page.waitForFunction(() => (window as any).rightsAsked);
  await popup.locator('[data-chat-input-editor]').first().focus();
  await page.keyboard.type('/secret');
  await page.waitForTimeout(500);
  await expect(popup.locator('.popup-item')).toHaveCount(2);

  await page.evaluate(() => (window as any).releaseRights());
  await expect(popup.locator('.popup-item')).toHaveCount(1);
  expect(await getSentGroups(page)).toEqual([]);

  await closeStory(page, {surface: undefined});
});

async function openPhotoActions(page: Page, popup: Locator) {
  const spoilerToggle = page.locator('.popup-item-media-action-menu .spoiler-toggle');
  await expect(async() => {
    await page.mouse.move(0, 0);
    await popup.locator('.popup-item-media').hover();
    await expect(spoilerToggle).toBeVisible({timeout: 1000});
  }).toPass();
  return spoilerToggle;
}

test('a spoiler put on a photo while Send is on its way does not go with it', async({page}) => {
  const popup = await openPaidPhoto(page);
  await openPhotoActions(page, popup);

  await holdRights(page);
  await page.evaluate(() => document.querySelector<HTMLElement>('.popup-new-media.active .simple-message-input-confirm').click());
  await page.waitForFunction(() => (window as any).rightsAsked);
  await page.evaluate(() => document.querySelector<HTMLElement>('.popup-item-media-action-menu .spoiler-toggle').click());
  await expect(popup.locator('.popup-item-media .media-spoiler-container')).toHaveCount(1);

  await page.evaluate(() => (window as any).releaseRights());
  const sent = (await getSentGroups(page, 1)).flatMap(({files}) => files.map(({name, spoiler}) => ({name, spoiler})));
  expect(sent).toEqual([{name: 'sandbox-photo.jpg', spoiler: false}]);

  await closeStory(page, {surface: undefined});
});

test('a spoiler put on a photo just before Send goes with it', async({page}) => {
  const popup = await openPaidPhoto(page);
  await openPhotoActions(page, popup);

  await holdRights(page);
  await page.evaluate(() => {
    const createImageBitmap = window.createImageBitmap;
    let release: VoidFunction;
    const released = new Promise<void>((resolve) => release = resolve);
    (window as any).releaseCover = release;
    window.createImageBitmap = ((...args: any[]) => released.then(() => (createImageBitmap as any)(...args))) as any;

    document.querySelector<HTMLElement>('.popup-item-media-action-menu .spoiler-toggle').click();
    document.querySelector<HTMLElement>('.popup-new-media.active .simple-message-input-confirm').click();
  });
  await page.waitForFunction(() => (window as any).rightsAsked);
  await page.evaluate(() => (window as any).releaseCover());
  await expect(popup.locator('.popup-item-media .media-spoiler-container')).toHaveCount(1);

  await page.evaluate(() => (window as any).releaseRights());
  const sent = (await getSentGroups(page, 1)).flatMap(({files}) => files.map(({name, spoiler}) => ({name, spoiler})));
  expect(sent).toEqual([{name: 'sandbox-photo.jpg', spoiler: true}]);

  await closeStory(page, {surface: undefined});
});

test('a scheduled message\'s time menu built after Send is pressed is not shown while it is on its way', async({page}) => {
  await preparePopupSandbox(page, false);
  await page.evaluate(async() => {
    const {default: showNewMediaPopup} = await window.e2eImport('/src/components/popups/newMedia.tsx');
    const {chatStub, makeMessage, CHANNEL_PEER_ID, CHANNEL_MID} = await window.e2eImport('/src/components/popupSandbox/fixtures.ts');
    const {useMockManagers} = await window.e2eImport('/src/components/popupSandbox/environment.ts');
    const {makeSendingChat} = await window.e2eImport('/src/components/popupSandbox/stories/misc.ts');
    const {ChatType} = await window.e2eImport('/src/components/chat/chatType.ts');
    useMockManagers();
    const sendingChat = makeSendingChat(chatStub, CHANNEL_PEER_ID);
    showNewMediaPopup({
      ...sendingChat,
      type: ChatType.Scheduled,
      input: {...sendingChat.input, editMessage: makeMessage({peerId: CHANNEL_PEER_ID, mid: CHANNEL_MID})}
    }, [new File(['sandbox'], 'sandbox.txt', {type: 'text/plain'})], 'document');
  });
  const popup = page.locator('.popup-new-media.active');
  await expect(popup.locator('.popup-item')).toHaveCount(1);

  await holdRights(page);
  await page.evaluate(() => {
    const button = document.querySelector<HTMLElement>('.popup-new-media.active .simple-message-input-confirm');
    button.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, cancelable: true}));
    button.click();
  });
  await page.waitForFunction(() => (window as any).rightsAsked);
  await page.waitForTimeout(1000);
  await expect(page.locator('.btn-menu.active')).toHaveCount(0);

  await page.evaluate(() => (window as any).releaseRights());
  await expect(popup).toHaveCount(0);
  const edited = await page.evaluate(() => window.popupSandbox.calls()
  .filter(({manager, method}) => manager === 'appMessagesManager' && method === 'editMessageMedia').length);
  expect(edited).toBe(1);
});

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

test('an image too wide for a photo added to priced photos takes the price off', async({page}) => {
  const popup = await openPaidPhoto(page);
  await putBehindPrice(page, popup);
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
