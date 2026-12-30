import EventListenerBase from '@helpers/eventListenerBase';
import {FOLDER_ID_ALL, FOLDER_ID_ARCHIVE} from '@appManagers/constants';
import type {Dialog, DraftMessage} from '@layer';
import {makeTimeManager} from '@/tests/helpers/deviceClock';
import makeDialogFilter from '@/tests/helpers/dialogFilter';
import {createAllChatsStorage, createDialogsStorage, createListeningAllChatsStorage, DIALOG_DATE} from '@/tests/helpers/dialogsStorage';
import startManager from '@/tests/helpers/startManager';

describe('a reorder of the folders', () => {
  test('keeps the server count of All chats and the archive', () => {
    const rootScope = new EventListenerBase<any>();
    const chats = createAllChatsStorage();
    const {storage} = chats;
    startManager(storage, {rootScope});

    chats.save(100, 1, DIALOG_DATE + 100);
    chats.save(200, 1, DIALOG_DATE + 200);
    const counts = {[FOLDER_ID_ALL]: 120, [FOLDER_ID_ARCHIVE]: 7};
    for(const folderId in counts) storage.getFolder(+folderId).count = counts[folderId];
    storage.getFolder(2).count = 3;

    rootScope.dispatchEvent('filter_order');

    expect(chats.order(FOLDER_ID_ALL)).toEqual([200, 100]);
    for(const folderId in counts) {
      expect(storage.getFolder(+folderId).count, `the count of the folder ${folderId}`).toBe(counts[folderId]);
    }
    expect(storage.getFolder(2).count).toBeNull();
  });
});

test('a reorder of the folders looks at each chat as often however many there are', async() => {
  const readsPerChat = async(count: number) => {
    const {storage, save, listeners, order} = await createListeningAllChatsStorage();
    let reads = 0;
    for(let userId = 1; userId <= count; ++userId) {
      save(userId, 1, DIALOG_DATE + userId);
      const dialog = storage.getDialogOnly(userId as PeerId)!;
      const {peerId} = dialog;
      Object.defineProperty(dialog, 'peerId', {get: () => (++reads, peerId), enumerable: true, configurable: true});
    }

    reads = 0;
    listeners.get('filter_order')!();
    const total = reads;
    expect(order()).toHaveLength(count);
    return total / count;
  };

  expect(await readsPerChat(200)).toBe(await readsPerChat(50));
});

describe('a page of the chat list asked for across a change of the folders', () => {
  const setup = createListeningAllChatsStorage;

  test('has the chats the page brought, and ends where the list does', async() => {
    const {storage, save, listeners} = await setup();
    save(100, 1, DIALOG_DATE);
    save(200, 1, DIALOG_DATE + 1);

    (storage as any).appMessagesManager.getTopMessages = async() => {
      listeners.get('filter_order')!([FOLDER_ID_ALL]);
      save(300, 1, DIALOG_DATE + 2);
      save(400, 1, DIALOG_DATE - 1);
      return {isEnd: true, count: 4};
    };

    const page = await storage.getDialogs({filterId: FOLDER_ID_ALL, limit: 20});

    expect(page.dialogs.map((dialog) => +dialog.peerId!)).toEqual([300, 200, 100, 400]);
    expect(page.isEnd).toBe(true);
  });

  test('comes, with nothing, for a chat folder removed while it was on its way', async() => {
    const {storage, listeners} = await setup();
    const folder = makeDialogFilter(2, 4);
    const folders: Record<number, typeof folder> = {[FOLDER_ID_ALL]: makeDialogFilter(FOLDER_ID_ALL, FOLDER_ID_ALL), 2: folder};
    Object.assign((storage as any).filtersStorage, {
      getFilters: () => folders,
      getFilter: (filterId: number) => folders[filterId],
      reloadMissingPeerIds: (): undefined => undefined
    });
    (storage as any).appUsersManager.fillContacts = () => ({cached: true});

    (storage as any).appMessagesManager.getTopMessages = async() => {
      listeners.get('filter_delete')!(folder);
      delete folders[2];
      return {isEnd: true, count: 0};
    };

    await expect(storage.getDialogs({filterId: 2, limit: 20})).resolves.toMatchObject({dialogs: []});
  });
});

describe('a chat pinned after others were unpinned', () => {
  test('goes to the top of the pinned ones', async() => {
    const {storage, save, order} = createAllChatsStorage();
    // * the pinned chats of a real folder are the very array of its order (FiltersStorage)
    const allChats = makeDialogFilter(FOLDER_ID_ALL, FOLDER_ID_ALL, {pinnedPeerIds: storage.getPinnedOrders(FOLDER_ID_ALL) as PeerId[]});
    Object.assign((storage as any).filtersStorage, {getFilters: () => ({[FOLDER_ID_ALL]: allChats})});
    (storage as any).appMessagesManager.scheduleHandleNewDialogs = (_peerId: PeerId, dialog?: Dialog.dialog) => {
      dialog && queueMicrotask(() => storage.pushDialog({dialog}));
    };

    const toggle = async(userId: number, pinned: boolean) => {
      (storage as any).onUpdateDialogPinned({
        _: 'updateDialogPinned',
        pFlags: pinned ? {pinned: true} : {},
        peer: {_: 'dialogPeer', peer: {_: 'peerUser', user_id: userId}}
      });
      await Promise.resolve();
    };

    [100, 200, 300, 400].forEach((userId, i) => save(userId, 1, DIALOG_DATE + i));
    for(const userId of [100, 200, 300]) await toggle(userId, true);
    expect(order()).toEqual([300, 200, 100, 400]);

    await toggle(100, false);
    await toggle(200, false);
    await toggle(400, true);
    expect(order()).toEqual([400, 300, 200, 100]);
  });
});

describe('a chat with a draft, the device\'s clock off the server\'s', () => {
  test.each([3600, -3600])('stands by the moment the draft was written at (the server is %i s ahead)', (serverTimeOffset) => {
    const {storage, save, order} = createAllChatsStorage();
    Object.assign(storage as any, {timeManager: makeTimeManager(serverTimeOffset)});
    (storage as any).appDraftsManager.saveDraft = ({draft}: {draft: DraftMessage}) => draft;

    const draft: DraftMessage = {_: 'draftMessage', pFlags: {}, message: 'hi', date: DIALOG_DATE + 60 + serverTimeOffset};
    save(100, 1, DIALOG_DATE, {fields: {draft}});
    save(200, 1, DIALOG_DATE + 30);
    save(300, 1, DIALOG_DATE + 90);

    expect(order()).toEqual([300, 100, 200]);
  });
});

describe('a channel just joined, the device\'s clock off the server\'s', () => {
  test.each([3600, -3600])('is as fresh as the moment it was joined at (the server is %i s ahead)', (serverTimeOffset) => {
    const storage = createDialogsStorage({
      appPeersManager: {isChannel: () => true},
      appChatsManager: {getChat: () => ({_: 'channel', date: DIALOG_DATE + serverTimeOffset})}
    });
    Object.assign(storage as any, {timeManager: makeTimeManager(serverTimeOffset)});

    const channel = {_: 'dialog', peerId: (100 as ChatId).toPeerId(true), top_message: 0, pFlags: {}} as Dialog.dialog;
    expect(storage.getDialogActivityDate(channel)).toBe(DIALOG_DATE);
  });
});

describe('dialogs of one date', () => {
  const setup = () => {
    const chats = createAllChatsStorage();
    const save = (userId: number, topMessage: number, options?: {keepPlace?: boolean}) => {
      return chats.save(userId, topMessage, DIALOG_DATE, options);
    };
    const {order} = chats;

    // A server page is saved from the bottom up, so the first row is saved last.
    save(100, 1);
    save(200, 1);
    expect(order()).toEqual([200, 100]);

    return {...chats, save};
  };

  test('keep their order when one of them is read or opened', () => {
    const {storage, order} = setup();

    storage.processDialogForFilters(storage.getDialogOnly(100 as PeerId)!);

    expect(order()).toEqual([200, 100]);
  });

  test('keep their order when one of them is refreshed on its own', () => {
    const {storage, save, order} = setup();

    const dialog = save(100, 1, {keepPlace: true});

    expect(order()).toEqual([200, 100]);
    expect(storage.getFolderDialogs(FOLDER_ID_ALL, false)[1]).toBe(dialog);
  });

  test('stand in the list once, however many times one is refreshed on its own', () => {
    const {storage, dates, save, order} = setup();

    save(100, 1, {keepPlace: true});
    const dialog = save(100, 1, {keepPlace: true});
    expect(order()).toEqual([200, 100]);
    expect(storage.getFolderDialogs(FOLDER_ID_ALL, false)[1]).toBe(dialog);

    dates.set(`${100}_${2}`, DIALOG_DATE + 1);
    dialog.top_message = 2;
    storage.processDialogForFilters(dialog as any);
    expect(order()).toEqual([100, 200]);
  });

  test('take the order of a page of the list', () => {
    const {save, order} = setup();

    save(100, 1);

    expect(order()).toEqual([100, 200]);
  });

  test('let the one with a new top message go first', () => {
    const {storage, dates, order} = setup();

    const dialog = storage.getDialogOnly(100 as PeerId)!;
    dates.set(`${100}_${2}`, DIALOG_DATE);
    dialog.top_message = 2;
    storage.processDialogForFilters(dialog);

    expect(order()).toEqual([100, 200]);
  });
});

describe('a chat found by the chat list\'s search', () => {
  const setup = async() => {
    const chats = await createListeningAllChatsStorage();
    const {storage} = chats;
    const names = new Map<PeerId, string>();
    (storage as any).appPeersManager.getPeerSearchText = (peerId: PeerId) => '%pu ' + (names.get(peerId) ?? '');

    const find = async(query: string) => {
      const {dialogs} = await storage.getDialogs({query, filterId: FOLDER_ID_ALL, limit: 20});
      return dialogs.map((dialog) => +dialog.peerId!);
    };

    return {...chats, names, find};
  };

  test('is found by the name it was given, not the old one', async() => {
    const {save, names, listeners, find} = await setup();
    names.set(100 as PeerId, 'Team');
    save(100, 1, DIALOG_DATE);
    expect(await find('team')).toEqual([100]);

    names.set(100 as PeerId, 'Project X');
    listeners.get('peer_title_edit')?.({peerId: 100 as PeerId});

    expect(await find('project')).toEqual([100]);
    expect(await find('team')).toEqual([]);
  });

  test('the query it was found by, asked again right after it was renamed, finds it no more', async() => {
    const {save, names, listeners, find} = await setup();
    names.set(100 as PeerId, 'Team');
    save(100, 1, DIALOG_DATE);
    expect(await find('team')).toEqual([100]);

    names.set(100 as PeerId, 'Project X');
    listeners.get('peer_title_edit')?.({peerId: 100 as PeerId});

    expect(await find('team')).toEqual([]);
  });

  test('a renamed topic leaves the chat\'s own words as they are', async() => {
    const {save, names, listeners, find} = await setup();
    names.set(100 as PeerId, 'Team');
    save(100, 1, DIALOG_DATE);

    names.set(100 as PeerId, 'Project X');
    listeners.get('peer_title_edit')?.({peerId: 100 as PeerId, threadId: 5});

    expect(await find('team')).toEqual([100]);
  });

  test('a peer with no chat in the list is not put in its index', async() => {
    const {storage, names, listeners} = await setup();
    names.set(300 as PeerId, 'Stranger');
    listeners.get('peer_title_edit')?.({peerId: 300 as PeerId});

    expect((storage as any).dialogsIndex.search('stranger').size).toBe(0);
  });
});

test('repeating an archive search fills the page from chats still in the archive', async() => {
  const {storage, save} = createAllChatsStorage();
  const managers = storage as any;
  const dispatch = startManager(storage, {rootScope: managers.rootScope});
  managers.appStateManager.pushToState = vi.fn();
  managers.filtersStorage.getFilters = () => ({
    [FOLDER_ID_ALL]: makeDialogFilter(FOLDER_ID_ALL, FOLDER_ID_ALL),
    [FOLDER_ID_ARCHIVE]: makeDialogFilter(FOLDER_ID_ARCHIVE, FOLDER_ID_ARCHIVE)
  });
  managers.appPeersManager.getPeerSearchText = (id: PeerId) => `%pu Alice ${id}`;
  managers.appMessagesManager.scheduleHandleNewDialogs = vi.fn();
  storage.setDialogsLoaded(FOLDER_ID_ARCHIVE, true);
  for(const id of [10, 20, 30]) {
    save(id, 1, DIALOG_DATE + id, {fields: {folder_id: FOLDER_ID_ARCHIVE}});
  }

  const find = () => storage.searchFolderDialogs('Alice', FOLDER_ID_ARCHIVE, 2);
  const move = (folder_id: number) => dispatch({
    _: 'updateFolderPeers',
    folder_peers: [{_: 'folderPeer', folder_id, peer: {_: 'peerUser', user_id: 30}}],
    pts: 2,
    pts_count: 1
  });

  expect(await find()).toEqual([30, 20]);
  move(FOLDER_ID_ALL);
  expect(await find()).toEqual([20, 10]);
  move(FOLDER_ID_ARCHIVE);
  expect(await find()).toEqual([30, 20]);

  const offsetIndex = storage.getDialogIndex(20, storage.getDialogIndexKeyByFilterId(FOLDER_ID_ARCHIVE));
  const next = await storage.getDialogs({query: 'Alice', filterId: FOLDER_ID_ARCHIVE, offsetIndex, limit: 2});
  expect(next.dialogs.map((dialog) => dialog.peerId)).toEqual([10]);
});

describe('a chat pinned elsewhere and not loaded here', () => {
  const MY_ID = 1, PEER_ID = 42;
  type PinUpdate = 'updateDialogPinned' | 'updateSavedDialogPinned';

  function createStorage() {
    const scheduleHandleNewDialogs = vi.fn();
    const storage: any = createDialogsStorage({
      appMessagesManager: {scheduleHandleNewDialogs},
      appPeersManager: {peerId: MY_ID}
    });
    storage.getDialogOnly = (): any => undefined;
    storage.getAnyDialog = (): any => undefined;
    return {storage, scheduleHandleNewDialogs};
  }

  function pin(storage: any, _: PinUpdate, peerId: number, pinned = true) {
    return storage.onUpdateDialogPinned({
      _,
      pFlags: {pinned: pinned || undefined},
      peer: {_: 'dialogPeer', peer: {_: 'peerUser', user_id: peerId}}
    });
  }

  test('is asked for, for a pin of the chat list and for one of Saved Messages', () => {
    const {storage, scheduleHandleNewDialogs} = createStorage();

    for(const _ of ['updateDialogPinned', 'updateSavedDialogPinned'] as const) {
      expect(() => pin(storage, _, PEER_ID)).not.toThrow();
    }

    expect(scheduleHandleNewDialogs.mock.calls).toEqual([
      [PEER_ID, undefined],
      [MY_ID, PEER_ID]
    ]);
  });

  test('takes its pin in Saved Messages\' order before it is asked for, and gives it back when unpinned', () => {
    const {storage} = createStorage();

    storage.getPinnedOrders(MY_ID).push(7);
    pin(storage, 'updateSavedDialogPinned', PEER_ID);
    expect(storage.getPinnedOrders(MY_ID)).toEqual([PEER_ID, 7]);
    pin(storage, 'updateSavedDialogPinned', PEER_ID, false);
    expect(storage.getPinnedOrders(MY_ID)).toEqual([7]);
  });

  test('keeps pins of one batch in the order they came, loaded or not', () => {
    const LOADED = 7;
    const {storage} = createStorage();
    const loaded = {_: 'savedDialog', peerId: MY_ID, savedPeerId: LOADED, pFlags: {}};
    storage.getAnyDialog = (_peerId: PeerId, savedPeerId: PeerId): any => savedPeerId === LOADED ? loaded : undefined;
    storage.getDialogOnly = (peerId: PeerId): any => peerId === LOADED ? {...loaded, _: 'dialog', peerId: LOADED} : undefined;
    storage.generateIndexForDialog = () => {};

    pin(storage, 'updateSavedDialogPinned', LOADED);
    pin(storage, 'updateSavedDialogPinned', PEER_ID);
    expect(storage.getPinnedOrders(MY_ID)).toEqual([PEER_ID, LOADED]);

    pin(storage, 'updateDialogPinned', PEER_ID);
    pin(storage, 'updateDialogPinned', LOADED);
    expect(storage.getPinnedOrders(0)).toEqual([LOADED, PEER_ID]);
  });
});

describe('a chat saved anew', () => {
  const UNREAD = 5;

  const setup = () => {
    const chats = createAllChatsStorage();
    const {storage, order: peers} = chats;
    const folders: Record<number, ReturnType<typeof makeDialogFilter>> = {
      [FOLDER_ID_ALL]: makeDialogFilter(FOLDER_ID_ALL, FOLDER_ID_ALL),
      [FOLDER_ID_ARCHIVE]: makeDialogFilter(FOLDER_ID_ARCHIVE, FOLDER_ID_ARCHIVE),
      2: makeDialogFilter(2, 4, {pFlags: {contacts: true, exclude_read: true}})
    };

    Object.assign((storage as any).filtersStorage, {
      getFilters: () => folders,
      getFilter: (filterId: number) => folders[filterId],
      testDialogForFilter: (dialog: Dialog.dialog, filter: typeof folders[number]) => {
        if(!filter) return true;
        if(filter.id === 2) return !dialog.folder_id && dialog.unread_count > 0;
        return (dialog.folder_id || FOLDER_ID_ALL) === filter.id;
      }
    });
    (storage as any).appMessagesManager.getDialogUnreadCount = (dialog: Dialog.dialog) => dialog.unread_count;

    const save = (userId: number, fields: Partial<Dialog.dialog>) => chats.save(userId, 1, DIALOG_DATE + userId, {fields});
    const unread = (folderId: number) => [...storage.getFolder(folderId).unreadPeerIds].map(Number);

    save(100, {unread_count: UNREAD});
    save(200, {});
    expect(peers(FOLDER_ID_ALL)).toEqual([200, 100]);
    expect(peers(2)).toEqual([100]);
    expect(unread(FOLDER_ID_ALL)).toEqual([100]);

    return {storage, save, peers, unread};
  };

  test('leaves All chats for the archive when it comes archived', () => {
    const {save, peers, unread} = setup();

    save(100, {unread_count: UNREAD, folder_id: FOLDER_ID_ARCHIVE});

    expect(peers(FOLDER_ID_ALL)).toEqual([200]);
    expect(peers(FOLDER_ID_ARCHIVE)).toEqual([100]);
    expect(unread(FOLDER_ID_ALL), 'All chats counts a chat it does not hold').toEqual([]);
    expect(unread(FOLDER_ID_ARCHIVE)).toEqual([100]);
  });

  test('leaves a folder of unread chats when it comes read', () => {
    const {save, peers, unread} = setup();

    save(100, {unread_count: 0});

    expect(peers(2)).toEqual([]);
    expect(unread(2)).toEqual([]);
    expect(peers(FOLDER_ID_ALL)).toEqual([200, 100]);
  });

  test('stays where it is, and is counted once, when nothing that places it changed', () => {
    const {storage, save, peers, unread} = setup();

    save(100, {unread_count: UNREAD});

    expect(peers(FOLDER_ID_ALL)).toEqual([200, 100]);
    expect(peers(2)).toEqual([100]);
    expect(unread(FOLDER_ID_ALL)).toEqual([100]);
    expect(storage.getFolderDialogs(FOLDER_ID_ALL, false)[1], 'the folder holds the chat the storage has').toBe(storage.getDialogOnly(100 as PeerId));
  });

  // the first page loaded again schedules the pinned chats it had (handleDialogsPinned) and saves new ones before those are handled
  test('pinned, is the one its folder holds when the object it had before is put back', () => {
    const {storage, save} = setup();
    const was = save(100, {pFlags: {pinned: true}});
    save(100, {pFlags: {pinned: true}});

    storage.pushDialog({dialog: was as any});

    expect(storage.getDialog(100 as PeerId, FOLDER_ID_ALL)[0]).toBe(storage.getDialogOnly(100 as PeerId));
  });
});
