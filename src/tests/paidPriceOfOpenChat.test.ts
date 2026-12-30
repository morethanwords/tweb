// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import Chat from '@components/chat/chat';
import ChatInput from '@components/chat/input';
import apiManagerProxy from '@lib/apiManagerProxy';
import {ChatType} from '@components/chat/chatType';
import createChatInputState from '@components/chat/inputState';
import I18n from '@lib/langPack';
import {layoutChat, makeLayoutComposer} from '@/tests/helpers/composerLayout';
import {installLocalStrings} from '@/tests/helpers/localLangPack';

vi.mock('@lib/appImManager', () => ({AppImManager: class {}, APP_TABS: {}, default: {}}));

const PEER_ID = (77).toPeerId();

test('another chat does not take the price of the one before it', () => {
  Object.assign(apiManagerProxy, {isForum: () => false});
  const chat = Object.assign(Object.create(Chat.prototype), {
    inited: true,
    type: ChatType.Chat,
    starsAmount: 100,
    appImManager: {isSamePeer: () => false, dispatchEvent: () => {}},
    peerIdSignal: [() => PEER_ID, () => {}],
    // * the chat is built anew from here on, which is not looked at
    middlewareHelper: {clean: () => {
      throw new Error('opened');
    }}
  });

  expect(() => chat.setPeer({peerId: PEER_ID, type: ChatType.Chat})).toThrow('opened');
  expect(chat.starsAmount).toBeUndefined();
});

test('a price that comes once the chat is open reaches the send menu', async() => {
  const setPeerParams = vi.fn();
  const input = Object.assign(Object.create(ChatInput.prototype), {
    chat: {peerId: PEER_ID, canSend: async() => true},
    inputState: {set: () => {}},
    sendMenu: {setPeerParams},
    getPlaceholderParams: async() => ({}),
    updateMessageInputPlaceholder: () => {}
  });

  await input.setStarsAmount(50);
  expect(setPeerParams).toHaveBeenLastCalledWith({peerId: PEER_ID, isPaid: true});
});

test.each([false, true])('the empty comment field shows the discussion group price (RTL: %s)', async(rtl) => {
  installLocalStrings();
  I18n.forceRTL(rtl);
  onTestFinished(() => I18n.forceRTL(undefined));
  const placeholder = new I18n.IntlElement({key: 'Message'}).element;
  const input = makeLayoutComposer({
    chat: layoutChat({type: ChatType.Discussion, peerId: (77).toPeerId(true), threadId: 42, isForum: false}),
    richMessageInput: {field: {placeholder}},
    btnSendContainer: document.createElement('div'),
    getMiddleware: vi.fn(),
    placeholderParamsMiddlewareHelper: {clean: vi.fn()}
  });
  input.inputState = createChatInputState(input);
  onTestFinished(input.inputState.dispose);
  await input.addStarsBadge();
  await input.setStarsAmount(undefined);
  expect(placeholder.textContent).toBe('Comment');

  input.chat.starsAmount = 25;
  await input.setStarsAmount(25);
  expect(placeholder.textContent).toContain('25');

  input.sendAsPeerId = (99).toPeerId(true);
  input.updateMessageInputPlaceholder(await input.getPlaceholderParams());
  expect(placeholder.textContent).toContain('25');

  input.replyKeyboard = {getPlaceholder: () => 'Pick one'};
  input.updateKeyboardPlaceholder();
  expect(placeholder.textContent).toBe('Pick one');
  input.replyKeyboard = undefined;
  input.editMsgId = 43;
  input.updateKeyboardPlaceholder();
  expect(placeholder.textContent).toBe('Comment');
  input.editMsgId = undefined;
  input.updateKeyboardPlaceholder();
  expect(placeholder.textContent).toContain('25');

  input.chat.starsAmount = undefined;
  await input.setStarsAmount(undefined);
  expect(placeholder.textContent).toBe('Comment');
});

test('the field of who may not write says so once the price of the chat is known', async() => {
  installLocalStrings();
  const placeholder = new I18n.IntlElement({key: 'Message'}).element;
  const input = makeLayoutComposer({
    chat: layoutChat({peerId: (77).toPeerId(true), canSend: async(right: string) => right !== 'send_plain'}),
    richMessageInput: {field: {placeholder}},
    inputState: {set: vi.fn()},
    placeholderParamsMiddlewareHelper: {clean: vi.fn()}
  });
  await input.setStarsAmount(undefined);
  expect(placeholder.textContent).toBe('Text is not Allowed');
});
