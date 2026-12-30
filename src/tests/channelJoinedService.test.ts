import '@helpers/peerIdPolyfill';
import MTProtoMessagePort from '@lib/mainWorker/mainMessagePort';
import {AppMessagesManager} from '@appManagers/appMessagesManager';
import {makeChannelIds} from '@/tests/helpers/channelIds';
import {makeTimeManager} from '@/tests/helpers/deviceClock';
import {logger, LogTypes} from '@lib/logger';
import {Message} from '@layer';

const {channelId, peerId, idsManager, mid} = makeChannelIds();
const JOINED_AT = 35;

function setup(serverTimeOffset = 0, creator?: true) {
  const mirror = vi.fn();
  vi.spyOn(MTProtoMessagePort, 'getInstance').mockReturnValue({invokeVoid: mirror} as any);

  const manager = new AppMessagesManager();
  Object.assign(manager as any, {
    log: logger('MESSAGES', LogTypes.None),
    messagesStorageByPeerId: {},
    historiesStorage: {},
    tempMids: {},
    appMessagesIdsManager: idsManager,
    appPeersManager: {
      isBroadcast: () => true,
      isChannel: () => true,
      getPeerMigratedTo: (): PeerId | undefined => undefined,
      getOutputPeer: (peerId: PeerId) => ({_: 'peerChannel', channel_id: peerId.toChatId()})
    },
    appChatsManager: {
      getChat: () => ({_: 'channel', id: channelId, date: JOINED_AT, pFlags: {broadcast: true, creator}}),
      isInChat: () => true
    },
    rootScope: {dispatchEvent: vi.fn()},
    timeManager: makeTimeManager(serverTimeOffset)
  });
  vi.spyOn(manager, 'getMigration').mockReturnValue(undefined);
  vi.spyOn(manager, 'getDialogOnly').mockReturnValue(undefined);
  vi.spyOn(manager as any, 'handleNewMessage').mockImplementation(() => {});
  vi.spyOn(manager, 'saveMessages').mockImplementation(((messages: Message[]) => {
    messages.forEach((message) => {
      (message as any).mid = message.id;
      (message as any).peerId = peerId;
      manager.setMessageToStorage(manager.getHistoryMessagesStorage(peerId), message as Message.message);
    });
  }) as any);

  const page = (ids: number[]) => {
    const messages = ids.map((id) => {
      const message = {_: 'message', id: mid(id), mid: mid(id), peerId, date: id * 10 - serverTimeOffset, message: '', pFlags: {}} as any as Message.message;
      manager.setMessageToStorage(manager.getHistoryMessagesStorage(peerId), message);
      return message;
    });
    return {_: 'messages.channelMessages', messages, count: 100, chats: [], users: [], topics: [], pts: 1, pFlags: {}} as any;
  };

  const historyStorage = manager.getHistoryStorage(peerId);
  mirror.mockClear();
  const merge = (ids: number[], offsetId = 0) => manager.mergeHistoryResult({
    slicedArray: historyStorage.history,
    historyResult: page(ids),
    offsetId,
    limit: ids.length,
    addOffset: 0,
    peerId,
    historyStorage
  });

  return {manager, mirror, historyStorage, merge};
}

describe('"You joined this channel"', () => {
  test('is not said to the one who created it', () => {
    const {historyStorage, merge} = setup(0, true);

    merge([5, 4, 3, 2]);

    expect(historyStorage.channelJoinedMid).toBeUndefined();
    expect([...historyStorage.history.first]).toEqual([mid(5), mid(4), mid(3), mid(2)]);
  });

  test('stands where the account joined, in a page of the history loaded from the server', () => {
    const {manager, mirror, historyStorage, merge} = setup();

    merge([5, 4, 3, 2]);

    const joinedMid = historyStorage.channelJoinedMid;
    expect(joinedMid).toBeDefined();
    expect(manager.getMessageByPeer(peerId, joinedMid!)).toMatchObject({action: {_: 'messageActionChannelJoined'}});
    expect([...historyStorage.history.first]).toEqual([mid(5), mid(4), joinedMid, mid(3), mid(2)]);

    const historyCalls = mirror.mock.calls
    .filter(([type, payload]) => type === 'mirror' && payload.name === 'historyStorage')
    .map(([, payload]) => payload.key as string);
    const pageCall = historyCalls.findIndex((key) => key.endsWith('insertSlice'));
    const joinedCall = historyCalls.findIndex((key) => key.endsWith('splice'));
    expect(pageCall).not.toBe(-1);
    expect(joinedCall).toBeGreaterThan(pageCall);
  });

  test.each([10, -10])('stands where the account joined with the server\'s clock %i s ahead of the device\'s', (serverTimeOffset) => {
    const {manager, historyStorage, merge} = setup(serverTimeOffset);

    merge([5, 4, 3, 2]);

    const joinedMid = historyStorage.channelJoinedMid;
    expect([...historyStorage.history.first]).toEqual([mid(5), mid(4), joinedMid, mid(3), mid(2)]);
    expect(manager.getMessageByPeer(peerId, joinedMid!)!.date, 'saveMessages gets the server\'s date').toBe(JOINED_AT);
  });

  test('is put into the history once', () => {
    const {historyStorage, merge} = setup();

    merge([5, 4, 3, 2]);
    const joinedMid = historyStorage.channelJoinedMid;
    merge([1], mid(2));

    expect([...historyStorage.history.first]).toEqual([mid(5), mid(4), joinedMid, mid(3), mid(2), mid(1)]);
  });

  test('stands after the newest post when the account joined after it, and the tab is told of it', () => {
    const {mirror, historyStorage, merge} = setup();

    merge([3, 2, 1]);

    const joinedMid = historyStorage.channelJoinedMid;
    expect([...historyStorage.history.first]).toEqual([joinedMid, mid(3), mid(2), mid(1)]);
    const spliced = mirror.mock.calls.find(([type, payload]) => type === 'mirror' && `${payload.key}`.endsWith('splice'));
    expect(spliced?.[1].value).toEqual([0, 0, joinedMid]);
  });

  test('a page that overlaps it later loses no post', () => {
    const {historyStorage, merge} = setup();

    merge([5, 4, 3]);
    const joinedMid = historyStorage.channelJoinedMid;
    merge([4, 3, 2, 1], mid(5));

    expect([...historyStorage.history.first]).toEqual([mid(5), mid(4), joinedMid, mid(3), mid(2), mid(1)]);
  });

  test('stands between its posts though a post was sent here before the page came', () => {
    const {manager, historyStorage, merge} = setup();
    manager.generateTempMessageId(peerId, mid(100));

    merge([5, 4, 3, 2]);

    const joinedMid = historyStorage.channelJoinedMid;
    expect([...historyStorage.history.first]).toEqual([mid(5), mid(4), joinedMid, mid(3), mid(2)]);
  });

  test('takes no id a post still being sent holds at its place', () => {
    const {manager, historyStorage, merge} = setup();
    const pendingMid = manager.generateTempMessageId(peerId, mid(3), true);
    const pending = {_: 'message', id: pendingMid, mid: pendingMid, peerId, date: 50, message: 'sending', pFlags: {out: true}} as any;
    manager.setMessageToStorage(manager.getHistoryMessagesStorage(peerId), pending);

    merge([5, 4, 3, 2]);

    const joinedMid = historyStorage.channelJoinedMid;
    expect(joinedMid).not.toBe(pendingMid);
    expect(manager.getMessageByPeer(peerId, pendingMid)).toBe(pending);
    expect([...historyStorage.history.first]).toEqual([mid(5), mid(4), joinedMid, mid(3), mid(2)]);
  });

  test('waits for a post to stand by when the channel has none yet', () => {
    const {manager, historyStorage} = setup();

    manager.mergeHistoryResult({
      slicedArray: historyStorage.history,
      historyResult: {_: 'messages.channelMessages', messages: [], count: 0, chats: [], users: [], topics: [], pts: 1, pFlags: {}} as any,
      offsetId: 0,
      limit: 20,
      addOffset: 0,
      peerId,
      historyStorage
    });

    expect(historyStorage.channelJoinedMid).toBeUndefined();
    expect(historyStorage.awaitsChannelJoined).toBe(true);
  });
});
