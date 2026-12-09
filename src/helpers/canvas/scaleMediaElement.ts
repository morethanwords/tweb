import type {MediaSize} from '@helpers/mediaSize';
import IS_IMAGE_BITMAP_SUPPORTED from '@environment/imageBitmapSupport';
import canvasToBlob from '@helpers/canvas/canvasToBlob';
import fillUnderJpeg from '@helpers/canvas/fillUnderJpeg';
import drawMediaCrop, {MediaCrop} from '@helpers/canvas/drawMediaCrop';

// * a canvas of `width` × `height` to draw a picture on, put on white first for an encoding without alpha if asked
function createMediaCanvas(width: number, height: number, mimeType: string, opaque?: boolean) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if(opaque) {
    fillUnderJpeg(ctx, mimeType, width, height);
  }

  return {canvas, ctx};
}

type MediaCropOptions = {
  media: CanvasImageSource,
  crop: MediaCrop,
  width: number,
  height: number,
  mimeType: string,
  opaque?: boolean,
  smoothingQuality?: ImageSmoothingQuality
};

// * the part `crop` of `media` drawn across a new canvas of `width` × `height`
function drawMediaCropCanvas(options: MediaCropOptions) {
  const {canvas, ctx} = createMediaCanvas(options.width, options.height, options.mimeType, options.opaque);
  if(options.smoothingQuality) ctx.imageSmoothingQuality = options.smoothingQuality;
  drawMediaCrop(ctx, options.media, options.crop);
  return canvas;
}

/** The part `crop` of `media` drawn at `width` × `height` and encoded as a data URL, at once */
export function mediaCropToDataURL(options: MediaCropOptions & {quality?: number}) {
  return drawMediaCropCanvas(options).toDataURL(options.mimeType, options.quality);
}

export default async function scaleMediaElement<T extends {
  media: CanvasImageSource,
  mediaSize?: MediaSize,
  boxSize?: MediaSize,
  quality?: number,
  mimeType?: 'image/jpeg' | 'image/png',
  // * put the picture on white before encoding it as JPEG, which has no alpha (transparent pixels turn black)
  opaque?: boolean,
  size?: MediaSize,
  // * the part of `media` to draw, in its natural pixels; the whole of it when omitted
  crop?: MediaCrop,
  toDataURL?: boolean
}>(options: T): Promise<T['toDataURL'] extends true ? {url: string, size: MediaSize} : {blob: Blob, size: MediaSize}> {
  const size = options.size ?? options.mediaSize.aspectFitted(options.boxSize);
  const dpr = window.devicePixelRatio && 1;
  const width = size.width * dpr, height = size.height * dpr;
  const mimeType = options.mimeType ?? 'image/jpeg';
  const quality = options.quality ?? 1;
  const {crop} = options;
  let canvas: HTMLCanvasElement;
  if(crop) {
    canvas = drawMediaCropCanvas({media: options.media, crop, width, height, mimeType, opaque: options.opaque});
  } else {
    const created = createMediaCanvas(width, height, mimeType, options.opaque);
    canvas = created.canvas;
    if(IS_IMAGE_BITMAP_SUPPORTED) {
      const source = await createImageBitmap(options.media, {resizeWidth: size.width, resizeHeight: size.height});
      created.ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
      source.close();
    } else {
      created.ctx.drawImage(options.media, 0, 0, canvas.width, canvas.height);
    }
  }

  if(options.toDataURL) {
    const url = canvas.toDataURL(mimeType, quality);
    return {url, size} as any;
  }

  const blob = await canvasToBlob(canvas, mimeType, quality);
  return {blob, size} as any;
}
