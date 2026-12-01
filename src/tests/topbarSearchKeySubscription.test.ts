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

// * a loader of the search in a group's top bar, made in a root of its own: `dispose` takes both down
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

// * a hashtag looked for in my messages, its first page asked for as the search starts
const createHashtagSearch = () => mountLoader((chat) => {
  const loader = createSearchLoader({...chat, query: '#tag', searchType: 'my'});
  // * one refused is the test's to look at
  loader().loadMore().catch(() => {});
  return loader;
});

/*
 * A search in a chat's top bar holds its found list in the worker while it is on (a hashtag looked for in my messages
 * or in public posts is kept there by its key and answered from it). The hold was taken for every page: a page loaded
 * on a scroll, with no owner to give its release to, kept the list for good - and the same hashtag looked for again
 * came back from it, without what was posted since.
 */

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
  // * the next page, on a scroll: outside of any reactive owner
  await loadMore();
  expect([...held.values()].some(Boolean)).toBe(true);

  dispose();
  expect([...held.values()].every((count) => count === 0)).toBe(true);
});

/*
 * Such a search is one of all chats: the server tells no offset there, so the found list is not marked as ended after
 * its last page, and the page after it comes with nothing. The loader took the last message of that empty page - none -
 * for where to go on from, and the next scroll asked from the start again: the first page came once more, as rows that
 * were there already. A page with nothing in it is the end (tdesktop: a page of no messages marks the search loaded).
 */

const CHANNEL_ID = -1000 as PeerId;
const page = (fromMid: number, length: number) => messagePage(CHANNEL_ID, fromMid, length);

// * the worker's search as `getHistory` answers it
const useHistory = (getHistory: (options: {offsetId: number}) => Promise<any>) => {
  rootScope.managers = {
    appMessagesManager: {
      toggleHistoryKeySubscription: () => {},
      getHistory
    }
  } as any;
};

test('a page with nothing in it ends a search of all chats', async() => {
  // * as the worker answers a cached search of all chats: never an end on its slice
  const pages = [page(70, 10), [] as ReturnType<typeof page>];
  const getHistory = vi.fn(async(options: {offsetId: number}) => {
    const messages = options.offsetId ? pages.shift() : page(100, 30);
    return {count: 40, history: [] as number[], messages, isEnd: {top: false, bottom: !options.offsetId, both: false}};
  });
  useHistory(getHistory);

  const {loader, dispose} = createHashtagSearch();
  await pause(0);
  // * a scroll for each next page, as long as there is one to ask for
  for(let i = 0; i < 3 && loader().loadMore; ++i) {
    await loader().loadMore();
    await pause(0);
  }

  expect(getHistory.mock.calls.map(([options]) => options.offsetId)).toEqual([0, 71, 61]);
  expect(loader().loadMore).toBeUndefined();
  expect(loader().values.map(({mid}) => mid)).toEqual([...page(100, 30), ...page(70, 10)].map(({mid}) => mid));

  dispose();
});

// * A page that failed is asked for again by the next scroll: the loader's own "loading" stayed set after a refused
// * request, and no page came any more until the query changed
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

// * The same for the search of a group's members (the sender to look for messages from)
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
