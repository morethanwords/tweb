// @vitest-environment ./src/tests/domEnv.ts
import {expect, test, vi} from 'vitest';
import type {NumberPair} from '@components/mediaEditor/types';

vi.mock('@lib/apiManagerProxy', () => ({default: {}}));

import getScaledLayersAndLines from '@components/mediaEditor/finalRender/getScaledLayersAndLines';
import {getKeptRotation, getShownRotation} from '@components/mediaEditor/utils';

/** A sticker and a stroke put on the same point of a photo 200×100, as they are in the file */
function render(flip: NumberPair, rotation = 0) {
  const {scaledLayers: [layer], scaledLines: [line]} = getScaledLayersAndLines({
    mediaState: {
      resizableLayers: [{id: 1, type: 'sticker', position: [60, 20], rotation: 0.3, scale: 1}],
      brushDrawnLines: [{brush: 'arrow', color: '#ffffff', size: 10, points: [[60, 20]]}]
    },
    editorState: {pixelRatio: 1}
  } as any, {flip, rotation, translation: [0, 0], scale: 1}, 200, 100);
  return {position: layer.position, rotation: layer.rotation, stroke: line.points[0]};
}

// * as Web A's applyCrop: a layer keeps its place on the photo and leans the other way
test('a sticker goes with the photo when it is mirrored, together with the strokes', () => {
  expect(render([1, 1])).toEqual({position: [160, 70], rotation: 0.3, stroke: [160, 70]});
  expect(render([-1, 1])).toEqual({position: [40, 70], rotation: -0.3, stroke: [40, 70]});
});

test('a mirrored photo is turned after it is mirrored', () => {
  const {position, rotation, stroke} = render([-1, 1], Math.PI / 2);
  expect(position).toEqual(stroke);
  expect(position[0]).toBeCloseTo(80);
  expect(position[1]).toBeCloseTo(-10);
  expect(rotation).toBeCloseTo(Math.PI / 2 - 0.3);
});

test('a sticker turned on a mirrored photo stays as it was turned', () => {
  const frame = {flip: [-1, 1] as NumberPair, rotation: 0.5};
  expect(getShownRotation(getKeptRotation(1.2, frame), frame)).toBeCloseTo(1.2);
});
