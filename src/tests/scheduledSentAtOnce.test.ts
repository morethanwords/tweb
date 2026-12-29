import type {Message} from '@layer';
import {SEND_WHEN_ONLINE_TIMESTAMP} from '@appManagers/constants';
import noop from '@helpers/noop';
import pause from '@helpers/schedulers/pause';
import {makeMessagesManager, peerId} from '@/tests/helpers/messageSending';
import {keepPendingMessages} from '@/tests/helpers/pendingMessages';

const SENT_MID = 200;

function confirmScheduled(pFlags: Message.message['pFlags']) {
  const {manager} = makeMessagesManager();
  const {makePending, putPending} = keepPendingMessages(manager);
  vi.spyOn(manager, 'getHistoryStorage').mockReturnValue({history: {delete: vi.fn()}} as any);
  vi.spyOn(manager as any, 'handleReleasingMessage').mockImplementation(noop);

  const storage = manager.getScheduledMessagesStorage(peerId);
  const pending = putPending(makePending(), storage);
  manager.finalizePendingMessage(pending.random_id!, {
    _: 'message',
    id: SENT_MID,
    mid: SENT_MID,
    peerId,
    pFlags,
    date: 1,
    message: ''
  } as Message.message);

  const events: [string, any][] = (manager as any).rootScope.dispatchEvent.mock.calls;
  return {
    tempId: pending.mid!,
    scheduledIds: [...storage.keys()],
    // * the bubble of the scheduled list must go before it is told its message was sent, or it takes the sent one's id
    events: events
    .filter(([name]) => name === 'scheduled_delete' || name === 'message_sent')
    .map(([name, details]) => [name, details.mids ?? details.mid])
  };
}

describe('a scheduled message the server confirms', () => {
  test('sent at once, is no longer among the scheduled', () => {
    const {tempId, scheduledIds, events} = confirmScheduled({out: true});
    expect(scheduledIds).toEqual([]);
    expect(events).toEqual([['scheduled_delete', [tempId]], ['message_sent', SENT_MID]]);
  });

  test('kept for its time, stays there', () => {
    const {scheduledIds, events} = confirmScheduled({out: true, is_scheduled: true});
    expect(scheduledIds).toEqual([SENT_MID]);
    expect(events).toEqual([['message_sent', SENT_MID]]);
  });
});

// * only a message that is sent is answered with its id and date alone (tdesktop: ScheduledMessages::sendNowSimpleMessage)
test('a text for when the person is online, sent at once, comes to the chat', async() => {
  const {manager, invokeApiAfter} = makeMessagesManager();
  vi.mocked(manager.beforeMessageSending).mockImplementation((message) => {
    Object.assign(message, {storageKey: `${peerId}_scheduled`, schedule_repeat_period: 86400});
    message.pFlags.is_scheduled = true;
    void message.send!();
    return undefined;
  });
  invokeApiAfter.mockResolvedValue({_: 'updateShortSentMessage', pFlags: {out: true}, id: SENT_MID, pts: 10, pts_count: 1, date: 1000});

  await manager.sendText({peerId, text: 'aa', forceOrdinary: true, scheduleDate: SEND_WHEN_ONLINE_TIMESTAMP});
  await pause(0);

  const updates: any[] = (manager as any).apiUpdatesManager.processLocalUpdate.mock.calls.map(([update]: any[]) => update);
  const [{_: name, message}, ...rest] = updates.filter(({message}) => message);
  expect(rest).toEqual([]);
  expect(name).toBe('updateNewMessage');
  expect(message.id).toBe(SENT_MID);
  expect(message.pFlags.is_scheduled).toBeUndefined();
  expect(message.schedule_repeat_period).toBeUndefined();
  expect(message.storageKey).toBeUndefined();
});
