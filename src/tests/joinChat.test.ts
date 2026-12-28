import '@helpers/peerIdPolyfill';

const mocks = vi.hoisted(() => ({
  handleChannelsTooMuch: vi.fn(),
  toastNew: vi.fn()
}));

vi.mock('@components/toast', () => ({toastNew: mocks.toastNew}));
vi.mock('@components/popups/channelsTooMuch', () => ({handleChannelsTooMuch: mocks.handleChannelsTooMuch}));
vi.mock('@lib/apiManagerProxy', () => ({default: {getChat: () => ({_: 'channel', id: 100, pFlags: {megagroup: true}})}}));
vi.mock('@lib/rootScope', () => ({default: {myId: 1}}));
vi.mock('@lib/solidjs/hotReloadGuardProvider', () => ({hotReloadGuard: {}}));

import joinChat from '@components/chat/joinChat';

const join = () => joinChat({
  peerId: (100 as ChatId).toPeerId(true),
  managers: {appChatsManager: {isChannel: async() => true}} as any
});

test('closing the popup about too many chats is no error of the join', async() => {
  mocks.handleChannelsTooMuch.mockRejectedValueOnce(undefined);
  await expect(join()).resolves.toBe('handled');
  expect(mocks.toastNew).not.toHaveBeenCalled();
});

test('a refusal the join has no words for is left to whoever asked', async() => {
  const error = {type: 'INTERNAL_SERVER_ERROR'};
  mocks.handleChannelsTooMuch.mockRejectedValueOnce(error);
  await expect(join()).rejects.toBe(error);
});
