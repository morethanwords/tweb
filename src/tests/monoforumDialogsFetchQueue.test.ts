import '@helpers/peerIdPolyfill';
import pause from '@helpers/schedulers/pause';
import makeError from '@helpers/makeError';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import {inputPeerUser} from '@/tests/helpers/dialogFilter';
import {makeMonoforumDialog, makeMonoforumDialogsStorage, makeSavedDialogsResult} from '@/tests/helpers/monoforumDialogs';

// The threads of a channel's direct messages are asked for by id in batches (a new thread, a deleted top
// message, a reaction). A batch the server refuses loses only its own refresh: the batches after it still go out.

const parentPeerId = (1000 as ChatId).toPeerId(true);
const firstUserPeerId = (1 as UserId).toPeerId(false);
const secondUserPeerId = (2 as UserId).toPeerId(false);

function setup() {
  const byIdRequests: PeerId[][] = [];
  let refuseNext = true;

  const invokeApiSingleProcess = vi.fn(({method, params, processResult}: any) => {
    if(method === 'messages.getSavedDialogs') {
      return Promise.resolve(processResult(makeSavedDialogsResult([])));
    }

    const ids: PeerId[] = params.ids.map(getPeerId);
    byIdRequests.push(ids);
    if(refuseNext) {
      refuseNext = false;
      return Promise.reject(makeError('CHANNEL_PRIVATE'));
    }

    return Promise.resolve(processResult(makeSavedDialogsResult(ids.map((peerId) => makeMonoforumDialog(peerId, 10)))));
  });

  const storage = makeMonoforumDialogsStorage({
    apiManager: {invokeApiSingleProcess},
    appPeersManager: {
      getInputPeerById: (peerId: PeerId) => peerId?.isUser() ?
        inputPeerUser(+peerId.toUserId()) :
        {_: 'inputPeerChannel', channel_id: peerId?.toChatId(), access_hash: '0'}
    }
  });

  return {storage, byIdRequests};
}

describe('monoforum dialogs: the by-id refresh queue', () => {
  test('a refused batch does not stop the batches after it', async() => {
    const {storage, byIdRequests} = setup();

    storage.updateDialogsByPeerId({parentPeerId, ids: [firstUserPeerId]});
    await pause(0);
    await pause(0);
    expect(byIdRequests).toEqual([[firstUserPeerId]]);

    storage.updateDialogsByPeerId({parentPeerId, ids: [secondUserPeerId]});
    await pause(0);
    await pause(0);

    expect(byIdRequests).toEqual([[firstUserPeerId], [secondUserPeerId]]);
    expect(storage.getDialogByParent(parentPeerId, secondUserPeerId)?.peerId).toBe(secondUserPeerId);
  });
});
