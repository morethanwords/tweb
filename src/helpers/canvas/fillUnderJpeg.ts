export function fillWhite(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, width: number, height: number) {
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, width, height);
}

export function isEncodedOnWhite(mimeType: string) {
  return mimeType === 'image/jpeg';
}

export default function fillUnderJpeg(ctx: CanvasRenderingContext2D, mimeType: string, width: number, height: number) {
  if(isEncodedOnWhite(mimeType)) {
    fillWhite(ctx, width, height);
  }
}
