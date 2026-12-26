import makeError from '@helpers/makeError';
import {Middleware} from '@helpers/middleware';
import noop from '@helpers/noop';
import pause from '@helpers/schedulers/pause';
import {MyDocument} from '@appManagers/appDocsManager';
import {applyColorOnContext} from '@lib/lottie/lottiePlayer';
import rootScope from '@lib/rootScope';
import wrapSticker from '@components/wrappers/sticker';
import {KEPT_IN_MEMORY} from '@helpers/canvas/onCanvasRestored';

/** The still frame of a custom emoji, loaded once for drawing it on a canvas. */
export async function loadEmojiStill({docId, middleware, emojiSize, onCacheStatus}: {
  docId: DocId | MyDocument,
  middleware: Middleware,
  emojiSize: number,
  onCacheStatus?: (cached: boolean) => void
}) {
  let doc: MyDocument | undefined;
  if(typeof docId === 'object') {
    doc = docId;
  } else {
    const result = await rootScope.managers.acknowledged.appEmojiManager.getCustomEmojiDocument(docId);
    if(!result.cached) onCacheStatus?.(false);
    doc = await result.result;
  }

  if(!doc) throw makeError('NO_DOC');

  const d = document.createElement('div');
  return wrapSticker({
    doc,
    div: d,
    middleware,
    width: emojiSize,
    height: emojiSize,
    // onlyThumb: true,
    static: true,
    withThumb: false,
    exportLoad: 2,
    useCache: false
  }).then(({load, downloaded}) => {
    onCacheStatus?.(!!downloaded);
    return load!();
  }).then((result) => {
    const image = (result as HTMLImageElement[])[0];
    if(!image.naturalWidth) {
      console.warn('should wait for image size', image);
      return pause(100).then(() => image);
    }
    return image;
  });
}

export default async function wrapEmojiPattern({
  docId,
  middleware,
  container,
  color,
  positions,
  canvasWidth,
  canvasHeight,
  emojiSize,
  onCacheStatus: onCacheStatus
}: {
  docId: DocId | MyDocument,
  middleware: Middleware,
  container?: HTMLElement,
  // * left out to keep the emoji's own colours, e.g. when the pattern is used as a mask
  color?: string,
  positions: [x: number, y: number, size: number, alpha: number][],
  canvasWidth: number,
  canvasHeight: number,
  emojiSize: number,
  onCacheStatus?: (cached: boolean) => void
}) {
  return loadEmojiStill({docId, middleware, emojiSize, onCacheStatus}).then((image) => {
    const canvas = document.createElement('canvas');
    canvas.classList.add('emoji-pattern-canvas');
    canvas.style.width = `${canvasWidth}px`;
    canvas.style.height = `${canvasHeight}px`;
    const ctx = canvas.getContext('2d', KEPT_IN_MEMORY);
    if(!ctx) {
      throw new Error('Canvas 2D context unavailable');
    }
    const dpr = canvas.dpr = window.devicePixelRatio;
    canvas.width = canvasWidth * dpr;
    canvas.height = canvasHeight * dpr;
    positions.forEach(([x, y, size, alpha]) => {
      ctx.globalAlpha = alpha;
      ctx.drawImage(image, x * dpr, y * dpr, size * dpr, size * dpr);
    });
    ctx.globalAlpha = 1;

    if(color) applyColorOnContext(ctx, color, 0, 0, canvas.width, canvas.height);
    if(container) container.prepend(canvas);
    return canvas;
  }).catch(noop) as Promise<HTMLCanvasElement | undefined>;
}
