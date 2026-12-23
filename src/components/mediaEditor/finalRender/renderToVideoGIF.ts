import {createSignal, getOwner, runWithOwner} from 'solid-js';

import deferredPromise from '@helpers/cancellablePromise';
import noop from '@helpers/noop';
import {fillWhite} from '@helpers/canvas/fillUnderJpeg';

import {useMediaEditorContext} from '@components/mediaEditor/context';
import {delay} from '@components/mediaEditor/utils';

import {FRAMES_PER_SECOND} from '@components/mediaEditor/finalRender/constants';
import {MediaEditorFinalResultPayload} from '@components/mediaEditor/finalRender/createFinalResult';
import drawStickerLayer from '@components/mediaEditor/finalRender/drawStickerLayer';
import drawTextLayer from '@components/mediaEditor/finalRender/drawTextLayer';
import {generateVideoPreview} from '@components/mediaEditor/finalRender/generateVideoPreview';
import {ScaledLayersAndLines} from '@components/mediaEditor/finalRender/getScaledLayersAndLines';
import createMp4VideoEncoder from '@components/mediaEditor/finalRender/createMp4VideoEncoder';
import createRenderResources from '@components/mediaEditor/finalRender/renderResources';

type Args = {
  scaledLayers: ScaledLayersAndLines['scaledLayers'];
  scaledWidth: number;
  scaledHeight: number;
  ctx: CanvasRenderingContext2D;
  imageCanvas: HTMLCanvasElement;
  brushCanvas: HTMLCanvasElement;
  resultCanvas: HTMLCanvasElement;
};

export default async function renderToVideoGIF({
  scaledWidth,
  scaledHeight,
  scaledLayers,
  ctx,
  imageCanvas,
  brushCanvas,
  resultCanvas
}: Args) {
  const owner = getOwner();
  const context = useMediaEditorContext();

  const {editorState: {pixelRatio}, dontCreatePreview} = context;

  const creationProgress = createSignal(0);
  const [, setProgress] = creationProgress;

  const {renderers, release, setEncoder, startSticker} = createRenderResources();

  let canceled = false;

  const CANCELED = Symbol('canceled');
  const canceledDeferred = deferredPromise<never>();
  canceledDeferred.catch(noop);

  function throwIfCanceled() {
    if(canceled) throw CANCELED;
  }

  function raceCancel<T>(p: Promise<T>): Promise<T> {
    return Promise.race([p, canceledDeferred]) as Promise<T>;
  }

  async function renderFrame(encoder: VideoEncoder, frameNo: number) {
    const promises = Array.from(renderers.values()).map((renderer) =>
      renderer.renderFrame(frameNo % (renderer.getTotalFrames() + 1))
    );
    await Promise.all(promises);

    // * H.264 has no alpha: what nothing covers goes white, as the picture is drawn (`isDrawnOnWhite`), not black
    fillWhite(ctx, scaledWidth, scaledHeight);
    ctx.drawImage(imageCanvas, 0, 0);
    ctx.drawImage(brushCanvas, 0, 0);

    scaledLayers.forEach((layer) => {
      if(layer.type === 'text') drawTextLayer(context, ctx, layer);
      if(layer.type === 'sticker' && renderers.has(layer.id)) {
        const renderer = renderers.get(layer.id);
        drawStickerLayer(context, ctx, layer, renderer.getRenderedFrame(), renderer.getRatio());
      }
    });

    const videoFrame = new VideoFrame(resultCanvas, {
      timestamp: (frameNo * 1e6) / FRAMES_PER_SECOND,
      duration: 1e6 / FRAMES_PER_SECOND
    });
    encoder.encode(videoFrame);
    videoFrame.close();
  }

  const resultPromise = new Promise<MediaEditorFinalResultPayload>(async(resolve, reject) => {
    try {
      let maxFrames = 0;

      const [mp4Encoder] = await raceCancel(Promise.all([
        createMp4VideoEncoder({width: scaledWidth, height: scaledHeight, frameRate: FRAMES_PER_SECOND}).then(setEncoder),
        ...scaledLayers.map(async(layer) => {
          const renderer = await startSticker(layer, pixelRatio);
          if(renderer) maxFrames = Math.max(maxFrames, renderer.getTotalFrames());
        }),
        delay(200)
      ]));
      throwIfCanceled();

      const {encoder} = mp4Encoder;

      for(let frameNo = 0; frameNo <= maxFrames; frameNo++) {
        throwIfCanceled();

        await raceCancel(renderFrame(encoder, frameNo));
        setProgress(frameNo / maxFrames);
      }

      await raceCancel(encoder.flush());
      throwIfCanceled();
      const blob = await raceCancel(mp4Encoder.finalize());
      throwIfCanceled();

      release();

      resolve({
        blob,
        hasSound: false
      });
    } catch(e) {
      release();
      reject(e === CANCELED || canceled ? CANCELED : e);
    }
  });

  let result: MediaEditorFinalResultPayload;

  resultPromise.then((value) => (result = value)).catch(noop);

  return {
    preview: dontCreatePreview ? undefined : await runWithOwner(owner, () => generateVideoPreview({scaledWidth, scaledHeight})),
    isVideo: true,
    getResult: () => {
      return result ?? resultPromise;
    },
    cancel: () => {
      if(canceled) return;
      canceled = true;
      canceledDeferred.reject(CANCELED);
    },
    creationProgress
  };
}
