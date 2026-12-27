import {describe, expect, test, vi} from 'vitest';
import {createDifferenceManager, newChannelMessageUpdate, newMessageUpdate, push} from '@/tests/helpers/updatesManager';
import deferredPromise from '@helpers/cancellablePromise';
import pause from '@helpers/schedulers/pause';

const USER_ID = 7 as UserId;
const CHANNEL_ID = 50 as ChatId;

/** The account is at pts 1, channel 50 at pts 10 */
function setup() {
  const answers: ReturnType<typeof deferredPromise<any>>[] = [];
  const invokeApi = vi.fn((_method: string, _params: any) => {
    const deferred = deferredPromise<any>();
    answers.push(deferred);
    return deferred;
  });
  const manager = createDifferenceManager(invokeApi, {getDialogOnly: vi.fn(), applyChannelTopMessageHint: vi.fn()});
  manager.addChannelState(CHANNEL_ID, 10);
  const saved: number[] = [];
  manager.saveUpdate = vi.fn((update: any) => {
    if(update.message) saved.push(update.message.id);
  });

  return {manager, invokeApi, answers, saved};
}

const difference = (messages: number[], pts: number) => ({
  _: 'updates.difference',
  new_messages: messages.map((id) => newMessageUpdate(USER_ID, id, 0).message),
  other_updates: [] as any[],
  users: [] as any[],
  chats: [] as any[],
  topics: [] as any[],
  state: {_: 'updates.state', pts, seq: 1, date: 2, qts: 0, unread_count: 0}
});

describe('a message that comes while the account catches up', () => {
  test('is shown once the difference, made before it, is in', async() => {
    const {manager, answers, saved} = setup();
    manager.forceGetDifference();
    push(manager, newMessageUpdate(USER_ID, 102, 3));
    expect(saved).toEqual([]);

    answers[0].resolve(difference([101], 2));
    await pause(0);

    expect(saved).toEqual([101, 102]);
    expect(manager.updatesState.pts).toBe(3);
  });

  test('is not shown twice when the difference brought it', async() => {
    const {manager, answers, saved} = setup();
    manager.forceGetDifference();
    push(manager, newMessageUpdate(USER_ID, 101, 2));

    answers[0].resolve(difference([101], 2));
    await pause(0);

    expect(saved).toEqual([101]);
  });

  test('is kept through a refused difference, for the next one', async() => {
    const {manager, answers, saved} = setup();
    manager.retryDifference = vi.fn();
    manager.forceGetDifference();
    push(manager, newMessageUpdate(USER_ID, 102, 3));
    answers[0].reject({type: 'INTERNAL', code: 500});
    await pause(0);
    expect(saved).toEqual([]);

    manager.forceGetDifference();
    answers[1].resolve(difference([101], 2));
    await pause(0);
    expect(saved).toEqual([101, 102]);
  });

  test('of a channel, waits for the channel\'s difference', async() => {
    const {manager, answers, saved} = setup();
    manager.getChannelDifference(CHANNEL_ID);
    push(manager, newChannelMessageUpdate(CHANNEL_ID, 11, 11));

    answers[0].resolve({_: 'updates.channelDifferenceEmpty', pFlags: {final: true}, pts: 10});
    await pause(0);

    expect(saved).toEqual([11]);
    expect(manager.getChannelState(CHANNEL_ID).pts).toBe(11);
  });

  test('a read of the channel made before what the difference brought leaves no count of its own', async() => {
    const {manager, answers} = setup();
    manager.getChannelDifference(CHANNEL_ID);
    push(manager, {_: 'updateReadChannelInbox', channel_id: CHANNEL_ID, max_id: 10, still_unread_count: 0, pts: 10});

    answers[0].resolve({_: 'updates.channelDifferenceEmpty', pFlags: {final: true}, pts: 11});
    await pause(0);

    const [read] = manager.saveUpdate.mock.lastCall!;
    expect(read).toMatchObject({_: 'updateReadChannelInbox', max_id: 10});
    expect(read.still_unread_count).toBeUndefined();
  });

  describe('a channel read on another device and here meanwhile', () => {
    const readTwice = async(here: number, pts: number) => {
      const {manager, invokeApi, answers} = setup();
      manager.getChannelDifference(CHANNEL_ID);
      push(manager, {_: 'updateReadChannelInbox', channel_id: CHANNEL_ID, max_id: 50, still_unread_count: 20, pts});
      manager.processLocalUpdate({_: 'updateReadChannelInbox', channel_id: CHANNEL_ID, max_id: here, pts: 0});
      answers[0].resolve({_: 'updates.channelDifferenceEmpty', pFlags: {final: true}, pts: 10});
      await pause(0);
      return {invokeApi, saved: manager.saveUpdate.mock.calls.map(([update]: [any]) => [update.max_id, update.still_unread_count])};
    };

    test.each([
      ['further here, is not taken back', 70, [70, undefined]],
      ['up to the same message, has the count of the server', 50, [50, 20]],
      ['less here, is read on', 30, [50, 20]]
    ])('%s', async(_, here, last) => {
      const {saved} = await readTwice(here, 10);
      expect(saved).toEqual([[here, undefined], last]);
    });

    test('further here, is still known by the other read to have a gap', async() => {
      const {invokeApi} = await readTwice(70, 12);
      await vi.waitFor(() => expect(invokeApi).toHaveBeenCalledTimes(2));
    });
  });

  test('a channel said to be too long many times is asked about once more, not once for each', async() => {
    const {manager, invokeApi, answers} = setup();
    manager.getChannelDifference(CHANNEL_ID);
    // the first is known to be caught up with by its pts, the others are not
    push(manager, {_: 'updateChannelTooLong', channel_id: CHANNEL_ID, pts: 10});
    for(let i = 0; i < 5; ++i) push(manager, {_: 'updateChannelTooLong', channel_id: CHANNEL_ID});
    for(let i = 0; i < 5; ++i) {
      answers[i]?.resolve({_: 'updates.channelDifferenceEmpty', pFlags: {final: true}, pts: 10});
      await pause(0);
    }

    expect(invokeApi).toHaveBeenCalledTimes(2);
  });

  test('of a channel loaded anew, comes with the channel', async() => {
    const {manager, answers, saved} = setup();
    manager.getChannelDifference(CHANNEL_ID);
    push(manager, newChannelMessageUpdate(CHANNEL_ID, 11, 11));

    answers[0].resolve({_: 'updates.channelDifferenceTooLong', pFlags: {final: true}});
    await pause(0);

    expect(saved).toEqual([]);
  });
});

test.each([
  ['a call\'s signaling data', {_: 'updatePhoneCallSignalingData', phone_call_id: '1', data: new Uint8Array([1])}],
  ['the answer to a call', {_: 'updatePhoneCall', phone_call: {_: 'phoneCallAccepted', id: '1'}}],
  ['a message just scheduled', {_: 'updateNewScheduledMessage', message: {_: 'message', id: 5}}],
  ['an own vote', {_: 'updateMessagePoll', poll_id: '1', results: {_: 'pollResults', pFlags: {}}}]
])('%s does not wait for the difference', (_name, update: any) => {
  const {manager} = setup();
  manager.forceGetDifference();

  push(manager, update);

  expect(manager.saveUpdate).toHaveBeenCalledExactlyOnceWith(update);
});
