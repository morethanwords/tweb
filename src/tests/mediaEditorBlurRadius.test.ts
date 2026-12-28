// @vitest-environment ./src/tests/domEnv.ts
import {expect, test, vi} from 'vitest';
import type {BrushDrawnLine} from '@components/mediaEditor/canvas/brushPainter';
import type {NumberPair} from '@components/mediaEditor/types';

const mocks = vi.hoisted(() => ({
  context: undefined as any,
  lines: [] as BrushDrawnLine[]
}));

vi.mock('@lib/apiManagerProxy', () => ({default: {}}));
vi.mock('@components/mediaEditor/context', () => ({useMediaEditorContext: () => mocks.context}));
vi.mock('@components/mediaEditor/canvas/brushPainter', () => ({
  default: class {
    saveLastLine() {}
    drawLine(line: BrushDrawnLine) {
      mocks.lines.push(line);
    }
  }
}));
vi.mock('@components/mediaEditor/webgl/initWebGL', () => ({
  initWebGL: async() => ({media: {width: mocks.context.editorState.mediaSize[0], height: mocks.context.editorState.mediaSize[1]}})
}));
vi.mock('@components/mediaEditor/webgl/draw', () => ({draw: vi.fn()}));
vi.mock('@components/mediaEditor/finalRender/renderToActualVideo', () => ({default: vi.fn()}));
vi.mock('@components/mediaEditor/finalRender/renderToVideoGIF', () => ({default: vi.fn()}));
vi.mock('@components/mediaEditor/finalRender/renderToImage', () => ({
  default: async() => ({isVideo: false, getResult: () => ({blob: new Blob(), hasSound: false})})
}));
vi.mock('@components/mediaEditor/finalRender/spawnAnimatedPreview', () => ({default: vi.fn()}));

import {createFinalResult} from '@components/mediaEditor/finalRender/createFinalResult';

/** The photo is as wide as the canvas and of its proportions, so `zoom` of 1 shows all of it. The stroke was made at `paintedAt` */
async function getFileLine({mediaSize, pixelRatio = 1, zoom = 1, paintedAt = zoom, flip = [1, 1]}: {
  mediaSize: NumberPair,
  pixelRatio?: number,
  zoom?: number,
  paintedAt?: number,
  flip?: NumberPair
}) {
  const canvasSize: NumberPair = [1000, 750];
  mocks.lines = [];
  mocks.context = {
    mediaType: 'image',
    mediaSrc: 'blob:photo',
    canImageResultInGIF: false,
    editorState: {
      canvasSize,
      pixelRatio,
      mediaSize,
      mediaRatio: mediaSize[0] / mediaSize[1],
      finalTransform: {scale: canvasSize[0] * pixelRatio / mediaSize[0] * zoom, rotation: 0, translation: [0, 0], flip}
    },
    mediaState: {
      scale: zoom,
      rotation: 0,
      translation: [0, 0],
      flip,
      currentImageRatio: mediaSize[0] / mediaSize[1],
      adjustments: {},
      resizableLayers: [],
      brushDrawnLines: [{
        brush: 'blur',
        color: '#ffffff',
        size: 40,
        // * 10 px of the canvas, in the photo's own
        blurAmount: 10 / (canvasSize[0] * pixelRatio / mediaSize[0] * paintedAt),
        points: [[-100, 50]]
      }]
    }
  };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({getExtension: (): null => null} as any);

  await createFinalResult();
  expect(mocks.lines).toHaveLength(1);
  return mocks.lines[0];
}

const getFileBlur = async(options: Parameters<typeof getFileLine>[0]) => (await getFileLine(options)).blurAmount;

test('a large photo is blurred in the file as strongly as on the screen', async() => {
  // * 10 px of a canvas 1000 px wide are 25.6 px of a file 2560 px wide
  expect(await getFileBlur({mediaSize: [4000, 3000]})).toBeCloseTo(25.6);
});

test('the canvas of a dense screen has more pixels, so the file\'s radius grows less', async() => {
  expect(await getFileBlur({mediaSize: [4000, 3000], pixelRatio: 2})).toBeCloseTo(12.8);
});

test('a cropped part is as wide in the file as it is cut, and so is its blur', async() => {
  // * half of the photo: 2000 px in the file, over the same 1000 px of the canvas
  expect(await getFileBlur({mediaSize: [4000, 3000], zoom: 2})).toBeCloseTo(20);
});

test('a part cropped after the stroke was made is hidden as well as before', async() => {
  // * 40 px of the photo, all of which are in the file
  expect(await getFileBlur({mediaSize: [4000, 3000], zoom: 4, paintedAt: 1})).toBeCloseTo(40);
});

test('a stroke goes with what it covers when the photo is mirrored', async() => {
  const mediaSize: NumberPair = [1000, 750];
  expect((await getFileLine({mediaSize})).points).toEqual([[400, 425]]);
  expect((await getFileLine({mediaSize, flip: [-1, 1]})).points).toEqual([[600, 425]]);
  expect((await getFileLine({mediaSize, flip: [1, -1]})).points).toEqual([[400, 325]]);
});
