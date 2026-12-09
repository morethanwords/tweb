import {modifyMutable, produce} from 'solid-js/store';
import {animateValue} from '@helpers/animateValue';
import {lerp, lerpArray} from '@helpers/lerp';
import {useMediaEditorContext} from '@components/mediaEditor/context';
import {NumberPair} from '@components/mediaEditor/types';
import {snapToViewport} from '@components/mediaEditor/utils';
import {getCoverScale} from '@helpers/canvas/getCoverCrop';
import {useCropOffset} from '@components/mediaEditor/canvas/useCropOffset';


export function animateToNewRotationOrRatio(newRotation: number) {
  const {editorState, mediaState} = useMediaEditorContext();
  if(!editorState.mediaSize) return;

  const cropOffset = useCropOffset();

  const [w, h] = editorState.mediaSize;

  const snappedRotation90 = Math.round((newRotation / Math.PI) * 2);
  const isReversedRatio = Math.abs(snappedRotation90) & 1;
  const snappedRotation = (snappedRotation90 * Math.PI) / 2;

  let ratio: number;

  if(editorState.fixedImageRatioKey?.includes('x')) {
    const parts = editorState.fixedImageRatioKey.split('x');
    ratio = parseInt(parts[0]) / parseInt(parts[1]);
  } else {
    ratio = isReversedRatio ? h / w : w / h;
  }

  const originalRatio = w / h;

  const [w1, h1] = snapToViewport(originalRatio, cropOffset().width, cropOffset().height);
  const [w2, h2] = snapToViewport(ratio, cropOffset().width, cropOffset().height);

  const initialScale = mediaState.scale;
  const initialTranslation = mediaState.translation;
  const initialRotation = mediaState.rotation;
  // * turned a quarter, the picture's sides are swapped
  const [sourceWidth, sourceHeight] = isReversedRatio ? [h1, w1] : [w1, h1];
  const targetScale = getCoverScale(sourceWidth, sourceHeight, w2, h2);
  const targetTranslation = [0, 0];
  const targetRotation = snappedRotation;

  mediaState.currentImageRatio = ratio;
  editorState.isMoving = true;

  animateValue(
    0,
    1,
    200,
    (progress) => {
      modifyMutable(mediaState, produce((state) => {
        state.scale = lerp(initialScale, targetScale, progress);
        state.translation = lerpArray(initialTranslation, targetTranslation, progress) as NumberPair;
        state.rotation = lerp(initialRotation, targetRotation, progress);
      }));
    },
    {
      onEnd: () => {
        editorState.isMoving = false;
        mediaState.rotation = mediaState.rotation % (Math.PI * 2);
      }
    }
  );
}
