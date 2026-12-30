// @vitest-environment ./src/tests/domEnv.ts
import {render} from 'solid-js/web';
import {getMiddleware} from '@helpers/middleware';
import ListenerSetter from '@helpers/listenerSetter';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import makeDialogFilter from '@/tests/helpers/dialogFilter';
import {applyLocalLangPack} from '@/tests/helpers/localLangPack';
import deferred from '@/tests/helpers/deferred';
import createDeferredCalls, {type DeferredCall} from '@/tests/helpers/deferredCalls';
import pause from '@helpers/schedulers/pause';
import showFolderError from '@components/showFolderError';
import {FOLDER_ID_ARCHIVE} from '@appManagers/constants';
import type {DialogFilterSuggested, InputPeer} from '@layer';

const mocks = vi.hoisted(() => ({
  listeners: new Map<string, (...args: any[]) => any>(),
  titleGate: undefined as Promise<void> | undefined,
  failingTitle: undefined as string | undefined,
  tab: undefined as any,
  sortable: undefined as {onSort: VoidFunction} | undefined
}));

vi.mock('@lib/rootScope', () => ({
  default: {
    premium: false,
    dispatchEventSingle: vi.fn(),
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
vi.mock('@components/wrappers/folderTitle', async() => {
  const {textSpan} = await import('@/tests/helpers/domMocks');
  return {
    default: async(text: {text: string}) => {
      await mocks.titleGate;
      if(text.text === mocks.failingTitle) throw new Error('title');
      return textSpan(text.text);
    }
  };
});
vi.mock('@lib/apiManagerProxy', () => ({default: {}}));
vi.mock('@helpers/dom/sortable', () => ({
  default: class {
    constructor(options: {onSort: VoidFunction}) {
      mocks.sortable = options;
    }
  },
  PRESSABLE_DRAG_THRESHOLD: 0
}));
vi.mock('@components/popups/limit', () => ({default: () => {}}));
vi.mock('@components/showFolderError', () => ({default: vi.fn()}));
vi.mock('@stores/foldersSidebar', () => ({default: () => [() => false, () => {}]}));
vi.mock('@stores/folderTags', () => ({getFolderTagColor: (): number | undefined => undefined, useFolderTagsShown: () => () => false}));
vi.mock('@stores/premiumFeaturesHidden', () => ({default: () => () => true}));
vi.mock('@components/folderTags/folderTag', () => ({FolderTagColorDot: (): null => null}));
vi.mock('@components/radioFieldTsx', () => ({default: (): null => null}));
vi.mock('@components/checkboxFieldTsx', () => ({default: (): null => null}));

let ChatFolders: typeof import('@components/sidebarLeft/tabs/chatFolders')['default'];
beforeAll(async() => {
  stubBrowserGlobals();
  applyLocalLangPack();
  ChatFolders = (await import('@components/sidebarLeft/tabs/chatFolders')).default;
}, 60_000);

const folder = (id: number, localId: number, title: string) => makeDialogFilter(id, localId, {
  title: {_: 'textWithEntities', text: title, entities: []},
  pFlags: {contacts: true}
});

const FILTERS = [
  {_: 'dialogFilterDefault', id: 0, localId: 2},
  folder(1, 3, 'Archive'),
  folder(2, 4, 'A'),
  folder(3, 5, 'B'),
  folder(4, 6, 'C'),
  folder(5, 7, 'D')
];

const emit = (event: string, ...args: any[]) => mocks.listeners.get(event)!(...args);
const rowTitles = () => [...document.querySelectorAll('.row-sortable .row-title')].map((title) => title.textContent);

let dispose: VoidFunction;

beforeEach(async() => {
  mocks.titleGate = undefined;
  mocks.failingTitle = undefined;
  mocks.tab = {
    payload: {filters: Promise.resolve(structuredClone(FILTERS)), animationData: new Promise(() => {})},
    managers: {
      dialogsStorage: {getFolderDialogs: async(): Promise<any[]> => []},
      filtersStorage: {getSuggestedDialogsFilters: async(): Promise<any[]> => [], updateDialogFiltersOrder: vi.fn().mockResolvedValue(undefined)}
    },
    container: document.createElement('div'),
    scrollable: {container: document.createElement('div')},
    middlewareHelper: getMiddleware(),
    listenerSetter: new ListenerSetter()
  };
  dispose = render(() => <ChatFolders />, document.body);
  await vi.waitFor(() => expect(rowTitles()).toEqual(['All Chats', 'A', 'B', 'C', 'D']));
});

afterEach(() => {
  dispose();
  mocks.tab.listenerSetter.removeAll();
  mocks.tab.middlewareHelper.destroy();
  document.body.replaceChildren();
});

test('a folder shows its chat types and exceptions when added and edited', async() => {
  const groups = makeDialogFilter(6, 8, {pFlags: {groups: true}});
  const removed: InputPeer.inputPeerChat = {_: 'inputPeerChat', chat_id: 40};
  const excluded = {...groups, exclude_peers: [removed], excludePeerIds: [-40]};
  await emit('filter_update', excluded);
  const row = document.querySelector('.row-sortable:last-child')!;
  const subtitle = () => row.querySelector('.row-subtitle')?.textContent;
  expect(subtitle()).toBe('Groups, 1 exception');

  const pinned: InputPeer.inputPeerChat = {_: 'inputPeerChat', chat_id: 20};
  await emit('filter_update', {...excluded, include_peers: [pinned], pinned_peers: [pinned], includePeerIds: [-20], pinnedPeerIds: [-20]});
  expect(subtitle()).toBe('Groups, 2 exceptions');

  await emit('filter_update', {...excluded, pFlags: {groups: true, contacts: true, exclude_muted: true}});
  expect(subtitle()).toBe('Contacts, Groups, 1 exception');

  await emit('filter_update', {...groups, pFlags: {groups: true, exclude_read: true}});
  expect(subtitle()).toBe('Groups');

  await emit('filter_update', {...groups, pFlags: {groups: true, contacts: true, non_contacts: true, broadcasts: true, bots: true}});
  expect(subtitle()).toBe('All Chats');

  await emit('filter_update', groups);
  expect(subtitle()).toBe('All Groups');
});

test('a folder added first stands first, though its row is drawn after the order that puts it there', async() => {
  const titles = deferred();
  mocks.titleGate = titles.promise;

  emit('filter_update', folder(6, 4, 'New'));
  emit('filter_order', [0, 1, 6, 2, 3, 4, 5]);
  titles.resolve();

  await vi.waitFor(() => expect(rowTitles()).toHaveLength(6));
  expect(rowTitles()).toEqual(['All Chats', 'New', 'A', 'B', 'C', 'D']);
});

test('without Premium the card of folders goes with the last of them: the row of all chats is hidden', async() => {
  const card = () => document.querySelector('.row-sortable')!.closest('.sidebar-left-section-container')!;
  expect(card().classList.contains('hide')).toBe(false);

  FILTERS.slice(2).forEach((filter) => emit('filter_delete', filter));
  expect(rowTitles()).toEqual(['All Chats']);
  expect(card().classList.contains('hide')).toBe(true);
});

test('a new order moves the rows drawn to their places', () => {
  emit('filter_order', [0, 1, 5, 4, 3, 2]);
  expect(rowTitles()).toEqual(['All Chats', 'D', 'C', 'B', 'A']);

  emit('filter_order', [3, 1, 0, 2, 4, 5]);
  expect(rowTitles()).toEqual(['B', 'All Chats', 'A', 'C', 'D']);
});

test('a folder made with the id of one deleted goes last, not where the deleted one stood', async() => {
  emit('filter_order', [0, 1, 5, 2, 3, 4]);
  emit('filter_delete', folder(5, 2, 'D'));
  expect(rowTitles()).toEqual(['All Chats', 'A', 'B', 'C']);

  // Deleting the highest folder ID lets the next folder reuse it without a separate filter_order event.
  emit('filter_update', folder(5, 7, 'E'));
  await vi.waitFor(() => expect(rowTitles()).toHaveLength(5));
  expect(rowTitles()).toEqual(['All Chats', 'A', 'B', 'C', 'E']);
});

test('a row drawn while a drag is being saved leaves the dragged rows where they are', async() => {
  const rows = [...document.querySelectorAll('.row-sortable')];
  rows[1].before(rows[4]);
  mocks.sortable!.onSort();
  expect(mocks.tab.managers.filtersStorage.updateDialogFiltersOrder).toHaveBeenCalledWith([0, 5, 2, 3, 4]);

  emit('filter_update', folder(6, 8, 'New'));
  await vi.waitFor(() => expect(rowTitles()).toHaveLength(6));
  expect(rowTitles()).toEqual(['All Chats', 'D', 'A', 'B', 'C', 'New']);
});

test('an order the server refuses is told of, and the rows stay where they were dragged to', async() => {
  const err = {type: 'FLOOD_WAIT_10'};
  mocks.tab.managers.filtersStorage.updateDialogFiltersOrder.mockRejectedValue(err);
  const rows = [...document.querySelectorAll('.row-sortable')];
  rows[1].before(rows[4]);
  mocks.sortable!.onSort();

  await vi.waitFor(() => expect(showFolderError).toHaveBeenCalledWith(err, expect.any(String), mocks.tab.managers));
  expect(rowTitles()).toEqual(['All Chats', 'D', 'A', 'B', 'C']);
});

describe('the recommended folders', () => {
  const suggested = (id: number): DialogFilterSuggested => ({
    _: 'dialogFilterSuggested',
    filter: makeDialogFilter(id, undefined as unknown as number) as DialogFilterSuggested['filter'],
    description: 'Recommended ' + id
  });
  const shown = () => document.body.textContent.match(/Recommended \d+/g) ?? [];
  const askAgain = () => emit('filter_update', makeDialogFilter(FOLDER_ID_ARCHIVE, 3));

  let answers: DeferredCall[];
  beforeEach(() => {
    const {calls, invokeApi} = createDeferredCalls();
    answers = calls;
    mocks.tab.managers.filtersStorage.getSuggestedDialogsFilters = () => invokeApi('messages.getSuggestedDialogFilters');
  });

  test('are listed once when the answers to two asks come while the first is being drawn', async() => {
    const titles = deferred();
    mocks.titleGate = titles.promise;
    askAgain();
    askAgain();

    const list = [suggested(10), suggested(11)];
    answers[0].deferred.resolve(list);
    await Promise.resolve();
    answers[1].deferred.resolve(list);
    await Promise.resolve();
    titles.resolve();

    await vi.waitFor(() => expect(shown()).toHaveLength(2));
    await pause(0);
    expect(shown()).toEqual(['Recommended 10', 'Recommended 11']);
  });

  test('stay as they are while an answer overtaken by a newer ask is drawn, until the newer one is', async() => {
    askAgain();
    answers[0].deferred.resolve([suggested(10), suggested(11)]);
    await vi.waitFor(() => expect(shown()).toEqual(['Recommended 10', 'Recommended 11']));

    const titles = deferred();
    mocks.titleGate = titles.promise;
    askAgain();
    answers[1].deferred.resolve([suggested(12), suggested(13)]);
    await pause(0);
    askAgain();
    titles.resolve();
    await pause(0);
    expect(shown()).toEqual(['Recommended 10', 'Recommended 11']);

    answers[2].deferred.resolve([suggested(14)]);
    await vi.waitFor(() => expect(shown()).toEqual(['Recommended 14']));
  });

  test('leave out one whose title cannot be drawn, and list the others', async() => {
    mocks.failingTitle = 'Folder 11';
    askAgain();
    answers[0].deferred.resolve([suggested(10), suggested(11), suggested(12)]);
    await vi.waitFor(() => expect(shown()).toEqual(['Recommended 10', 'Recommended 12']));
  });
});
