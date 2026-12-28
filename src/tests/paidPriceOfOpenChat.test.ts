// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import Chat from '@components/chat/chat';
import ChatInput from '@components/chat/input';
import apiManagerProxy from '@lib/apiManagerProxy';
import {ChatType} from '@components/chat/chatType';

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
