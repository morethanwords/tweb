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
  'cat': ['2', '3']
};

test('a new search shows everything it finds, the GIFs of the search before it included', async() => {
  const container = document.createElement('div');
  const title = document.createElement('div');
  container.append(title);
  const managers = rootScope.managers = {
    appUsersManager: {resolveUsername: async() => ({id: {toPeerId: () => 1}})},
    appInlineBotsManager: {
      getInlineResults: async(_peerId: PeerId, _botId: PeerId, query: string) => ({
        results: FOUND[query].map((id) => ({_: 'botInlineMediaResult', document: {_: 'document', id}}))
      })
    }
  } as any;
  mocks.tab = {
    container,
    title,
    shown: Promise.resolve(),
    managers,
    listenerSetter: new ListenerSetter(),
    scrollable: {container, append: (element: HTMLElement) => container.append(element), onScroll: () => {}}
  };
  const shown = () => Array.from(container.querySelectorAll<HTMLElement>('.gif')).map((element) => element.dataset.docId);

  const dispose = createRoot((dispose) => {
    Gifs({});
    return dispose;
  });
  await vi.waitFor(() => expect(shown()).toEqual(['1', '2']));

  mocks.search.type('cat');
  await vi.waitFor(() => expect(shown()).toEqual(['2', '3']));

  mocks.search.type('');
  await vi.waitFor(() => expect(shown()).toEqual(['1', '2']));

  dispose();
});
