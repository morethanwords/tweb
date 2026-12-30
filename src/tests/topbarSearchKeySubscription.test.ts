// @vitest-environment ./src/tests/domEnv.ts
import {vi} from 'vitest';
import '@helpers/peerIdPolyfill';
import {createRoot} from 'solid-js';
import {getMiddleware} from '@helpers/middleware';
import pause from '@helpers/schedulers/pause';
import rootScope from '@lib/rootScope';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {createParticipantsLoader, createSearchLoader} from '@components/chat/topbarSearchLoaders';
import messagePage from '@/tests/helpers/messagePage';

vi.mock('@components/avatarNew', () => import('@/tests/mocks/avatarNew'));
vi.mock('@components/wrappers/peerTitle', () => ({default: async() => document.createElement('span')}));
vi.mock('@components/rowTsx', () => {
  const Row = () => document.createElement('a');
  return {default: Object.assign(Row, {Title: Row, Media: Row})};
});
vi.mock('@lib/apiManagerProxy', () => ({default: {getPeer: () => ({_: 'user'})}}));

const addDialogAndSetLastMessage = vi.fn(() => ({dom: {containerEl: document.createElement('div')}}));
registerHotReloadGuard({appDialogsManager: {addDialogAndSetLastMessage} as any});

const mountLoader = <T>(create: (chat: Omit<Parameters<typeof createSearchLoader>[0], 'query'>) => T) => {
  const middlewareHelper = getMiddleware();
  let loader!: T, dispose!: () => void;
  createRoot((_dispose) => {
    dispose = _dispose;
    loader = create({
      middleware: middlewareHelper.get(),
      rowsMiddleware: middlewareHelper.get(),
      peerId: (7).toPeerId(true),
      threadId: undefined as unknown as number,
      monoforumThreadId: undefined as unknown as PeerId
    });
  });

  return {
    loader,
    dispose: () => {
      dispose();
      middlewareHelper.destroy();
    }
  };
};

const createHashtagSearch = () => mountLoader((chat) => {
  const loader = createSearchLoader({...chat, query: '#tag', searchType: 'my'});
  loader().loadMore!().catch(() => {});
  return loader;
});

test('a search scrolled to more pages lets its found list go when it ends', async() => {
  const held = new Map<string, number>();
  rootScope.managers = {
    appMessagesManager: {
      toggleHistoryKeySubscription: (key: string, subscribe: boolean) => {
        held.set(key, (held.get(key) || 0) + (subscribe ? 1 : -1));
      },
      getHistory: async() => ({count: 90, history: [] as number[], messages: [] as any[], isEnd: {top: false, bottom: true, both: false}})
    }
  } as any;

  const {loader, dispose} = createHashtagSearch();
  const {loadMore} = loader();

  await pause(0);
  await loadMore!();
  expect([...held.values()].some(Boolean)).toBe(true);

  dispose();
  expect([...held.values()].every((count) => count === 0)).toBe(true);
});

const CHANNEL_ID = -1000 as PeerId;
const page = (fromMid: number, length: number) => messagePage(CHANNEL_ID, fromMid, length);

const useHistory = (getHistory: (options: {offsetId: number}) => Promise<any>) => {
  rootScope.managers = {
    appMessagesManager: {
      toggleHistoryKeySubscription: () => {},
      getHistory
    }
  } as any;
};

const me = (1).toPeerId();
const sender = (2).toPeerId();
const saved = {peerId: me, threadId: CHANNEL_ID};
const otherSaved = {...saved, threadId: (2000).toPeerId(true)};
const incoming = {...page(10, 1)[0], fromId: sender};
const forwarded = {...incoming, peerId: me, saved_peer_id: {_: 'peerChannel', channel_id: CHANNEL_ID.toChatId()}};

test.each([
  ['My Messages shows the group', 'my', {}, incoming, CHANNEL_ID, undefined],
  ['My Messages shows the group for my post', 'my', {}, {...incoming, fromId: me, pFlags: {out: true}}, CHANNEL_ID, undefined],
  ['My Messages ignores the saved thread I started from', 'my', saved, incoming, CHANNEL_ID, undefined],
  ['My Messages keeps the sender of a saved forward', 'my', {}, forwarded, sender, undefined],
  ['My Messages in a saved thread keeps the source of a saved forward', 'my', otherSaved, forwarded, me, CHANNEL_ID],
  ['This Chat shows the sender', 'this', {peerId: CHANNEL_ID}, incoming, sender, undefined],
  ['This Chat in a saved thread shows the source', 'this', saved, forwarded, me, CHANNEL_ID]
] as const)('%s', async(_, searchType, origin, message, peerId, threadId) => {
  const previousMyId = rootScope.myId;
  useHistory(async() => ({messages: [message], count: 1, isEnd: {top: true}}));
  addDialogAndSetLastMessage.mockClear();
  rootScope.myId = me;
  const {loader, dispose} = mountLoader((chat) => createSearchLoader({...chat, ...origin, query: '#tag', searchType}));
  try {
    await loader().loadMore!();
  } finally {
    dispose();
    rootScope.myId = previousMyId;
  }

  expect(addDialogAndSetLastMessage).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({peerId, threadId, meAsSaved: searchType === 'my'}));
});

test('a page with nothing in it ends a search of all chats', async() => {
  const pages = [page(70, 10), [] as ReturnType<typeof page>];
  const getHistory = vi.fn(async(options: {offsetId: number}) => {
    const messages = options.offsetId ? pages.shift() : page(100, 30);
    return {count: 40, history: [] as number[], messages, isEnd: {top: false, bottom: !options.offsetId, both: false}};
  });
  useHistory(getHistory);

  const {loader, dispose} = createHashtagSearch();
  await pause(0);
  for(let i = 0; i < 3 && loader().loadMore; ++i) {
    await loader().loadMore!();
    await pause(0);
  }

  expect(getHistory.mock.calls.map(([options]) => options.offsetId)).toEqual([0, 71, 61]);
  expect(loader().loadMore).toBeUndefined();
  expect(loader().values.map(({mid}) => mid)).toEqual([...page(100, 30), ...page(70, 10)].map(({mid}) => mid));

  dispose();
});

test('a page that failed is asked for again', async() => {
  const getHistory = vi.fn()
  .mockRejectedValueOnce({type: 'INTERNAL'})
  .mockResolvedValue({count: 30, history: [] as number[], messages: page(100, 30), isEnd: {top: true, bottom: true, both: true}});
  useHistory(getHistory);

  const {loader, dispose} = createHashtagSearch();
  await pause(0);
  await loader().loadMore!().catch(() => {});
  await pause(0);

  expect(getHistory).toHaveBeenCalledTimes(2);
  expect(loader().values).toHaveLength(30);

  dispose();
});

test('a page of members that failed is asked for again', async() => {
  const getParticipants = vi.fn()
  .mockRejectedValueOnce({type: 'INTERNAL'})
  .mockResolvedValue({_: 'channels.channelParticipants', count: 0, participants: [] as any[], chats: [] as any[], users: [] as any[]});
  rootScope.managers = {appProfileManager: {getParticipants}} as any;

  const {loader, dispose} = mountLoader((chat) => createParticipantsLoader({...chat, query: 'ann'}));

  await loader().loadMore!().catch(() => {});
  await loader().loadMore!();

  expect(getParticipants).toHaveBeenCalledTimes(2);

  dispose();
});

test('every member is listed once, though the group and me come on top of each page', async() => {
  const members = Array.from({length: 60}, (_, i) => ({_: 'channelParticipant', user_id: 100 + i, date: 0}));
  const group = {_: 'channelParticipant', user_id: 0, date: 0, peer: {_: 'peerChannel', channel_id: 7}};
  const me = {_: 'channelParticipant', user_id: 1, date: 0};
  const getParticipants = vi.fn(async({offset, limit}: {offset: number, limit: number}) => ({
    _: 'channels.channelParticipants',
    count: members.length,
    participants: [me, group, me, ...members.slice(offset, offset + limit)],
    chats: [] as any[],
    users: [] as any[]
  }));
  rootScope.managers = {appProfileManager: {getParticipants}} as any;

  const {loader, dispose} = mountLoader((chat) => createParticipantsLoader({...chat, query: ''}));
  for(let i = 0; i < 5 && loader().loadMore; ++i) {
    await loader().loadMore!();
  }

  expect(loader().values).toEqual([
    (1).toPeerId(false),
    (7).toPeerId(true),
    ...members.map(({user_id}) => user_id.toPeerId(false))
  ]);
  expect(loader().rendered).toHaveLength(loader().values.length);
  expect(getParticipants.mock.calls.map(([{offset}]) => offset)).toEqual([0, 30]);
  expect(loader().loadMore).toBeUndefined();

  dispose();
});
