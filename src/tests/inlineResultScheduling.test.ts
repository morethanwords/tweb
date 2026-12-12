import {makeMessagesManager, peerId} from '@/tests/helpers/messageSending';

describe('an inline bot\'s text result', () => {
  test('scheduled and silent, is sent scheduled and silent', async() => {
    const {manager, invokeApiAfter} = makeMessagesManager();
    const scheduleDate = 2e9;

    await manager.sendText({
      peerId,
      text: 'ok',
      viaBotId: 99 as BotId,
      queryId: '1',
      resultId: '2',
      scheduleDate,
      silent: true,
      forceOrdinary: true
    });

    expect(invokeApiAfter).toHaveBeenCalledOnce();
    const [method, params] = invokeApiAfter.mock.calls[0];
    expect(method).toBe('messages.sendInlineBotResult');
    expect(params).toMatchObject({query_id: '1', id: '2', schedule_date: scheduleDate, silent: true});
  });

  test('longer than a message may be, is sent once', async() => {
    const {manager, invokeApiAfter} = makeMessagesManager();

    await manager.sendText({
      peerId,
      text: 'a result longer than the limit',
      viaBotId: 99 as BotId,
      queryId: '1',
      resultId: '2',
      forceOrdinary: true
    });

    expect(invokeApiAfter).toHaveBeenCalledOnce();
    expect(invokeApiAfter.mock.calls[0][1]).toMatchObject({query_id: '1', id: '2'});
  });
});
