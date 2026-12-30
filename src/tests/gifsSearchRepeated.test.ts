// @vitest-environment ./src/tests/domEnv.ts
import {createRoot} from 'solid-js';
import ListenerSetter from '@helpers/listenerSetter';
import rootScope from '@lib/rootScope';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';

const mocks = vi.hoisted(() => ({
  tab: undefined as any,
  search: undefined as any as {value: string, type: (value: string) => void}
}));

vi.mock('@lib/apiManagerProxy', () => ({default: {addEventListener: () => {}, getState: () => Promise.resolve({})}}));
vi.mock('@components/solidJsTabs/superTabProvider', () => ({useSuperTab: () => [mocks.tab]}));
vi.mock('@lib/solidjs/hotReloadGuard', () => ({
  useHotReloadGuard: () => ({appSidebarRight: {toggleSidebar: () => Promise.resolve()}, appImManager: {}})
}));
vi.mock('@components/inputSearch', () => ({default: class {
  public container = document.createElement('div');
  public value = '';
  constructor(private options: {onChange: (value: string) => void}) {
    mocks.search = this;
  }

  public type(value: string) {
    this.value = value;
    this.options.onChange(value);
  }

  public remove() {}
}}));
vi.mock('@components/wrappers/video', () => ({default: () => Promise.resolve({})}));

let Gifs: typeof import('@components/sidebarRight/tabs/gifs').default;
beforeAll(async() => {
  stubBrowserGlobals();
  ({default: Gifs} = await import('@components/sidebarRight/tabs/gifs'));
}, 120e3);

const FOUND: {[query: string]: string[]} = {
  '': ['1', '2'],
  'cat': ['2', '3'],
  'feierabend': []
};

async function mountSearch(find: (query: string, offset: string) => string[] = (query, offset) => offset ? [] : FOUND[query]) {
  const {default: Scrollable} = await import('@components/scrollable');
  const container = document.createElement('div');
  const title = document.createElement('div');
  const scrollable = new Scrollable();
  container.append(title, scrollable.container);
  document.body.append(container);
  const previous = rootScope.managers;
  const managers = rootScope.managers = {
    appUsersManager: {resolveUsername: async() => ({id: {toPeerId: () => 1}})},
    appInlineBotsManager: {
      getInlineResults: async(_peerId: PeerId, _botId: PeerId, query: string, offset: string) => ({
        next_offset: offset ? undefined : 'next',
        results: find(query, offset).map((id) => ({_: 'botInlineMediaResult', document: {_: 'document', id}}))
      })
    }
  } as any;
  mocks.tab = {
    container,
    title,
    shown: Promise.resolve(),
    managers,
    listenerSetter: new ListenerSetter(),
    scrollable
  };
  const shown = () => Array.from(container.querySelectorAll<HTMLElement>('.gif')).map((element) => element.dataset.docId);

  const dispose = createRoot((dispose) => {
    Gifs({});
    return dispose;
  });
  onTestFinished(() => {
    dispose();
    scrollable.destroy();
    container.remove();
    rootScope.managers = previous;
  });
  return {container, scrollable, shown};
}

test('a new search shows everything it finds, the GIFs of the search before it included', async() => {
  const {shown} = await mountSearch();
  await vi.waitFor(() => expect(shown()).toEqual(['1', '2']));
  mocks.search.type('cat');
  await vi.waitFor(() => expect(shown()).toEqual(['2', '3']));

  mocks.search.type('');
  await vi.waitFor(() => expect(shown()).toEqual(['1', '2']));
});

test('a new GIF query starts at the top and the next page keeps the scroll position', async() => {
  const {scrollable, shown} = await mountSearch((query, offset) =>
    Array.from({length: 50}, (_, i) => String((offset ? 200 : query ? 100 : 1) + i))
  );
  await vi.waitFor(() => expect(shown()).toHaveLength(50));

  scrollable.scrollPosition = 720;
  mocks.search.type('sun');
  expect(scrollable.scrollPosition).toBe(720);
  await vi.waitFor(() => expect(shown()[0]).toBe('100'));
  expect(scrollable.scrollPosition).toBe(0);

  scrollable.scrollPosition = 900;
  scrollable.onScrolledBottom!();
  await vi.waitFor(() => expect(shown()[50]).toBe('200'));
  expect(scrollable.scrollPosition).toBe(900);
});

test('only an empty GIF search shows the notice, not an empty next page', async() => {
  const {container, shown} = await mountSearch();
  await vi.waitFor(() => expect(shown()).toEqual(['1', '2']));
  const status = () => container.querySelector('[role="status"]');
  mocks.search.type('cat');
  await vi.waitFor(() => expect(shown()).toEqual(['2', '3']));
  mocks.tab.scrollable.onScrolledBottom();
  await Promise.resolve();
  expect(shown()).toEqual(['2', '3']);
  expect(status()).toBeNull();

  mocks.search.type('feierabend');
  expect(status()).toBeNull();
  await vi.waitFor(() => expect(shown()).toEqual([]));
  expect(status()?.textContent ?? '').toContain('NoGIFsFound');

  mocks.search.type('');
  expect(status()).toBeNull();
  await vi.waitFor(() => expect(shown()).toEqual(['1', '2']));
});
