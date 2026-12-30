// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import ChatTopbar from '@components/chat/topbar';
import {ChatType} from '@components/chat/chatType';
import type {ChatFull} from '@layer';

vi.mock('@lib/appImManager', () => ({AppImManager: class {}, APP_TABS: {}, default: {}}));

function isShown(text: 'Chat.Menu.SendGift' | 'ViewDiscussion', isBroadcast: boolean, fields: Partial<ChatFull.channelFull> = {}) {
  const id = 100 as ChatId;
  const full = {_: 'channelFull', id, pFlags: {}, ...fields};
  const chat = {
    type: ChatType.Chat,
    peerId: id.toPeerId(true),
    isChannel: true,
    isBroadcast,
    isMegagroup: !isBroadcast,
    fullPeer: () => full
  };
  const topbar = new ChatTopbar(chat as any, {} as any, {
    appProfileManager: {getCachedFullChat: async() => full}
  } as any);
  topbar.constructUtils();
  onTestFinished(() => topbar.listenerSetter.removeAll());
  return topbar['menuButtons'].find((item) => item.text === text)!.verify!();
}

test('Send a Gift is hidden in a supergroup', async() => {
  expect(await isShown('Chat.Menu.SendGift', false)).toBe(false);
});

test.each([false, true])('Send a Gift in a channel accepting gifts: %s', async(accepts) => {
  const pFlags = accepts ? {stargifts_available: true as const} : {};
  expect(await isShown('Chat.Menu.SendGift', true, {pFlags})).toBe(accepts);
});

test('View Discussion leads from the channel to its group only', async() => {
  expect(await isShown('ViewDiscussion', true, {linked_chat_id: 200})).toBe(true);
  expect(await isShown('ViewDiscussion', true)).toBe(false);
  expect(await isShown('ViewDiscussion', false, {linked_chat_id: 200})).toBe(false);
});
