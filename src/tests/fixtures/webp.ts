import bufferConcats from '@helpers/bytes/bufferConcats';

/** The start of a WebP file (RIFF, its size, WEBP, a lossless bitstream's tag): what tells it from another picture. */
export function webpBytes(): Uint8Array {
  return new TextEncoder().encode('RIFF\x10\x00\x00\x00WEBPVP8L');
}

function uint(value: number, length: number) {
  const bytes = new Uint8Array(length);
  for(let i = 0; i < length; ++i) {
    bytes[i] = value >>> (8 * i) & 0xff;
  }

  return bytes;
}

/** A chunk of a WebP file (RFC 9649): its name, the size of its data, and the data, padded to an even length */
export function webpChunk(name: string, data: Uint8Array) {
  return bufferConcats(new TextEncoder().encode(name), uint(data.length, 4), data, new Uint8Array(data.length & 1));
}

/** A WebP file of these chunks: the RIFF header with the size of what follows it, WEBP, the chunks */
export function webpFile(chunks: Uint8Array[]) {
  const body = bufferConcats(new TextEncoder().encode('WEBP'), ...chunks);
  return bufferConcats(new TextEncoder().encode('RIFF'), uint(body.length, 4), body);
}

/** The sides of a picture or a frame as the extended format keeps them: each less one, in 24 bits */
function webpSides(width: number, height: number) {
  return bufferConcats(uint(width - 1, 3), uint(height - 1, 3));
}

/** The extended format's header (RFC 9649, 2.7): its flags (0x02 an animation, 0x10 alpha), and the canvas's sides */
export function vp8xChunk(width: number, height: number, flags: number) {
  return webpChunk('VP8X', bufferConcats(uint(flags, 1), uint(0, 3), webpSides(width, height)));
}

// * what a frame of an animation holds (RFC 9649, 2.7.1.1): the picture's bitstream, and its alpha for a lossy one
const FRAME_CHUNKS = new Set(['ALPH', 'VP8 ', 'VP8L']);

/** The chunks of the picture in a WebP file of the simple or the extended format: a frame's data, as an encoder made it */
function pictureChunks(file: Uint8Array) {
  const chunks: Uint8Array[] = [];
  for(let offset = 12; offset + 8 <= file.length;) {
    // * read here, not by the code under test: a fixture made by it could not catch its mistakes
    const size = file[offset + 4] | file[offset + 5] << 8 | file[offset + 6] << 16 | file[offset + 7] << 24;
    const end = offset + 8 + size + (size & 1);
    if(FRAME_CHUNKS.has(new TextDecoder().decode(file.subarray(offset, offset + 4)))) {
      chunks.push(file.subarray(offset, end));
    }

    offset = end;
  }

  return bufferConcats(...chunks);
}

/**
 * An animated WebP (RFC 9649, 2.7): the extended header saying so (unless `animationFlag` is false), the animation's
 * chunk, and a frame for each picture of `frames` - a WebP file of `width` by `height`, shown for 100 ms
 */
export function animatedWebp(options: {
  width: number,
  height: number,
  frames: Uint8Array[],
  animationFlag?: boolean,
  // * chunks put before the animation's own, after the header (an ICC profile, one of no known kind)
  before?: Uint8Array[]
}) {
  const {width, height, frames, animationFlag = true, before = []} = options;
  return webpFile([
    vp8xChunk(width, height, animationFlag ? 0x02 : 0),
    ...before,
    // * the background colour, then 0: the animation loops for ever
    webpChunk('ANIM', bufferConcats(uint(0xffffffff, 4), uint(0, 2))),
    ...frames.map((frame) => webpChunk('ANMF', bufferConcats(
      // * where the frame stands, its size, how long it is shown, and that it is drawn over the one before
      uint(0, 3), uint(0, 3), webpSides(width, height), uint(100, 3), uint(0, 1),
      pictureChunks(frame)
    )))
  ]);
}
