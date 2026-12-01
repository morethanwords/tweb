import {SERVER_IMAGE_MIME_TYPES} from '@appManagers/constants';
import {makeMediaSize} from '@helpers/mediaSize';
import scaleMediaElement from '@helpers/canvas/scaleMediaElement';

const PHOTO_SIDE_LIMIT = 2560;
export const PHOTO_HEAVY_BYTES = 2 * 1024 * 1024;
export const PHOTO_COMPRESSED_QUALITY = .9;
// The source size above only predicts the ENCODED size for the formats it names; a
// lossy source (HEIC, WEBP, AVIF) is small on disk yet re-encodes to ~12MB at full
// quality when it is detailed. So the encoded result is checked too, and only a
// result over this budget is compressed — anything that already fits is left alone.
export const PHOTO_MAX_BYTES = 6 * 1024 * 1024;

/**
 * Whether the server takes an image of these sides for a photo or a thumbnail: none of them is 0 or more than 20
 * times the other (PHOTO_INVALID_DIMENSIONS otherwise), as tdesktop's ValidateThumbDimensions has it. A photo it
 * does not take goes as a file.
 */
export function isValidPhotoDimensions(width: number, height: number) {
  return width > 0 && height > 0 && width <= 20 * height && height <= 20 * width;
}

/** Preserve small photos; resize oversized ones and compress heavy lossless uploads. */
export default function photoUploadPreparation(
  width: number,
  height: number,
  mimeType: MTMimeType,
  fileSize: number,
  convertIncompatible = false
) {
  const heavy = (mimeType === 'image/png' || mimeType === 'image/bmp') && fileSize > PHOTO_HEAVY_BYTES;
  if(mimeType === 'image/gif' || !(
    Math.max(width, height) > PHOTO_SIDE_LIMIT || heavy ||
    convertIncompatible && !SERVER_IMAGE_MIME_TYPES.has(mimeType)
  )) return;

  return {
    boxSize: makeMediaSize(Math.min(width, PHOTO_SIDE_LIMIT), Math.min(height, PHOTO_SIDE_LIMIT)),
    mediaSize: makeMediaSize(width, height),
    quality: heavy ? PHOTO_COMPRESSED_QUALITY : undefined
  };
}

/** A photo drawn as `photoUploadPreparation` says; a result still over the size budget is encoded once more, compressed. */
export async function encodePreparedPhoto(
  media: CanvasImageSource,
  preparation: NonNullable<ReturnType<typeof photoUploadPreparation>>,
  // * drawn on white first: what JPEG cannot hold transparent would turn black
  opaque?: boolean
) {
  const encode = (quality?: number) => scaleMediaElement({
    ...preparation,
    media,
    // Whatever came in, what leaves is JPEG: it is the only encoding every
    // re-encode reason wants (a resized photo, a flattened heavy PNG, a
    // format the server has no use for) and the only one every browser can
    // produce — canvas encoding to e.g. image/heic yields nothing at all.
    mimeType: 'image/jpeg',
    opaque,
    quality
  });

  // Only drop quality when compressing a heavy image; a plain >2560 resize or
  // a format conversion keeps the default (near-lossless) quality.
  let scaled = await encode(preparation.quality);
  if(preparation.quality === undefined && scaled.blob.size > PHOTO_MAX_BYTES) {
    scaled = await encode(PHOTO_COMPRESSED_QUALITY);
  }

  return scaled;
}
