import {makeMessagesManager, peerId} from '@/tests/helpers/messageSending';
import {keepPendingMessages} from '@/tests/helpers/pendingMessages';
import type {Message, MessageMedia} from '@layer';

describe('a forward of paid media that is still locked', () => {
  const preview = {_: 'messageExtendedMediaPreview', w: 100, h: 100} as const;
  const cases: [string, MessageMedia][] = [
    ['paid media', {_: 'messageMediaPaidMedia', stars_amount: '800', extended_media: [preview]}],
    ['an invoice', {_: 'messageMediaInvoice', pFlags: {}, title: '', description: '', currency: 'XTR', total_amount: '1', start_param: '', extended_media: preview}]
  ];

  test.each(cases)('%s: the sent message takes the place of the temporary one', (_, media) => {
    const {manager} = makeMessagesManager();
    (manager as any).appPeersManager.isBroadcast = () => false;
    const {makePending, putPending} = keepPendingMessages(manager);
    const storage = manager.getHistoryMessagesStorage(peerId);
    const temp = putPending({...makePending(), media}, storage);
    const sent = {_: 'message', id: 2, mid: 2, peerId, pFlags: {out: true}, date: 1, message: '', media} as Message.message;

    expect(manager.finalizePendingMessage(temp.random_id!, sent)).toBe(temp);

    expect([...storage.values()]).toEqual([sent]);
    expect((manager as any).rootScope.dispatchEvent).toHaveBeenCalledWith('message_sent', expect.objectContaining({tempId: temp.mid, tempMessage: temp, mid: 2, message: sent}));
  });
});
