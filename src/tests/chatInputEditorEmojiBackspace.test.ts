// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputEditorNodes';
import {useMountedChatInputEditors} from '@/tests/helpers/chatInputEditor';

vi.mock('@environment/userAgent', async(importOriginal) => ({
  ...await importOriginal<typeof import('@environment/userAgent')>(),
  IS_FIREFOX: true
}));

const mountEditor = useMountedChatInputEditors();
const backspace = {bubbles: true, cancelable: true, inputType: 'deleteContentBackward'};
const prefix = 'Meeting tonight\nPlease bring a pen ';

test.each([
  {emoji: '😊', entities: []},
  {emoji: '👩🏽‍💻', entities: [{_: 'messageEntityBold' as const, offset: prefix.length, length: '👩'.length}]}
])('Firefox Backspace after $emoji deletes only the emoji and can be undone', ({emoji, entities}) => {
  const {editor, input} = mountEditor();
  editor.setTextWithEntities(prefix + emoji, entities);
  editor.focusAtEnd();
  const event = new InputEvent('beforeinput', backspace);
  input.dispatchEvent(event);

  expect(editor.getRichValue(false)).toMatchObject({value: prefix, caretPos: prefix.length});
  expect(event.defaultPrevented).toBe(true);
  expect(editor.undo()).toBe(true);
  expect(editor.getRichValue(false).value).toBe(prefix + emoji);
});

test('Firefox keeps native Backspace before an emoji image', () => {
  const {editor, input} = mountEditor();
  editor.setTextWithEntities('A😊');
  editor.restoreSelection({from: 2, to: 2});
  const event = new InputEvent('beforeinput', backspace);
  input.dispatchEvent(event);

  expect(event.defaultPrevented).toBe(false);
  expect(editor.getRichValue(false).value).toBe('A😊');
});
