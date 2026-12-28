import {createMemo} from 'solid-js';

import {useMediaEditorContext} from '@components/mediaEditor/context';
import {NumberPair} from '@components/mediaEditor/types';

export default function useProcessPoint(densityAware = true) {
  const {editorState} = useMediaEditorContext()!;

  const size = createMemo((): NumberPair => {
    const canvasSize = editorState.canvasSize;
    return canvasSize ? [canvasSize[0] * editorState.pixelRatio, canvasSize[1] * editorState.pixelRatio] : [0, 0];
  });

  return (point: NumberPair) => {
    const [w, h] = size();

    const transform = editorState.finalTransform;
    point = [point[0] * transform.flip[0], point[1] * transform.flip[1]];
    const r = [Math.sin(-transform.rotation), Math.cos(-transform.rotation)];
    point = [point[0] * r[1] + point[1] * r[0], point[1] * r[1] - point[0] * r[0]];
    point = [
      (point[0] * transform.scale + w / 2 + transform.translation[0]) / (densityAware ? 1 : editorState.pixelRatio),
      (point[1] * transform.scale + h / 2 + transform.translation[1]) / (densityAware ? 1 : editorState.pixelRatio)
    ];
    return point;
  };
}
