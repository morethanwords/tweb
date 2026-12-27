import DialogsStorage from '@lib/storages/dialogs';
import {FOLDER_ID_ALL, FOLDER_ID_ARCHIVE} from '@appManagers/constants';
import {createDialogsStorage, makeDialog as makeUserDialog} from '@/tests/helpers/dialogsStorage';

const createStorage = () => createDialogsStorage();
const makeDialog = (userId: number) => makeUserDialog(userId, {pFlags: {pinned: true}});

describe('pinned orders are folder-scoped', () => {
  test('saveDialog files a dialog the server left unmarked into the main folder', () => {
    const storage = createStorage();
    const dialog = makeDialog(100);

    storage.saveDialog({dialog: dialog as any});

    expect((dialog as any).folder_id).toEqual(FOLDER_ID_ALL);
  });

  test('saveDialog keeps the folder the server stamped', () => {
    const storage = createStorage();
    const dialog = Object.assign(makeDialog(100), {folder_id: FOLDER_ID_ARCHIVE});

    storage.saveDialog({dialog: dialog as any});

    expect((dialog as any).folder_id).toEqual(FOLDER_ID_ARCHIVE);
  });

  test('saveDialog takes a cached dialog out of the archive when the server stops marking it', () => {
    const storage = createStorage();
    storage.saveDialog({dialog: Object.assign(makeDialog(100), {folder_id: FOLDER_ID_ARCHIVE}) as any});

    const dialog = makeDialog(100);
    storage.saveDialog({dialog: dialog as any});

    expect((dialog as any).folder_id).toEqual(FOLDER_ID_ALL);
  });

  test('saveDialog drops the pin of the folder the dialog left', () => {
    const storage = createStorage();
    storage.saveDialog({dialog: makeDialog(100) as any});
    const order = storage.getPinnedOrders(FOLDER_ID_ALL);
    order.splice(0, order.length, 100 as PeerId, 200 as PeerId);

    storage.saveDialog({dialog: Object.assign(makeDialog(100), {folder_id: FOLDER_ID_ARCHIVE}) as any});

    expect(storage.getPinnedOrders(FOLDER_ID_ALL)).toEqual([200]);
  });

  test('saveDialog keeps the pin of a dialog that stayed in its folder', () => {
    const storage = createStorage();
    storage.saveDialog({dialog: makeDialog(100) as any});
    const order = storage.getPinnedOrders(FOLDER_ID_ALL);
    order.splice(0, order.length, 100 as PeerId, 200 as PeerId);

    storage.saveDialog({dialog: makeDialog(100) as any});

    expect(storage.getPinnedOrders(FOLDER_ID_ALL)).toEqual([100, 200]);
  });

  test('drops pinned entries belonging to another folder on load', async() => {
    const storage = createStorage();
    const pinnedOrders = {
      [FOLDER_ID_ALL]: [100 as PeerId, -200 as PeerId, -300 as PeerId],
      [FOLDER_ID_ARCHIVE]: [-200 as PeerId, -300 as PeerId]
    };
    const pushToState = vi.fn();
    Object.assign(storage as any, {
      appStateManager: {
        getState: () => Promise.resolve({pinnedOrders, allDialogsLoaded: {}}),
        pushToState
      },
      appStoragesManager: {
        loadStorage: () => Promise.resolve({
          results: [
            {peerId: 100 as PeerId, folder_id: FOLDER_ID_ALL},
            {peerId: -200 as PeerId, folder_id: FOLDER_ID_ARCHIVE},
            {peerId: -300 as PeerId, folder_id: FOLDER_ID_ARCHIVE}
          ],
          storage: {getCache: () => ({})}
        })
      },
      setDialogsFromState: () => {}
    });

    await (storage as any).after();

    expect(storage.getPinnedOrders(FOLDER_ID_ALL)).toEqual([100]);
    expect(storage.getPinnedOrders(FOLDER_ID_ARCHIVE)).toEqual([-200, -300]);
    expect(pushToState).toHaveBeenCalledWith('pinnedOrders', expect.anything());
  });

  test('keeps pinned entries whose dialog is not cached', async() => {
    const storage = createStorage();
    const pushToState = vi.fn();
    Object.assign(storage as any, {
      appStateManager: {
        getState: () => Promise.resolve({
          pinnedOrders: {[FOLDER_ID_ALL]: [100 as PeerId, -400 as PeerId]},
          allDialogsLoaded: {}
        }),
        pushToState
      },
      appStoragesManager: {
        loadStorage: () => Promise.resolve({
          results: [{peerId: 100 as PeerId, folder_id: FOLDER_ID_ALL}],
          storage: {getCache: () => ({})}
        })
      },
      setDialogsFromState: () => {}
    });

    await (storage as any).after();

    expect(storage.getPinnedOrders(FOLDER_ID_ALL)).toEqual([100, -400]);
    expect(pushToState).not.toHaveBeenCalled();
  });
});

describe('how much of the list is kept, told by the state', () => {
  const start = async(unreadable: boolean) => {
    const storage = createStorage();
    Object.assign(storage as any, {
      appStateManager: {
        getState: () => Promise.resolve({
          pinnedOrders: {},
          allDialogsLoaded: {[FOLDER_ID_ALL]: true},
          dialogsPaginationOffsets: {[FOLDER_ID_ARCHIVE]: {date: 5, id: 1, peerId: 100 as PeerId}}
        }),
        pushToState: vi.fn()
      },
      appStoragesManager: {
        loadStorage: () => Promise.resolve({results: [], storage: {getCache: () => ({})}, unreadable})
      },
      requestPaginationOffsetsPeer: vi.fn()
    });

    await (storage as any).after();
    return storage;
  };

  test('is taken as it is with the list read', async() => {
    const storage = await start(false);
    expect(storage.isDialogsLoaded(FOLDER_ID_ALL)).toBe(true);
    expect((storage as any).dialogsPaginationOffsets[FOLDER_ID_ARCHIVE]).toMatchObject({date: 5});
    expect((storage as any).appStateManager.pushToState).not.toHaveBeenCalled();
  });

  test('is not with a list the disk refused: the server is asked for it from the start', async() => {
    const storage = await start(true);
    expect(storage.isDialogsLoaded(FOLDER_ID_ALL)).toBe(false);
    expect((storage as any).dialogsPaginationOffsets).toEqual({});
    // * nor on the next start, should the page be reloaded before the server answers
    const {pushToState} = (storage as any).appStateManager;
    expect(pushToState).toHaveBeenCalledWith('allDialogsLoaded', {});
    expect(pushToState).toHaveBeenCalledWith('dialogsPaginationOffsets', {});
  });
});

describe('pin limit ignores members of a folded Community', () => {
  const setOrder = (storage: DialogsStorage, folderId: number, order: PeerId[]) => {
    const _order = storage.getPinnedOrders(folderId);
    _order.splice(0, _order.length, ...order);
  };

  const stubCollapsed = (storage: DialogsStorage, byFolder: {[folderId: number]: PeerId[]}) => {
    Object.assign(storage as any, {
      appCommunitiesManager: {
        getCollapsedCommunityPeerIds: (folderId: number) => byFolder[folderId] || []
      }
    });
  };

  test('counts only the pins visible in a real folder', () => {
    const storage = createStorage();
    setOrder(storage, FOLDER_ID_ALL, [100 as PeerId, -200 as PeerId, -300 as PeerId]);
    stubCollapsed(storage, {[FOLDER_ID_ALL]: [-200 as PeerId, -300 as PeerId]});

    expect(storage.getVisiblePinnedCount(FOLDER_ID_ALL)).toEqual(1);
    expect(storage.getPinnedOrders(FOLDER_ID_ALL)).toHaveLength(3);
  });

  test('counts every pin when no Community is folded', () => {
    const storage = createStorage();
    setOrder(storage, FOLDER_ID_ALL, [100 as PeerId, -200 as PeerId]);
    stubCollapsed(storage, {});

    expect(storage.getVisiblePinnedCount(FOLDER_ID_ALL)).toEqual(2);
  });

  test('does not exclude anything in a virtual filter', () => {
    const storage = createStorage();
    const filterId = 500 as PeerId;
    Object.assign(storage as any, {isVirtualFilter: () => true});
    setOrder(storage, filterId, [100 as PeerId, -200 as PeerId]);
    stubCollapsed(storage, {[filterId]: [-200 as PeerId]});

    expect(storage.getVisiblePinnedCount(filterId)).toEqual(2);
  });
});
