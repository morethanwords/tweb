import {readFileSync} from 'fs';
import {resolve} from 'path';
import {expect, type Locator, type Page} from '@playwright/test';
import {test} from './workerContext';
import {addPicture, ANIMATION_GIF_PATH, closeStory, getSentGroups, openNewMediaPopup, openStory, preparePopupSandbox, putBehindPrice, sendGrouped} from './popupSandbox.helpers';
import {TAGGED_AUDIO, TAGGED_AUDIO_PERFORMER} from '../src/tests/fixtures/audio';

const AUDIO_DIR = resolve(__dirname, '..', 'src', 'tests', 'fixtures', 'audio');

function addText(page: Page) {
  return page.evaluate(async() => {
    const {getCurrentNewMediaPopup} = await window.e2eImport('/src/components/popups/newMedia.tsx');
    getCurrentNewMediaPopup().addFiles([new File(['sandbox'], 'sandbox.txt', {type: 'text/plain'})]);
  });
}

function addAnimation(page: Page) {
  return page.evaluate(async(gif) => {
    const {getCurrentNewMediaPopup} = await window.e2eImport('/src/components/popups/newMedia.tsx');
    const {default: base64ToBytes} = await window.e2eImport('/src/helpers/string/base64ToBytes.ts');
    getCurrentNewMediaPopup().addFiles([new File([base64ToBytes(gif)], 'sandbox-animation.gif', {type: 'image/gif'})]);
  }, readFileSync(ANIMATION_GIF_PATH).toString('base64'));
}

async function skipWithoutGifConversion(page: Page) {
  test.skip(!(await page.evaluate(async() => {
    const {canConvertGifToVideo} = await window.e2eImport('/src/helpers/gifToVideo.ts');
    return canConvertGifToVideo();
  })), 'this browser cannot make a video of a GIF: it goes as one');
}

test('an empty file attached is left out, and said to be', async({page}) => {
  await preparePopupSandbox(page, false);
  expect(await openStory(page, 'newMedia/empty')).toBeNull();
  await expect(page.locator('.popup.active')).toBeVisible();
  await expect(page.locator('.toast')).toContainText('empty.txt');
  await expect(page.locator('.popup.active .popup-title')).toHaveText('Send Photo');
  await closeStory(page, {surface: undefined});
});

test('an album and its ungrouped landscape photo fit a narrow popup without changing shape', async({page}) => {
  await preparePopupSandbox(page, false);
  const popup = await openNewMediaPopup(page, 'newMedia/album');
  const preview = popup.locator('.popup-photo');
  const checkFit = async(item: Locator) => {
    const wide = (await item.boundingBox())!;
    await page.setViewportSize({width: 360, height: 800});
    const narrow = (await item.boundingBox())!;
    expect.soft(narrow.width).toBe(await preview.evaluate((el) => el.clientWidth));
    expect.soft(narrow.height).toBeCloseTo(wide.height * narrow.width / wide.width, 0);
    await page.setViewportSize({width: 800, height: 600});
  };

  await checkFit(preview.locator('.popup-item-album'));
  await popup.locator('.btn-menu-toggle').click();
  await page.locator('.btn-menu-item', {hasText: 'Ungroup all media'}).click();
  await checkFit(preview.locator(':scope > .popup-item-media').first());
  await closeStory(page, {surface: undefined});
});

test.describe('music tags', () => {
  test('a track\'s tags are read out of every container it comes in', async({page}) => {
    await preparePopupSandbox(page, false);
    const files = TAGGED_AUDIO.map((audio) => ({...audio, bytes: readFileSync(resolve(AUDIO_DIR, audio.file)).toString('base64')}));
    const read = await page.evaluate(async(files) => {
      const {default: readAudioTags} = await window.e2eImport('/src/helpers/files/readAudioTags.ts');
      const {default: base64ToBytes} = await window.e2eImport('/src/helpers/string/base64ToBytes.ts');
      return Promise.all(files.map(async({file, type, bytes}) => {
        const {title, performer, cover} = await readAudioTags(new File([base64ToBytes(bytes)], file, {type}));
        return {file, title, performer, cover: cover ? {type: cover.blob.type, width: cover.size.width, height: cover.size.height} : null};
      }));
    }, files);

    expect(read).toEqual(TAGGED_AUDIO.map(({file, title, cover}) => ({
      file,
      title,
      performer: TAGGED_AUDIO_PERFORMER,
      cover: cover ? {type: 'image/jpeg', width: 16, height: 16} : null
    })));
  });

  test('a tagged track is named, and shows its cover, before it is sent', async({page}) => {
    await preparePopupSandbox(page, false);
    expect(await openStory(page, 'newMedia/music')).toBeNull();
    const audio = page.locator('.popup.active .audio');
    await expect(audio.locator('.row-title')).toHaveText(/^Sandbox Artist — Sandbo.*….*Row$/);
    await expect(audio).toHaveClass(/audio-with-thumb/);

    const [titleBox, deleteBox] = await Promise.all([
      audio.locator('.row-title').boundingBox(),
      page.locator('.popup.active .popup-item-document-delete').boundingBox()
    ]);
    expect(titleBox!.x + titleBox!.width).toBeLessThanOrEqual(deleteBox!.x);

    const cover = audio.locator('.audio-toggle img.audio-thumb');
    await expect(cover).toBeVisible();
    expect(await cover.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    const [coverBox, toggleBox] = await Promise.all([cover.boundingBox(), audio.locator('.audio-toggle').boundingBox()]);
    // * to the subpixel WebKit rounds an image in by
    for(const key of ['x', 'y', 'width', 'height'] as const) {
      expect(coverBox![key]).toBeCloseTo(toggleBox![key], 0);
    }
    await closeStory(page, {surface: undefined});
  });
});

test.describe('paid messages', () => {
  const PRICE = 1000;

  type Attached = {
    files: [name: string, type: string][],
    draft?: string,
    caption?: string,
    ungroup?: boolean,
    payment?: 'confirm' | 'hold'
  };

  async function attach(page: Page, {files, draft, caption, ungroup, payment}: Attached) {
    await preparePopupSandbox(page, false);
    await page.evaluate(async({files, draft, price, payment}) => {
      const {default: showNewMediaPopup} = await window.e2eImport('/src/components/popups/newMedia.tsx');
      const {default: confirmationPopup} = await window.e2eImport('/src/components/confirmationPopup.ts');
      const {chatStub} = await window.e2eImport('/src/components/popupSandbox/fixtures.ts');
      const {useMockManagers} = await window.e2eImport('/src/components/popupSandbox/environment.ts');
      useMockManagers(); // * no story is opened to bring them: the popup is given a chat of its own
      const {makeMp3} = await window.e2eImport('/src/tests/fixtures/taggedMp3.ts');
      const {WEBP_PICTURE_URLS} = await window.e2eImport('/src/tests/fixtures/webpPictures.ts');
      const webp = await (await fetch(WEBP_PICTURE_URLS.still)).blob();
      const contents: Record<string, BlobPart> = {'audio/mpeg': makeMp3([]), 'image/webp': webp};
      const {makeSendingChat} = await window.e2eImport('/src/components/popupSandbox/stories/misc.ts');
      const composer = {value: draft};
      const sendingChat = makeSendingChat(chatStub);
      showNewMediaPopup({
        ...sendingChat,
        starsAmount: price,
        input: {
          ...sendingChat.input,
          messageInputField: composer,
          getCurrentInputAsDraft: () => composer.value ? {_: 'draftMessage', pFlags: {}, message: composer.value, date: 0} : undefined,
          paidMessageInterceptor: {
            prepareStarsForPayment: async(messageCount: number) => {
              (window as any).paidMessagesConfirmed = messageCount;
              if(payment === 'confirm') {
                await confirmationPopup({
                  titleLangKey: 'ConfirmPayment',
                  button: {langKey: 'PaidMessages.PayForMessages', langArgs: [messageCount]}
                });
              } else if(payment === 'hold') {
                await new Promise((resolve) => (window as any).releasePayment = resolve);
                return {starsAmount: price, canUndo: true, reservationId: 'held'};
              }

              return {starsAmount: price, canUndo: false};
            },
            takeBackPayment: (result: {reservationId?: string}, messageCount: number) => {
              (window as any).paymentTakenBack = [result?.reservationId, messageCount];
            }
          }
        }
      }, files.map(([name, type]) => new File([contents[type] ?? 'sandbox'], name, {type})), 'document');
    }, {files, draft, price: PRICE, payment});

    const popup = page.locator('.popup-new-media.active');
    await expect(popup.locator('.popup-item')).toHaveCount(files.length);

    if(ungroup) {
      await popup.locator('.btn-menu-toggle').click();
      await page.locator('.btn-menu-item', {hasText: 'Ungroup all media'}).click();
      await expect(popup.locator('.popup-item')).toHaveCount(files.length);
    }

    if(caption) {
      await popup.locator('.input-message-input').pressSequentially(caption);
    }

    return popup;
  }

  const badge = (popup: Locator) => popup.locator('.simple-message-input-confirm-inner');
  const stars = (messages: number) => new RegExp(`\\D${messages}\\s000$`);

  async function getPaidAndSent(page: Page) {
    return page.evaluate(() => ({
      confirmed: (window as any).paidMessagesConfirmed as number,
      sent: window.popupSandbox.calls().reduce((sent, {manager, method, args}) => {
        if(manager !== 'appMessagesManager') return sent;
        if(method === 'sendText') return sent + 1;
        if(method === 'sendGrouped') return sent + (args[0] as {sendFileDetails: unknown[]}).sendFileDetails.length;
        return sent;
      }, 0)
    }));
  }

  async function send(page: Page, popup: Locator) {
    await popup.locator('.simple-message-input-confirm').click();
    await expect(popup).toHaveCount(0);
    return getPaidAndSent(page);
  }

  test('files of one album carry their caption: it is not paid for apart', async({page}) => {
    const popup = await attach(page, {files: [['a.txt', 'text/plain'], ['b.txt', 'text/plain']], caption: 'hello'});
    await expect(badge(popup)).toHaveText(stars(2));
    expect(await send(page, popup)).toEqual({confirmed: 2, sent: 2});
  });

  test('a caption is paid for when grouped files do not make one album', async({page}) => {
    const popup = await attach(page, {files: [['a.mp3', 'audio/mpeg'], ['b.txt', 'text/plain']], caption: 'hello'});
    await expect(badge(popup)).toHaveText(stars(3));
    expect(await send(page, popup)).toEqual({confirmed: 3, sent: 3});
  });

  test('WebP files go one by one, out of any album: the server refuses an album with one', async({page}) => {
    const popup = await attach(page, {
      files: [
        ['a.txt', 'text/plain'],
        ['b.txt', 'text/plain'],
        ['c.webp', 'image/webp'],
        ['d.webp', 'image/webp'],
        ['e.txt', 'text/plain'],
        ['f.txt', 'text/plain']
      ],
      caption: 'hello'
    });
    await expect(badge(popup)).toHaveText(stars(7));
    expect(await send(page, popup)).toEqual({confirmed: 7, sent: 7});
    expect((await getSentGroups(page)).map(({files}) => files.map(({name}) => name))).toEqual([
      ['a.txt', 'b.txt'],
      ['c.webp'],
      ['d.webp'],
      ['e.txt', 'f.txt']
    ]);
  });

  test('a caption taken over from the composer is paid for as one typed in the popup is', async({page}) => {
    const popup = await attach(page, {files: [['a.txt', 'text/plain'], ['b.txt', 'text/plain']], draft: 'hello', ungroup: true});
    await expect(popup.locator('.input-message-input')).toHaveText('hello');
    await expect(badge(popup)).toHaveText(stars(3));
    expect(await send(page, popup)).toEqual({confirmed: 3, sent: 3});
  });

  test('a caption of spaces is no message, and is not paid for', async({page}) => {
    const popup = await attach(page, {files: [['a.mp3', 'audio/mpeg'], ['b.txt', 'text/plain']], caption: '  '});
    await expect(badge(popup)).toHaveText(stars(2));
    expect((await send(page, popup)).confirmed).toBe(2);
  });

  test('a file added while the payment is being confirmed is not sent with the files paid for', async({page}) => {
    const popup = await attach(page, {files: [['a.txt', 'text/plain'], ['b.txt', 'text/plain']], payment: 'confirm'});
    await page.evaluate(() => window.popupSandbox.calls().splice(0));
    await popup.locator('.simple-message-input-confirm').click();
    const pay = page.locator('.popup-confirmation.active').getByRole('button', {name: 'Pay for 2 messages'});
    await expect(pay).toBeVisible();

    await page.evaluate(async() => {
      const {getCurrentNewMediaPopup} = await window.e2eImport('/src/components/popups/newMedia.tsx');
      getCurrentNewMediaPopup().addFiles([new File(['sandbox'], 'c.txt', {type: 'text/plain'})]);
    });
    await expect(popup.locator('.popup-item')).toHaveCount(2);

    await pay.click();
    await expect(popup).toHaveCount(0);
    expect(await getPaidAndSent(page)).toEqual({confirmed: 2, sent: 2});
    expect((await getSentGroups(page, 1)).flatMap(({files}) => files.map(({name}) => name))).toEqual(['a.txt', 'b.txt']);
  });

  test('a file added the moment Send is pressed is not sent with the files paid for', async({page}) => {
    const popup = await attach(page, {files: [['a.txt', 'text/plain'], ['b.txt', 'text/plain']]});
    await page.evaluate(() => window.popupSandbox.calls().splice(0));
    await page.evaluate(async() => {
      const {getCurrentNewMediaPopup} = await window.e2eImport('/src/components/popups/newMedia.tsx');
      document.querySelector<HTMLElement>('.popup-new-media.active .simple-message-input-confirm')!.click();
      getCurrentNewMediaPopup().addFiles([new File(['sandbox'], 'c.txt', {type: 'text/plain'})]);
    });

    await expect(popup).toHaveCount(0);
    expect(await getPaidAndSent(page)).toEqual({confirmed: 2, sent: 2});
    expect((await getSentGroups(page, 1)).flatMap(({files}) => files.map(({name}) => name))).toEqual(['a.txt', 'b.txt']);
  });

  test('the popup closed while the payment is being prepared sends nothing and holds nothing back', async({page}) => {
    const popup = await attach(page, {files: [['a.txt', 'text/plain'], ['b.txt', 'text/plain']], payment: 'hold'});
    await page.evaluate(() => window.popupSandbox.calls().splice(0));
    await popup.locator('.simple-message-input-confirm').click();
    await page.waitForFunction(() => (window as any).releasePayment);

    await popup.locator('.popup-close').click();
    await expect(popup).toHaveCount(0);
    await page.evaluate(() => (window as any).releasePayment());
    await page.waitForTimeout(500);
    expect(await getPaidAndSent(page)).toEqual({confirmed: 2, sent: 0});
    expect(await page.evaluate(() => (window as any).paymentTakenBack)).toEqual(['held', 2]);
  });

  test('the send button\'s menu built after Send is pressed is not shown while it is on its way', async({page}) => {
    const popup = await attach(page, {files: [['a.txt', 'text/plain']], payment: 'hold'});
    await page.evaluate(async() => {
      const {getMockManagers} = await window.e2eImport('/src/components/popupSandbox/environment.ts');
      const effects = new Promise((resolve) => (window as any).releaseEffects = () => resolve([]));
      getMockManagers().override({appReactionsManager: {getAvailableEffects: () => effects}});
    });

    const sendButton = popup.locator('.simple-message-input-confirm');
    await sendButton.click({button: 'right'});
    await page.waitForFunction(() => (window as any).releaseEffects);
    await sendButton.click();
    await page.waitForFunction(() => (window as any).releasePayment);
    await page.evaluate(() => (window as any).releaseEffects());
    await page.waitForTimeout(1000);
    await expect(page.locator('.btn-menu.active')).toHaveCount(0);

    await page.evaluate(() => (window as any).releasePayment());
    await expect(popup).toHaveCount(0);
    expect(await getPaidAndSent(page)).toEqual({confirmed: 1, sent: 1});
  });
});

test.describe('panoramas, animations and send races', () => {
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

  async function addHeldBackAnimation(page: Page, name: string) {
    await page.evaluate(async(name) => {
      const [{getCurrentNewMediaPopup}, {WEBP_PICTURE_URLS}] = await Promise.all([
        window.e2eImport('/src/components/popups/newMedia.tsx'),
        window.e2eImport('/src/tests/fixtures/webpPictures.ts')
      ]);
      const file = new File([await (await fetch(WEBP_PICTURE_URLS.animation)).blob()], name, {type: 'image/webp'});
      const released = new Promise<void>((resolve) => (window as any).releaseAddedImage = resolve);
      file.slice = (...args: Parameters<Blob['slice']>) => {
        const part = Blob.prototype.slice.apply(file, args);
        return {arrayBuffer: () => released.then(() => part.arrayBuffer())} as Blob;
      };
      getCurrentNewMediaPopup().addFiles([file]);
    }, name);
  }

  async function holdRights(page: Page, allowed = true) {
    await page.evaluate(async(allowed) => {
      const {getMockManagers} = await window.e2eImport('/src/components/popupSandbox/environment.ts');
      const released = new Promise<void>((resolve) => (window as any).releaseRights = resolve);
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

  async function addPhotos(page: Page, popup: Locator, count: number) {
    const items = popup.locator('.popup-item-media');
    const before = await items.count();
    await page.evaluate(async(count) => {
      const [{getCurrentNewMediaPopup}, {makeSandboxPhotos}] = await Promise.all([
        window.e2eImport('/src/components/popups/newMedia.tsx'),
        window.e2eImport('/src/components/popupSandbox/stories/misc.ts')
      ]);
      getCurrentNewMediaPopup().addFiles(await makeSandboxPhotos('sandbox-more', count));
    }, count);
    await expect(items).toHaveCount(before + count);
  }

  async function expectPriceTakenOff(page: Page, popup: Locator) {
    await expect(page.locator('.toast')).toContainText('The price was removed');
    await expect(popup.locator('.extended-media-buy')).toHaveCount(0);
    // a press while a toast is shown only closes it
    await expect(page.locator('.toast')).toHaveCount(0, {timeout: 15_000});
  }

  function getSentSilent(page: Page) {
    return page.evaluate(() => window.popupSandbox.calls()
    .filter(({manager, method}) => manager === 'appMessagesManager' && method === 'sendGrouped')
    .map(({args: [options]}: {args: any[]}) => !!options.silent));
  }

  async function openPhotoActions(page: Page, popup: Locator) {
    const spoilerToggle = page.locator('.popup-item-media-action-menu .spoiler-toggle');
    await expect(async() => {
      await page.mouse.move(0, 0);
      await popup.locator('.popup-item-media').hover();
      await expect(spoilerToggle).toBeVisible({timeout: 1000});
    }).toPass();
    return spoilerToggle;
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

  for(const [what, name] of [['with sound alone', 'sandbox-sound.mp4'], ['that cannot be played', 'sandbox-broken.mp4']]) {
    test(`a video ${what} is shown and sent as a file, beside a photo sent as one`, async({page}) => {
      const popup = await openPaidPhoto(page);
      await page.evaluate(async({name, hasSound}) => {
        const {getCurrentNewMediaPopup} = await window.e2eImport('/src/components/popups/newMedia.tsx');
        // the browser tells what a file is by its bytes: a second of silence in a .wav plays under any name
        const sampleRate = 8000, bytes = new ArrayBuffer(44 + sampleRate * 2), view = new DataView(bytes);
        const writeText = (offset: number, text: string) => [...text].forEach((char, idx) => view.setUint8(offset + idx, char.charCodeAt(0)));
        writeText(0, 'RIFF');
        view.setUint32(4, bytes.byteLength - 8, true);
        writeText(8, 'WAVEfmt ');
        view.setUint32(16, 16, true);
        view.setUint16(20, 1, true);
        view.setUint16(22, 1, true);
        view.setUint32(24, sampleRate, true);
        view.setUint32(28, sampleRate * 2, true);
        view.setUint16(32, 2, true);
        view.setUint16(34, 16, true);
        writeText(36, 'data');
        view.setUint32(40, sampleRate * 2, true);
        getCurrentNewMediaPopup().addFiles([new File([hasSound ? bytes : 'not a video'], name, {type: 'video/mp4'})]);
      }, {name, hasSound: name === 'sandbox-sound.mp4'});

      await expectFileBesidePhoto(popup, name);

      const sent = (await sendGrouped(page, 2)).map(({files}) => files.map(({name, isMedia}) => ({name, isMedia})));
      expect(sent).toEqual([
        [{name: 'sandbox-photo.jpg', isMedia: true}],
        [{name, isMedia: false}]
      ]);

      await closeStory(page, {surface: undefined});
    });
  }

  test('a priced photo whose price comes off while its date is picked is not sent free', async({page}) => {
    await preparePopupSandbox(page, false);
    await page.evaluate(async() => {
      const {chatStub} = await window.e2eImport('/src/components/popupSandbox/fixtures.ts');
      chatStub.input.scheduleSending = (onPick: () => void) => new Promise<void>((resolve) => {
        (window as any).pickDate = () => (onPick(), resolve());
      });
    });
    expect(await openStory(page, 'newMedia/paidPhoto')).toBeNull();
    const popup = page.locator('.popup-new-media.active');
    await expect(popup.locator('.popup-item-media')).toHaveCount(1);
    await putBehindPrice(page, popup);
    await addHeldBackAnimation(page, 'sandbox-animation.webp');

    await popup.locator('.simple-message-input-confirm').click({button: 'right'});
    await page.locator('.btn-menu.active .btn-menu-item').filter({hasText: 'Schedule Message'}).click();
    await page.waitForFunction(() => (window as any).pickDate);
    await page.evaluate(() => (window as any).releaseAddedImage());
    await expectPriceTakenOff(page, popup);

    await page.evaluate(() => {
      window.popupSandbox.calls().splice(0);
      (window as any).pickDate();
    });
    await page.waitForTimeout(500);
    expect(await getSentGroups(page)).toEqual([]);
    await expect(popup).toHaveCount(1);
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

    const [stillSent, ...animationsSent] = await sendGrouped(page, 3);
    expect(stillSent.files.map(({isMedia}) => isMedia)).toEqual([true]);
    expect(animationsSent.map(({files}) => files.map(({name, isMedia}) => ({name, isMedia})))).toEqual([
      [{name: 'sandbox-animation.webp', isMedia: false}],
      [{name: 'sandbox-animation-2.webp', isMedia: false}]
    ]);

    await closeStory(page, {surface: undefined});
  });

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
    await skipWithoutGifConversion(page);

    await page.evaluate(() => {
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
      window.popupSandbox.calls().splice(0);
    });
    await addAnimation(page);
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
    await addText(page);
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
    await addText(page);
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

  test('a spoiler put on a photo while Send is on its way does not go with it', async({page}) => {
    const popup = await openPaidPhoto(page);
    await openPhotoActions(page, popup);

    await holdRights(page);
    await page.evaluate(() => document.querySelector<HTMLElement>('.popup-new-media.active .simple-message-input-confirm')!.click());
    await page.waitForFunction(() => (window as any).rightsAsked);
    await page.evaluate(() => document.querySelector<HTMLElement>('.popup-item-media-action-menu .spoiler-toggle')!.click());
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
      const released = new Promise<void>((resolve) => (window as any).releaseCover = resolve);
      window.createImageBitmap = ((...args: any[]) => released.then(() => (createImageBitmap as any)(...args))) as any;

      document.querySelector<HTMLElement>('.popup-item-media-action-menu .spoiler-toggle')!.click();
      document.querySelector<HTMLElement>('.popup-new-media.active .simple-message-input-confirm')!.click();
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
      const button = document.querySelector<HTMLElement>('.popup-new-media.active .simple-message-input-confirm')!;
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

  test('priced photos grown past what one post takes lose the price at once, and it is said', async({page}) => {
    const popup = await openPaidPhoto(page);
    await putBehindPrice(page, popup);
    await addPhotos(page, popup, 10);
    await expectPriceTakenOff(page, popup);

    const sent = (await sendGrouped(page, 2)).map(({stars, files}) => ({stars, count: files.length}));
    expect(sent).toEqual([{stars: undefined, count: 10}, {stars: undefined, count: 1}]);

    await closeStory(page, {surface: undefined});
  });

  test('a priced photo turned into a file loses the price at once, and it is said', async({page}) => {
    const popup = await openPaidPhoto(page);
    await putBehindPrice(page, popup);
    await popup.locator('.btn-menu-toggle').click();
    await page.locator('.btn-menu.active .btn-menu-item').filter({hasText: 'Send as file'}).click();
    await expectPriceTakenOff(page, popup);
    await expect(popup.locator('.popup-item-document')).toHaveCount(1);

    const [{stars, files}] = await sendGrouped(page, 1);
    expect({stars, count: files.length}).toEqual({stars: undefined, count: 1});

    await closeStory(page, {surface: undefined});
  });

  for(const [what, name, type] of [
    ['a document', 'sandbox.txt', 'text/plain'],
    ['a video that cannot be converted', 'sandbox-broken.mov', 'video/quicktime']
  ]) {
    test(`${what} added to a priced photo takes the price off, and it is said`, async({page}) => {
      const popup = await openPaidPhoto(page);
      test.skip(type === 'video/quicktime' && await page.evaluate(async() => {
        const {IS_MOV_SUPPORTED} = await window.e2eImport('/src/environment/videoSupport.ts');
        return IS_MOV_SUPPORTED;
      }), 'this browser plays the video as it is: nothing is converted');
      await putBehindPrice(page, popup);

      await page.evaluate(async([name, type]) => {
        const {getCurrentNewMediaPopup} = await window.e2eImport('/src/components/popups/newMedia.tsx');
        getCurrentNewMediaPopup().addFiles([new File(['sandbox'], name, {type})]);
      }, [name, type]);
      await expectPriceTakenOff(page, popup);
      await expect(popup.locator('.popup-item-document')).toContainText(name);

      await closeStory(page, {surface: undefined});
    });
  }

  test('a picture the browser cannot draw has the icon of a file with its extension', async({page}) => {
    const popup = await openPaidPhoto(page);

    await page.evaluate(async() => {
      const {getCurrentNewMediaPopup} = await window.e2eImport('/src/components/popups/newMedia.tsx');
      getCurrentNewMediaPopup().addFiles([new File(['sandbox'], 'IMG_1.heic', {type: 'image/heic'})]);
    });

    const item = popup.locator('.popup-item-document');
    await expect(item).toContainText('IMG_1.heic');
    await expect(item.locator('.document-ico-text')).toHaveText('heic');
    await expect(item.locator('.document-with-thumb')).toHaveCount(0);

    await closeStory(page, {surface: undefined});
  });

  test('a price is offered for as many photos as one post takes, and not for more', async({page}) => {
    const popup = await openPaidPhoto(page);
    const menu = page.locator('.btn-menu.active');
    const price = menu.locator('.btn-menu-item').filter({hasText: 'Make this content paid'});

    await addPhotos(page, popup, 9);
    await popup.locator('.btn-menu-toggle').click();
    await expect(price).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);

    await addPhotos(page, popup, 1);
    await popup.locator('.btn-menu-toggle').click();
    await expect(menu).toBeVisible();
    await expect(price).toHaveCount(0);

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
    await expectPriceTakenOff(page, popup);
    await expect(popup.locator('.media-spoiler-container')).toHaveCount(0);

    const sent = (await sendGrouped(page, 2)).map(({stars, files}) => ({stars, files: files.map(({name, spoiler}) => ({name, spoiler}))}));
    expect(sent).toEqual([
      {stars: undefined, files: [{name: 'sandbox-photo.jpg', spoiler: false}]},
      {stars: undefined, files: [{name: 'sandbox-panorama.png', spoiler: false}]}
    ]);

    await closeStory(page, {surface: undefined});
  });
});

test.describe('a message\'s media being replaced', () => {
  async function openEditing(page: Page, message: object) {
    await preparePopupSandbox(page, false);
    await page.evaluate(async(message) => {
      const {chatStub} = await window.e2eImport('/src/components/popupSandbox/fixtures.ts');
      chatStub.input.editMessage = {_: 'message', id: 1, mid: 1, pFlags: {}, date: 1, ...message};
    }, message);
    const popup = await openNewMediaPopup(page, 'newMedia/album');
    await expect(popup.locator('.popup-item-media')).toHaveCount(1);
    return popup;
  }

  /** The edits sent: whether each one's media is hidden */
  function getEdits(page: Page) {
    return page.evaluate(() => window.popupSandbox.calls()
    .filter(({method}) => method === 'editMessageMedia')
    .map(({args: [options]}: {args: any[]}) => !!options.sendFileDetails.spoiler));
  }

  for(const spoiler of [true, false]) {
    test(`the new photo is ${spoiler ? '' : 'not '}hidden as the old one was`, async({page}) => {
      const popup = await openEditing(page, {media: {_: 'messageMediaPhoto', pFlags: spoiler ? {spoiler} : {}}});
      await expect(popup.locator('.media-spoiler-container')).toHaveCount(+spoiler);
      await page.evaluate(() => window.popupSandbox.calls().splice(0));
      await popup.locator('.simple-message-input-confirm').click();
      await expect.poll(() => getEdits(page)).toEqual([spoiler]);
    });
  }

  test('a file does not take the place of an album\'s photo', async({page}) => {
    const popup = await openEditing(page, {grouped_id: '1', media: {_: 'messageMediaPhoto', pFlags: {}}});
    await addText(page);
    await expect(page.locator('.toast')).toContainText('part of an album');
    await expect(popup.locator('.popup-item-media')).toHaveCount(1);
    await expect(popup.locator('.popup-item-document')).toHaveCount(0);
  });

  test('a panorama, which goes as a file, is not sent in place of an album\'s photo', async({page}) => {
    const popup = await openEditing(page, {grouped_id: '1', media: {_: 'messageMediaPhoto', pFlags: {}}});
    await addPicture(page, 3000, 100, 'panorama.png');
    await expect(popup.locator('.popup-item-document')).toHaveCount(1);
    await page.evaluate(() => window.popupSandbox.calls().splice(0));
    await popup.locator('.simple-message-input-confirm').click();
    await expect(page.locator('.toast')).toContainText('part of an album');
    await expect(popup).toBeVisible();
    expect(await getEdits(page)).toEqual([]);
  });

  test('a photo dropped in place of a hidden one and sent before it is drawn is hidden too', async({page}) => {
    const popup = await openEditing(page, {media: {_: 'messageMediaPhoto', pFlags: {spoiler: true}}});
    await page.evaluate(() => {
      window.popupSandbox.calls().splice(0);
      HTMLImageElement.prototype.decode = () => new Promise(() => {});
    });
    await addPicture(page, 300, 200, 'dropped.png');
    await popup.locator('.simple-message-input-confirm').click();
    await expect.poll(() => getEdits(page)).toEqual([true]);
  });

  test('a file takes the place of a photo sent alone', async({page}) => {
    const popup = await openEditing(page, {media: {_: 'messageMediaPhoto', pFlags: {}}});
    await addText(page);
    await expect(popup.locator('.popup-item-document')).toHaveCount(1);
    await expect(popup.locator('.popup-item-media')).toHaveCount(0);
  });
});

test('a GIF already made a video goes as it was when sent as a file', async({page}) => {
  await preparePopupSandbox(page, false);
  await skipWithoutGifConversion(page);
  const popup = await openNewMediaPopup(page, 'newMedia/files');
  await addAnimation(page);
  await expect(popup.locator('.popup-item')).toHaveCount(4);

  const chooseInMenu = async(text: RegExp) => {
    await popup.locator('.btn-menu-toggle').first().click();
    await page.locator('.btn-menu.active .btn-menu-item').filter({hasText: text}).click();
  };
  await chooseInMenu(/as media/i);
  await expect(popup.locator('.popup-item-media video')).toHaveCount(1, {timeout: 30_000});
  await expect(popup.locator('.simple-message-input-confirm')).toBeEnabled();
  await chooseInMenu(/as files?/i);
  await expect(popup.locator('.popup-item-media')).toHaveCount(0);

  const sent = (await sendGrouped(page, 1, () => popup.locator('.simple-message-input-confirm').click())).flatMap(({files}) => files);
  expect(sent.find(({name}) => name.startsWith('sandbox-animation'))).toMatchObject({
    name: 'sandbox-animation.gif',
    type: 'image/gif',
    size: readFileSync(ANIMATION_GIF_PATH).length
  });
});
