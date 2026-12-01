/*
 * The media editor's Ctrl+Z / Ctrl+Shift+Z undo and redo its own steps. Typed into a text layer (or the
 * sticker search, a colour's hex) they are the field's own: the editor used to take them there, so the
 * browser's text undo never ran and the step undone was usually the text layer's own creation - the
 * layer being typed in vanished.
 */
import {createMutable} from 'solid-js/store';
import {expect, test, vi} from 'vitest';

vi.mock('@components/ripple', () => ({default: vi.fn()}));

import {HistoryItem} from '@components/mediaEditor/context';
import Topbar from '@components/mediaEditor/topbar';
import pressKey from '@/tests/helpers/pressKey';
import mountInMediaEditor from '@/tests/helpers/mediaEditorMount';

function mount() {
  const mediaState = createMutable({
    resizableLayers: [{id: 1, type: 'text'}],
    history: [{
      path: ['resizableLayers', 0],
      newValue: {id: 1, type: 'text'},
      oldValue: HistoryItem.RemoveArrayItem,
      findBy: {id: 1}
    }],
    redoHistory: []
  } as any);
  mountInMediaEditor({canFinish: () => true, mediaState, editorState: createMutable({})}, () => (
    <Topbar onClose={() => {}} onFinish={() => {}} />
  ));

  return mediaState;
}

const pressUndo = (target: HTMLElement) => pressKey(target, 'z', {code: 'KeyZ', ctrlKey: true});

test('Ctrl+Z typed into a text layer undoes the text, not the layer', () => {
  const mediaState = mount();
  const textLayer = document.createElement('div');
  textLayer.contentEditable = 'true';
  // * jsdom has no isContentEditable of its own
  Object.defineProperty(textLayer, 'isContentEditable', {value: true});
  document.body.append(textLayer);

  const event = pressUndo(textLayer);

  expect(event.defaultPrevented).toBe(false);
  expect(mediaState.resizableLayers).toHaveLength(1);
  expect(mediaState.history).toHaveLength(1);
});

test('Ctrl+Z typed into an input is the input\'s', () => {
  const mediaState = mount();
  const input = document.createElement('input');
  document.body.append(input);

  const event = pressUndo(input);

  expect(event.defaultPrevented).toBe(false);
  expect(mediaState.history).toHaveLength(1);
});

test('Ctrl+Z anywhere else undoes the editor\'s step', () => {
  const mediaState = mount();

  const event = pressUndo(document.body);

  expect(event.defaultPrevented).toBe(true);
  expect(mediaState.resizableLayers).toHaveLength(0);
  expect(mediaState.history).toHaveLength(0);
  expect(mediaState.redoHistory).toHaveLength(1);
});
