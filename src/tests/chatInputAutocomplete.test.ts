// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import ChatInput from '@components/chat/input';
import {ChatType} from '@components/chat/chatType';
import AutocompleteHelperController from '@components/chat/autocompleteHelperController';
import EmojiHelper from '@components/chat/emojiHelper';
import type {RichMessageInputController} from '@components/richMessageInput';
import {CustomEmojiRendererElement} from '@lib/customEmoji/renderer';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {setAppSettingsSilent} from '@stores/appSettings';
import {useChatInputEditorHarness} from '@/tests/helpers/chatInputEditorHarness';
import pressKey from '@/tests/helpers/pressKey';

vi.mock('@lib/appImManager', () => ({AppImManager: class {}, APP_TABS: {}, default: {}}));

useChatInputEditorHarness();

function composer() {
  const panel = document.createElement('div');
  document.body.append(panel);
  const controller = new AutocompleteHelperController();
  const chat = {
    type: ChatType.Chat, peerId: 42, bubbles: {scrollable: {loadedAll: {bottom: false}}},
    appSettings: {emoji: {suggest: true}, stickers: {suggest: 'none'}}, canSend: async() => true,
    updateChatInputHeight: vi.fn()
  };
  const managers = {
    appMessagesManager: {getRichMessagePostingState: async() => ({available: true, allowed: true})},
    appUsersManager: {},
    appEmojiManager: {
      searchCustomEmoji: async() => ({_: 'emojiList', document_id: ['123']}),
      prepareAndSearchEmojis: async({q}: {q: string}) => q === 'fire' ? [{emoji: '🔥'}] : []
    }
  };
  const host = new ChatInput(chat as any, {} as any, managers as any, 'chat-input-main') as any;
  const send = vi.fn();
  Object.assign(chat, {input: host});
  const helper = new EmojiHelper(panel, controller, host, host.managers);
  Object.assign(host, {
    chatInput: panel, autocompleteHelperController: controller,
    emojiHelper: helper,
    emoticonsDropdown: {canUseEmoji: () => true},
    getAiEditorContext: vi.fn(), onMessageInput: vi.fn(), sendMessage: send
  });
  registerHotReloadGuard({});
  host.mountMessageInput();
  host.attachMessageInputListeners();
  panel.append(host.richMessageInput.element);
  const {input, editor} = host.richMessageInput as RichMessageInputController;
  Object.defineProperty(input, 'isContentEditable', {value: true, configurable: true});
  onTestFinished(() => {
    controller.destroy();
    host.listenerSetter.removeAll();
    host.middlewareHelper.destroy();
    panel.remove();
  });
  const type = async(text: string) => {
    editor.setTextWithEntities(text);
    input.focus();
    editor.focusAtEnd();
    await host.checkAutocomplete();
  };
  return {panel, editor, input, send, type, helper};
}

test.each([
  ['🔥🔥', 'click'],
  [':fire', 'click'],
  [':fire', 'selection'],
  [':fire', 'unchanged']
] as const)('picking a suggestion for %s after %s', async(query, move) => {
  const loadEmoji = vi.spyOn(CustomEmojiRendererElement.prototype, 'add').mockReturnValue(undefined);
  onTestFinished(() => loadEmoji.mockRestore());
  const {helper, editor, input, type} = composer();
  const tile = document.createElement('span');
  tile.className = 'super-emoji';
  vi.spyOn(helper as any, 'renderEmojis').mockImplementation(async() => {
    const row = document.createElement('span');
    const img = document.createElement('img');
    img.alt = '🔥';
    if(query === '🔥🔥') {
      img.className = 'custom-emoji';
      img.dataset.docId = '123';
      img.dataset.stickerEmoji = img.alt;
    }
    tile.append(img);
    row.append(tile);
    return row;
  });
  const prefix = move === 'selection' ? 'موعدي 12' : 'Буду в 12';
  const text = prefix + ' ' + query;
  await type(text);
  await vi.waitFor(() => expect(tile.isConnected).toBe(true));
  if(move !== 'unchanged') {
    const pos = prefix.length + 1;
    editor.restoreSelection({from: pos, to: pos}, true);
    if(move === 'click') input.click();
    expect(editor.getRichValue().caretPos).toBe(prefix.length);
    if(move === 'click') expect(helper.container.classList.contains('forwards')).toBe(false);
  }
  tile.click();
  expect(editor.getRichValue().value).toBe(move === 'unchanged' ? prefix + ' 🔥' : text);
});
