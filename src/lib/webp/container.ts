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

export function isWebpHeader(data: Uint8Array) {
  return isFourCC(data, 0, 'RIFF') && isFourCC(data, 8, 'WEBP');
}

export function getWebpChunkLength(size: number) {
  return 8 + size + (size & 1);
}

const VP8X_FLAGS_OFFSET = 20;
const VP8X_ANIMATION_FLAG = 0x02;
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
      if(!hasAnimation || offset + 8 + size > end) {
        return false;
      }

      // Require two complete frames after ANIM to match libwebp and the other clients' still-image classification.
      if(++frames > 1) {
        return true;
      }
    }

    offset += getWebpChunkLength(size);
  }

  return false;
}

export async function isAnimatedWebp(file: Blob) {
  try {
    return await readIsAnimatedWebp(file);
  } catch(err) {
    return false;
  }
}
