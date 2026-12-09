import {FOLDER_ID_ALL, FOLDER_ID_ARCHIVE} from '@appManagers/constants';
import {GLOBAL_FOLDER_ID} from '@lib/storages/dialogs';
import deferredPromise from '@helpers/cancellablePromise';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import makeDialogFilter from '@/tests/helpers/dialogFilter';
import {createListeningAllChatsStorage, DIALOG_DATE as DATE} from '@/tests/helpers/dialogsStorage';

// * the chat list's first page is read from what the worker keeps (`forceLocal`), with no round trip - but only of a
// * list a page of which came from the server once. On the first start the worker may keep a chat or two saved by
// * themselves, out of their place: shown as the list's top, they would be pushed down by the real one a moment later
describe('the chat list\'s first page from what the worker keeps', () => {
  // * no page of All's own, nor of the global list, came - a page of the archive does not tell All's top either
  test.each([
    ['is the server\'s for a list no page of which was received', undefined],
    ['of All is not told by a page of the archive', {[FOLDER_ID_ARCHIVE]: {date: DATE}}]
  ])('%s', async(_, paginationOffsets) => {
    const {storage, save} = await createListeningAllChatsStorage();
    save(100, 1, DATE);
    // * as a dialog saved by itself leaves it: All is paged by the global list then
    (storage as any).dialogsOffsetDate[FOLDER_ID_ALL] = DATE;
    if(paginationOffsets) (storage as any).dialogsPaginationOffsets = paginationOffsets;
    const getTopMessages = vi.fn(async() => {
      save(200, 1, DATE + 1);
      return {isEnd: true, count: 2};
    });
    (storage as any).appMessagesManager.getTopMessages = getTopMessages;

    const page = await storage.getDialogs({filterId: FOLDER_ID_ALL, limit: 20, forceLocal: true});
    expect(getTopMessages).toHaveBeenCalledTimes(1);
    expect(page.dialogs.map((dialog) => +dialog.peerId)).toEqual([200, 100]);
  });

  test('is the kept one, however short, for a list paged before', async() => {
    const {storage, save} = await createListeningAllChatsStorage();
    save(100, 1, DATE);
    // * the page ended a second below it (its own second is not known to be whole)
    (storage as any).dialogsPaginationOffsets = {[FOLDER_ID_ALL]: {date: DATE - 1}};
    const getTopMessages = vi.fn();
    (storage as any).appMessagesManager.getTopMessages = getTopMessages;

    const page = await storage.getDialogs({filterId: FOLDER_ID_ALL, limit: 20, forceLocal: true});
    expect(getTopMessages).not.toHaveBeenCalled();
    expect(page.dialogs.map((dialog) => +dialog.peerId)).toEqual([100]);
    expect(page.isEnd).toBeFalsy();
  });

  // * a chat fetched by itself, older than where the last page reached, may have newer ones of the list missing above
  // * it: shown on the first page, it would be its last row, and the next page would be asked for from below them
  test.each([
    ['All', FOLDER_ID_ALL],
    ['the archive', FOLDER_ID_ARCHIVE]
  ])('of %s stops where the last page of it reached', async(_, folderId) => {
    const {storage, save} = await createListeningAllChatsStorage();
    (storage as any).filtersStorage.getFilters = () => ({
      [FOLDER_ID_ALL]: makeDialogFilter(FOLDER_ID_ALL, FOLDER_ID_ALL),
      [FOLDER_ID_ARCHIVE]: makeDialogFilter(FOLDER_ID_ARCHIVE, FOLDER_ID_ARCHIVE)
    });
    const fields = {folder_id: folderId};
    save(100, 1, DATE, {fields});
    save(50, 1, DATE - 5, {fields});
    (storage as any).dialogsOffsetDate[folderId] = DATE - 5;
    (storage as any).dialogsPaginationOffsets = {[folderId]: {date: DATE - 1}};
    const getTopMessages = vi.fn();
    (storage as any).appMessagesManager.getTopMessages = getTopMessages;

    const page = await storage.getDialogs({filterId: folderId, limit: 20, forceLocal: true});
    expect(getTopMessages).not.toHaveBeenCalled();
    expect(page.dialogs.map((dialog) => +dialog.peerId)).toEqual([100]);
    expect(page.isEnd).toBeFalsy();
  });

  // * the server pages by the whole cursor (date, message, chat), the kept list orders a second's chats as they were
  // * saved: a chat fetched by itself in the second of the last page's cursor may belong past it, with chats not received
  // * yet above it. The cursor's second is no part of the known top
  test('of All leaves out the second the last page ended in', async() => {
    const {storage, save} = await createListeningAllChatsStorage();
    save(100, 1, DATE);
    // * the last row of the page received - the cursor - and a chat of the same second fetched by itself after it
    save(60, 1, DATE - 5);
    save(70, 1, DATE - 5);
    (storage as any).dialogsOffsetDate[FOLDER_ID_ALL] = DATE - 5;
    (storage as any).dialogsPaginationOffsets = {[FOLDER_ID_ALL]: {date: DATE - 5, id: 1, peerId: 60}};
    const getTopMessages = vi.fn();
    (storage as any).appMessagesManager.getTopMessages = getTopMessages;

    const page = await storage.getDialogs({filterId: FOLDER_ID_ALL, limit: 20, forceLocal: true});
    expect(getTopMessages).not.toHaveBeenCalled();
    expect(page.dialogs.map((dialog) => +dialog.peerId)).toEqual([100]);
  });

  // * once All is paged it is paged by the global list, whose end waits for the archive's too: All's own end tells
  // * whether what is kept of it is all of it (the contacts under a short list wait for that end)
  test('is its end once All was loaded to its end, the archive not', async() => {
    const {storage, save} = await createListeningAllChatsStorage();
    save(100, 1, DATE);
    (storage as any).dialogsOffsetDate[FOLDER_ID_ALL] = DATE;
    (storage as any).dialogsPaginationOffsets = {[FOLDER_ID_ALL]: {date: DATE}};
    storage.setDialogsLoaded(FOLDER_ID_ALL, true);
    const getTopMessages = vi.fn();
    (storage as any).appMessagesManager.getTopMessages = getTopMessages;

    const page = await storage.getDialogs({filterId: FOLDER_ID_ALL, limit: 20, forceLocal: true});
    expect(getTopMessages).not.toHaveBeenCalled();
    expect(page.dialogs.map((dialog) => +dialog.peerId)).toEqual([100]);
    expect(page.isEnd).toBe(true);
  });

  test('is the server\'s for a list no page of which was received, however many chats are kept', async() => {
    const {storage, save} = await createListeningAllChatsStorage();
    for(let i = 0; i < 5; ++i) {
      save(100 + i, 1, DATE - i);
    }
    (storage as any).dialogsOffsetDate[FOLDER_ID_ALL] = DATE - 4;
    const getTopMessages = vi.fn(async() => {
      save(200, 1, DATE + 1);
      return {isEnd: false, count: 50};
    });
    (storage as any).appMessagesManager.getTopMessages = getTopMessages;

    // * a short screen's page, which the kept chats fill
    const page = await storage.getDialogs({filterId: FOLDER_ID_ALL, limit: 3, forceLocal: true});
    expect(getTopMessages).toHaveBeenCalledTimes(1);
    expect(page.dialogs.map((dialog) => +dialog.peerId)).toEqual([200, 100, 101]);
  });
});

describe('a chat folder\'s first page from what the worker keeps', () => {
  const FILTER_ID = 2;

  // * `filterFields`: the rest of the folder, its chats named; `filtersStorage`: what the folders' storage answers
  const setup = async(
    filterFlags: {exclude_archived?: true} = {exclude_archived: true},
    filterFields: Record<string, any> = {},
    filtersStorage: Record<string, any> = {}
  ) => {
    const context = await createListeningAllChatsStorage();
    const contacts = deferredPromise<void>();
    let filled = false;
    contacts.then(() => filled = true);
    const fillContacts = vi.fn(() => ({cached: filled, promise: contacts}));
    const getTopMessages = vi.fn(async() => ({isEnd: true, count: 0}));
    Object.assign((context.storage as any).appUsersManager, {fillContacts});
    Object.assign((context.storage as any).filtersStorage, {
      getFilter: () => ({id: FILTER_ID, pFlags: filterFlags, ...filterFields}),
      reloadMissingPeerIds: (): undefined => undefined,
      hasUnresolvedPeerIds: () => false
    }, filtersStorage);
    (context.storage as any).appMessagesManager.getTopMessages = getTopMessages;
    (context.storage as any).timeManager = {getServerTimeOffset: () => 0};
    return {...context, contacts, fillContacts, getTopMessages};
  };

  test('does not wait for the folder\'s contacts', async() => {
    const {storage, fillContacts} = await setup();
    (storage as any).dialogsPaginationOffsets = {[FOLDER_ID_ALL]: {date: DATE}};

    const page = await storage.getDialogs({filterId: FILTER_ID, limit: 20, forceLocal: true});
    expect(page.dialogs).toEqual([]);
    expect(fillContacts, 'the page after it prepares the folder').not.toHaveBeenCalled();
  });

  test('of a folder whose top is not known waits for them, then for the server', async() => {
    const {storage, contacts, getTopMessages} = await setup();

    const loading = storage.getDialogs({filterId: FILTER_ID, limit: 20, forceLocal: true});
    await Promise.resolve();
    expect(getTopMessages).not.toHaveBeenCalled();

    contacts.resolve();
    await loading;
    expect(getTopMessages).toHaveBeenCalledTimes(1);
  });

  // * a folder that takes archived chats too: its top is known only once All and the archive were both paged - a screen
  // * of kept rows with the archive never paged may lack newer archived chats that belong above them
  describe('of a folder with archived chats, a screen of them kept', () => {
    // * `archived`: of the kept rows, those of the archive, by peer
    const keepScreen = async(
      paginationOffsets: Record<number, {date: number}>,
      rows: [number, number][] = [[100, DATE], [101, DATE - 1]],
      archived: number[] = [],
      folder: Parameters<typeof setup> = [{}]
    ) => {
      const context = await setup(...folder);
      const {storage, save} = context;
      const kept = rows.map(([peerId, date]) => {
        const dialog = storage.getDialogOnly(+getPeerId(save(peerId, 1, date, {fields: archived.includes(peerId) ? {folder_id: FOLDER_ID_ARCHIVE} : {}}).peer));
        // * the folder's own index, as its list gives it
        (dialog as any).index_0 = storage.generateIndexForDialog(dialog, true);
        return dialog;
      });
      storage.getFolder(FILTER_ID).dialogs.push(...kept);
      (storage as any).dialogsPaginationOffsets = paginationOffsets;
      return context;
    };

    test('is not shown as its top while the archive was never paged', async() => {
      const {storage, contacts, fillContacts, getTopMessages} = await keepScreen({[FOLDER_ID_ALL]: {date: DATE}});

      let settled = false;
      const loading = Promise.resolve(storage.getDialogs({filterId: FILTER_ID, limit: 2, forceLocal: true})).then(() => settled = true);
      // * the page goes as any other, the folder prepared first
      await vi.waitFor(() => expect(fillContacts).toHaveBeenCalled());
      await Promise.resolve();
      expect(settled).toBe(false);
      contacts.resolve();
      await loading;
      // * and then the server: the kept screen of rows is still no top of the folder
      expect(getTopMessages).toHaveBeenCalledTimes(1);
    });

    test('is shown, unprepared, once All and the archive were paged', async() => {
      const {storage, fillContacts, getTopMessages} = await keepScreen({
        [FOLDER_ID_ALL]: {date: DATE - 2},
        [FOLDER_ID_ARCHIVE]: {date: DATE - 2}
      });

      const page = await storage.getDialogs({filterId: FILTER_ID, limit: 2, forceLocal: true});
      expect(page.dialogs.map((dialog) => +dialog.peerId)).toEqual([100, 101]);
      expect(fillContacts).not.toHaveBeenCalled();
      expect(getTopMessages).not.toHaveBeenCalled();
    });

    // * both paged, but All's page ends above an old archived chat: newer chats of All past its page may belong between
    test('is shown down to where both pages reach', async() => {
      const {storage, getTopMessages} = await keepScreen({
        [FOLDER_ID_ALL]: {date: DATE},
        [FOLDER_ID_ARCHIVE]: {date: DATE - 10}
      }, [[100, DATE + 1], [300, DATE - 3]], [300]);

      const page = await storage.getDialogs({filterId: FILTER_ID, limit: 20, forceLocal: true});
      expect(page.dialogs.map((dialog) => +dialog.peerId)).toEqual([100]);
      expect(getTopMessages).not.toHaveBeenCalled();
    });

    // * a pinned chat stands at the folder's top whatever its date: one not kept, and not reloaded yet, may belong
    // * above the kept rows
    test('with a pinned chat not kept: is shown once the pinned chats are reloaded', async() => {
      let reloaded = false;
      // * as the folders' storage does: nothing to wait for once reloaded
      const reloadMissingPeerIds = vi.fn(() => reloaded ? undefined : Promise.resolve().then(() => {
        reloaded = true;
      }));
      const {storage, contacts, getTopMessages} = await keepScreen({
        [FOLDER_ID_ALL]: {date: DATE - 2},
        [FOLDER_ID_ARCHIVE]: {date: DATE - 2}
      }, undefined, undefined, [{}, {pinned_peers: [{_: 'inputPeerUser', user_id: 400}]}, {
        reloadMissingPeerIds,
        hasUnresolvedPeerIds: () => !reloaded
      }]);
      contacts.resolve();

      const page = await storage.getDialogs({filterId: FILTER_ID, limit: 2, forceLocal: true});
      expect(reloadMissingPeerIds).toHaveBeenCalled();
      expect(reloaded, 'the pinned chats reloaded before the page').toBe(true);
      expect(page.dialogs.map((dialog) => +dialog.peerId)).toEqual([100, 101]);
      expect(getTopMessages).not.toHaveBeenCalled();
    });

    // * every chat's list loaded to its end says nothing of a pinned chat not kept: it is reloaded before the page is shown
    test('with a pinned chat not kept, every chat loaded: is shown once the pinned chats are reloaded', async() => {
      let reloaded = false;
      const reloadMissingPeerIds = vi.fn(() => reloaded ? undefined : Promise.resolve().then(() => {
        reloaded = true;
      }));
      const {storage, contacts, getTopMessages} = await keepScreen({}, undefined, undefined, [{}, {pinned_peers: [{_: 'inputPeerUser', user_id: 400}]}, {
        reloadMissingPeerIds,
        hasUnresolvedPeerIds: () => !reloaded
      }]);
      storage.setDialogsLoaded(FOLDER_ID_ALL, true);
      storage.setDialogsLoaded(FOLDER_ID_ARCHIVE, true);
      expect(storage.isDialogsLoaded(GLOBAL_FOLDER_ID)).toBe(true);
      contacts.resolve();

      const page = await storage.getDialogs({filterId: FILTER_ID, limit: 2, forceLocal: true});
      expect(reloaded, 'the pinned chats reloaded before the page').toBe(true);
      expect(page.dialogs.map((dialog) => +dialog.peerId)).toEqual([100, 101]);
      expect(getTopMessages).not.toHaveBeenCalled();
    });

    // * a chat named among the folder's is its own archived or not: the archive's chats count, even where it leaves the
    // * archived ones out
    test('leaving the archived chats out but naming chats of its own: is not shown as its top while the archive was never paged', async() => {
      const {storage, contacts, getTopMessages} = await keepScreen({
        [FOLDER_ID_ALL]: {date: DATE - 1}
      }, undefined, undefined, [{exclude_archived: true}, {include_peers: [{_: 'inputPeerUser', user_id: 400}]}]);
      contacts.resolve();

      await storage.getDialogs({filterId: FILTER_ID, limit: 2, forceLocal: true});
      expect(getTopMessages).toHaveBeenCalledTimes(1);
    });

    test('leaving the archived chats out, naming none: is shown once All was paged', async() => {
      const {storage, getTopMessages} = await keepScreen({
        [FOLDER_ID_ALL]: {date: DATE - 2}
      }, undefined, undefined, [{exclude_archived: true}]);

      const page = await storage.getDialogs({filterId: FILTER_ID, limit: 2, forceLocal: true});
      expect(page.dialogs.map((dialog) => +dialog.peerId)).toEqual([100, 101]);
      expect(getTopMessages).not.toHaveBeenCalled();
    });

    test('is the server\'s when nothing kept is above where both pages reach', async() => {
      const {storage, contacts, getTopMessages} = await keepScreen({
        [FOLDER_ID_ALL]: {date: DATE},
        [FOLDER_ID_ARCHIVE]: {date: DATE - 10}
      }, [[300, DATE - 3]], [300]);
      contacts.resolve();

      await storage.getDialogs({filterId: FILTER_ID, limit: 20, forceLocal: true});
      expect(getTopMessages).toHaveBeenCalledTimes(1);
    });
  });
});
