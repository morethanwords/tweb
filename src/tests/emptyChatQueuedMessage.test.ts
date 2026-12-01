/*
 * A new message of a chat that has no dialog waits for the chat to be asked for. If the answer says the chat has no
 * message (its sender has deleted it meanwhile), the message is gone with it: it is not replayed to wait again, and
 * the chat is asked for once - unless a newer answer for it is yet to come, which decides then.
 */

import '@helpers/peerIdPolyfill';
import {AppMessagesManager} from '@appManagers/appMessagesManager';
import {createDialogsStorage, makeDialog} from '@/tests/helpers/dialogsStorage';
import {logger, LogTypes} from '@lib/logger';
import pause from '@helpers/schedulers/pause';
import noop from '@helpers/noop';

const USER_ID = 7;
const peerId = USER_ID.toPeerId(false);

const makeUpdate = (id: number) => ({
  _: 'updateNewMessage',
  message: {_: 'message', id, peerId, pFlags: {}},
  pts: 100 + id,
  pts_count: 1
});

/**
 * The worker with no dialog for the chat. `answer` is the server: what `messages.getPeerDialogs` gets, the n-th time;
 * a replayed update that still finds no dialog waits for it again, as `onUpdateNewMessage` has it do.
 */
function setup(answer: (n: number) => Promise<number>) {
  const manager = new AppMessagesManager();
  const storage = createDialogsStorage();

  let requests = 0;
  const invokeApi = vi.fn(async(method: string) => {
    expect(method).toBe('messages.getPeerDialogs');
    const topMessage = await answer(++requests);
    return {
      _: 'messages.peerDialogs',
      dialogs: [makeDialog(USER_ID, {top_message: topMessage})],
      messages: [],
      chats: [],
      users: [],
      state: {_: 'updates.state', pts: 0, qts: 0, date: 0, seq: 0, unread_count: 0}
    };
  });

  const saveUpdate = vi.fn((update: any) => {
    if(!storage.getAnyDialog(peerId)) {
      (manager as any).handleNewUpdateAfterReload(peerId, update);
    }
  });

  Object.assign(manager as any, {
    log: logger('TEST', LogTypes.None),
    rootScope: {dispatchEvent: noop},
    dialogsStorage: storage,
    apiManager: {invokeApi},
    apiUpdatesManager: {updatesState: {}, saveUpdate},
    appPeersManager: {
      getPeerId: (peer: PeerId) => peer,
      getInputDialogPeerById: () => ({_: 'inputDialogPeer', peer: {_: 'inputPeerUser', user_id: USER_ID, access_hash: '0'}}),
      isChannel: () => false
    },
    appNotificationsManager: {getSettingsClock: () => 0},
    appDraftsManager: {getDraftsClock: () => 0}
  });

  Object.assign((storage as any).appMessagesManager, {
    saveApiResult: noop,
    pendingTopMsgs: {},
    newUpdatesAfterReloadToHandle: manager.newUpdatesAfterReloadToHandle,
    getUpdateAfterReloadKey: (...args: Parameters<AppMessagesManager['getUpdateAfterReloadKey']>) => manager.getUpdateAfterReloadKey(...args),
    isReloadingConversation: (peerId: PeerId) => manager.isReloadingConversation(peerId)
  });
  (storage as any).apiUpdatesManager.saveUpdate = saveUpdate;

  const waitForNewMessage = (update: any) => (manager as any).handleNewUpdateAfterReload(peerId, update);
  return {manager, invokeApi, saveUpdate, waitForNewMessage};
}

// * a server that never answers past the tenth request: what would otherwise go on for ever stops there
const upToTen = (topMessage: number) => (n: number) => n <= 10 ? Promise.resolve(topMessage) : new Promise<number>(noop);

test('an empty chat is asked for once, and its message that waited is not replayed', async() => {
  const {manager, invokeApi, saveUpdate, waitForNewMessage} = setup(upToTen(0));

  waitForNewMessage(makeUpdate(40));
  await vi.waitFor(() => expect(invokeApi).toHaveBeenCalled(), {timeout: 10e3});
  // * long enough for a few more rounds, were there any
  await pause(100);

  expect(invokeApi).toHaveBeenCalledTimes(1);
  expect(saveUpdate).not.toHaveBeenCalled();
  expect(manager.newUpdatesAfterReloadToHandle).toEqual({});
});

// * the answer was asked for without it: it came while the request was out (its own request for the chat already
// * out too), or right before the answer (its request only scheduled)
test.each([
  ['well before the answer', () => pause(10)],
  ['right before the answer', async() => {}]
])('a message that came %s waits for the newer answer', async(_, beforeAnswer) => {
  const first = makeUpdate(40), second = makeUpdate(41);
  const answer = upToTen(0);
  const {invokeApi, saveUpdate, waitForNewMessage} = setup(async(n) => {
    if(n === 1) {
      waitForNewMessage(second);
      await beforeAnswer();
    }

    return answer(n);
  });

  waitForNewMessage(first);
  await vi.waitFor(() => expect(invokeApi.mock.calls.length).toBeGreaterThanOrEqual(2), {timeout: 10e3});
  await pause(100);

  expect(saveUpdate.mock.calls.map(([update]) => update)).toEqual([first, second]);
  expect(invokeApi).toHaveBeenCalledTimes(2);
});
