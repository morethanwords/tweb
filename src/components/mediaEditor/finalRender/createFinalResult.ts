import {getOwner, runWithOwner, Signal} from 'solid-js';
import {unwrap} from 'solid-js/store';
import {createPosterFromMedia} from '@helpers/createPoster';
import {MediaSize} from '@helpers/mediaSize';
import noop from '@helpers/noop';
import {ObjectURLScope} from '@helpers/objectUrl';
import detectVideoHasSound from '@helpers/video/detectVideoHasSound';
import {logger} from '@lib/logger';
import BrushPainter from '@components/mediaEditor/canvas/brushPainter';
import {useCropOffset} from '@components/mediaEditor/canvas/useCropOffset';
import {EditingMediaState, useMediaEditorContext} from '@components/mediaEditor/context';
import {NumberPair} from '@components/mediaEditor/types';
import {checkIfHasAnimatedStickers, cleanupWebGl, getDrawOptions, getQualitySide, snapToAvailableQuality} from '@components/mediaEditor/utils';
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
  preview?: Blob;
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
  const objectURLs = new ObjectURLScope();
  try {
    const result = await renderFinalResult(objectURLs);
    Promise.resolve(result.getResult()).catch(noop).finally(() => objectURLs.dispose());
    return result;
  } catch(err) {
    objectURLs.dispose();
    throw err;
  }
}

async function renderFinalResult(objectURLs: ObjectURLScope): Promise<MediaEditorFinalResult> {
  const context = useMediaEditorContext();
  if(!context) throw new Error('MediaEditorContext is not available');
  const {editorState, mediaState, mediaSrc, mediaType, canImageResultInGIF} = context;
  const {resizableLayers, adjustments} = mediaState;

  const owner = getOwner();

  const cropOffset = useCropOffset();

  const hasAnimatedStickers = checkIfHasAnimatedStickers(resizableLayers) && canImageResultInGIF;

  const willResultInVideo = hasAnimatedStickers || mediaType === 'video';

  const videoType = mediaType === 'video' ? 'video' : hasAnimatedStickers ? 'gif' : undefined;

  const imageCanvas = document.createElement('canvas');
  const gl = imageCanvas.getContext('webgl', {
    preserveDrawingBuffer: true
  });
  if(!gl) throw new Error('Failed to get WebGL context');

  // * the video is played while it is rendered, after the editor has closed and its opener has revoked `mediaSrc`:
  // * the browser reads a big file as it plays, and would get no further than what it has read by then
  const videoBlob = mediaType === 'video' ? await context.getMediaBlob() : undefined;
  const renderSrc = videoBlob ? objectURLs.create(videoBlob) : mediaSrc;

  const payload = await initWebGL({gl, mediaSrc: renderSrc, mediaType, videoTime: mediaState.videoCropStart, waitToSeek: false});
  if(!payload) {
    cleanupWebGl(gl);
    throw new Error('Failed to initialize WebGL');
  }

  const sourceWidth = editorState.renderingPayload?.media.width || payload.media.width;
  const sourceRatio = editorState.mediaRatio || (payload.media.width / payload.media.height);

  const maxSize = getResultSize({
    imageWidth: sourceWidth,
    newRatio: mediaState.currentImageRatio,
    scale: mediaState.scale,
    videoType,
    imageRatio: sourceRatio,
    cropOffset: cropOffset()
  });

  const maxQuality = snapToAvailableQuality(getQualitySide(maxSize, mediaType));

  let [scaledWidth, scaledHeight] = getResultSize({
    imageWidth: sourceWidth,
    newRatio: mediaState.currentImageRatio,
    scale: mediaState.scale,
    videoType,
    imageRatio: sourceRatio,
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

  imageCanvas.width = scaledWidth;
  imageCanvas.height = scaledHeight;

  if(mediaType === 'video' && !context.hasModifications()) {
    const originalBlob = await context.getMediaBlob();
    if(!originalBlob) throw new Error('Failed to get original media blob');

    const videoEl = payload.media.video;
    if(!videoEl) {
      cleanupWebGl(gl);
      throw new Error('Failed to load video element');
    }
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

  const brushPainter = new BrushPainter({
    targetCanvas: brushCanvas,
    imageCanvas
  });
  brushPainter.saveLastLine();
  scaledLines.forEach((line) => brushPainter.drawLine(line));

  const resultCanvas = document.createElement('canvas');
  resultCanvas.width = scaledWidth;
  resultCanvas.height = scaledHeight;
  const ctx = resultCanvas.getContext('2d', {willReadFrequently: true});
  if(!ctx) {
    cleanupWebGl(gl);
    throw new Error('Failed to get 2D canvas context');
  }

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

  let renderResult: Awaited<typeof renderPromise>;
  try {
    renderResult = await renderPromise;
  } catch(err) {
    cleanupWebGl(gl);
    throw err;
  }
  if(!renderResult) {
    cleanupWebGl(gl);
    throw new Error('Failed to render media');
  }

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
