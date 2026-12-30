// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import {useChatInputEditorHarness} from '@/tests/helpers/chatInputEditorHarness';
import ChatInput from '@components/chat/input';

vi.mock('@lib/appImManager', () => ({AppImManager: class {}, APP_TABS: {}, default: {}}));

const {mountEditor} = useChatInputEditorHarness();

function setup() {
  const {editor, input} = mountEditor();
  input.tabIndex = 0;
  input.focus();
  const host = new ChatInput({} as never, {} as never, {} as never, 'chat-input-main');
  Object.assign(host, {messageInput: input, richMessageInput: {editor}, canSendPlain: () => true});
  return {host, editor};
}

test.each(['Да ', 'نعم ', '❤️‍🔥'])('a suggestion replaces every consecutive fire emoji after "%s" in one edit', (prefix) => {
  const {host, editor} = setup();
  const value = prefix + '🔥🔥🔥';
  editor.setTextWithEntities(value);
  editor.focusAtEnd();
  Object.assign(host, {previousQuery: value});
  host.onEmojiSelected({emoji: '🔥', docId: '123'}, true, '🔥');

  expect(editor.getRichValue()).toEqual({
    value,
    caretPos: value.length,
    entities: [0, 2, 4].map((offset) => ({
      _: 'messageEntityCustomEmoji', document_id: '123', offset: prefix.length + offset, length: 2
    }))
  });
  expect(editor.undo()).toBe(true);
  expect(editor.getRichValue()).toMatchObject({value, entities: []});
});

test('a suggestion stops at a custom emoji and the caret even when the replacement is longer', () => {
  const {host, editor} = setup();
  const first = {_: 'messageEntityCustomEmoji' as const, document_id: '456', offset: 0, length: 1};
  editor.setTextWithEntities('❤❤❤❤', [first]);
  editor.restoreSelection({from: 4, to: 4}, false);
  Object.assign(host, {previousQuery: '❤❤❤'});
  host.onEmojiSelected({emoji: '❤️', docId: '123'}, true, '❤');

  expect(editor.getRichValue()).toEqual({
    value: '❤❤️❤️❤',
    caretPos: 5,
    entities: [
      first,
      {_: 'messageEntityCustomEmoji', document_id: '123', offset: 1, length: 2},
      {_: 'messageEntityCustomEmoji', document_id: '123', offset: 3, length: 2}
    ]
  });
});
