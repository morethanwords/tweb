import {readFileSync} from 'fs';
import {resolve} from 'path';
import {decode} from 'fast-png';
import bytesFromHex from '@helpers/bytes/bytesFromHex';

/*
 * Where the browser has the app turn WebP into PNG itself, the decoder keeps every pixel in plain arrays, sized by a
 * few bytes of the file's header. A sticker-sized picture is converted; a file that declares more than a megapixel,
 * or whose chunks run past its end, is given back as it came and never reaches the decoder.
 */

const decoding = vi.hoisted(() => ({handed: 0, allowed: true}));

vi.mock('@vendor/libwebp-0.2.0', async(importOriginal) => {
  const original = await importOriginal<any>();
  function WebPDecoder() {
    ++decoding.handed;
    if(!decoding.allowed) {
      throw new Error('handed to the decoder');
    }

    return new original.WebPDecoder();
  }

  return {...original, WebPDecoder};
});

import {webp2png} from '@lib/webp/webp';

const STICKER_PATH = resolve(process.cwd(), 'src/tests/fixtures/ephemeralBot/media/sticker.webp');

// * a whole lossless WebP of 28 bytes whatever size it declares: each of its five prefix codes has a single symbol,
// * such a code takes no bits, so no pixel data follows the header
function makeLosslessWebp(width: number, height: number) {
  const bytes = new Uint8Array([
    0x52, 0x49, 0x46, 0x46, 0x14, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, // RIFF, WEBP
    0x56, 0x50, 0x38, 0x4c, 0x08, 0x00, 0x00, 0x00, // VP8L
    0x2f, 0x00, 0x00, 0x00, 0x00, 0x88, 0x88, 0x0c
  ]);

  // * 14 bits of width - 1, 14 bits of height - 1, the alpha bit
  new DataView(bytes.buffer).setUint32(21, (width - 1) | (height - 1) << 14 | 1 << 28, true);
  return bytes;
}

// * a lossy WebP of one colour, 16x16: past the end of its data the decoder reads zeros, so the same 62 bytes fill a
// * picture of any size their header declares
const LOSSY_WEBP = '524946463600000057454250565038202a000000f001009d012a1000100002c04c25a00274ba01f80004c80000fccaffe376e30df82effc59b06b0d74000';

function makeLossyWebp(width: number, height: number) {
  const bytes = bytesFromHex(LOSSY_WEBP);
  const view = new DataView(bytes.buffer);
  view.setUint16(26, width, true);
  view.setUint16(28, height, true);
  return bytes;
}

// * an extended file whose second chunk says it is 0xFFFFFFF7 bytes long, in a file of 60
function makeOverrunningWebp() {
  const bytes = new Uint8Array(60);
  bytes.set([0x52, 0x49, 0x46, 0x46, 52, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]); // RIFF, WEBP
  bytes.set([0x56, 0x50, 0x38, 0x58, 10, 0, 0, 0], 12); // VP8X
  bytes.set([0x41, 0x4c, 0x50, 0x48, 0xf7, 0xff, 0xff, 0xff], 30); // ALPH
  return bytes;
}

function convert(data: Uint8Array) {
  const {status, bytes} = webp2png(data);
  return status === 0 ? decode(bytes) : undefined;
}

describe('webp2png', () => {
  beforeEach(() => {
    decoding.handed = 0;
    decoding.allowed = true;
  });

  test('turns a sticker into a PNG of its size', () => {
    expect(convert(new Uint8Array(readFileSync(STICKER_PATH)))).toMatchObject({width: 512, height: 512});
  });

  test('turns a picture of a megapixel into a PNG of its size', () => {
    expect(convert(makeLosslessWebp(1024, 1024))).toMatchObject({width: 1024, height: 1024});
    expect(convert(makeLossyWebp(1024, 1024))).toMatchObject({width: 1024, height: 1024});
  });

  test.each([
    ['a lossless picture of 4096x4096', () => makeLosslessWebp(4096, 4096)],
    ['a lossy picture of 4096x4096', () => makeLossyWebp(4096, 4096)],
    ['a file whose chunk runs past its end', makeOverrunningWebp]
  ])('gives back %s as it came, without decoding it', (_, make) => {
    decoding.allowed = false;
    const data = make();
    let result: ReturnType<typeof webp2png>;
    try {
      result = webp2png(data);
    } catch(err) {}

    expect(decoding.handed).toBe(0);
    expect(result?.status).not.toBe(0);
    expect(result?.bytes).toBe(data);
  });
});
