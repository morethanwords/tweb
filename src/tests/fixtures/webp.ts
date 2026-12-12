import bufferConcats from '@helpers/bytes/bufferConcats';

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

// A WebP chunk's size field excludes the byte that pads odd-length data.
export function webpChunk(name: string, data: Uint8Array) {
  return bufferConcats(new TextEncoder().encode(name), uint(data.length, 4), data, new Uint8Array(data.length & 1));
}

export function webpFile(chunks: Uint8Array[]) {
  const body = bufferConcats(new TextEncoder().encode('WEBP'), ...chunks);
  return bufferConcats(new TextEncoder().encode('RIFF'), uint(body.length, 4), body);
}

// WebP stores each extended-format dimension as its value minus one in a 24-bit field.
function webpSides(width: number, height: number) {
  return bufferConcats(uint(width - 1, 3), uint(height - 1, 3));
}

export function vp8xChunk(width: number, height: number, flags: number) {
  return webpChunk('VP8X', bufferConcats(uint(flags, 1), uint(0, 3), webpSides(width, height)));
}

const FRAME_CHUNKS = new Set(['ALPH', 'VP8 ', 'VP8L']);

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

export function animatedWebp(options: {
  width: number,
  height: number,
  frames: Uint8Array[],
  animationFlag?: boolean,
  before?: Uint8Array[]
}) {
  const {width, height, frames, animationFlag = true, before = []} = options;
  return webpFile([
    vp8xChunk(width, height, animationFlag ? 0x02 : 0),
    ...before,
    // A WebP animation's loop count of zero means it loops forever.
    webpChunk('ANIM', bufferConcats(uint(0xffffffff, 4), uint(0, 2))),
    ...frames.map((frame) => webpChunk('ANMF', bufferConcats(
      uint(0, 3), uint(0, 3), webpSides(width, height), uint(100, 3), uint(0, 1),
      pictureChunks(frame)
    )))
  ]);
}
