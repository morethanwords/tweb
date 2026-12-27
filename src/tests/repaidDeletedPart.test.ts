import type {AppMessagesManager} from '@appManagers/appMessagesManager';
import {makeDocument, makeDocumentSendingManager} from '@/tests/helpers/documentSending';
import flushTimers from '@/tests/helpers/flushTimers';
import {makeForwardingManager} from '@/tests/helpers/messageForwarding';
import {makeUpdates, peerId} from '@/tests/helpers/messageSending';
import {keepPendingMessages} from '@/tests/helpers/pendingMessages';
import noop from '@helpers/noop';

const PRICE = 20;
const RESERVATION = 'reservation';
const fromPeerId = (43 as UserId).toPeerId(false);
const refusal = {type: 'ALLOW_PAYMENT_REQUIRED_60'};

function harness(manager: AppMessagesManager) {
  const {pending} = keepPendingMessages(manager);
  const {pendingByRandomId, repayRequestHandler} = manager as any;
  vi.spyOn(manager, 'cancelPendingMessage').mockImplementation((randomId) => delete pendingByRandomId[randomId!]);
  vi.spyOn(manager as any, 'releaseTemporaryMediaCache').mockImplementation(noop);

  return {
    deleteMessage: (idx: number) => manager.cancelPendingMessage(pending[idx].random_id),
    isPending: (idx: number) => !!pendingByRandomId[pending[idx].random_id!],
    payAgain: async() => {
      expect(repayRequestHandler.tryRegisterRequest).toHaveBeenCalledTimes(1);
      const [{messageCount, repayCallback}] = repayRequestHandler.tryRegisterRequest.mock.calls[0];
      expect(messageCount).toBe(3);
      const sent = repayCallback({confirmedPaymentResult: {starsAmount: PRICE, canUndo: false, reservationId: RESERVATION}});
      await flushTimers();
      return sent;
    }
  };
}

describe('messages refused together and paid for again', () => {
  async function album() {
    let refused = false;
    const {manager, sent} = makeDocumentSendingManager(() => {
      if(refused) return makeUpdates();
      refused = true;
      throw refusal;
    });
    const h = harness(manager);
    await manager.sendGrouped({
      peerId,
      sendFileDetails: ['1', '2', '3'].map((id) => ({file: makeDocument(id)})),
      caption: 'An album'
    }).catch(noop);

    return {...h, again: () => sent('messages.sendMultiMedia')[1]};
  }

  async function forward() {
    const {manager, invokeApiAfter, forwarded} = makeForwardingManager(fromPeerId, [1, 2, 3]);
    const h = harness(manager);
    invokeApiAfter.mockRejectedValueOnce(refusal);
    await manager.forwardMessages({peerId, fromPeerId, mids: [1, 2, 3]}).catch(noop);

    return {...h, again: () => forwarded()[1]};
  }

  test('an album goes without the file deleted since, and costs as much less', async() => {
    const {deleteMessage, isPending, payAgain, again} = await album();
    deleteMessage(1);
    expect(await payAgain()).toBe(2);

    expect(again().multi_media).toHaveLength(2);
    expect(again().multi_media[0].message).toBe('An album');
    expect(again().allow_paid_stars).toBe(PRICE * 2);
    expect([isPending(0), isPending(2)]).toEqual([false, false]);
  });

  test('the caption deleted with its file is not sent', async() => {
    const {deleteMessage, payAgain, again} = await album();
    deleteMessage(0);
    await payAgain();

    expect(again().multi_media).toHaveLength(2);
    expect(again().multi_media[0].message).toBe('');
  });

  test('a forward goes without the message deleted since, and costs as much less', async() => {
    const {deleteMessage, payAgain, again} = await forward();
    deleteMessage(1);
    expect(await payAgain()).toBe(2);

    expect(again().id).toEqual([1, 3]);
    expect(again().random_id).toHaveLength(2);
    expect(again().allow_paid_stars).toBe(PRICE * 2);
  });

  test.each([['an album', album], ['a forward', forward]])('%s with nothing deleted goes whole', async(_name, send) => {
    const {payAgain, again} = await send();
    expect(await payAgain()).toBe(3);

    expect((again().multi_media ?? again().id)).toHaveLength(3);
    expect(again().allow_paid_stars).toBe(PRICE * 3);
  });
});
