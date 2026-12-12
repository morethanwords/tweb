export type MediaCrop = {x: number, y: number, width: number, height: number};

export default function drawMediaCrop(ctx: CanvasRenderingContext2D, media: CanvasImageSource, crop: MediaCrop) {
  // * not createImageBitmap's source rect: Chromium cuts the wrong part of an EXIF-rotated image
  ctx.drawImage(media, crop.x, crop.y, crop.width, crop.height, 0, 0, ctx.canvas.width, ctx.canvas.height);
}
