// @vitest-environment ./src/tests/domEnv.ts
import {createMutable} from 'solid-js/store';
import useFinalTransform from '@components/mediaEditor/canvas/useFinalTransform';
import {snapToViewport} from '@components/mediaEditor/utils';
import type {NumberPair as Size} from '@components/mediaEditor/types';
import mountInMediaEditor from '@/tests/helpers/mediaEditorMount';

const MEDIA = {width: 1600, height: 1200};
const RATIO = MEDIA.width / MEDIA.height;
const WIDE: Size = [1280, 900], SMALL: Size = [800, 600];

function open(canvasSize: Size, state: object = {}) {
  const mediaState = createMutable({scale: 1, translation: [0, 0], rotation: 0, flip: [1, 1], currentImageRatio: 1, ...state} as any);
  const original = {scale: 1, translation: [0, 0], currentImageRatio: 1, ...structuredClone(state)} as any;
  const editorState = createMutable({
    canvasSize, pixelRatio: 1, currentTab: 'crop', cropTabAnimationProgress: 1,
    finalTransform: {scale: 1, rotation: 0, translation: [0, 0], flip: [1, 1]}
  } as any);
  const Transform = (): null => (useFinalTransform(), null);
  mountInMediaEditor({editorState, mediaState, actions: {updateMediaStateClone: (callback: (state: any) => void) => callback(original)}}, () => <Transform />);
  return {mediaState, editorState, original};
}

/** What part of the photo, in its own pixels, the left and right sides of the crop frame are at */
function cropped({mediaState, editorState}: ReturnType<typeof open>) {
  const [w, h] = editorState.canvasSize as Size;
  const [frame] = snapToViewport(mediaState.currentImageRatio, w - 120, h - 180);
  const {scale, translation} = editorState.finalTransform;
  return [-1, 1].map((side) => Math.round((side * frame / 2 - translation[0]) / scale + MEDIA.width / 2) + 0);
}

// * the whole height of the photo in a square frame, moved to its left side
const [frameWide] = snapToViewport(1, WIDE[0] - 120, WIDE[1] - 180);
const cover = 1 / (snapToViewport(RATIO, WIDE[0] - 120, WIDE[1] - 180)[1] / frameWide);
const toTheSide = {scale: cover, translation: [(frameWide * RATIO - frameWide) / 2, 0]};

test('the same part of the photo stays in the crop frame through resizes, the first one included', () => {
  const editor = open(WIDE, toTheSide);
  editor.editorState.renderingPayload = {media: MEDIA};
  expect(cropped(editor)).toEqual([0, 1200]);

  for(const size of [SMALL, [360, 640], [900, 420], WIDE] as Size[]) {
    editor.editorState.canvasSize = size;
    expect(cropped(editor)).toEqual([0, 1200]);
  }

  expect(editor.mediaState.scale).toBeCloseTo(cover);
  expect(editor.original.scale).toBeCloseTo(cover);
});

test('an edit opened again in a window of another size shows what was cropped', () => {
  const first = open(WIDE, toTheSide);
  first.editorState.renderingPayload = {media: MEDIA};
  const saved = JSON.parse(JSON.stringify(first.mediaState));

  const again = open(SMALL, saved);
  again.editorState.renderingPayload = {media: MEDIA};
  expect(cropped(again)).toEqual([0, 1200]);
});

test('an area too small for a frame changes nothing', () => {
  const editor = open(WIDE, toTheSide);
  editor.editorState.renderingPayload = {media: MEDIA};
  editor.editorState.canvasSize = [800, 170];
  editor.editorState.canvasSize = WIDE;
  expect(cropped(editor)).toEqual([0, 1200]);
});
