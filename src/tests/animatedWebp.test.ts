import {readFileSync} from 'node:fs';
import {isAnimatedWebp} from '@lib/webp/container';
import {animatedWebp, vp8xChunk, webpChunk, webpFile} from '@/tests/fixtures/webp';
import {pngBytes} from '@/tests/fixtures/png';

/*
 * A WebP file is an animation when its extended header says so and it has more than one frame after the animation's
 * own chunk (RFC 9649, 2.7; libwebp's demuxer counts the frames so, and tdesktop takes a picture of more than one
 * frame for an animation). Told by the file's bytes, whatever its name or type says.
 */

const blob = (bytes: Uint8Array) => new Blob([bytes as BlobPart]);
// * a lossless picture's chunk in a file of the simple format: its data is of no matter to the container
const still = (name = 'VP8L') => webpFile([webpChunk(name, new Uint8Array([0x2f, 1, 2, 3, 4]))]);
// * an animation of two frames of that picture, 4x4
const twoFrames = (options: Partial<Parameters<typeof animatedWebp>[0]> = {}) => {
  return animatedWebp({width: 4, height: 4, frames: [still(), still()], ...options});
};

describe('isAnimatedWebp', () => {
  test('an animation of two frames, and of more, is animated', async() => {
    expect(await isAnimatedWebp(blob(twoFrames()))).toBe(true);
    expect(await isAnimatedWebp(blob(twoFrames({frames: [still(), still('VP8 '), still()]})))).toBe(true);
  });

  // * made by a browser: two frames of its encoder, which its own decoder plays as an animation of two frames; a sticker
  test('a browser\'s animation is animated, a still sticker is not', async() => {
    expect(await isAnimatedWebp(blob(readFileSync('src/tests/fixtures/animation.webp')))).toBe(true);
    expect(await isAnimatedWebp(blob(readFileSync('src/tests/fixtures/ephemeralBot/media/sticker.webp')))).toBe(false);
  });

  test('chunks of other kinds before the animation\'s own do not hide it', async() => {
    const file = twoFrames({before: [webpChunk('ICCP', new Uint8Array(33)), webpChunk('ABCD', new Uint8Array(3))]});
    expect(await isAnimatedWebp(blob(file))).toBe(true);
  });

  test('a file named and typed as another picture is told by its bytes', async() => {
    const file = new File([twoFrames() as BlobPart], 'animation.png', {type: 'image/png'});
    expect(await isAnimatedWebp(file)).toBe(true);
  });

  test('an animation of one frame shows one still picture', async() => {
    expect(await isAnimatedWebp(blob(twoFrames({frames: [still()]})))).toBe(false);
  });

  test('frames without the header\'s animation flag are no animation', async() => {
    expect(await isAnimatedWebp(blob(twoFrames({animationFlag: false})))).toBe(false);
  });

  test('a still picture is no animation, in the simple format and in the extended one', async() => {
    expect(await isAnimatedWebp(blob(still()))).toBe(false);
    expect(await isAnimatedWebp(blob(still('VP8 ')))).toBe(false);
    const extended = webpFile([
      // * the alpha flag
      vp8xChunk(4, 4, 0x10),
      webpChunk('ALPH', new Uint8Array(5)),
      webpChunk('VP8 ', new Uint8Array(10))
    ]);
    expect(await isAnimatedWebp(blob(extended))).toBe(false);
  });

  test('what is no WebP file is no animation', async() => {
    expect(await isAnimatedWebp(new Blob([]))).toBe(false);
    expect(await isAnimatedWebp(blob(new Uint8Array(pngBytes(4, 4))))).toBe(false);
    expect(await isAnimatedWebp(blob(new TextEncoder().encode('RIFF\x04\x00\x00\x00WAVEfmt ')))).toBe(false);
  });

  test('frames before the animation\'s own chunk make no animation', async() => {
    const frame = webpChunk('ANMF', new Uint8Array(16));
    const file = webpFile([
      vp8xChunk(4, 4, 0x02),
      frame,
      frame,
      webpChunk('ANIM', new Uint8Array(6))
    ]);
    expect(await isAnimatedWebp(blob(file))).toBe(false);
  });

  test('a second frame past the end of the file, or of what its header counts, is not there', async() => {
    const file = twoFrames();
    const second = file.length - (8 + 16 + still().length - 12);
    expect(await isAnimatedWebp(blob(file.subarray(0, second + 4)))).toBe(false);
    // * its header is there, its picture is not
    expect(await isAnimatedWebp(blob(file.subarray(0, second + 8 + 16)))).toBe(false);

    const short = file.slice();
    new DataView(short.buffer).setUint32(4, second - 8, true);
    expect(await isAnimatedWebp(blob(short))).toBe(false);
  });

  test('a chunk whose size runs past the file ends the reading', async() => {
    const file = twoFrames({before: [webpChunk('ABCD', new Uint8Array(2))]});
    // * the chunk before the animation's own claims 4 GB
    new DataView(file.buffer).setUint32(30 + 4, 0xfffffffe, true);
    expect(await isAnimatedWebp(blob(file))).toBe(false);
  });

  // * the header says it is an animation: sent as a file it loses nothing, sent as a photo it would lose its frames
  test('a file that puts its frames past a few chunks is read no further, and taken at its header\'s word', async() => {
    for(const length of [13, 10000]) {
      const file = blob(twoFrames({before: Array.from({length}, () => webpChunk('ABCD', new Uint8Array(0)))}));
      const slice = vi.spyOn(file, 'slice');
      expect(await isAnimatedWebp(file)).toBe(true);
      expect(slice.mock.calls.length).toBeLessThanOrEqual(17);
    }

    const still = blob(twoFrames({animationFlag: false, before: Array.from({length: 10000}, () => webpChunk('ABCD', new Uint8Array(0)))}));
    expect(await isAnimatedWebp(still)).toBe(false);
  });

  // * what reads it next - a picture's preview, an upload - tells of a file that cannot be read
  test('a file that cannot be read is no animation, and no error', async() => {
    const file = blob(twoFrames());
    vi.spyOn(file, 'slice').mockImplementation(() => ({arrayBuffer: () => Promise.reject(new DOMException('gone', 'NotReadableError'))}) as Blob);
    await expect(isAnimatedWebp(file)).resolves.toBe(false);
  });
});
