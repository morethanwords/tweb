/*
 * A photo or a video with stickers is rendered frame by frame, a static sticker from its image. The renderer
 * waited for the image's load alone: an image that could not be decoded never loaded, and the render - with its
 * progress ring on the attachment and the send button locked - waited for good.
 */
import '@/tests/mocks/chatInputIntegrationUi';
import {afterEach, expect, test, vi} from 'vitest';

vi.mock('@lib/appDownloadManager', () => ({
  default: {downloadMedia: async() => new Blob(['sticker'], {type: 'image/webp'})}
}));

import ImageStickerFrameByFrameRenderer from '@components/mediaEditor/finalRender/imageStickerFrameByFrameRenderer';
import withTimeout from '@helpers/schedulers/withTimeout';

afterEach(() => {
  vi.restoreAllMocks();
  delete (HTMLImageElement.prototype as any).decode;
});

function start(decoded: boolean) {
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:sticker');
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  // * what a browser does with the sticker's image: decodes it, or fails to and fires error instead of load
  Object.defineProperty(HTMLImageElement.prototype, 'decode', {
    configurable: true,
    value(this: HTMLImageElement) {
      if(decoded) {
        this.dispatchEvent(new Event('load'));
        return Promise.resolve();
      }

      this.dispatchEvent(new Event('error'));
      return Promise.reject(new DOMException('The source image cannot be decoded.', 'EncodingError'));
    }
  });

  const renderer = new ImageStickerFrameByFrameRenderer();
  const started = renderer.init({_: 'document'} as any).then(() => 'started', () => 'failed');
  return withTimeout(started, 50, 'still waiting');
}

test('a sticker image that cannot be decoded fails the start instead of keeping it waiting', async() => {
  expect(await start(false)).toBe('failed');
});

test('a sticker image that loads starts the renderer', async() => {
  expect(await start(true)).toBe('started');
});
