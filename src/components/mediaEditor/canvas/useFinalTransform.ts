import {createEffect, createMemo, on, onCleanup} from 'solid-js';
import {modifyMutable, produce} from 'solid-js/store';
import {animateValue} from '@helpers/animateValue';
import {lerp, lerpArray} from '@helpers/lerp';
import {EditingMediaState, useMediaEditorContext} from '@components/mediaEditor/context';
import {NumberPair} from '@components/mediaEditor/types';
import {getSnappedViewportsScale} from '@components/mediaEditor/utils';
import {useCropOffset} from '@components/mediaEditor/canvas/useCropOffset';


export type FinalTransform = {
  flip: NumberPair;
  translation: NumberPair;
  rotation: number;
  scale: number;
};

export default function useFinalTransform() {
  const {editorState, mediaState, actions} = useMediaEditorContext()!;

  const cropOffset = useCropOffset();

  const isCropping = createMemo(() => editorState.currentTab === 'crop');

  let isFirstEffect = true;
  createEffect(
    on(isCropping, () => {
      if(isFirstEffect) {
        isFirstEffect = false;
        return;
      }

      editorState.isMoving = true;

      const cancel = animateValue(
        editorState.cropTabAnimationProgress,
        isCropping() ? 1 : 0,
        200,
        (value) => editorState.cropTabAnimationProgress = value,
        {
          onEnd: () => editorState.isMoving = false
        }
      );

      onCleanup(cancel);
    })
  );

  const additionalImageScales = createMemo(() => {
    const payload = editorState.renderingPayload;
    if(!payload || !editorState.canvasSize) return;

    const [w, h] = editorState.canvasSize;

    const imageRatio = payload.media.width / payload.media.height;

    const toCropScale = getSnappedViewportsScale(imageRatio, cropOffset().width, cropOffset().height, w, h);
    const fromCroppedScale =
      1 / getSnappedViewportsScale(mediaState.currentImageRatio, cropOffset().width, cropOffset().height, w, h);

    const snappedImageScale = Math.min(w / payload.media.width, h / payload.media.height);

    return {
      toCropScale,
      fromCroppedScale,
      snappedImageScale
    };
  });

  const cropTranslation = createMemo(() => {
    const scales = additionalImageScales();
    if(!editorState.canvasSize || !scales) return;
    const [, h] = editorState.canvasSize;
    const {fromCroppedScale} = scales;

    return lerpArray(
      mediaState.translation.map((x) => x * fromCroppedScale - x),
      [0, cropOffset().left + cropOffset().height / 2 - h / 2],
      editorState.cropTabAnimationProgress
    ) as NumberPair;
  });

  // * the crop is kept in the pixels of the frame it was made in, so it follows the frame into another size: the window
  // * resized, the phone turned, or an edit opened again in a window of another size
  createEffect(
    on(() => [editorState.canvasSize, editorState.renderingPayload] as const, ([canvasSize, payload]) => {
      if(!canvasSize || !payload) return;
      const {width, height} = cropOffset();
      if(width <= 0 || height <= 0) return;

      const prevArea = mediaState.cropArea;
      if(prevArea?.[0] === width && prevArea[1] === height) return;

      const mediaRatio = payload.media.width / payload.media.height;
      const refit = (state: EditingMediaState) => {
        state.cropArea = [width, height];
        if(!prevArea) return;
        const frameScale = getSnappedViewportsScale(state.currentImageRatio || mediaRatio, width, height, ...prevArea);
        const imageScale = getSnappedViewportsScale(mediaRatio, width, height, ...prevArea);
        state.scale *= frameScale / imageScale;
        state.translation = state.translation.map((v) => v * frameScale) as NumberPair;
      };

      actions.updateMediaStateClone(refit);
      modifyMutable(mediaState, produce(refit));
    })
  );

  createEffect(() => {
    const payload = editorState.renderingPayload;
    const scales = additionalImageScales();
    const translation = cropTranslation();
    if(!payload || !scales || !translation) return;

    let {fromCroppedScale, toCropScale, snappedImageScale} = scales;

    toCropScale *= lerp(fromCroppedScale, 1, editorState.cropTabAnimationProgress);

    modifyMutable(editorState.finalTransform, produce(t => {
      t.flip = mediaState.flip,
      t.rotation = mediaState.rotation,
      t.scale = mediaState.scale * editorState.pixelRatio * snappedImageScale * toCropScale;
      t.translation = [translation[0] + mediaState.translation[0], translation[1] + mediaState.translation[1]].map(
        (v) => v * editorState.pixelRatio
      ) as NumberPair
    }));
  });
}
