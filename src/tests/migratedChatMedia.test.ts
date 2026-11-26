import '@helpers/peerIdPolyfill';
import MTProtoMessagePort from '@lib/mainWorker/mainMessagePort';
import {AppMessagesManager} from '@appManagers/appMessagesManager';
import {logger, LogTypes} from '@lib/logger';
import {getMiddleware} from '@helpers/middleware';
import lastItem from '@helpers/array/lastItem';
import {makeChannelIds} from '@/tests/helpers/channelIds';
import {Message} from '@layer';

// A supergroup made of a group shows the group's media after its own: the media of a chat (shared media, the media
// viewer, a filter) run on past the supergroup's oldest one into the group's, as its history does past its message 1,
// and are counted through both - as one list, newest first.

const {peerId: channelPeerId, idsManager, mid: channelMid} = makeChannelIds();
const groupPeerId = (50 as ChatId).toPeerId(true);
const PHOTOS = {_: 'inputMessagesFilterPhotos'} as const;

function setup(posts: {channel: number[], group: number[]}, migrated = true) {
  vi.spyOn(MTProtoMessagePort, 'getInstance').mockReturnValue({invokeVoid: vi.fn()} as any);

  const manager = new AppMessagesManager();
  Object.assign(manager as any, {
    log: logger('MESSAGES', LogTypes.None),
    middleware: getMiddleware(),
    messagesStorageByPeerId: {},
    historiesStorage: {},
    searchesStorage: {},
    references: {},
    migratedFromTo: migrated ? {[groupPeerId]: channelPeerId} : {},
    migratedToFrom: migrated ? {[channelPeerId]: groupPeerId} : {},
    appMessagesIdsManager: idsManager,
    appPeersManager: {
      isPeerRestricted: () => false,
      isBroadcast: () => false,
      isChannel: (peerId: PeerId) => peerId === channelPeerId,
      isMonoforum: () => false,
      isBotforum: () => false,
      getPeerMigratedTo: (peerId: PeerId) => migrated && peerId === groupPeerId ? channelPeerId : undefined
    },
    appChatsManager: {isForum: () => false},
    rootScope: {dispatchEvent: vi.fn()}
  });

  // * the server: the messages of one part, newest first, from those older than the offset, moved by `addOffset`
  // * (a negative one takes in as many newer); `offset_id_offset` is how many of them are not older than the offset.
  // * A group's list that fits in the page comes whole, uncounted
  vi.spyOn(manager, 'requestHistory').mockImplementation(async({peerId, offsetId, addOffset = 0, limit}) => {
    const isChannel = peerId === channelPeerId;
    const all = isChannel ? posts.channel.map(channelMid) : posts.group;
    let position = offsetId ? all.findIndex((mid) => mid < offsetId) : 0;
    if(position === -1) position = all.length;
    const start = Math.max(0, position + addOffset);
    const messages = all.slice(start, start + limit).map((mid) => {
      const message = {_: 'message', id: mid, mid, peerId, date: mid, message: '', pFlags: {}, media: {_: 'messageMediaPhoto', pFlags: {}}} as any as Message.message;
      manager.setMessageToStorage(manager.getHistoryMessagesStorage(peerId), message);
      return message;
    });

    if(!isChannel && messages.length === all.length) {
      return {_: 'messages.messages', messages, chats: [], users: [], topics: []} as any;
    }

    return {
      _: isChannel ? 'messages.channelMessages' : 'messages.messagesSlice',
      messages,
      count: all.length,
      offset_id_offset: offsetId ? position : undefined,
      chats: [],
      users: [],
      topics: [],
      pts: 1,
      pFlags: {}
    } as any;
  });

  const photosStorage = () => manager.getSearchStorage({peerId: channelPeerId, inputFilter: PHOTOS});
  return {manager, photosStorage};
}

describe('the media of a supergroup made of a group', () => {
  test('run on into the group\'s, and are counted through both', async() => {
    const {manager} = setup({channel: [30, 20, 10], group: [9, 7, 5]});

    const result = await manager.getHistory({peerId: channelPeerId, inputFilter: PHOTOS, limit: 20});

    expect(result.history).toEqual([channelMid(30), channelMid(20), channelMid(10), 9, 7, 5]);
    expect(result.count).toBe(6);
  });

  test('page on into the group\'s', async() => {
    const {manager} = setup({channel: [30, 20], group: [9, 7, 5, 3]});

    const first = await manager.getHistory({peerId: channelPeerId, inputFilter: PHOTOS, limit: 3});
    const next = await manager.getHistory({peerId: channelPeerId, inputFilter: PHOTOS, offsetId: lastItem(first.history), limit: 3});

    expect([...first.history, ...next.history]).toEqual([channelMid(30), channelMid(20), 9, 7, 5, 3]);
  });

  test('run on into the group\'s after a page of the supergroup that ended right at its start', async() => {
    const {manager} = setup({channel: [30, 20], group: [9, 7]});

    const first = await manager.getHistory({peerId: channelPeerId, inputFilter: PHOTOS, limit: 2});
    const next = await manager.getHistory({peerId: channelPeerId, inputFilter: PHOTOS, offsetId: first.history[1], limit: 2});

    expect([...first.history, ...next.history]).toEqual([channelMid(30), channelMid(20), 9, 7]);
  });

  test('run on into the group\'s from the supergroup\'s oldest when its newest were loaded apart', async() => {
    const {manager, photosStorage} = setup({channel: [50, 20, 10], group: [9, 7, 5]});

    await manager.getHistory({peerId: channelPeerId, inputFilter: PHOTOS, limit: 1});
    // * the media viewer opened on an older photo: the place around it, apart from the newest
    await manager.getHistory({peerId: channelPeerId, inputFilter: PHOTOS, offsetId: channelMid(20), limit: 1, backLimit: 1});
    const older = await manager.getHistory({peerId: channelPeerId, inputFilter: PHOTOS, offsetId: channelMid(10), limit: 3});

    expect(older.history).toEqual([9, 7, 5]);
    expect(photosStorage().history.slices.map((slice) => [...slice])).toEqual([[channelMid(50)], [channelMid(20), channelMid(10), 9, 7, 5]]);
  });

  test('start with the group\'s when the supergroup has none', async() => {
    const {manager} = setup({channel: [], group: [9, 7, 5]});

    const result = await manager.getHistory({peerId: channelPeerId, inputFilter: PHOTOS, limit: 20});

    expect(result.history).toEqual([9, 7, 5]);
    expect(result.isEnd).toEqual({top: true, bottom: true, both: true});
    expect(result.count).toBe(3);
  });

  test('asked for again, joined, hold no message twice', async() => {
    const {manager, photosStorage} = setup({channel: [30, 20], group: [9, 7, 5, 3]});

    await manager.getHistory({peerId: channelPeerId, inputFilter: PHOTOS, limit: 3});
    photosStorage().count = undefined; // * asked again, as a reopened tab does
    await manager.getHistory({peerId: channelPeerId, inputFilter: PHOTOS, limit: 20});

    expect(photosStorage().history.slices.map((slice) => [...slice])).toEqual([[channelMid(30), channelMid(20), 9, 7, 5, 3]]);
  });

  test('go on newer from the group\'s into the supergroup\'s, and only into its own', async() => {
    const {manager, photosStorage} = setup({channel: [30, 20, 10], group: [9, 7, 5]});

    await manager.getHistory({peerId: channelPeerId, inputFilter: PHOTOS, limit: 4});
    // * the media viewer, on a photo of the group, loads the newer ones
    const newer = await manager.getHistory({peerId: channelPeerId, inputFilter: PHOTOS, offsetId: 7, limit: 1, backLimit: 3});

    expect(newer.history).toEqual([channelMid(10), 9, 7, 5]);
    expect(photosStorage().history.slices.map((slice) => [...slice])).toEqual([[channelMid(30), channelMid(20), channelMid(10), 9, 7, 5]]);
  });

  test('go on newer from the group\'s into the supergroup\'s, opened on the group\'s', async() => {
    const {manager} = setup({channel: [30, 20, 10], group: [9, 7, 5]});

    const newer = await manager.getHistory({peerId: channelPeerId, inputFilter: PHOTOS, offsetId: 7, limit: 1, backLimit: 3});

    expect(newer.history).toEqual([channelMid(10), 9, 7, 5]);
    expect(newer.count).toBe(6);
  });

  test('asked for in the group\'s part only, do not stand for the supergroup\'s', async() => {
    const {manager} = setup({channel: [30, 20, 10], group: [9, 7, 5]});

    await manager.getHistory({peerId: channelPeerId, inputFilter: PHOTOS, offsetId: 7, limit: 1});
    const result = await manager.getHistory({peerId: channelPeerId, inputFilter: PHOTOS, offsetId: channelMid(20), limit: 1});

    expect(result.history).toEqual([channelMid(10)]);
  });

  test('asked for newer than a joined page holds, are loaded', async() => {
    const {manager} = setup({channel: [50, 40, 30, 20, 10], group: [9, 7, 5]});

    await manager.getHistory({peerId: channelPeerId, inputFilter: PHOTOS, offsetId: channelMid(30), limit: 3});
    const result = await manager.getHistory({peerId: channelPeerId, inputFilter: PHOTOS, offsetId: channelMid(50), limit: 3});

    expect(result.history).toEqual([channelMid(40), channelMid(30), channelMid(20)]);
  });

  test('opened near the newest, run on into the group\'s only past the supergroup\'s oldest', async() => {
    const {manager} = setup({channel: [90, 80, 70, 60, 50, 40], group: [9, 7]});

    // * the media viewer on the newest photo: nothing is newer, so the server gives more of the older ones instead -
    // * none of them the supergroup's oldest
    await manager.getHistory({peerId: channelPeerId, inputFilter: PHOTOS, offsetId: channelMid(90), limit: 1, backLimit: 2});
    const older = await manager.getHistory({peerId: channelPeerId, inputFilter: PHOTOS, offsetId: channelMid(70), limit: 3});

    expect(older.history).toEqual([channelMid(60), channelMid(50), channelMid(40)]);
  });

  test('give the places of the media viewer through both', async() => {
    const place = async(mid: number, group = [9, 7, 5]) => {
      const {manager} = setup({channel: [30, 20, 10], group});
      const {count, offsetIdOffset, history} = await manager.getHistory({
        peerId: channelPeerId,
        inputFilter: PHOTOS,
        offsetId: mid,
        limit: 1,
        backLimit: 1,
        needRealOffsetIdOffset: true
      });

      expect(history[0]).toBe(mid);
      return `${offsetIdOffset} of ${count}`;
    };

    expect(await place(channelMid(20))).toBe('2 of 6');
    expect(await place(9)).toBe('4 of 6');
    expect(await place(5)).toBe('6 of 6');
    // * a small group's list comes whole, with no place from the server
    expect(await place(9, [9])).toBe('4 of 4');
    expect(await place(7, [9, 7])).toBe('5 of 5');
  });
});

// * The same storage of any chat: a page newer than a slice it holds, which does not reach the newest, is not that
// * slice - what lies between them is not known until it is asked for.
describe('a chat\'s list asked for newer than a slice it holds', () => {
  test('is loaded', async() => {
    const {manager} = setup({channel: [50, 40, 30, 20, 10, 9], group: []}, false);

    await manager.getHistory({peerId: channelPeerId, inputFilter: PHOTOS, offsetId: channelMid(30), limit: 3});
    const result = await manager.getHistory({peerId: channelPeerId, inputFilter: PHOTOS, offsetId: channelMid(50), limit: 3});

    expect(result.history).toEqual([channelMid(40), channelMid(30), channelMid(20)]);
  });

  test('is taken from the slice when it reaches the newest', async() => {
    const {manager} = setup({channel: [50, 40, 30, 20, 10, 9], group: []}, false);

    await manager.getHistory({peerId: channelPeerId, inputFilter: PHOTOS, limit: 6});
    const requests = vi.mocked(manager.requestHistory).mock.calls.length;
    const result = await manager.getHistory({peerId: channelPeerId, inputFilter: PHOTOS, offsetId: channelMid(60), limit: 3});

    expect(result.history).toEqual([channelMid(50), channelMid(40), channelMid(30)]);
    expect(vi.mocked(manager.requestHistory).mock.calls.length).toBe(requests);
  });
});
