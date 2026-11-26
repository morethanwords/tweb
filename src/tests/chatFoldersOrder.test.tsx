import {render} from 'solid-js/web';
import {getMiddleware} from '@helpers/middleware';
import ListenerSetter from '@helpers/listenerSetter';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import makeDialogFilter from '@/tests/helpers/dialogFilter';
import deferred from '@/tests/helpers/deferred';

const mocks = vi.hoisted(() => ({
  listeners: new Map<string, (...args: any[]) => any>(),
  // * holds the titles back while set: a folder's row is drawn only once its title is
  titleGate: undefined as Promise<void> | undefined,
  tab: undefined as any,
  sortable: undefined as {onSort: VoidFunction},
  textSpan: (text: string) => {
    const span = document.createElement('span');
    span.textContent = text;
    return span;
  }
}));

vi.mock('@lib/rootScope', () => ({
  default: {
    premium: false,
    managers: {},
    addEventListener: (event: string, callback: (...args: any[]) => any) => mocks.listeners.set(event, callback),
    removeEventListener: (event: string) => mocks.listeners.delete(event)
  }
}));
vi.mock('@components/solidJsTabs/superTabProvider', () => ({useSuperTab: () => [mocks.tab]}));
vi.mock('@components/solidJsTabs/promiseCollector', () => ({usePromiseCollector: () => ({collect: () => {}})}));
vi.mock('@lib/solidjs/hotReloadGuard', () => ({
  useHotReloadGuard: () => ({
    AppEditFolderTab: {getInitArgs: () => ({})},
    appSidebarLeft: {},
    lottieLoader: {},
    appImManager: {},
    showPremiumPopup: () => {},
    usePremium: () => () => false
  })
}));
vi.mock('@components/wrappers/folderTitle', () => ({
  default: async(text: {text: string}) => {
    await mocks.titleGate;
    return mocks.textSpan(text.text);
  }
}));
vi.mock('@lib/langPack', () => ({
  i18n: (key: string) => mocks.textSpan(key),
  join: (elements: HTMLElement[]) => elements
}));
vi.mock('@lib/apiManagerProxy', () => ({default: {}}));
vi.mock('@helpers/dom/sortable', () => ({
  default: class {
    constructor(options: {onSort: VoidFunction}) {
      mocks.sortable = options;
    }
  }
}));
vi.mock('@components/popups/limit', () => ({default: () => {}}));
vi.mock('@stores/foldersSidebar', () => ({default: () => [() => false, () => {}]}));
vi.mock('@stores/folderTags', () => ({getFolderTagColor: (): number => undefined, useFolderTagsShown: () => () => false}));
vi.mock('@stores/premiumFeaturesHidden', () => ({default: () => () => true}));
vi.mock('@components/folderTags/folderTag', () => ({FolderTagColorDot: (): null => null}));
vi.mock('@components/radioFieldTsx', () => ({default: (): null => null}));
vi.mock('@components/checkboxFieldTsx', () => ({default: (): null => null}));

let ChatFolders: typeof import('@components/sidebarLeft/tabs/chatFolders')['default'];
beforeAll(async() => {
  stubBrowserGlobals();
  ChatFolders = (await import('@components/sidebarLeft/tabs/chatFolders')).default;
}, 60_000);

const folder = (id: number, localId: number, title: string) => makeDialogFilter(id, localId, {
  title: {_: 'textWithEntities', text: title, entities: []},
  pFlags: {contacts: true}
});

// * All chats, the archive (which the list leaves out) and four folders, in the storage's order
const FILTERS = [
  {_: 'dialogFilterDefault', id: 0, localId: 2},
  folder(1, 3, 'Archive'),
  folder(2, 4, 'A'),
  folder(3, 5, 'B'),
  folder(4, 6, 'C'),
  folder(5, 7, 'D')
];

const emit = (event: string, ...args: any[]) => mocks.listeners.get(event)(...args);
const rowTitles = () => [...document.querySelectorAll('.row-sortable .row-title')].map((title) => title.textContent);

let dispose: VoidFunction;

beforeEach(async() => {
  mocks.titleGate = undefined;
  mocks.tab = {
    payload: {filters: Promise.resolve(structuredClone(FILTERS)), animationData: new Promise(() => {})},
    managers: {
      dialogsStorage: {getFolderDialogs: async(): Promise<any[]> => []},
      filtersStorage: {getSuggestedDialogsFilters: async(): Promise<any[]> => [], updateDialogFiltersOrder: vi.fn()}
    },
    container: document.createElement('div'),
    scrollable: {container: document.createElement('div')},
    middlewareHelper: getMiddleware(),
    listenerSetter: new ListenerSetter()
  };
  dispose = render(() => <ChatFolders />, document.body);
  await vi.waitFor(() => expect(rowTitles()).toEqual(['FilterAllChats', 'A', 'B', 'C', 'D']));
});

afterEach(() => {
  dispose();
  mocks.tab.listenerSetter.removeAll();
  mocks.tab.middlewareHelper.destroy();
  document.body.replaceChildren();
});

test('a folder added first stands first, though its row is drawn after the order that puts it there', async() => {
  const titles = deferred();
  mocks.titleGate = titles.promise;

  // * as a recommended folder is added: the folder, then the order that puts it first
  emit('filter_update', folder(6, 4, 'New'));
  emit('filter_order', [0, 1, 6, 2, 3, 4, 5]);
  titles.resolve();

  await vi.waitFor(() => expect(rowTitles()).toHaveLength(6));
  expect(rowTitles()).toEqual(['FilterAllChats', 'New', 'A', 'B', 'C', 'D']);
});

test('a new order moves the rows drawn to their places', () => {
  emit('filter_order', [0, 1, 5, 4, 3, 2]);
  expect(rowTitles()).toEqual(['FilterAllChats', 'D', 'C', 'B', 'A']);

  emit('filter_order', [3, 1, 0, 2, 4, 5]);
  expect(rowTitles()).toEqual(['B', 'FilterAllChats', 'A', 'C', 'D']);
});

test('a folder made with the id of one deleted goes last, not where the deleted one stood', async() => {
  emit('filter_order', [0, 1, 5, 2, 3, 4]);
  emit('filter_delete', folder(5, 2, 'D'));
  expect(rowTitles()).toEqual(['FilterAllChats', 'A', 'B', 'C']);

  // * the storage gives a new folder the highest id + 1, the deleted one's, and puts it last: no order follows
  emit('filter_update', folder(5, 7, 'E'));
  await vi.waitFor(() => expect(rowTitles()).toHaveLength(5));
  expect(rowTitles()).toEqual(['FilterAllChats', 'A', 'B', 'C', 'E']);
});

test('a row drawn while a drag is being saved leaves the dragged rows where they are', async() => {
  // * D dragged before A, as Sortable leaves the list, and the order on its way to the server
  const rows = [...document.querySelectorAll('.row-sortable')];
  rows[1].before(rows[4]);
  mocks.sortable.onSort();
  expect(mocks.tab.managers.filtersStorage.updateDialogFiltersOrder).toHaveBeenCalledWith([0, 5, 2, 3, 4]);

  emit('filter_update', folder(6, 8, 'New'));
  await vi.waitFor(() => expect(rowTitles()).toHaveLength(6));
  expect(rowTitles()).toEqual(['FilterAllChats', 'D', 'A', 'B', 'C', 'New']);
});
