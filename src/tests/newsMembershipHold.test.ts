import {AppChatsManager} from '@appManagers/appChatsManager';
import MTProtoMessagePort from '@lib/mainWorker/mainMessagePort';
import tsNow from '@helpers/tsNow';
import {isChannelInNews} from '@components/news/membership';
import type {Chat} from '@layer';
import '@helpers/peerIdPolyfill';

const CHAT_ID = 9 as ChatId;

function setup(moved = true) {
  vi.spyOn(MTProtoMessagePort, 'getInstance').mockReturnValue({invokeVoid: vi.fn()} as any);
  const chat = {_: 'channel', id: CHAT_ID, title: 'News', access_hash: '1', pFlags: {broadcast: true, left: true, in_news: true}} as any as Chat.channel;
  const manager = new AppChatsManager();
  Object.assign(manager as any, {
    chats: {[CHAT_ID]: chat},
    storage: {set: vi.fn()},
    peersStorage: {isPeerNeeded: () => false},
    appUsersManager: {setUsernameToCache: () => false},
    appStoriesManager: {saveApiPeerStories: (): undefined => undefined},
    timeManager: {getServerTimeOffset: () => 0, getServerTime: () => tsNow(true)},
    rootScope: {dispatchEvent: vi.fn()},
    confirmNewsLeft: vi.fn()
  });
  if(moved) (manager as any).rememberMove(CHAT_ID);
  const stale = () => ({...chat, pFlags: {broadcast: true, left: true}}) as Chat.channel;
  return {manager, chat, stale};
}

describe('a channel moved into News', () => {
  test('stays there over the chats of an updates container dated before the move', () => {
    const {manager, chat, stale} = setup();
    manager.saveApiChatsOfUpdates([stale()], false, tsNow(true) - 60);
    expect(chat.pFlags).toEqual({broadcast: true, left: true, in_news: true});
  });

  test('takes what updates dated since the move say, and holds that over an answer that left before both', () => {
    const {manager, chat, stale} = setup();
    manager.saveApiChatsOfUpdates([stale()], false, tsNow(true) + 1);
    expect(chat.pFlags).toEqual({broadcast: true, left: true});
    manager.saveApiChats([{...chat, pFlags: {broadcast: true, left: true, in_news: true}} as Chat.channel]);
    expect(chat.pFlags).toEqual({broadcast: true, left: true});
  });

  test('stays there over a difference\'s chats (no date: read before the move, maybe), then asks the server', async() => {
    vi.useFakeTimers();
    try {
      const {manager, chat, stale} = setup();
      const getChannels = vi.spyOn(manager, 'getChannels').mockResolvedValue([]);
      Object.assign(manager as any, {apiUpdatesManager: {processLocalUpdate: vi.fn()}});
      manager.saveApiChatsOfUpdates([stale()]);
      expect(chat.pFlags).toEqual({broadcast: true, left: true, in_news: true});
      await vi.advanceTimersByTimeAsync(15e3);
      expect(getChannels).toHaveBeenCalledWith([CHAT_ID]);
    } finally {
      vi.useRealTimers();
    }
  });

  test('stays there over an update of the move\'s own second that says otherwise, then asks the server', async() => {
    vi.useFakeTimers({now: 1_700_000_000_500});
    try {
      const {manager, chat, stale} = setup();
      const getChannels = vi.spyOn(manager, 'getChannels').mockResolvedValue([]);
      const processLocalUpdate = vi.fn();
      Object.assign(manager as any, {apiUpdatesManager: {processLocalUpdate}});
      manager.saveApiChatsOfUpdates([stale()], false, 1_700_000_000);
      expect(chat.pFlags).toEqual({broadcast: true, left: true, in_news: true});
      expect(getChannels).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(15e3);
      expect(getChannels).toHaveBeenCalledWith([CHAT_ID]);
      expect(processLocalUpdate).toHaveBeenCalledWith({_: 'updateChannel', channel_id: CHAT_ID});
    } finally {
      vi.useRealTimers();
    }
  });

  test('with no move made here, holds nothing: an update and an answer after it are taken as they are', () => {
    const {manager, chat, stale} = setup(false);
    manager.saveApiChatsOfUpdates([stale()], false, tsNow(true) + 1);
    manager.saveApiChats([{...chat, pFlags: {broadcast: true, left: true, in_news: true}} as Chat.channel]);
    expect(chat.pFlags).toEqual({broadcast: true, left: true, in_news: true});
    expect((manager as any).movedMembership.size).toBe(0);
  });

  test('stays there over an answer that left before the move, after an update that says it is there', () => {
    const {manager, chat, stale} = setup();
    manager.saveApiChatsOfUpdates([{...chat, pFlags: {broadcast: true, left: true, in_news: true}} as Chat.channel], false, tsNow(true) + 1);
    manager.saveApiChats([stale()]);
    expect(chat.pFlags).toEqual({broadcast: true, left: true, in_news: true});
  });

  test('stays there over an answer that left before the move', () => {
    const {manager, chat, stale} = setup();
    manager.saveApiChats([stale()]);
    expect(chat.pFlags).toEqual({broadcast: true, left: true, in_news: true});
  });
});

describe('a channel moved from Chats into News', () => {
  test('is published as one left for News by the move\'s answer and the read confirming it, though they say nothing of News yet', async() => {
    const {manager, chat} = setup(false);
    chat.pFlags = {broadcast: true};
    const leftNotInNews = () => ({_: 'channel', id: CHAT_ID, access_hash: '1', title: 'News', pFlags: {broadcast: true, left: true}});
    const published: any[] = [];
    Object.assign(manager as any, {
      apiManager: {invokeApi: async(): Promise<any> => ({_: 'updates', updates: [], users: [], chats: [leftNotInNews()], date: 0, seq: 0})},
      apiUpdatesManager: {processUpdateMessage: (updates: any) => manager.saveApiChats(updates.chats)},
      getChannels: vi.fn(async() => manager.saveApiChats([leftNotInNews()])),
      rootScope: {dispatchEvent: (name: string, chatId: ChatId) => name === 'chat_update' && published.push(structuredClone((manager as any).chats[chatId].pFlags))}
    });
    await manager.editChannelNews(CHAT_ID, true);
    expect(published.length).toBeGreaterThan(0);
    expect(published.every((pFlags) => pFlags.in_news)).toBe(true);
  });
});

describe('a channel moved from Chats into News, the move failing', () => {
  test('is read again as the server has it where a leave told meanwhile was read as the move\'s', async() => {
    const {manager, chat} = setup(false);
    chat.pFlags = {broadcast: true};
    let fail!: (err: any) => void;
    const getChannels = vi.fn(async(): Promise<any> => undefined);
    Object.assign(manager as any, {
      apiManager: {invokeApi: () => new Promise((resolve, reject) => fail = reject)},
      apiUpdatesManager: {processUpdateMessage: vi.fn(), processLocalUpdate: vi.fn()},
      getChannels
    });
    const moving = manager.editChannelNews(CHAT_ID, true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    manager.saveApiChats([{_: 'channel', id: CHAT_ID, access_hash: '1', title: 'News', pFlags: {broadcast: true, left: true}} as any]);
    fail({type: 'CHANNEL_INVALID'});
    await expect(moving).rejects.toEqual({type: 'CHANNEL_INVALID'});
    expect(getChannels).toHaveBeenCalledWith([CHAT_ID]);
  });
});

describe('membership of a channel', () => {
  test('is told lost when it becomes forbidden, and back when it is open again', () => {
    const {manager, chat} = setup(false);
    chat.pFlags = {broadcast: true};
    const told = () => (manager as any).rootScope.dispatchEvent.mock.calls
    .filter(([name]: [string]) => name === 'chat_participation')
    .map(([, payload]: [string, any]) => payload);

    manager.saveApiChats([{_: 'channelForbidden', id: CHAT_ID, access_hash: '1', title: 'News', pFlags: {broadcast: true}} as any]);
    expect(told()).toEqual([{chatId: CHAT_ID, left: true}]);

    manager.saveApiChats([{_: 'channel', id: CHAT_ID, access_hash: '1', title: 'News', pFlags: {broadcast: true}} as any]);
    expect(told()).toEqual([{chatId: CHAT_ID, left: true}, {chatId: CHAT_ID, left: false}]);
  });
});

describe('a channel in News', () => {
  test('is there alone only left: a member whose channel is in News too is in Chats', () => {
    const {manager, chat} = setup();
    expect(manager.isNewsOnly(CHAT_ID)).toBe(true);
    expect(isChannelInNews(chat)).toBe(true);
    chat.pFlags = {broadcast: true, in_news: true};
    expect(manager.isNewsOnly(CHAT_ID)).toBe(false);
    expect(isChannelInNews(chat)).toBe(false);
  });
});
