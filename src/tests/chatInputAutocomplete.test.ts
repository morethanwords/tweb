// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import {AppProfileManager} from '@appManagers/appProfileManager';
import ChatInput from '@components/chat/input';
import {ChatType} from '@components/chat/chatType';
import AutocompleteHelperController from '@components/chat/autocompleteHelperController';
import EmojiHelper from '@components/chat/emojiHelper';
import StickersHelper from '@components/chat/stickersHelper';
import MentionsHelper from '@components/chat/mentionsHelper';
import type {RichMessageInputController} from '@components/richMessageInput';
import {CustomEmojiRendererElement} from '@lib/customEmoji/renderer';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {setAppSettingsSilent} from '@stores/appSettings';
import {useChatInputEditorHarness} from '@/tests/helpers/chatInputEditorHarness';
import deferred from '@/tests/helpers/deferred';
import pressKey from '@/tests/helpers/pressKey';

vi.mock('@lib/appImManager', () => ({AppImManager: class {}, APP_TABS: {}, default: {}}));
vi.mock('@helpers/preloadAnimatedEmojiSticker', () => ({default: () => {}}));
vi.mock('@components/wrappers/sticker', () => ({default: async() => ({})}));
vi.mock('@components/avatarNew', () => ({avatarNew: () => ({node: document.createElement('div')})}));
vi.mock('@components/peerTitle', () => ({default: class {element = document.createElement('span')}}));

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
  return {host, panel, editor, input, send, type, helper};
}

test('Enter sends after the last mention suggestion matches the full username', async() => {
  setAppSettingsSilent('sendShortcut', 'enter');
  const {host, panel, input, type, send} = composer();
  const member = {_: 'user', id: 501, username: 'Lena_User', pFlags: {}};
  host.chat.peerId = (5 as ChatId).toPeerId(true);
  const appUsersManager = Object.assign(host.managers.appUsersManager, {
    getUser: () => member,
    getUserSearchText: () => member.username
  });
  host.managers.appProfileManager = Object.assign(new AppProfileManager(), {
    appUsersManager,
    appChatsManager: {isChannel: () => false},
    getChatFull: async() => ({participants: {participants: [{user_id: member.id}]}})
  });
  host.managers.appPeersManager = {getPeer: async() => member};
  const mentions = host.mentionsHelper = new MentionsHelper(panel, host.autocompleteHelperController, host, host.managers);
  const render = vi.spyOn(mentions, 'render');

  await type('Сегодня ведёт @lena');
  await vi.waitFor(() => expect(panel.querySelector('.mentions-helper .active')).toBeTruthy());
  await type('Сегодня ведёт @lena_user');
  await vi.waitFor(() => expect(render).toHaveBeenCalledTimes(2));
  pressKey(input, 'Enter', {keyCode: 13});
  expect(send).toHaveBeenCalledOnce();
});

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

test.each([
  ['emoji', 'Escape'],
  ['stickers', 'typing']
])('picking 🔥 keeps sticker suggestions when %s arrive first until %s', async(first, dismiss) => {
  const {host, panel, editor, input, type, helper} = composer();
  const variants = deferred<{document_id: string[]}>();
  const stickers = deferred<{id: string}[]>();
  const getStickersByEmoticon = vi.fn(() => stickers.promise);
  host.chat.appSettings.stickers.suggest = 'all';
  host.managers.appStickersManager = {getStickersByEmoticon};
  host.managers.appEmojiManager.searchCustomEmoji = () => variants.promise;
  host.emoticonsDropdown.canUseEmoji = (emoji: AppEmoji) => !emoji.docId;
  host.stickersHelper = new StickersHelper(panel, host.autocompleteHelperController, host.chat, host.managers);
  helper.addSibling(host.stickersHelper);
  helper.attachStickersHelper(host.stickersHelper);

  await type(':fire');
  const tile = await vi.waitUntil(() => panel.querySelector<HTMLElement>('.emoji-helper.forwards .super-emoji'));
  tile.click();
  expect(editor.getRichValue().value).toBe('🔥');
  await host.checkAutocomplete();
  expect(getStickersByEmoticon).toHaveBeenCalledWith(expect.objectContaining({emoticon: '🔥'}));

  const sticker = () => panel.querySelector('.stickers-helper.forwards [data-doc-id="7"]');
  const showStickers = async() => {
    stickers.resolve([{id: '7'}]);
    await vi.waitFor(() => expect(sticker()).toBeTruthy());
  };
  if(first === 'stickers') await showStickers();
  variants.resolve({document_id: ['123']});
  await vi.waitFor(() => expect(helper.container.classList.contains('forwards')).toBe(false));
  if(first === 'emoji') await showStickers();
  expect(sticker()).toBeTruthy();

  if(dismiss === 'Escape') pressKey(input, 'Escape');
  else await type('🔥!');
  expect(sticker()).toBeNull();
});
