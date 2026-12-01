import {WebPDecoder} from '@vendor/libwebp-0.2.0';
import {encode} from 'fast-png';

// * the decoder takes the size a file declares in a few bytes of its header and keeps every pixel in plain arrays,
// * about 100 MB and 0.3 s a megapixel: a sticker is 512x512, and a larger picture is left as it is
const MAX_PIXELS = 1024 * 1024;

function isFourCC(data: Uint8Array, offset: number, name: string) {
  return offset + 4 <= data.length && String.fromCharCode(...data.subarray(offset, offset + 4)) === name;
}

function readUint(data: Uint8Array, offset: number, length: number) {
  let value = 0;
  for(let i = length - 1; i >= 0; --i) {
    value = value * 0x100 + data[offset + i];
  }

  return value;
}

/**
 * The size of the picture as the decoder will take it, from the header of the picture itself, reached the way the
 * decoder reaches it: in an extended file past every chunk before the first 'VP8 ' one. Each of them, and the
 * picture's, has to end within the file: a size that runs past it sends the decoder's own walk round forever. Nothing
 * for a file where it is not found. WebPGetFeatures cannot tell: in this port it returns before it reads that header
 */
function getWebpSize(data: Uint8Array) {
  if(!isFourCC(data, 0, 'RIFF') || !isFourCC(data, 8, 'WEBP')) {
    return;
  }

  let offset = 12;
  const isExtended = isFourCC(data, offset, 'VP8X');
  if(isExtended) {
    for(offset += 18; !isFourCC(data, offset, 'VP8 ');) {
      if(offset + 8 > data.length) {
        return;
      }

      const chunkSize = readUint(data, offset + 4, 4);
      offset += 8 + chunkSize + (chunkSize & 1);
    }
  }

  // * the picture's own chunk ends within the file too
  if(offset + 8 > data.length || offset + 8 + readUint(data, offset + 4, 4) > data.length) {
    return;
  }

  if(!isExtended && isFourCC(data, offset, 'VP8L') && offset + 13 <= data.length) {
    // * the signature, then 14 bits of width - 1 and 14 bits of height - 1
    const bits = readUint(data, offset + 9, 4);
    return {width: (bits & 0x3fff) + 1, height: (bits >>> 14 & 0x3fff) + 1};
  }

  if(isFourCC(data, offset, 'VP8 ') && offset + 18 <= data.length) {
    // * the frame tag and the start code, then 14 bits of width and 14 bits of height, two bytes each
    return {width: readUint(data, offset + 14, 2) & 0x3fff, height: readUint(data, offset + 16, 2) & 0x3fff};
  }
}

export function webp2png(data: Uint8Array) {
  const size = getWebpSize(data);
  if(!size || size.width * size.height > MAX_PIXELS) {
    /** VP8_STATUS_UNSUPPORTED_FEATURE = 4: the file is given back as it came, as one the decoder cannot read is */
    return {status: 4, bytes: data};
  }

  const decoder = new (WebPDecoder as any)();
  const config: any = decoder.WebPDecoderConfig;
  const buffer = config.j || config.output;
  const bitstream = config.input;

  decoder.WebPInitDecoderConfig(config);
  decoder.WebPGetFeatures(data, data.length, bitstream);

  /** MODE_RGBA = 1 MODE_ARGB = 4, */
  buffer.J = 1;

  let status;
  try {
    status = decoder.WebPDecode(data, data.length, config);
  } catch(e) {
    status = e;
  }

  if(status === 0) {
    const rgbaData = buffer.Jb;
    const pngData = encode({
      data: rgbaData,
      width: buffer.width,
      height: buffer.height,
      channels: 4,
      depth: 8
    });

    return {status, bytes: pngData};
  }

  return {status, bytes: data};
}

export function webp2pngAsBlob(data: Uint8Array) {
  const {status, bytes} = webp2png(data);
  return new Blob([bytes as BlobPart], {type: status === 0 ? 'image/png' : 'image/webp'});
}
