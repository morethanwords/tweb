import initVideoPlayback from '@components/mediaEditor/canvas/initVideoPlayback';
import {useMediaEditorContext} from '@components/mediaEditor/context';
import {cleanupWebGl, getDrawOptions, getQualitySide, snapToAvailableQuality, snapToViewport} from '@components/mediaEditor/utils';
import {draw} from '@components/mediaEditor/webgl/draw';
import {initWebGL} from '@components/mediaEditor/webgl/initWebGL';
import createMiddleware from '@helpers/solid/createMiddleware';
import {withCurrentOwner} from '@helpers/solid/withCurrentOwner';
import {batch, createEffect, createReaction, onCleanup, onMount} from 'solid-js';
import {getCoverScale} from '@helpers/canvas/getCoverCrop';
import {useCropOffset} from './useCropOffset';


function drawAdjustedImage(gl: WebGLRenderingContext) {
  const context = useMediaEditorContext()!;
  const {editorState, mediaState} = context;

  const payload = editorState.renderingPayload;
  if(!payload) return;

  draw(gl, payload, {
    ...editorState.finalTransform,
    ...getDrawOptions(context, payload, mediaState.adjustments)
  });
}

export default function ImageCanvas() {
  const {editorState, mediaState, mediaSrc, mediaType, actions, isEditingForAvatar} = useMediaEditorContext()!;

  const cropOffset = useCropOffset();

  const canvas = (
    <canvas
      width={(editorState.canvasSize?.[0] ?? 0) * editorState.pixelRatio}
      height={(editorState.canvasSize?.[1] ?? 0) * editorState.pixelRatio}
    />
  ) as HTMLCanvasElement;

  const gl = canvas.getContext('webgl', {
    preserveDrawingBuffer: true
  });

  editorState.imageCanvas = canvas;

  const ownedDrawAdjustedImage = withCurrentOwner(() => {
    if(gl) drawAdjustedImage(gl);
  });

  const ownedInitVideoPlayback = withCurrentOwner(() => {
    if(gl) initVideoPlayback({gl, drawAdjustedImage: ownedDrawAdjustedImage});
  });

  const middleware = createMiddleware().get();

  async function init() {
    if(!gl) return;
    const payload = await initWebGL({gl, mediaSrc, mediaType, videoTime: mediaState.currentVideoTime, middleware});
    if(!middleware() || !payload) return;

    batch(() => {
      const mediaRatio = payload.media.width / payload.media.height;
      editorState.renderingPayload = payload;
      editorState.mediaSize = [payload.media.width, payload.media.height];
      editorState.mediaRatio = mediaRatio;

      if(!mediaState.videoQuality) {
        const videoQuality = snapToAvailableQuality(getQualitySide([payload.media.width, payload.media.height], mediaType));
        actions.updateMediaStateClone(state => {
          state.videoQuality = videoQuality;
        });
        mediaState.videoQuality = videoQuality;
      }

      if(isEditingForAvatar && !mediaState.currentImageRatio) {
        const squareRatio = 1;

        const [w1, h1] = snapToViewport(mediaRatio, cropOffset().width, cropOffset().height);
        const [w2, h2] = snapToViewport(squareRatio, cropOffset().width, cropOffset().height);

        mediaState.scale = getCoverScale(w1, h1, w2, h2);
        mediaState.currentImageRatio = squareRatio;

        editorState.fixedImageRatioKey = '1x1';

        actions.updateMediaStateClone(state => {
          state.currentImageRatio = squareRatio;
          state.scale = mediaState.scale;
        });
      } else if(!mediaState.currentImageRatio) {
        const ratio = payload.media.width / payload.media.height;
        actions.updateMediaStateClone(state => {
          state.currentImageRatio = ratio;
        });
        mediaState.currentImageRatio = ratio;
      }
    });


    ownedInitVideoPlayback();
  }

  onMount(() => {
    if(editorState.isReady) init(); // When hot reloading
    else {
      const track = createReaction(() => {
        init();
      });

      track(() => editorState.isReady);
    }
  });

  createEffect(() => {
    if(gl) drawAdjustedImage(gl);
  });

  onCleanup(() => {
    cleanupWebGl(gl);
  });

  return <>{canvas}</>;
}
