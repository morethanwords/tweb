/*
 * The WebP container (RFC 9649): a RIFF file of chunks, each a four-letter name, the size of what follows it as a
 * little-endian 32-bit number and that many bytes, padded to an even length.
 */

export function isFourCC(data: Uint8Array, offset: number, name: string) {
  return offset + 4 <= data.length && String.fromCharCode(...data.subarray(offset, offset + 4)) === name;
}

export function readUint(data: Uint8Array, offset: number, length: number) {
  let value = 0;
  for(let i = length - 1; i >= 0; --i) {
    value = value * 0x100 + data[offset + i];
  }

  return value;
}

/** Whether the bytes start as a WebP file does: RIFF, the size of the rest, WEBP; its first chunk follows them */
export function isWebpHeader(data: Uint8Array) {
  return isFourCC(data, 0, 'RIFF') && isFourCC(data, 8, 'WEBP');
}

/** How far a chunk whose data is of `size` reaches from its start: its name, its size, its data and its padding */
export function getWebpChunkLength(size: number) {
  return 8 + size + (size & 1);
}

// * the extended format's header: its flags come first, and one of them says the file is an animation
const VP8X_FLAGS_OFFSET = 20;
const VP8X_ANIMATION_FLAG = 0x02;
// * a second frame comes after the header, a colour profile, the animation's own chunk and the first frame - room is
// * left for a few chunks of other kinds between them
const MAX_CHUNKS_BEFORE_SECOND_FRAME = 16;

async function readIsAnimatedWebp(file: Blob) {
  const read = async(offset: number, length: number) => {
    return new Uint8Array(await file.slice(offset, offset + length).arrayBuffer());
  };

  const header = await read(0, VP8X_FLAGS_OFFSET + 1);
  if(
    !isWebpHeader(header) ||
    !isFourCC(header, 12, 'VP8X') ||
    !(header[VP8X_FLAGS_OFFSET] & VP8X_ANIMATION_FLAG)
  ) {
    return false;
  }

  // * the file ends where its RIFF header says, unless its bytes end before
  const end = Math.min(file.size, 8 + readUint(header, 4, 4));
  let hasAnimation = false, frames = 0;
  for(let offset = 12, chunks = 0; offset + 8 <= end; ++chunks) {
    // * a file that puts its second frame further is read no further: its header says it is an animation, and sent as
    // * a file it loses nothing
    if(chunks === MAX_CHUNKS_BEFORE_SECOND_FRAME) {
      return true;
    }

    const chunk = await read(offset, 8);
    const size = readUint(chunk, 4, 4);
    if(isFourCC(chunk, 0, 'ANIM')) {
      hasAnimation = true;
    } else if(isFourCC(chunk, 0, 'ANMF')) {
      // * a frame before the animation's own chunk, or one cut short by the end of the file, is none
      if(!hasAnimation || offset + 8 + size > end) {
        return false;
      }

      if(++frames > 1) {
        return true;
      }
    }

    offset += getWebpChunkLength(size);
  }

  return false;
}

/**
 * Whether a WebP file is an animation: its header says so and it holds more than one frame, after the animation's
 * own chunk - as libwebp counts its frames, and so as the other clients tell an animated picture from a still one.
 * Only the headers are read, a few bytes each, never a picture's data; a file that cannot be read is no animation here,
 * and what reads it next tells of that
 */
export async function isAnimatedWebp(file: Blob) {
  try {
    return await readIsAnimatedWebp(file);
  } catch(err) {
    return false;
  }
}
