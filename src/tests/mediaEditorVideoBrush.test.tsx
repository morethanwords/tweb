/*
 * The Blur brush is offered for photos only: a video's frames are drawn under the strokes once, so a blur
 * stroke on a video comes out as a patch over every frame. The brush last picked is remembered, and Blur
 * picked on a photo came back in the video editor, where no button shows it.
 */
import {createMutable} from 'solid-js/store';
import {expect, test, vi} from 'vitest';

const mocks = vi.hoisted(() => ({appSettings: undefined as any, setAppSettings: vi.fn()}));

vi.mock('@lib/solidjs/hotReloadGuard', () => ({
  useHotReloadGuard: () => ({useAppSettings: () => [mocks.appSettings, mocks.setAppSettings]})
}));
vi.mock('@components/mediaEditor/colorPicker', () => ({default: (): null => null, colorPickerSwatches: [] as string[]}));
vi.mock('@components/mediaEditor/rangeInput', () => ({default: (): null => null}));

import BrushTab from '@components/mediaEditor/tabs/brushTab';
import {brushDefaults} from '@components/mediaEditor/utils';
import type {MediaType} from '@components/mediaEditor/types';
import mountInMediaEditor from '@/tests/helpers/mediaEditorMount';

function mount(mediaType: MediaType) {
  mocks.appSettings = {mediaEditor: {brushType: 'blur'}};
  mocks.setAppSettings.mockClear();
  const editorState = createMutable({currentBrush: structuredClone(brushDefaults)} as any);
  mountInMediaEditor({editorState, mediaType}, () => <BrushTab />);
  return editorState;
}

const savedBrushTypes = () => mocks.setAppSettings.mock.calls
.filter((args) => args[1] === 'brushType')
.map((args) => args[2]);

test('Blur remembered from a photo is not the brush of a video, and stays remembered', async() => {
  const editorState = mount('video');
  await Promise.resolve();

  expect(editorState.currentBrush.brush).toBe(brushDefaults.brush);
  expect(savedBrushTypes()).not.toContain(brushDefaults.brush);
});

test('Blur remembered is the brush of the next photo', () => {
  const editorState = mount('image');

  expect(editorState.currentBrush.brush).toBe('blur');
});
