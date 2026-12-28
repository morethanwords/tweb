import {createMemo} from 'solid-js';

import {useMediaEditorContext} from '@components/mediaEditor/context';
import {NumberPair} from '@components/mediaEditor/types';


export default function useNormalizePoint() {
  const {editorState} = useMediaEditorContext()!;

  const size = createMemo((): NumberPair => {
    const canvasSize = editorState.canvasSize;
    return canvasSize ? [canvasSize[0] * editorState.pixelRatio, canvasSize[1] * editorState.pixelRatio] : [0, 0];
  });

  /** What is put over the picture is kept in the points of the picture as it was before any mirroring, and goes with it */
  return (point: NumberPair): NumberPair => {
    const transform = editorState.finalTransform;
    const [w, h] = size();

    point = point.map((x) => x * editorState.pixelRatio) as NumberPair;

    point = [
      (point[0] - transform.translation[0] - w / 2) / transform.scale,
      (point[1] - transform.translation[1] - h / 2) / transform.scale
    ];
    const r = [Math.sin(transform.rotation), Math.cos(transform.rotation)];
    point = [point[0] * r[1] + point[1] * r[0], point[1] * r[1] - point[0] * r[0]];
    return [point[0] * transform.flip[0], point[1] * transform.flip[1]];
  };
}
