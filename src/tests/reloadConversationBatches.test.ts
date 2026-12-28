import '@helpers/peerIdPolyfill';
import {AppMessagesManager} from '@appManagers/appMessagesManager';
import noop from '@helpers/noop';
import {logger, LogTypes} from '@lib/logger';
import {inputPeerUser} from '@/tests/helpers/dialogFilter';
import apiError from '@/tests/helpers/apiError';

const SERVER_LIMIT = 100;
const peerIds = Array.from({length: 150}, (_, idx) => (idx + 1).toPeerId(false));

function setup() {
  const manager = new AppMessagesManager();
  const asked: number[] = [];
  const invokeApi = vi.fn(async(_method: string, {peers}: {peers: {peer: {user_id: PeerId}}[]}) => {
    asked.push(peers.length);
    if(peers.length > SERVER_LIMIT) {
      throw apiError('LIMIT_INVALID');
    }

    return {
      _: 'messages.peerDialogs',
      dialogs: peers.map(({peer}) => ({_: 'dialog', peerId: peer.user_id})),
      messages: [],
      chats: [],
      users: [],
      state: {_: 'updates.state', pts: 0, qts: 0, date: 0, seq: 0, unread_count: 0}
    };
  });

  Object.assign(manager as any, {
    log: logger('TEST', LogTypes.None),
    dialogsStorage: {applyDialogs: noop},
    apiManager: {invokeApi},
    apiUpdatesManager: {updatesState: {}},
    appPeersManager: {
      getPeerId: (peerId: PeerId) => peerId,
      getInputDialogPeerById: (peerId: number) => ({_: 'inputDialogPeer', peer: inputPeerUser(peerId)}),
      isChannel: () => false
    },
    appNotificationsManager: {getSettingsClock: () => 0},
    appDraftsManager: {getDraftsClock: () => 0}
  });

  return {manager, asked, invokeApi};
}

test('more chats than the server takes at once are asked for in parts, and each gets its dialog', async() => {
  const {manager, asked} = setup();

  const dialogs = await Promise.all(peerIds.map((peerId) => manager.reloadConversation(peerId)));

  expect(asked).toEqual([100, 50]);
  expect(dialogs.map((dialog) => dialog?.peerId)).toEqual(peerIds);
});

test('a part the server refuses keeps no chat of the next one waiting', async() => {
  const {manager, invokeApi} = setup();
  invokeApi.mockImplementationOnce(async() => {
    throw apiError('PEER_ID_INVALID');
  });

  const dialogs = await Promise.all(peerIds.map((peerId) => manager.reloadConversation(peerId)));

  expect(dialogs.map((dialog) => dialog?.peerId)).toEqual(peerIds.map((peerId, idx) => idx < SERVER_LIMIT ? undefined : peerId));
  expect(invokeApi).toHaveBeenCalledTimes(2);
});
