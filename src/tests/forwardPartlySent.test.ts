import type {AppMessagesManager} from '@appManagers/appMessagesManager';
import dispatchedEvents from '@/tests/helpers/dispatchedEvents';
import {makeDocument, makeDocumentSendingManager} from '@/tests/helpers/documentSending';
import {makeForwardingManager} from '@/tests/helpers/messageForwarding';
import {answerSending, peerId} from '@/tests/helpers/messageSending';
import {keepPendingMessages} from '@/tests/helpers/pendingMessages';

const fromPeerId = (43 as UserId).toPeerId(false);

function keepSending(manager: AppMessagesManager) {
  vi.mocked((manager as any).onMessagesSendError).mockRestore();
  const {pending} = keepPendingMessages(manager);
  return () => {
    const storage = manager.getHistoryMessagesStorage(peerId);
    return {
      errors: pending.map(({mid}) => (storage.get(mid!) as typeof pending[0]).error?.type),
      failedIds: dispatchedEvents((manager as any).rootScope.dispatchEvent, 'message_error').map(({tempId}) => tempId),
      ids: pending.map(({mid}) => mid)
    };
  };
}

describe('messages forwarded together', () => {
  async function forward(sentRandomIds: string[]) {
    const {manager, invokeApiAfter, forwarded} = makeForwardingManager(fromPeerId, [1, 2]);
    const getState = keepSending(manager);
    invokeApiAfter.mockResolvedValue(answerSending(sentRandomIds));
    await manager.forwardMessages({peerId, fromPeerId, mids: [1, 2]});
    expect(forwarded().map(({random_id}) => random_id)).toEqual([['r1', 'r2']]);
    return getState();
  }

  test('show the failure of the one the server did not send', async() => {
    const {errors, failedIds, ids} = await forward(['r1']);
    expect(errors).toEqual([undefined, 'MESSAGE_ID_INVALID']);
    expect(failedIds).toEqual([ids[1]]);
  });

  test('show none when all were sent', async() => {
    const {errors, failedIds} = await forward(['r1', 'r2']);
    expect(errors).toEqual([undefined, undefined]);
    expect(failedIds).toEqual([]);
  });
});

test('an album shows the failure of the file the server did not send', async() => {
  const {manager, sent} = makeDocumentSendingManager(() => answerSending(['r1']));
  const getState = keepSending(manager);
  await manager.sendGrouped({peerId, sendFileDetails: [{file: makeDocument('1')}, {file: makeDocument('2')}]});
  expect(sent('messages.sendMultiMedia')).toHaveLength(1);

  const {errors, failedIds, ids} = getState();
  expect(errors).toEqual([undefined, 'MESSAGE_ID_INVALID']);
  expect(failedIds).toEqual([ids[1]]);
});
