import {vi} from 'vitest';
import '@helpers/peerIdPolyfill';
import {createRoot} from 'solid-js';
import {getMiddleware} from '@helpers/middleware';
import pause from '@helpers/schedulers/pause';
import rootScope from '@lib/rootScope';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {createParticipantsLoader, createSearchLoader} from '@components/chat/topbarSearch';
import messagePage from '@/tests/helpers/messagePage';

vi.mock('@components/chat/chat', () => ({default: {}}));
vi.mock('@components/chat/reactions', () => ({default: {}}));
vi.mock('@components/chat/reaction', () => ({default: {}}));
vi.mock('@components/appSelectPeers', () => ({default: {}}));
vi.mock('@components/stories/openStoriesSearch', () => ({default: {}}));
vi.mock('@components/popups/datePicker', () => ({default: {}}));
vi.mock('@components/avatarNew', () => ({default: {}}));
vi.mock('@components/stackedAvatars', () => ({default: {}}));
vi.mock('@components/peerTitle', () => ({default: {}}));
vi.mock('@components/wrappers/peerTitle', () => ({default: {}}));
vi.mock('@lib/richTextProcessor/wrapEmojiText', () => ({default: {}}));
vi.mock('@components/inputSearch', () => ({default: {}}));
vi.mock('@components/scrollable2', () => ({default: {}}));
vi.mock('@components/rowTsx', () => ({default: {}}));
vi.mock('@components/buttonIconTsx', () => ({default: {}}));
vi.mock('@components/buttonCorner', () => ({default: {}}));
vi.mock('@components/a11yButton', () => ({default: {}}));
vi.mock('@components/icon', () => ({default: {}}));
vi.mock('@helpers/solid/animations', () => ({default: {}}));
vi.mock('@stores/premium', () => ({default: {}}));
vi.mock('@lib/apiManagerProxy', () => ({default: {}}));

registerHotReloadGuard({
  appDialogsManager: {
    addDialogAndSetLastMessage: () => ({dom: {containerEl: document.createElement('div')}})
  } as any
});

const mountLoader = <T>(create: (chat: Omit<Parameters<typeof createSearchLoader>[0], 'query'>) => T) => {
  const middlewareHelper = getMiddleware();
  let loader: T, dispose: () => void;
  createRoot((_dispose) => {
    dispose = _dispose;
    loader = create({
      middleware: middlewareHelper.get(),
      rowsMiddleware: middlewareHelper.get(),
      peerId: (7).toPeerId(true),
      threadId: undefined,
      monoforumThreadId: undefined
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
  loader().loadMore().catch(() => {});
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
  await loadMore();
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
    await loader().loadMore();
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
  await loader().loadMore().catch(() => {});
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

  await loader().loadMore().catch(() => {});
  await loader().loadMore();

  expect(getParticipants).toHaveBeenCalledTimes(2);

  dispose();
});
