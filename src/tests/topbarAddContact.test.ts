// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import ChatTopbar from '@components/chat/topbar';
import {ChatType} from '@components/chat/chatType';
import rootScope from '@lib/rootScope';
import verifyMenuItem from '@helpers/verifyMenuItem';

vi.mock('@lib/appImManager', () => ({AppImManager: class {}, APP_TABS: {}, default: {}}));

it('offers Add Contact for a stranger but not for myself in Saved Messages', async() => {
  const previous = rootScope.myId;
  rootScope.myId = (1 as UserId).toPeerId();
  const other = (2 as UserId).toPeerId();
  const chat = {peerId: other, type: ChatType.Chat, isBot: false};
  const managers = {appPeersManager: {isContact: async() => false}};
  const bar = new ChatTopbar(chat as any, {} as any, managers as any);
  try {
    bar.constructUtils();
    const add = bar['menuButtons'].find((item) => item.text === 'AddContact')!;
    expect(await verifyMenuItem(add)).toBe(true);
    chat.peerId = rootScope.myId;
    expect(await verifyMenuItem(add)).toBe(false);

    Object.assign(chat, {peerId: (3 as ChatId).toPeerId(true), monoforumThreadId: other});
    expect(await verifyMenuItem(add)).toBe(true);
  } finally {
    bar.destroy();
    rootScope.myId = previous;
  }
});
