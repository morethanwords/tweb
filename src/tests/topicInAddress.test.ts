// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/appImManagerUi';
import '@helpers/peerIdPolyfill';
import rootScope from '@lib/rootScope';
import appNavigationController from '@components/appNavigationController';
import {AppImManager} from '@lib/appImManager';

vi.mock('@stores/peers', () => ({usePeer: (): undefined => undefined, usePeers: () => ({})}));

const PEER_ID = (10 as ChatId).toPeerId(true);
const MY_ID = (7 as UserId).toPeerId(false);

test.each([
  ['a topic', {peerId: PEER_ID, threadId: 5}, '-10?thread=5'],
  ['a chat itself', {peerId: PEER_ID, threadId: undefined}, '-10'],
  ['a topic not made yet', {peerId: PEER_ID, threadId: 5.0001}, '-10'],
  ['a chat of Saved Messages', {peerId: MY_ID, threadId: 77}, '7']
])('the address of %s', (_, chat, address) => {
  rootScope.myId = MY_ID;
  const overrideHash = vi.spyOn(appNavigationController, 'overrideHash').mockImplementation(() => {});
  (AppImManager.prototype as any).overrideHash(chat);
  expect(overrideHash).toHaveBeenCalledWith(address);
  overrideHash.mockRestore();
});

test.each([
  ['a topic', true],
  ['the comments', false]
])('%s of the address do not cover a chat picked while they load', async(_, isForum) => {
  let loaded!: () => void;
  const loading = new Promise<void>((resolve) => loaded = resolve);
  const setInnerPeer = vi.fn();
  const host = {
    peersAskedFor: 0,
    askForPeer: AppImManager.prototype.askForPeer,
    managers: {
      appChatsManager: {isForum: async() => isForum},
      appPeersManager: {isBotforum: async() => false},
      dialogsStorage: {getForumTopicOrReload: () => loading},
      appMessagesManager: {reloadMessage: () => loading}
    },
    setInnerPeer
  };
  const open = () => AppImManager.prototype.openThread.call(host as any, {peerId: PEER_ID, threadId: 5});

  const left = open();
  ++host.peersAskedFor; // * as `setPeer` does for the chat picked
  loaded();
  await left;
  expect(setInnerPeer).not.toHaveBeenCalled();

  await open();
  expect(setInnerPeer).toHaveBeenCalledTimes(1);
});
