// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {getMiddleware} from '@helpers/middleware';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import createDeferredCalls, {DeferredCall} from '@/tests/helpers/deferredCalls';
import deferred from '@/tests/helpers/deferred';
import flushTimers from '@/tests/helpers/flushTimers';
import messagePage from '@/tests/helpers/messagePage';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';

const mocks = vi.hoisted(() => ({
  getHistory: vi.fn(),
  checkSearchPostsFlood: vi.fn(),
  showStarsPopup: vi.fn()
}));

vi.mock('@lib/rootScope', () => ({
  default: {
    managers: {
      appMessagesManager: {
        getHistory: mocks.getHistory,
        checkSearchPostsFlood: mocks.checkSearchPostsFlood
      }
    },
    addEventListener: vi.fn(),
    removeEventListener: vi.fn()
  }
}));
vi.mock('@lib/apiManagerProxy', () => ({default: {getState: vi.fn(), getAppConfig: vi.fn(), getCacheContext: vi.fn()}}));
vi.mock('@components/toast', () => ({toastNew: vi.fn()}));
vi.mock('@stores/premium', () => ({default: () => () => true}));
vi.mock('@helpers/solid/animations', () => ({default: (props: {children: any}) => props.children}));

let requests: DeferredCall[];
let wrapGlobalPostsSearch: typeof import('@components/sidebarLeft/globalPostsSearch')['wrapGlobalPostsSearch'];

beforeAll(async() => {
  stubBrowserGlobals();
  registerHotReloadGuard({
    appDialogsManager: {
      addDialogAndSetLastMessage: ({message}: {message: {mid: number}}) => {
        const containerEl = document.createElement('div');
        containerEl.className = 'post-row';
        containerEl.dataset.mid = '' + message.mid;
        return {dom: {containerEl}};
      },
      setListClickListener: () => {}
    } as any,
    showStarsPopup: mocks.showStarsPopup
  });
  wrapGlobalPostsSearch = (await import('@components/sidebarLeft/globalPostsSearch')).wrapGlobalPostsSearch;
}, 60_000);

let middlewareHelper: ReturnType<typeof getMiddleware>;
beforeEach(() => {
  const {calls, invokeApi} = createDeferredCalls();
  requests = calls;
  mocks.getHistory.mockImplementation((options: any) => invokeApi('getHistory', options));
  middlewareHelper = getMiddleware();
});

afterEach(() => {
  middlewareHelper.destroy();
  document.body.replaceChildren();
  vi.clearAllMocks();
});

const flood = (queryIsFree: boolean) => ({
  _: 'searchPostsFlood',
  pFlags: queryIsFree ? {query_is_free: true} : {},
  remains: 2,
  total_daily: 3,
  stars_amount: 10
});

const page = (fromMid: number, length: number) => messagePage(-1000 as PeerId, fromMid, length);
const mids = (messages: {mid: number}[]) => messages.map(({mid}) => mid);


const open = async(query: string) => {
  const search = wrapGlobalPostsSearch({middleware: middlewareHelper.get(), query});
  document.body.append(search.dom);
  search.loadMore();
  await flushTimers();
  return search;
};

const answer = async(request: DeferredCall, messages: any[], nextRate?: number) => {
  request.deferred.resolve({count: 100, history: [], isEnd: {}, messages, nextRate, flood: flood(true)});
  await flushTimers();
};

const openSecondPage = async(firstNextRate = 5) => {
  mocks.checkSearchPostsFlood.mockResolvedValue(flood(true));
  const search = await open('cats');
  await answer(requests[0], page(100, 30), firstNextRate);
  search.loadMore();
  await flushTimers();
  return search;
};

const shownMids = (search: {dom: HTMLElement}) => [...search.dom.querySelectorAll<HTMLElement>('.post-row')].map((row) => +row.dataset.mid!);

test('a query that is not free is searched only when the user asks', async() => {
  mocks.checkSearchPostsFlood.mockResolvedValue(flood(false));
  const search = await open('cats');
  search.loadMore();
  await flushTimers();

  expect(mocks.getHistory).not.toHaveBeenCalled();
});

test('a free query loads its first page by itself, and a scroll the next one', async() => {
  await openSecondPage();

  expect(requests.length).toBe(2);
  expect(requests[0].params).toMatchObject({query: 'cats', offsetId: 0});
  expect(requests[1].params).toMatchObject({query: 'cats', offsetId: 71, offsetPeerId: -1000, nextRate: 5});
});

test('a next rate of 0 is a rate to go on from', async() => {
  await openSecondPage(0);

  expect(requests.length).toBe(2);
  expect(requests[1].params).toMatchObject({offsetId: 71, nextRate: 0});
});

test('a page with no next rate is the last one', async() => {
  const search = await openSecondPage();
  await answer(requests[1], page(70, 10));

  search.loadMore();
  search.loadMore();
  await flushTimers();

  expect(requests.length).toBe(2);
  expect(shownMids(search)).toEqual(mids([...page(100, 30), ...page(70, 10)]));
});

test('an empty page ends the results instead of starting them over', async() => {
  const search = await openSecondPage();
  await answer(requests[1], [], 6);

  search.loadMore();
  await flushTimers();

  expect(requests.length).toBe(2);
  expect(shownMids(search)).toEqual(mids(page(100, 30)));
});

test('a page asked for before the query changed does not join the results of the same query typed again', async() => {
  const search = await openSecondPage();
  const olderSecondPage = requests[1];

  search.setQuery('dogs');
  await flushTimers();
  await answer(requests[2], page(500, 3));
  search.setQuery('cats');
  await flushTimers();
  await answer(requests[3], page(100, 30), 5);

  await answer(olderSecondPage, page(70, 10), 8);

  expect(shownMids(search)).toEqual(mids(page(100, 30)));
  search.loadMore();
  await flushTimers();
  expect(requests[4].params).toMatchObject({query: 'cats', offsetId: 71, nextRate: 5});
});

test.each([
  ['free', true],
  ['not free', false]
])('a quota check (%s) made before the query changed leaves the pages of the same query typed again', async(_, queryIsFree) => {
  const firstCheck = deferred<ReturnType<typeof flood>>();
  mocks.checkSearchPostsFlood
  .mockImplementationOnce(() => firstCheck.promise)
  .mockImplementationOnce(() => new Promise(() => {}))
  .mockResolvedValueOnce(flood(true));
  const search = await open('cats');
  search.setQuery('dogs');
  await flushTimers();
  search.setQuery('cats');
  await flushTimers();
  await answer(requests[0], page(100, 30), 5);
  search.loadMore();
  await flushTimers();
  await answer(requests[1], page(70, 10), 8);

  firstCheck.resolve(flood(queryIsFree));
  await flushTimers();

  expect(requests.length).toBe(2);
  expect(shownMids(search)).toEqual(mids([...page(100, 30), ...page(70, 10)]));
});

test('a quota check that failed offers the Search button instead of a spinner', async() => {
  mocks.checkSearchPostsFlood.mockRejectedValue({type: 'INTERNAL'});
  const search = await open('cats');

  const button = search.dom.querySelector('button');
  expect(button).not.toBeNull();
  expect(mocks.getHistory).not.toHaveBeenCalled();

  button!.click();
  await flushTimers();
  expect(requests[0].params).toMatchObject({query: 'cats', offsetId: 0});
});
