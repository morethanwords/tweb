export type DrawableMedia = HTMLImageElement | HTMLCanvasElement | HTMLVideoElement;

/** The media's current frame on a canvas of its own at natural size; nothing without a size or a frame. A canvas handed to an OffscreenCanvas (`data-offscreen`) comes out blank. */
export default function drawMediaToCanvas(media: DrawableMedia) {
  let width: number, height: number;
  if(media instanceof HTMLVideoElement) {
    width = media.videoWidth;
    height = media.videoHeight;
  } else if(media instanceof HTMLImageElement) {
    width = media.naturalWidth;
    height = media.naturalHeight;
  } else {
    width = media.width;
    height = media.height;
  }

  if(!width || !height) {
    return;
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  try {
    canvas.getContext('2d').drawImage(media, 0, 0);
  } catch{
    return;
  }

  return canvas;
}
