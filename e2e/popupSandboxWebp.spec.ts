import {expect, type Page} from '@playwright/test';
import {test} from './workerContext';
import {preparePopupSandbox} from './popupSandbox.helpers';

// A browser that shows WebP has stickers drawn from their WebP as it is; only one that does not show it
// has them converted to PNG first, which is slow. What a canvas can encode says nothing of that: Safari
// shows WebP and its canvas encodes none (asked for WebP, it gives PNG), so these pages get such a canvas.

// * a sticker's thumbnail: a red disc on a transparent ground, 12×12, WebP with alpha as stickers are
const THUMB_WEBP = 'UklGRu4AAABXRUJQVlA4WAoAAAAQAAAACwAACwAAQUxQSEoAAAABT6CobSM219vPozJJXEQEXqL1tBKMItmO8tg5IgEJsREpuSEB' +
  'E1v7jYiI/gsJEkleSa+8bUoeak4YLthu2Pv6OWDIQ03K26b0AFZQOCB+AAAAcAMAnQEqDAAMAADAEiWwAnS6AfgA1wDdAOAA6R3y' +
  'dAbAAsZYAP7ugSFS//TeCYKZA7xQyXPD0R40x9l/F/ZsP8Tb13//9wAepfo3504njm39YIgef+ez6v8Z8wEYf76wT/tF0m8PXPhA' +
  '3UlP6+/9gHpHmNAP00/vM+geQAAA';

// * the sandbox once the app has found what pictures the browser shows, as the app waits for that before it starts
async function openWithCanvasThatEncodesNoWebp(page: Page) {
  await page.addInitScript(() => {
    const {toDataURL, toBlob} = HTMLCanvasElement.prototype;
    const asked = (type?: string) => type === 'image/webp' ? 'image/png' : type;
    HTMLCanvasElement.prototype.toDataURL = function(type?: string, quality?: any) {
      return toDataURL.call(this, asked(type), quality);
    };
    HTMLCanvasElement.prototype.toBlob = function(callback: BlobCallback, type?: string, quality?: any) {
      return toBlob.call(this, callback, asked(type), quality);
    };
  });
  await preparePopupSandbox(page, false);
  expect(await page.evaluate(() => document.createElement('canvas').toDataURL('image/webp').startsWith('data:image/png'))).toBe(true);
  await page.evaluate(async() => {
    await (await window.e2eImport('/src/environment/imageMimeTypesSupport.ts')).IMAGE_MIME_TYPES_SUPPORTED_PROMISE;
  });
}

test('WebP counts among the pictures the browser shows when it decodes one, whatever its canvas encodes', async({page}) => {
  await openWithCanvasThatEncodesNoWebp(page);

  const shown = await page.evaluate(async() => {
    const {default: IMAGE_MIME_TYPES_SUPPORTED} = await window.e2eImport('/src/environment/imageMimeTypesSupport.ts');
    return IMAGE_MIME_TYPES_SUPPORTED.has('image/webp');
  });
  expect(shown).toBe(true);
});

test('a static sticker\'s thumbnail is drawn from its WebP, without converting it', async({page}) => {
  await openWithCanvasThatEncodesNoWebp(page);

  await page.evaluate(async(thumbBase64) => {
    const {default: webpWorkerController} = await window.e2eImport('/src/lib/webp/webpWorkerController.ts');
    const converted: string[] = (window as any).__webpConverted = [];
    const convert = webpWorkerController.convert;
    webpWorkerController.convert = function(fileName: string, bytes: Uint8Array) {
      converted.push(fileName);
      return convert.call(this, fileName, bytes);
    };

    const {stickerDocument} = await window.e2eImport('/src/components/popupSandbox/fixtures.ts');
    const {default: base64ToBytes} = await window.e2eImport('/src/helpers/string/base64ToBytes.ts');
    const {default: wrapSticker} = await window.e2eImport('/src/components/wrappers/sticker.ts');
    const div = document.createElement('div');
    div.className = 'webp-sticker-under-test';
    document.body.append(div);
    await wrapSticker({
      doc: {
        ...stickerDocument,
        id: '9401',
        pFlags: {},
        thumbs: [{_: 'photoStrippedSize', type: 'i', bytes: base64ToBytes(thumbBase64)}]
      },
      div,
      width: 100,
      height: 100,
      withThumb: true,
      onlyThumb: true
    });
  }, THUMB_WEBP);

  // * the choice is made as the sticker is wrapped
  expect(await page.evaluate(() => (window as any).__webpConverted)).toEqual([]);
  const thumb = page.locator('.webp-sticker-under-test img');
  await expect(thumb).toHaveCount(1);
  await expect.poll(() => thumb.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth)).toBe(12);
  expect(await thumb.getAttribute('src')).toMatch(/^data:image\/webp;/);
});
