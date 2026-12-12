import {getOwner, runWithOwner, Signal} from 'solid-js';
import {unwrap} from 'solid-js/store';
import {createPosterFromMedia} from '@helpers/createPoster';
import {MediaSize} from '@helpers/mediaSize';
import noop from '@helpers/noop';
import detectVideoHasSound from '@helpers/video/detectVideoHasSound';
import {logger} from '@lib/logger';
import BrushPainter from '@components/mediaEditor/canvas/brushPainter';
import {useCropOffset} from '@components/mediaEditor/canvas/useCropOffset';
import {EditingMediaState, useMediaEditorContext} from '@components/mediaEditor/context';
import {NumberPair} from '@components/mediaEditor/types';
import {checkIfHasAnimatedStickers, cleanupWebGl, getDrawOptions, snapToAvailableQuality} from '@components/mediaEditor/utils';
import {draw} from '@components/mediaEditor/webgl/draw';
import {initWebGL} from '@components/mediaEditor/webgl/initWebGL';
import getResultSize from '@components/mediaEditor/finalRender/getResultSize';
import getResultTransform from '@components/mediaEditor/finalRender/getResultTransform';
import getScaledLayersAndLines from '@components/mediaEditor/finalRender/getScaledLayersAndLines';
import renderToActualVideo from '@components/mediaEditor/finalRender/renderToActualVideo';
import renderToImage from '@components/mediaEditor/finalRender/renderToImage';
import renderToVideoGIF from '@components/mediaEditor/finalRender/renderToVideoGIF';
import spawnAnimatedPreview from '@components/mediaEditor/finalRender/spawnAnimatedPreview';


export type MediaEditorFinalResultPayload = {
  blob: Blob;
  hasSound: boolean;
  thumb?: {
    blob: Blob;
    size: MediaSize;
  }
};

export type MediaEditorFinalResult = {
  preview: Blob;
  getResult: () => MediaEditorFinalResultPayload | Promise<MediaEditorFinalResultPayload>;
  cancel?: () => void;
  isVideo: boolean;
  width: number;
  height: number;
  originalSize?: NumberPair;
  videoDuration?: number;
  editingMediaState: EditingMediaState;
  animatedPreview?: HTMLImageElement;
  creationProgress?: Signal<number>;
};

const log = logger('MediaEditor.createFinalResult');

export async function createFinalResult(): Promise<MediaEditorFinalResult> {
  const context = useMediaEditorContext();
  const {editorState, mediaState, mediaSrc, mediaType, canImageResultInGIF} = context;
  const {resizableLayers, adjustments} = mediaState;

  const owner = getOwner();

  const cropOffset = useCropOffset();

  const hasAnimatedStickers = checkIfHasAnimatedStickers(resizableLayers) && canImageResultInGIF;

  const willResultInVideo = hasAnimatedStickers || mediaType === 'video';

  const videoType = mediaType === 'video' ? 'video' : hasAnimatedStickers ? 'gif' : undefined;

  const [, maxHeight] = getResultSize({
    imageWidth: editorState.renderingPayload?.media.width,
    newRatio: mediaState.currentImageRatio,
    scale: mediaState.scale,
    videoType,
    imageRatio: editorState.mediaRatio,
    cropOffset: cropOffset()
  });

  const maxQuality = snapToAvailableQuality(maxHeight);

  let [scaledWidth, scaledHeight] = getResultSize({
    imageWidth: editorState.renderingPayload?.media.width,
    newRatio: mediaState.currentImageRatio,
    scale: mediaState.scale,
    videoType,
    imageRatio: editorState.mediaRatio,
    cropOffset: cropOffset(),
    quality: willResultInVideo ? Math.min(maxQuality, mediaState.videoQuality) : undefined
  });

  // avatar videos stay small (server size limits, only ever shown tiny): square output capped at 800px, bitrate capped in renderToActualVideo; h.264 needs even dims
  if(context.isVideoAvatarMode && mediaType === 'video') {
    const AVATAR_VIDEO_MAX = 800;
    const max = Math.max(scaledWidth, scaledHeight);
    if(max > AVATAR_VIDEO_MAX) {
      const k = AVATAR_VIDEO_MAX / max;
      scaledWidth = Math.round(scaledWidth * k / 2) * 2;
      scaledHeight = Math.round(scaledHeight * k / 2) * 2;
    }
  }

  // the server stores profile photos only up to 640px: capping the editor's up-to-2560px square at 800px avoids a needless upload with no quality loss
  if(context.isEditingForAvatar && mediaType === 'image') {
    const AVATAR_PHOTO_MAX = 800;
    const max = Math.max(scaledWidth, scaledHeight);
    if(max > AVATAR_PHOTO_MAX) {
      const k = AVATAR_PHOTO_MAX / max;
      scaledWidth = Math.round(scaledWidth * k);
      scaledHeight = Math.round(scaledHeight * k);
    }
  }

  const imageCanvas = document.createElement('canvas');
  imageCanvas.width = scaledWidth;
  imageCanvas.height = scaledHeight;

  const gl = imageCanvas.getContext('webgl', {
    preserveDrawingBuffer: true
  });

  const payload = await initWebGL({gl, mediaSrc, mediaType, videoTime: mediaState.videoCropStart, waitToSeek: false});

  if(mediaType === 'video' && !context.hasModifications()) {
    const originalBlob = await context.getMediaBlob();
    if(!originalBlob) throw new Error('Failed to get original media blob');

    const videoEl = payload.media.video;
    const poster = await createPosterFromMedia(videoEl);
    const hasSound = await detectVideoHasSound(videoEl);

    const previewWidth = videoEl.videoWidth;
    const previewHeight = videoEl.videoHeight;

    const animatedPreview = await spawnAnimatedPreview({
      context,
      cropOffset,
      scaledWidth: previewWidth,
      scaledHeight: previewHeight,
      previewBlob: poster.blob
    });

    cleanupWebGl(gl);

    return {
      preview: poster.blob,
      getResult: () => ({blob: originalBlob, hasSound, thumb: poster}),
      isVideo: true,
      width: previewWidth,
      height: previewHeight,
      originalSize: [previewWidth, previewHeight],
      editingMediaState: structuredClone(unwrap(mediaState)),
      animatedPreview
    };
  }

  const finalTransform = getResultTransform({
    context,
    scaledWidth,
    scaledHeight,
    imageWidth: payload.media.width,
    imageHeight: payload.media.height,
    cropOffset
  });

  const drawToImageCanvas = () => {
    draw(gl, payload, {
      ...finalTransform,
      ...getDrawOptions(context, payload, adjustments)
    });
  };

  if(mediaType === 'image') drawToImageCanvas();

  const {scaledLayers, scaledLines} = getScaledLayersAndLines(context, finalTransform, scaledWidth, scaledHeight);

  const brushCanvas = document.createElement('canvas');
  brushCanvas.width = scaledWidth;
  brushCanvas.height = scaledHeight;

  const brushPainter = new BrushPainter({targetCanvas: brushCanvas, imageCanvas});
  brushPainter.saveLastLine();
  scaledLines.forEach((line) => brushPainter.drawLine(line));

  const resultCanvas = document.createElement('canvas');
  resultCanvas.width = scaledWidth;
  resultCanvas.height = scaledHeight;
  const ctx = resultCanvas.getContext('2d', {willReadFrequently: true});

  const renderPromise = (() => {
    if(mediaType === 'video')
      return runWithOwner(owner, () => renderToActualVideo({
        renderingPayload: payload,
        hasAnimatedStickers,
        scaledWidth,
        scaledHeight,
        scaledLayers,
        imageCanvasGL: gl,
        imageCanvas,
        drawToImageCanvas,
        resultCanvas,
        brushCanvas,
        ctx
      }));

    if(hasAnimatedStickers)
      return runWithOwner(owner, () => renderToVideoGIF({
        scaledWidth,
        scaledHeight,
        scaledLayers,
        imageCanvas,
        resultCanvas,
        brushCanvas,
        ctx
      }));

    return renderToImage({
      context,
      scaledLayers,
      imageCanvas,
      resultCanvas,
      brushCanvas,
      ctx
    });
  })();

  const renderResult = await renderPromise;

  const animatedPreview = renderResult.preview ? await spawnAnimatedPreview({
    context,
    cropOffset,
    scaledWidth,
    scaledHeight,
    previewBlob: renderResult.preview
  }) : undefined;

  Promise.resolve(renderResult.getResult())?.catch(noop)?.finally(() => {
    cleanupWebGl(gl);
    log('cleaning up webgl')
  });

  return {
    ...renderResult,
    animatedPreview,
    width: scaledWidth,
    height: scaledHeight,
    originalSize: [payload.media.width, payload.media.height],
    editingMediaState: structuredClone(unwrap(mediaState))
  };
}
