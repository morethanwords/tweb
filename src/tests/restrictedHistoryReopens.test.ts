import '@helpers/peerIdPolyfill';
import MTProtoMessagePort from '@lib/mainWorker/mainMessagePort';
import {makeChannelIds} from '@/tests/helpers/channelIds';
import {SliceEnd} from '@helpers/slicedArray';
import makeChannelHistoryManager from '@/tests/helpers/channelHistoryManager';
import {Message} from '@layer';

const {peerId, idsManager, mid} = makeChannelIds();

function setup() {
  vi.spyOn(MTProtoMessagePort, 'getInstance').mockReturnValue({invokeVoid: vi.fn()} as any);

  let restricted = true;
  const manager = makeChannelHistoryManager(idsManager, {isPeerRestricted: () => restricted});
  vi.spyOn(manager, 'getMigration').mockReturnValue(undefined);
  vi.spyOn(manager as any, 'mergeReplyKeyboard').mockReturnValue(false);

  vi.spyOn(manager, 'requestHistory').mockImplementation(async({limit}) => {
    const messages = Array.from({length: limit}, (_, idx) => {
      const message = {_: 'message', id: mid(100 - idx), mid: mid(100 - idx), peerId, date: 100 - idx, message: '', pFlags: {}} as any as Message.message;
      manager.setMessageToStorage(manager.getHistoryMessagesStorage(peerId), message);
      return message;
    });
    return {_: 'messages.channelMessages', messages, count: 100, chats: [], users: [], topics: [], pts: 1, pFlags: {}} as any;
  });

  return {manager, lift: () => restricted = false};
}

describe('a chat that could not be shown', () => {
  test('shows nothing while it cannot', async() => {
    const {manager} = setup();
    const result = await manager.getHistory({peerId, limit: 20});
    expect(result).toMatchObject({count: 0, history: [], isEnd: {top: true, bottom: true}});
    expect(manager.requestHistory).not.toHaveBeenCalled();
  });

  test('loads its history page by page once it can', async() => {
    const {manager, lift} = setup();
    await manager.getHistory({peerId, limit: 20});
    lift();

    const result = await manager.getHistory({peerId, limit: 20});
    expect(result.history).toHaveLength(20);
    expect(result.isEnd.top).toBe(false);
    expect(manager.getHistoryStorage(peerId).history.first.isEnd(SliceEnd.Top)).toBe(false);
  });
});
