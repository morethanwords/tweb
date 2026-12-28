import {unwrap} from 'solid-js/store';

import {FinalTransform} from '@components/mediaEditor/canvas/useFinalTransform';
import {MediaEditorContextValue} from '@components/mediaEditor/context';
import {NumberPair} from '@components/mediaEditor/types';
import {getShownRotation} from '@components/mediaEditor/utils';

export type ScaledLayersAndLines = ReturnType<typeof getScaledLayersAndLines>;

export default function getScaledLayersAndLines(
  context: MediaEditorContextValue,
  finalTransform: FinalTransform,
  width: number,
  height: number
) {
  const {mediaState: {resizableLayers, brushDrawnLines}, editorState: {pixelRatio}} = context;

  function processPoint(point: NumberPair) {
    point = [point[0] * finalTransform.flip[0], point[1] * finalTransform.flip[1]];
    const r = [Math.sin(-finalTransform.rotation), Math.cos(-finalTransform.rotation)];
    point = [point[0] * r[1] + point[1] * r[0], point[1] * r[1] - point[0] * r[0]];
    point = [
      point[0] * finalTransform.scale + width / 2 + finalTransform.translation[0],
      point[1] * finalTransform.scale + height / 2 + finalTransform.translation[1]
    ];
    return point;
  }

  const scaledLines = brushDrawnLines.map(({size, blurAmount, points, ...line}) => ({
    ...line,
    size: size * finalTransform.scale,
    blurAmount: blurAmount && blurAmount * finalTransform.scale,
    points: points.map(processPoint)
  }));
  const scaledLayers = resizableLayers.map((layerStore) => {
    const layer = {...unwrap(layerStore)};

    layer.position = processPoint(layer.position);
    layer.rotation = getShownRotation(layer.rotation, finalTransform);
    layer.scale *= finalTransform.scale;

    if(layer.textInfo) {
      layer.textInfo = {...layer.textInfo};
      layer.textInfo.size *= layer.scale * pixelRatio;
    }
    return layer;
  });

  return {scaledLines, scaledLayers};
}
