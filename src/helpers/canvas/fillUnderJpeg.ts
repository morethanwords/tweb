/**
 * The canvas filled with white before anything is drawn: a picture to be encoded without alpha goes on it (what is
 * transparent would be encoded black)
 */
export function fillWhite(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, width: number, height: number) {
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, width, height);
}

/** Whether a picture encoded as `mimeType` goes on white: JPEG has no alpha */
export function isEncodedOnWhite(mimeType: string) {
  return mimeType === 'image/jpeg';
}

export default function fillUnderJpeg(ctx: CanvasRenderingContext2D, mimeType: string, width: number, height: number) {
  if(isEncodedOnWhite(mimeType)) {
    fillWhite(ctx, width, height);
  }
}
