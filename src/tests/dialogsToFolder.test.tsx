// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import type {DialogFilter} from '@layer';
import type {MyDialogFilter} from '@lib/storages/filters';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import makeDialogFilter, {inputPeerUser} from '@/tests/helpers/dialogFilter';
import openTestMenu from '@/tests/helpers/openTestMenu';
import {getMiddleware} from '@helpers/middleware';
import pause from '@helpers/schedulers/pause';

const LIMIT = 4;
const MY_ID = 100 as PeerId;

const mocks = vi.hoisted(() => ({
  items: [] as {checked: () => boolean, select: () => void}[],
  inFolder: new Set<number>(),
  filters: {} as Record<string, object>,
  updateDialogFilter: vi.fn(),
  showLimitPopup: vi.fn(),
  toast: vi.fn(),
  toastNew: vi.fn()
}));

vi.mock('@components/searchableDropdownMenu', () => ({
  default: (props: {items: typeof mocks.items}): any => {
    mocks.items = props.items;
    return null;
  }
}));
vi.mock('@components/popups/limit', () => ({default: mocks.showLimitPopup}));
vi.mock('@components/toast', () => ({toast: mocks.toast, toastNew: mocks.toastNew}));
vi.mock('@components/tooltip', () => ({default: vi.fn()}));
vi.mock('@components/wrappers/folderTitle', () => ({default: ({text}: {text: string}) => Object.assign(document.createElement('span'), {textContent: text})}));
vi.mock('@components/wrappers/peerTitle', () => ({default: async({peerId}: {peerId: PeerId}) => 'chat ' + peerId}));
vi.mock('@components/sidebarLeft/foldersSidebarContent/folderAnimatedIcon', () => ({default: (): any => null}));
vi.mock('@components/popups/deleteDialog', () => ({leaveChat: vi.fn()}));
vi.mock('@components/popups/leaveAsCreator', () => ({default: vi.fn()}));
vi.mock('@components/showPinLimitReached', () => ({default: vi.fn()}));
vi.mock('@components/moveDialogsToFolder', () => ({default: vi.fn()}));
vi.mock('@stores/premium', () => ({default: () => false}));
vi.mock('@components/dialogElement', () => ({findDialogListElement: vi.fn()}));
vi.mock('@components/popups/mute', () => ({default: vi.fn()}));
vi.mock('@components/popups/chatPreview', () => ({default: vi.fn()}));
vi.mock('@components/dialogsSelectionBase', () => ({
  DialogsSelectionBase: class {
    constructor(options: object) {
      Object.assign(this, options);
    }
  },
  MENU_ITEM_DELETE: {},
  MENU_ITEM_READ: {},
  MENU_ITEMS_MUTE: [],
  MENU_ITEMS_PIN: []
}));
vi.mock('@lib/langPack', async() => {
  const {mockI18nElement, textSpan} = await import('@/tests/helpers/domMocks');
  class IntlElement {
    public element = document.createElement('span');
    public update() {}
  }
  const I18n = {IntlElement, format: (key: string) => key, getIsRTL: () => false};
  const i18n = (key: string, args: (Node | string | number)[] = []) => {
    return textSpan([key, ...args.map((arg) => arg instanceof Node ? arg.textContent : arg)].join(' | '));
  };
  return {default: I18n, I18n, i18n, _i18n: mockI18nElement};
});
vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));
vi.mock('@lib/rootScope', () => {
  const getDialog = async(peerId: PeerId) => ({
    _: 'dialog',
    peerId,
    index_2: mocks.inFolder.has(peerId) ? 1 : undefined
  });

  return {
    default: {
      myId: 100,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
      managers: {
        apiManager: {getLimit: async() => 4},
        appPeersManager: {getInputPeerById: async(peerId: PeerId) => ({_: 'inputPeerUser', user_id: peerId, access_hash: '0'})},
        dialogsStorage: {getAnyDialog: getDialog},
        appMessagesManager: {getDialogOnly: getDialog, getDialogsSelectionActions: async() => ({pin: true, delete: true})},
        filtersStorage: {
          updateDialogFilter: mocks.updateDialogFilter,
          getFilters: async() => mocks.filters,
          getDialogFilters: async() => Object.values(mocks.filters)
        }
      }
    }
  };
});

let addToFilter: typeof import('@components/addToFolderDropdownMenu/utils')['addToFilter'];
let removeFromFilter: typeof import('@components/addToFolderDropdownMenu/utils')['removeFromFilter'];
let DialogsSelection: typeof import('@components/dialogsSelection')['default'];
let DialogsContextMenu: typeof import('@components/dialogsContextMenu')['default'];
let contextMenuController: typeof import('@helpers/contextMenuController')['default'];
let rootScope: typeof import('@lib/rootScope')['default'];
beforeAll(async() => {
  stubBrowserGlobals();
  ({addToFilter, removeFromFilter} = await import('@components/addToFolderDropdownMenu/utils'));
  await import('@components/addToFolderDropdownMenu');
  ({default: DialogsSelection} = await import('@components/dialogsSelection'));
  ({default: DialogsContextMenu} = await import('@components/dialogsContextMenu'));
  ({default: contextMenuController} = await import('@helpers/contextMenuController'));
  ({default: rootScope} = await import('@lib/rootScope'));
}, 60_000);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.items = [];
  mocks.inFolder.clear();
  mocks.filters = {};
  mocks.updateDialogFilter.mockResolvedValue(undefined);
  document.body.replaceChildren();
});

const folder = ({pinned = [], included = [], excluded = []}: {pinned?: number[], included?: number[], excluded?: number[]}) => {
  // the kept folder has its pinned chats among the included ones too
  const all = [...pinned, ...included];
  return makeDialogFilter(2, 2, {
    pinned_peers: pinned.map(inputPeerUser),
    pinnedPeerIds: pinned as PeerId[],
    include_peers: all.map(inputPeerUser),
    includePeerIds: all as PeerId[],
    exclude_peers: excluded.map(inputPeerUser),
    excludePeerIds: excluded as PeerId[]
  }) as DialogFilter.dialogFilter;
};

const sent = () => {
  expect(mocks.updateDialogFilter).toHaveBeenCalledTimes(1);
  const filter = mocks.updateDialogFilter.mock.lastCall![0] as DialogFilter.dialogFilter;
  const idsOf = (inputPeers: any[]) => inputPeers.map((inputPeer) => inputPeer.user_id ?? inputPeer._);
  return {
    pinned: idsOf(filter.pinned_peers),
    included: idsOf(filter.include_peers),
    excluded: idsOf(filter.exclude_peers)
  };
};

describe('several chats and a folder, in one edit', () => {
  it('puts them all in, those left out of it before too', async() => {
    await addToFilter(folder({included: [1], excluded: [2, 9]}), 2 as PeerId, 3 as PeerId);
    expect(sent()).toEqual({pinned: [], included: [1, 2, 3], excluded: [9]});
  });

  it('counts a chat the folder has once, and leaves a pinned one pinned', async() => {
    await addToFilter(folder({pinned: [1], included: [2]}), 1 as PeerId, 2 as PeerId, 3 as PeerId);
    expect(sent()).toEqual({pinned: [1], included: [1, 2, 3], excluded: []});
  });

  it('takes them all out, pinned ones too', async() => {
    await removeFromFilter(folder({pinned: [1], included: [2, 3]}), 1 as PeerId, 2 as PeerId);
    expect(sent()).toEqual({pinned: [], included: [3], excluded: []});
  });

  it('tells a person from a channel of the same number', async() => {
    await addToFilter(folder({pinned: [1], excluded: [-2, 2]}), -1 as PeerId, 2 as PeerId);
    expect(sent()).toMatchObject({included: [1, -1, 2], excluded: [-2]});

    mocks.updateDialogFilter.mockClear();
    const filter = folder({included: [1]});
    filter.include_peers.push({_: 'inputPeerSelf'});
    filter.includePeerIds!.push(MY_ID);
    await removeFromFilter(filter, -MY_ID as PeerId);
    expect(sent().included).toEqual([1, 'inputPeerSelf']);
  });

  it('takes Saved Messages out, whose input peer names no user', async() => {
    const filter = folder({included: [1]});
    filter.include_peers.push({_: 'inputPeerSelf'});
    filter.includePeerIds!.push(MY_ID);
    await removeFromFilter(filter, MY_ID);
    expect(sent().included).toEqual([1]);
  });

  it('excludes nothing from a shared folder, which has no such list', async() => {
    const shared: any = {...folder({included: [1, 2, 3]}), _: 'dialogFilterChatlist'};
    delete shared.exclude_peers;
    delete shared.excludePeerIds;
    await removeFromFilter(shared, 1 as PeerId, 2 as PeerId);
    expect(mocks.updateDialogFilter).toHaveBeenCalledTimes(1);
    const [filter] = mocks.updateDialogFilter.mock.lastCall!;
    expect(filter.includePeerIds).toEqual([3]);
    expect(filter).not.toHaveProperty('exclude_peers');
  });

  it('puts in none of them when they do not all fit', async() => {
    await expect(addToFilter(folder({included: [1, 2, 3]}), 4 as PeerId, 5 as PeerId)).rejects.toMatchObject({type: 'FILTER_INCLUDE_TOO_MUCH'});
    expect(mocks.updateDialogFilter).not.toHaveBeenCalled();
  });

  it('fills the folder up to the limit', async() => {
    await addToFilter(folder({included: [1, 2]}), 3 as PeerId, 4 as PeerId);
    expect(sent().included).toHaveLength(LIMIT);
  });
});

describe('the folders of the selection\'s menu', () => {
  const select = (peerIds: number[]) => {
    const cancelSelection = vi.fn();
    const selection: any = new DialogsSelection({
      managers: rootScope.managers,
      getFilterId: () => 0,
      getOrderedKeys: () => peerIds,
      cancelSelection
    } as any);
    return {selection, cancelSelection};
  };

  const openFolders = async(peerIds: number[]) => {
    const {selection, cancelSelection} = select(peerIds);
    expect(selection.createSubmenu).toBeTypeOf('function');
    document.body.append(await selection.createSubmenu('folder', {middleware: getMiddleware().get()}));
    return {selection, cancelSelection, item: mocks.items[0]};
  };

  it('are offered only to who has some', async() => {
    const {selection} = select([1]);
    mocks.filters = {0: folder({}), 1: folder({})};
    await selection.updateActions();
    expect(selection.actions).toEqual({pin: true, delete: true});

    mocks.filters = {...mocks.filters, 2: folder({})};
    await selection.updateActions();
    expect(selection.actions).toEqual({pin: true, folder: true, delete: true});
  });

  it('take the chats in when only some are there, and drop them when all are', async() => {
    mocks.filters = {2: folder({included: [1]})};
    mocks.inFolder.add(1);
    mocks.updateDialogFilter.mockImplementation(async(filter: MyDialogFilter) => {
      mocks.inFolder = new Set(filter.includePeerIds);
    });

    const {item} = await openFolders([1, 2]);
    expect(item.checked()).toBe(false);

    item.select();
    await vi.waitFor(() => expect(item.checked()).toBe(true));
    expect(sent()).toMatchObject({included: [1, 2]});

    mocks.updateDialogFilter.mockClear();
    item.select();
    await vi.waitFor(() => expect(item.checked()).toBe(false));
    expect(sent()).toMatchObject({included: [], excluded: []});
  });

  // * tdesktop's SaveFilterChange and ChangeSelectedChats (choose_filter_box.cpp): once the server has taken the edit, one toast for all
  it('say what has gone into the folder and out of it', async() => {
    const said = () => (mocks.toast.mock.lastCall?.[0] as HTMLElement | undefined)?.textContent;
    mocks.filters = {2: folder({})};
    mocks.updateDialogFilter.mockImplementation(async(filter: MyDialogFilter) => {
      expect(mocks.toast).not.toHaveBeenCalled();
      mocks.inFolder = new Set(filter.includePeerIds);
    });

    const {item} = await openFolders([1, 2]);
    item.select();
    await vi.waitFor(() => expect(said()).toBe('AddToFolder.Added | Chats | 2 | Folder 2'));
    await vi.waitFor(() => expect(item.checked()).toBe(true));

    mocks.toast.mockClear();
    item.select();
    await vi.waitFor(() => expect(said()).toBe('AddToFolder.Removed | Chats | 2 | Folder 2'));
    expect(mocks.toast).toHaveBeenCalledTimes(1);
  });

  it('name a chat that has gone into the folder alone', async() => {
    mocks.filters = {2: folder({})};
    mocks.inFolder.add(1);
    const {item} = await openFolders([1, 2]);
    item.select();
    await vi.waitFor(() => expect(mocks.toast).toHaveBeenCalledTimes(1));
    expect((mocks.toast.mock.lastCall![0] as HTMLElement).textContent).toBe('AddToFolder.Added | chat 2 | Folder 2');
  });

  it('do not name a chat that is there by the rules of the folder', async() => {
    mocks.filters = {2: folder({})};
    mocks.inFolder.add(1);
    const {item} = await openFolders([1, 2]);
    item.select();
    await vi.waitFor(() => expect(mocks.updateDialogFilter).toHaveBeenCalled());
    expect(sent().included).toEqual([2]);
  });

  it('end the selection once the menu closes, if a folder was pressed', async() => {
    mocks.filters = {2: folder({})};
    mocks.updateDialogFilter.mockImplementation(async(filter: MyDialogFilter) => {
      mocks.inFolder = new Set(filter.includePeerIds);
    });
    const {selection, cancelSelection, item} = await openFolders([1, 2]);
    item.select();
    await vi.waitFor(() => expect(item.checked()).toBe(true));
    expect(cancelSelection).not.toHaveBeenCalled();
    expect(selection.hasAddToFolderOpen()).toBe(true);
    document.body.replaceChildren();
    expect(cancelSelection).toHaveBeenCalledTimes(1);
    expect(selection.hasAddToFolderOpen()).toBe(false);
  });

  it('end the selection when the folder has them, if the menu closed before', async() => {
    mocks.filters = {2: folder({})};
    const {cancelSelection, item} = await openFolders([1, 2]);
    item.select();
    document.body.replaceChildren();
    expect(cancelSelection).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(cancelSelection).toHaveBeenCalledTimes(1));
  });

  it('keep the selection when they do not all fit', async() => {
    mocks.filters = {2: folder({included: [11, 12, 13]})};
    const {cancelSelection, item} = await openFolders([1, 2]);
    item.select();
    document.body.replaceChildren();
    await vi.waitFor(() => expect(mocks.showLimitPopup).toHaveBeenCalled());
    await pause(0);
    expect(cancelSelection).not.toHaveBeenCalled();
  });

  it('say that a folder cannot be left empty', async() => {
    mocks.filters = {2: folder({included: [1]})};
    mocks.inFolder.add(1);
    mocks.updateDialogFilter.mockRejectedValueOnce({type: 'FILTER_INCLUDE_EMPTY'});
    const {item, cancelSelection} = await openFolders([1]);
    item.select();
    await vi.waitFor(() => expect(mocks.toastNew).toHaveBeenCalledWith({langPackKey: 'EditFolder.Toast.ChooseChat'}));
    expect(cancelSelection).not.toHaveBeenCalled();
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  it('say that the server refused', async() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.filters = {2: folder({})};
    mocks.updateDialogFilter.mockRejectedValueOnce({type: 'UNKNOWN'});
    const {item} = await openFolders([1]);
    item.select();
    await vi.waitFor(() => expect(mocks.toastNew).toHaveBeenCalledWith({langPackKey: 'Error.AnError'}));
    vi.mocked(console.error).mockRestore();
  });
});

describe('the folders of a chat\'s menu', () => {
  const hoverFolders = () => {
    mocks.filters = {2: folder({})};
    const contextMenu: any = new DialogsContextMenu(rootScope.managers as any);
    contextMenu.dialog = {_: 'dialog', peerId: 1, pFlags: {}};
    const trigger = contextMenu.getButtons().find((button: {icon?: string}) => button.icon === 'folder');
    trigger.element = openTestMenu(contextMenuController).item;
    trigger.onOpen();
    trigger.element.dispatchEvent(new MouseEvent('mouseenter'));
    return {contextMenu, trigger};
  };

  afterEach(() => contextMenuController.close());

  it('are open while they are on the screen', async() => {
    const {contextMenu} = hoverFolders();
    expect(contextMenu.hasAddToFolderOpen()).toBe(false);
    await vi.waitFor(() => expect(contextMenu.hasAddToFolderOpen()).toBe(true));
    contextMenu.addToFolderMenu.remove();
    expect(contextMenu.hasAddToFolderOpen()).toBe(false);
  });

  // a closed menu leaves the page 400 ms later, when those of another chat may already be there
  it('are still open when the ones shown before them leave the page', async() => {
    const {contextMenu} = hoverFolders();
    await vi.waitFor(() => expect(contextMenu.hasAddToFolderOpen()).toBe(true));
    const previous = contextMenu.addToFolderMenu;
    document.body.append(await contextMenu.createAddToFolderSubmenu({middleware: getMiddleware().get()}));
    previous.remove();
    expect(contextMenu.hasAddToFolderOpen()).toBe(true);
  });

  // an unshown menu is never cleaned up: taken for an open one, it kept Up from editing in every chat
  it('are not open when the pointer has left before they loaded', async() => {
    const {contextMenu, trigger} = hoverFolders();
    trigger.element.dispatchEvent(new MouseEvent('mouseleave'));
    await vi.waitFor(() => expect(contextMenu.addToFolderMenu).toBeDefined());
    await pause(0);
    expect(contextMenu.addToFolderMenu.isConnected).toBe(false);
    expect(contextMenu.hasAddToFolderOpen()).toBe(false);
  });
});
