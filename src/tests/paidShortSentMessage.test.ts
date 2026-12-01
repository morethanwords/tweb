import {makeMessagesManager, peerId} from '@/tests/helpers/messageSending';
import pause from '@helpers/schedulers/pause';

// A paid message the server confirms with updateShortSentMessage (no updates container) still costs its stars:
// the balance goes down by the price and the held stars are let go, as for a message confirmed by `updates`.

describe('a paid text confirmed by a short sent message', () => {
  test('takes its stars off the balance', async() => {
    const {manager, invokeApiAfter} = makeMessagesManager();
    invokeApiAfter.mockResolvedValue({
      _: 'updateShortSentMessage',
      pFlags: {},
      id: 5,
      pts: 10,
      pts_count: 1,
      date: 1
    });
    const {processPaidMessageUpdate, processLocalUpdate} = (manager as any).apiUpdatesManager;

    await manager.sendText({
      peerId,
      text: 'aa',
      forceOrdinary: true,
      confirmedPaymentResult: {starsAmount: 7, reservationId: 'r1'} as any
    });
    await pause(0);

    expect(processLocalUpdate).toHaveBeenCalled();
    expect(processPaidMessageUpdate).toHaveBeenCalledWith({paidStars: 7, reservationId: 'r1'});
  });
});
