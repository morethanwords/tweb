// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/workersAndSidebars';
import '@helpers/peerIdPolyfill';
import setupDialogList from '@/tests/helpers/dialogList';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import type {Mock} from 'vitest';
import deferredPromise, {CancellablePromise} from '@helpers/cancellablePromise';

type Dialog = {
  _?: string,
  id?: number,
  peerId: PeerId,
  index_0: number,
  unread_count: number,
  top_message: number,
  ttl_period?: number,
  folder_id?: number,
  pFlags?: {hidden?: true},
  notify_settings?: {mute_until?: number}
};
type Row = {
  peerId: PeerId,
  painted: Dialog,
  destroy: ReturnType<typeof vi.fn>,
  dom: {avatarEl: {setAutoDeletePeriod: ReturnType<typeof vi.fn>}}
};
type Item = {id: PeerId, index: number, value: {type: 'dialog', value: Row}};

const peer = (userId: number) => (userId as UserId).toPeerId(false);
const peerIds = [1, 2, 3].map(peer);
const dialogOf = (peerId: PeerId, rest?: Partial<Dialog>): Dialog => ({peerId, index_0: +peerId, unread_count: 5, top_message: 10, ...rest});
const cached = (): Dialog[] => peerIds.map((peerId) => dialogOf(peerId));

type Page = {dialogs: Dialog[], isEnd?: boolean, fetched: CancellablePromise<void>};

type ListOptions = {
  create?: (appDialogsManager: any) => any,
  getDialogKey?: (dialog: Dialog) => any,
  isMainList?: boolean
};

async function setup({create, getDialogKey = (dialog) => dialog.peerId, isMainList}: ListOptions = {}) {
  const workerDialogs = new Map<PeerId, Dialog>();
  const buildGates = new Map<PeerId, CancellablePromise<void>>();
  const items = new Map<PeerId, Item>();
  const rows: Row[] = [];
  const pages: Page[] = [];
  const paint = async({dialog, dialogElement}: {dialog: Dialog, dialogElement: Row}) => {
    dialogElement.painted = dialog;
  };
  const setLastMessageN = vi.fn(paint);
  const setUnreadMessagesN = vi.fn(paint);
  const appDialogsManager: any = {isFirstDialogsLoad: false, setLastMessageN, setUnreadMessagesN};

  const {list, sortedList} = await setupDialogList({
    create: create && (() => create(appDialogsManager)),
    sortedList: {
      getAllDialogElementsMap: () => new Map([...items].map(([key, item]) => [key, item.value.value])),
      totalCount: 0,
      totalCountOffset: 0,
      indexKey: 'index_0',
      itemSize: 72,
      managers: {dialogsStorage: {getDialogIndex: async(peerId: PeerId) => workerDialogs.get(peerId)?.index_0}},
      virtualList: {
        has: (key: PeerId) => items.has(key),
        get: (key: PeerId) => items.get(key)?.value,
        addItems: (added: Item[]) => added.forEach((item) => items.set(item.id, item)),
        updateItem: (key: PeerId, index: number) => items.get(key)!.index = index,
        removeItem: (key: PeerId) => items.delete(key),
        removePinnedItem: (): boolean => false,
        sortedItems: () => [...items.values()].sort((a, b) => b.index - a.index),
        setWasAtLeastOnceFetched: () => {},
        setTotalCount: () => {},
        itemsLength: () => items.size
      },
      createItemForKey: async(key: PeerId, dialog?: Dialog) => {
        const resolved = dialog ?? workerDialogs.get(key)!;
        await buildGates.get(key);
        const row: Row = {peerId: key, painted: resolved, destroy: vi.fn(), dom: {avatarEl: {setAutoDeletePeriod: vi.fn()}}};
        rows.push(row);
        return {id: key, index: resolved.index_0, value: {type: 'dialog', value: row}};
      }
    },
    list: {
      hasReachedTheEnd: true,
      appDialogsManager,
      getDialogKey,
      dialogsFetcher: async() => {
        const page = pages.shift()!;
        await page.fetched;
        return {dialogs: page.dialogs, count: page.dialogs.length, isEnd: page.isEnd ?? true};
      }
    }
  });
  appDialogsManager.xd = list;
  if(isMainList) {
    Object.defineProperty(sortedList, 'isMainList', {value: true});
  }

  const askPage = (dialogs: Dialog[], isEnd?: boolean) => {
    const fetched = deferredPromise<void>();
    pages.push({dialogs, isEnd, fetched});
    const loading = list.loadDialogsInner({offsetIndex: 0, canFinish: () => true});
    return {loading, fetch: () => (fetched.resolve(), loading)};
  };

  const loadPage = async(dialogs: Dialog[], meanwhile?: () => void) => {
    const page = askPage(dialogs);
    meanwhile?.();
    await page.fetch();
  };

  const row = (peerId: PeerId) => items.get(peerId)?.value.value;

  return {list, sortedList, items, rows, row, workerDialogs, buildGates, pages, askPage, loadPage, setLastMessageN, setUnreadMessagesN, appDialogsManager};
}

function askHeldPage(context: Awaited<ReturnType<typeof setup>>, dialogs: Dialog[], key: any) {
  const gate = deferredPromise<void>();
  context.buildGates.set(key, gate);
  const loading = context.askPage(dialogs, false).fetch();
  return {loading, release: () => (gate.resolve(), loading)};
}

async function setupLoaded(options?: ListOptions, dialogs = cached()) {
  const context = await setup(options);
  await context.loadPage(dialogs);
  expect(context.rows).toHaveLength(dialogs.length);
  context.setLastMessageN.mockClear();
  return context;
}

describe('chat lists: an event while a page is on its way', () => {
  test('to a row the list holds: the row keeps what the event painted', async() => {
    const {list, items, row, loadPage, setLastMessageN, workerDialogs} = await setupLoaded();
    const held = row(peerIds[0])!;

    const fresh = dialogOf(peerIds[0], {unread_count: 7, top_message: 12, index_0: 200});
    workerDialogs.set(peerIds[0], fresh);
    const stale = dialogOf(peerIds[0], {unread_count: 6, top_message: 11, index_0: 100});
    await loadPage([stale], () => list.updateDialog(fresh));

    expect(setLastMessageN).toHaveBeenCalledTimes(1);
    expect(row(peerIds[0])).toBe(held);
    expect(held.painted).toBe(fresh);
    await vi.waitFor(() => expect(items.get(peerIds[0])!.index).toBe(200));
  });

  test('to a chat the first page brings: its new row is built with what the event brought, in its place', async() => {
    const {list, sortedList, items, row, loadPage, rows} = await setup();
    list.hasReachedTheEnd = false;
    const add = vi.spyOn(sortedList, 'add');

    const page = cached();
    const fresh = dialogOf(peerIds[2], {unread_count: 0, top_message: 11, index_0: 300});
    await loadPage(page, () => list.updateDialog(fresh));

    expect(add, 'no row goes in before the page').not.toHaveBeenCalled();
    expect(rows).toHaveLength(3);
    expect([...items.keys()].sort()).toEqual([...peerIds].sort());
    expect(row(peerIds[2])!.painted).toBe(fresh);
    expect(items.get(peerIds[2])!.index).toBe(300);
    expect(row(peerIds[0])!.painted).toBe(page[0]);
  });

  test('to a chat of a page whose rows are being built: the event wins over the page\'s copy', async() => {
    const context = await setupLoaded();
    const {list, items, row} = context;
    list.hasReachedTheEnd = false;

    const [p4, p5] = [peer(4), peer(5)];
    const page = askHeldPage(context, [dialogOf(p4, {index_0: 0.4}), dialogOf(p5, {index_0: 0.5})], p4);

    const fresh = dialogOf(p4, {index_0: 0.4, unread_count: 0, top_message: 11});
    list.updateDialog(fresh);
    expect(items.has(p4)).toBe(false);

    await page.release();
    expect(row(p4)!.painted).toBe(fresh);
    expect(row(p5)!.painted.unread_count).toBe(5);
  });

  test('to a chat of a page whose rows are being built: the row goes in only once the event\'s preview is painted', async() => {
    const context = await setupLoaded();
    const {list, items, row, setLastMessageN} = context;
    list.hasReachedTheEnd = false;

    const [p4, p5] = [peer(4), peer(5)];
    const page = askHeldPage(context, [dialogOf(p4, {index_0: 0.4}), dialogOf(p5, {index_0: 0.5})], p4);

    const painted = deferredPromise<void>();
    setLastMessageN.mockImplementationOnce(async({dialog, dialogElement}) => {
      await painted;
      dialogElement.painted = dialog;
    });
    const fresh = dialogOf(p4, {index_0: 0.4, unread_count: 0, top_message: 11});
    list.updateDialog(fresh);

    const loading = page.release();
    for(let i = 0; i < 10; ++i) await Promise.resolve();
    expect(items.has(p4), 'not in with the preview the event replaced').toBe(false);

    painted.resolve();
    await loading;
    expect(row(p4)!.painted).toBe(fresh);
    expect(items.get(p4)!.index).toBe(0.4);
    expect(row(p5)!.painted.unread_count).toBe(5);
  });

  test('to a chat of a page whose rows are being built, twice: the row goes in with the latest preview', async() => {
    const context = await setupLoaded();
    const {list, items, row, setLastMessageN} = context;
    list.hasReachedTheEnd = false;

    const p4 = peer(4);
    const page = askHeldPage(context, [dialogOf(p4, {index_0: 0.4})], p4);

    const painted = deferredPromise<void>();
    setLastMessageN.mockImplementationOnce(async({dialog, dialogElement}) => {
      await painted;
      dialogElement.painted = dialog;
    });
    list.updateDialog(dialogOf(p4, {index_0: 0.4, unread_count: 1, top_message: 11}));

    const loading = page.release();
    for(let i = 0; i < 10; ++i) await Promise.resolve();
    const latest = dialogOf(p4, {index_0: 0.4, unread_count: 2, top_message: 12});
    list.updateDialog(latest);
    expect(items.has(p4)).toBe(false);

    painted.resolve();
    await loading;
    expect(row(p4)!.painted).toBe(latest);
  });

  test('to a chat of a page whose rows are painted already, right before the page goes in: the row goes in painted with it', async() => {
    const context = await setupLoaded();
    const {list, row} = context;
    list.hasReachedTheEnd = false;

    const p4 = peer(4);
    const fresh = dialogOf(p4, {index_0: 0.4, unread_count: 0, top_message: 11});
    const paintBuiltRows = list.paintBuiltRows;
    list.paintBuiltRows = async function(...args: any[]) {
      await paintBuiltRows.apply(this, args);
      list.updateDialog(fresh);
    };

    const page = askHeldPage(context, [dialogOf(p4, {index_0: 0.4})], p4);
    await page.release();
    expect(row(p4)!.painted, 'what it shows is what it is said to show').toBe(fresh);
  });

  test('that moves a row the page has under the list\'s last row: the row comes back once the page reaches its place', async() => {
    const context = await setupLoaded();
    const {list, items, rows, row, workerDialogs} = context;
    list.hasReachedTheEnd = false;

    const [p4, p5] = [peer(4), peer(5)];
    const page = askHeldPage(context, [...cached(), dialogOf(p4, {index_0: 0.4}), dialogOf(p5, {index_0: 0.5})], p4);
    await vi.waitFor(() => expect(rows.some((row) => row.peerId === p5)).toBe(true));

    const moved = dialogOf(peerIds[2], {index_0: 0.45, top_message: 11});
    workerDialogs.set(peerIds[2], moved);
    list.updateDialog(moved);
    expect(items.has(peerIds[2])).toBe(false);

    await page.release();
    await vi.waitFor(() => expect(items.has(peerIds[2])).toBe(true));
    expect(items.get(peerIds[2])!.index).toBe(0.45);
    expect(row(peerIds[2])!.painted).toEqual(moved);
  });

  test('that takes a chat away: the page does not bring it back', async() => {
    const {list, items, loadPage, row} = await setupLoaded();

    await loadPage(cached(), () => list.dropDialog(peerIds[1]));

    expect(items.has(peerIds[1])).toBe(false);
    expect(row(peerIds[0])).toBeDefined();
  });

  test('that takes a chat away before the first page: its row is not built into the list', async() => {
    const {list, items, rows, loadPage} = await setup();

    await loadPage(cached(), () => list.dropDialog(peerIds[1]));

    expect([...items.keys()].sort()).toEqual([peerIds[0], peerIds[2]].sort());
    const discarded = rows.find((row) => row.peerId === peerIds[1])!;
    expect(discarded.destroy).toHaveBeenCalledTimes(1);
  });

  test('about a chat the first page does not have: it comes in after the page, from the worker', async() => {
    const {list, items, row, loadPage, workerDialogs} = await setup();

    const p4 = peer(4);
    const fresh = dialogOf(p4, {index_0: 400});
    workerDialogs.set(p4, fresh);
    await loadPage(cached(), () => list.updateDialog(fresh));

    await vi.waitFor(() => expect(items.has(p4)).toBe(true));
    expect(row(p4)!.painted).toEqual(fresh);
    expect(items.size).toBe(4);
  });

  test('about a chat the first page does not have, taken away while its row is built after the page: it does not come in', async() => {
    const {list, items, rows, loadPage, workerDialogs, buildGates} = await setup();

    const p4 = peer(4);
    const fresh = dialogOf(p4, {index_0: 400});
    workerDialogs.set(p4, fresh);
    const gate = deferredPromise<void>();
    buildGates.set(p4, gate);
    await loadPage(cached(), () => list.updateDialog(fresh));
    expect(items.size).toBe(3);

    list.dropDialog(p4);
    gate.resolve();
    await vi.waitFor(() => expect(rows.find((row) => row.peerId === p4)?.destroy).toHaveBeenCalledTimes(1));
    expect(items.has(p4)).toBe(false);
    expect(items.size).toBe(3);
  });

  test('about a chat whose row a page builds, the event\'s own row done after the page: the page\'s row stays, the other goes', async() => {
    const context = await setupLoaded();
    const {list, items, rows, row, workerDialogs, buildGates} = context;

    const p4 = peer(4);
    const createItemForKey = vi.spyOn(context.sortedList, 'createItemForKey');
    const page = askHeldPage(context, [...cached(), dialogOf(p4, {index_0: 400})], p4);
    await vi.waitFor(() => expect(createItemForKey.mock.calls.some(([key]) => key === p4)).toBe(true));

    const eventGate = deferredPromise<void>();
    buildGates.set(p4, eventGate);
    const fresh = dialogOf(p4, {index_0: 400, top_message: 12});
    workerDialogs.set(p4, fresh);
    list.updateDialog(fresh);

    await page.release();
    const pageRow = row(p4)!;
    expect(pageRow.painted).toBe(fresh);

    eventGate.resolve();
    await vi.waitFor(() => expect(rows.filter((row) => row.peerId === p4)).toHaveLength(2));
    const eventRow = rows.find((row) => row.peerId === p4 && row !== pageRow)!;
    await vi.waitFor(() => expect(eventRow.destroy).toHaveBeenCalledTimes(1));
    expect(row(p4)).toBe(pageRow);
  });

  test('about a chat under the list\'s rows, twice while its row is built: it comes in once, with the latest', async() => {
    const {list, items, rows, row, workerDialogs, buildGates} = await setupLoaded();

    const p4 = peer(4);
    const first = dialogOf(p4, {index_0: 400});
    workerDialogs.set(p4, first);
    const gate = deferredPromise<void>();
    buildGates.set(p4, gate);
    list.updateDialog(first);

    const second = dialogOf(p4, {index_0: 500, top_message: 12});
    workerDialogs.set(p4, second);
    list.updateDialog(second);
    gate.resolve();

    await vi.waitFor(() => expect(rows.filter((row) => row.peerId === p4)).toHaveLength(2));
    await vi.waitFor(() => expect(items.has(p4)).toBe(true));
    expect(row(p4)!.painted).toEqual(second);
    expect(rows.filter((row) => row.peerId === p4 && row.destroy.mock.calls.length)).toHaveLength(1);
  });
});

describe('chat lists: a page newer than a row', () => {
  test('paints it in place - what an event painted before the page was asked for included', async() => {
    const {list, items, row, loadPage, setLastMessageN, rows} = await setupLoaded();
    const held = row(peerIds[0])!;

    list.updateDialog(dialogOf(peerIds[0], {unread_count: 7, top_message: 11}));
    expect(held.painted.unread_count).toBe(7);
    setLastMessageN.mockClear();

    const page = cached();
    page[0] = dialogOf(peerIds[0], {unread_count: 0, top_message: 12, index_0: 100});
    await loadPage(page);

    expect(rows, 'no row is built again').toHaveLength(3);
    expect(row(peerIds[0])).toBe(held);
    expect(held.painted).toBe(page[0]);
    expect(setLastMessageN, 'the rows the page has as they are painted are left alone').toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(items.get(peerIds[0])!.index).toBe(100));
    rows.forEach((row) => expect(row.destroy).not.toHaveBeenCalled());
  });

  test('asked for later and come first: a page asked for before it, coming after it, does not paint over it', async() => {
    const {items, row, askPage} = await setupLoaded();
    const held = row(peerIds[0])!;

    const olderDialogs = cached();
    olderDialogs[0] = dialogOf(peerIds[0], {unread_count: 6, top_message: 11, index_0: 100});
    const older = askPage(olderDialogs);
    const newerDialogs = cached();
    newerDialogs[0] = dialogOf(peerIds[0], {unread_count: 0, top_message: 12, index_0: 200});
    const newer = askPage(newerDialogs);

    await newer.fetch();
    expect(held.painted).toBe(newerDialogs[0]);
    await older.fetch();

    expect(row(peerIds[0])).toBe(held);
    expect(held.painted, 'the unread count does not go back').toBe(newerDialogs[0]);
    await vi.waitFor(() => expect(items.get(peerIds[0])!.index).toBe(200));
  });
});

describe('chat lists: the refetch of the first page', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test('paints what it has newer, and keeps what an event brought while it was on its way', async() => {
    vi.useFakeTimers();
    const {list, row, pages, appDialogsManager, setLastMessageN, rows} = await setup();
    appDialogsManager.isFirstDialogsLoad = true;

    const first = deferredPromise<void>();
    first.resolve();
    pages.push({dialogs: cached(), fetched: first});
    await list.loadDialogsInner({offsetIndex: 0, canFinish: () => true});
    expect(rows).toHaveLength(3);
    setLastMessageN.mockClear();

    const refetched = deferredPromise<void>();
    const refetch = cached();
    refetch[0] = dialogOf(peerIds[0], {unread_count: 6, top_message: 11});
    refetch[1] = dialogOf(peerIds[1], {unread_count: 0, top_message: 11});
    pages.push({dialogs: refetch, fetched: refetched});
    await vi.advanceTimersByTimeAsync(500);
    expect(pages, 'the refetch is on its way').toHaveLength(0);

    const fresh = dialogOf(peerIds[0], {unread_count: 9, top_message: 12});
    list.updateDialog(fresh);
    refetched.resolve();
    await vi.advanceTimersByTimeAsync(0);

    expect(rows, 'no row is built again').toHaveLength(3);
    expect(row(peerIds[0])!.painted, 'the event is newer than the refetch').toBe(fresh);
    expect(row(peerIds[1])!.painted, 'the refetch is newer than the cached page').toBe(refetch[1]);
    expect(row(peerIds[2])!.painted).toEqual(cached()[2]);
    expect(setLastMessageN).toHaveBeenCalledTimes(2);
  });
});

describe('chat lists: what an event changes of a row being built', () => {
  const forumPeerId = (1001 as ChatId).toPeerId(true);
  const topicOf = (id: number, rest?: Partial<Dialog>): Dialog => ({
    _: 'forumTopic',
    id,
    peerId: forumPeerId,
    index_0: id,
    unread_count: 5,
    top_message: 10,
    ...rest
  });

  const setupTopics = async(page?: Dialog[]) => {
    const [{default: rootScope}, {AutonomousForumTopicList}] = await Promise.all([
      import('@lib/rootScope'),
      import('@components/autonomousDialogList/forumTopics')
    ]);

    const context = await setupLoaded({
      create: (appDialogsManager) => new AutonomousForumTopicList({peerId: forumPeerId, appDialogsManager}),
      getDialogKey: (dialog) => dialog.id
    }, page ?? [topicOf(3), topicOf(2)]);
    if(!page) context.list.hasReachedTheEnd = false;
    return {...context, rootScope};
  };

  test('a topic read elsewhere: its row is built read', async() => {
    const context = await setupTopics();
    const {rootScope, row, list} = context;
    const page = askHeldPage(context, [topicOf(1)], 1);

    const read = topicOf(1, {unread_count: 0});
    rootScope.dispatchEventSingle('dialog_unread', {peerId: forumPeerId, dialog: read as any});
    await page.release();

    expect(row(1)!.painted).toBe(read);
    list.listenerSetter.removeAll();
  });

  test('a chat opened, then read, while its row is built: the row is built marked the open one', async() => {
    const context = await setupLoaded();
    const {list, row} = context;
    list.hasReachedTheEnd = false;
    const p4 = peer(4);
    const page = askHeldPage(context, [dialogOf(p4, {index_0: 0.4})], p4);

    const active = new Set<Row>();
    list.noteRowsChange('active', (key: PeerId, dialogElement: Row) => active.add(dialogElement));
    const read = dialogOf(p4, {index_0: 0.4, unread_count: 0});
    list.updateDialog(read);
    await page.release();

    expect(row(p4)!.painted).toBe(read);
    expect(active.has(row(p4)!)).toBe(true);
  });

  test('a forum muted: a topic row being built takes the mute', async() => {
    const context = await setupTopics();
    const {rootScope, row, list, setUnreadMessagesN} = context;
    const muted = topicOf(1, {unread_count: 1});
    list.managers = {dialogsStorage: {getForumTopic: vi.fn(async() => muted)}};
    const page = askHeldPage(context, [topicOf(1)], 1);

    rootScope.dispatchEventSingle('dialog_notify_settings', {_: 'dialog', peerId: forumPeerId} as any);
    await page.release();

    await vi.waitFor(() => expect(row(1)!.painted).toBe(muted));
    expect(setUnreadMessagesN.mock.calls.map(([{dialogElement}]) => dialogElement.peerId)).toContain(1);
    list.listenerSetter.removeAll();
  });

  test('a hidden topic the page brings: its unread and its mute changing keep its row', async() => {
    const general = topicOf(1, {index_0: 10, pFlags: {hidden: true}});
    const {rootScope, row, list} = await setupTopics([general, topicOf(3), topicOf(2)]);

    const read = {...general, unread_count: 0};
    rootScope.dispatchEventSingle('dialog_unread', {peerId: forumPeerId, dialog: read as any});
    expect(row(1)?.painted).toBe(read);

    const muted = {...read, notify_settings: {mute_until: 1}};
    rootScope.dispatchEventSingle('dialog_notify_settings', muted as any);
    expect(row(1)?.painted).toBe(muted);
    list.listenerSetter.removeAll();
  });

  const setupChats = async() => {
    const [{default: rootScope}, {AutonomousDialogList}, {AutonomousDialogListBase}, {FOLDER_ID_ARCHIVE}] = await Promise.all([
      import('@lib/rootScope'),
      import('@components/autonomousDialogList/dialogs'),
      import('@components/autonomousDialogList/base'),
      import('@appManagers/constants')
    ]);

    const context = await setupLoaded({
      create: (appDialogsManager) => {
        const list = new AutonomousDialogList({filterId: FOLDER_ID_ARCHIVE, appDialogsManager} as any);
        (list as any).loadDialogsInner = AutonomousDialogListBase.prototype['loadDialogsInner'];
        return list;
      },
      isMainList: true
    });
    return {...context, rootScope};
  };

  test('the auto-delete timer changed: a row being built takes the new one', async() => {
    const context = await setupChats();
    const {rootScope, row, list} = context;
    list.hasReachedTheEnd = false;
    const p4 = peer(4);
    const page = askHeldPage(context, [dialogOf(p4, {_: 'dialog', index_0: 0.4, ttl_period: 86400})], p4);

    rootScope.dispatchEventSingle('auto_delete_period_update', {peerId: p4, period: 0});
    await page.release();

    const {setAutoDeletePeriod} = row(p4)!.dom.avatarEl;
    expect(setAutoDeletePeriod.mock.lastCall).toEqual([undefined]);
    list.listenerSetter.removeAll();
  });

  const paintWithTimerKept = async() => {
    const context = await setupChats();
    const {rootScope, askPage, setLastMessageN} = context;
    const page: Dialog[] = cached().map((dialog) => ({...dialog, _: 'dialog'}));
    page[0] = dialogOf(peerIds[0], {_: 'dialog', top_message: 12});
    const loading = askPage(page);

    rootScope.dispatchEventSingle('auto_delete_period_update', {peerId: peerIds[0], period: 3600});
    const painting = deferredPromise<void>();
    setLastMessageN.mockImplementationOnce(async({dialog, dialogElement}) => {
      await painting;
      dialogElement.painted = dialog;
    });
    await loading.fetch();
    return {...context, page, painting};
  };

  test('the auto-delete timer cleared while a row is painted: the change kept from before does not put it back', async() => {
    const {rootScope, row, list, page, painting} = await paintWithTimerKept();

    rootScope.dispatchEventSingle('auto_delete_period_update', {peerId: peerIds[0], period: 0});
    const {setAutoDeletePeriod} = row(peerIds[0])!.dom.avatarEl;
    expect(setAutoDeletePeriod.mock.lastCall).toEqual([undefined]);

    painting.resolve();
    await vi.waitFor(() => expect(row(peerIds[0])!.painted).toBe(page[0]));
    await Promise.resolve();
    expect(setAutoDeletePeriod.mock.lastCall).toEqual([undefined]);
    list.listenerSetter.removeAll();
  });

  test('the auto-delete timer kept for a row being painted: a newer page painting the row meanwhile wins', async() => {
    const {row, list, loadPage, painting} = await paintWithTimerKept();

    const newer: Dialog[] = cached().map((dialog) => ({...dialog, _: 'dialog'}));
    newer[0] = dialogOf(peerIds[0], {_: 'dialog', top_message: 13, ttl_period: 7200});
    await loadPage(newer);
    const {setAutoDeletePeriod} = row(peerIds[0])!.dom.avatarEl;
    expect(setAutoDeletePeriod.mock.lastCall).toEqual([7200]);

    painting.resolve();
    await painting;
    await Promise.resolve();
    expect(setAutoDeletePeriod.mock.lastCall).toEqual([7200]);
    list.listenerSetter.removeAll();
  });

  test.each([
    ['the list cleared (another folder, an account switch)', (context: Awaited<ReturnType<typeof paintWithTimerKept>>) => {
      context.sortedList.virtualList.clear = () => context.items.clear();
      context.list.clear();
    }],
    ['the row replaced by another of the same chat', (context: Awaited<ReturnType<typeof paintWithTimerKept>>) => {
      const item = context.items.get(peerIds[0])!;
      context.items.set(peerIds[0], {...item, value: {...item.value, value: {...item.value.value}}});
    }],
    ['the tab switching to another account', async() => {
      const {setAccountSwitchingTo, getCurrentAccount} = await import('@lib/accounts/getCurrentAccount');
      setAccountSwitchingTo(getCurrentAccount() === 1 ? 2 : 1);
      onTestFinished(() => setAccountSwitchingTo(undefined));
    }]
  ])('the auto-delete timer kept for a row being painted, %s meanwhile: not replayed', async(_, letGo) => {
    const context = await paintWithTimerKept();
    const {row, list, painting} = context;
    const painted = row(peerIds[0])!;
    const {setAutoDeletePeriod} = painted.dom.avatarEl;
    const calls = setAutoDeletePeriod.mock.calls.length;

    await letGo(context);
    painting.resolve();
    await painting;
    await Promise.resolve();
    expect(setAutoDeletePeriod.mock.calls.length).toBe(calls);
    list.listenerSetter.removeAll();
  });

  test('the auto-delete timer kept for a row being painted: replayed once the painting ends', async() => {
    const {row, list, painting} = await paintWithTimerKept();
    painting.resolve();
    await painting;
    await Promise.resolve();
    expect(row(peerIds[0])!.dom.avatarEl.setAutoDeletePeriod.mock.lastCall).toEqual([3600]);
    list.listenerSetter.removeAll();
  });

  test('the auto-delete timer of a row a newer page repaints is the page\'s', async() => {
    const {row, loadPage, list} = await setupChats();
    const page: Dialog[] = cached().map((dialog) => ({...dialog, _: 'dialog'}));
    page[0] = dialogOf(peerIds[0], {_: 'dialog', ttl_period: 3600, top_message: 12});
    await loadPage(page);

    expect(row(peerIds[0])!.dom.avatarEl.setAutoDeletePeriod.mock.lastCall).toEqual([3600]);
    list.listenerSetter.removeAll();
  });
});

type HeldContext = Awaited<ReturnType<typeof setup>> & {
  placeholder: {detach: Mock, remove: Mock},
  createPlaceholder: Mock,
  shown: CancellablePromise<void>,
  delay: number
};

async function archiveListMaker() {
  const [{AutonomousDialogList}, {FOLDER_ID_ARCHIVE}] = await Promise.all([
    import('@components/autonomousDialogList/dialogs'),
    import('@appManagers/constants')
  ]);

  return (appDialogsManager: any) => Object.assign(new AutonomousDialogList({filterId: FOLDER_ID_ARCHIVE, appDialogsManager} as any), {
    ensureArchiveDialogHydrated: async() => {},
    scheduleCommunityProjection: async() => {}
  });
}

const holdUnseen = (context: Awaited<ReturnType<typeof setup>>) => {
  const placeholder = {detach: vi.fn(), remove: vi.fn()};
  const createPlaceholder = context.list.createPlaceholder = vi.fn(() => placeholder);
  const shown = deferredPromise<void>();
  context.list.placeholderUntilShown(shown, () => true);
  return {placeholder, createPlaceholder, shown};
};

const heldSkeletonTests = (setupList: () => Promise<HeldContext>) => {
  test('its page came first: the skeleton comes once it is late, and goes when the list is shown', async() => {
    const {loadPage, list, placeholder, createPlaceholder, shown, delay} = await setupList();
    await loadPage(cached());
    expect(createPlaceholder).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(delay);
    expect(createPlaceholder).toHaveBeenCalledTimes(1);
    expect(placeholder.detach, 'the rows under it are not seen').not.toHaveBeenCalled();

    shown.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(placeholder.detach, 'no skeleton is left over the list').toHaveBeenCalledWith(3);
    list.listenerSetter?.removeAll();
  });

  test('its page came late: the page does not take the skeleton away while the list is unseen', async() => {
    const {askPage, list, placeholder, createPlaceholder, shown, delay} = await setupList();
    const page = askPage(cached());
    await vi.advanceTimersByTimeAsync(delay);
    expect(createPlaceholder).toHaveBeenCalledTimes(1);

    await page.fetch();
    await vi.advanceTimersByTimeAsync(0);
    expect(placeholder.detach, 'the column is not left blank').not.toHaveBeenCalled();

    shown.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(placeholder.detach).toHaveBeenCalledWith(3);
    list.listenerSetter?.removeAll();
  });
};

describe('chat lists: a list held unseen', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const setupHeld = async() => {
    vi.useFakeTimers();
    const {DIALOGS_PLACEHOLDER_DELAY} = await import('@components/autonomousDialogList/base');
    const context = await setup();
    return {...context, ...holdUnseen(context), delay: DIALOGS_PLACEHOLDER_DELAY};
  };

  heldSkeletonTests(setupHeld);

  test('shown before it is late: no skeleton', async() => {
    const {loadPage, createPlaceholder, shown, delay} = await setupHeld();
    await loadPage(cached());
    shown.resolve();
    await vi.advanceTimersByTimeAsync(delay);
    expect(createPlaceholder).not.toHaveBeenCalled();
  });
});

describe('chat lists: the start\'s list held unseen', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  const setupStart = async() => {
    vi.useFakeTimers();
    const [create, {DIALOGS_PLACEHOLDER_DELAY}] = await Promise.all([
      archiveListMaker(),
      import('@components/autonomousDialogList/base')
    ]);

    const context = await setup({create, isMainList: true});
    Object.assign(context.sortedList, {clear: () => context.items.clear(), blockAnimation: () => noop});
    const held = holdUnseen(context);
    context.list.clear();
    context.list.loadedDialogsAtLeastOnce = false;
    context.appDialogsManager.isFirstDialogsLoad = true;
    return {...context, ...held, delay: DIALOGS_PLACEHOLDER_DELAY};
  };

  const noop = () => {};

  heldSkeletonTests(setupStart);
});

describe('chat lists: a selected chat whose row goes away', () => {
  let opened: any;

  afterEach(() => {
    opened.middlewareHelper.destroy();
    opened.listenerSetter.removeAll();
  });

  const setupSelected = async() => {
    stubBrowserGlobals();
    const inArchive = {folder_id: 1};
    const [create, {AutonomousDialogListBase}] = await Promise.all([
      archiveListMaker(),
      import('@components/autonomousDialogList/base')
    ]);
    const context = await setupLoaded({
      create: (appDialogsManager) => opened = Object.assign(create(appDialogsManager), {
        loadDialogsInner: AutonomousDialogListBase.prototype['loadDialogsInner']
      })
    }, peerIds.map((peerId) => dialogOf(peerId, inArchive)));
    const deselectKey = vi.fn();
    context.appDialogsManager.selection = {deselectKey};
    return {...context, inArchive, deselectKey};
  };

  test('leaves the selection once it is not of the list: moved to another folder on another device', async() => {
    const {list, row, deselectKey} = await setupSelected();
    list.updateDialog(dialogOf(peerIds[1], {folder_id: 0}));
    expect(row(peerIds[1])).toBeUndefined();
    expect(deselectKey).toHaveBeenCalledExactlyOnceWith(peerIds[1]);
  });

  test('stays selected when it only went below the rows loaded', async() => {
    const {list, row, inArchive, deselectKey} = await setupSelected();
    list.hasReachedTheEnd = false;
    list.updateDialog(dialogOf(peerIds[2], {...inArchive, index_0: 0}));
    expect(row(peerIds[2])).toBeUndefined();
    expect(deselectKey).not.toHaveBeenCalled();
  });
});

describe('chat lists: left open over midnight', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test('a chat of the day before shows the day, not the time', async() => {
    stubBrowserGlobals();
    const create = await archiveListMaker();
    const date = new Date(2026, 10, 10, 21, 30);
    vi.useFakeTimers({toFake: ['Date']});
    vi.setSystemTime(new Date(2026, 10, 10, 22, 0));

    const list: any = create({});
    const lastTimeSpan = document.createElement('span');
    lastTimeSpan.textContent = '21:30';
    const dom = {lastTimeSpan, lastTimeDate: date.getTime() / 1000};
    list.sortedList = {getAllDialogElementsMap: () => new Map([[peerIds[0], {dom}]])};

    vi.setSystemTime(new Date(2026, 10, 11, 9, 0));
    window.dispatchEvent(new Event('focus'));
    expect(lastTimeSpan.textContent).not.toBe('');
    expect(lastTimeSpan.textContent).not.toContain('30');
    list.middlewareHelper.destroy();
    list.listenerSetter.removeAll();
  });
});

describe('chat lists: a row showing a streamed answer', () => {
  const setupStreamed = async() => {
    stubBrowserGlobals();
    const [create, {SNAPSHOT_SKIP_CLASS}, {default: rootScope}, {setPromiseMiddleware}] = await Promise.all([
      archiveListMaker(),
      import('@lib/bootSnapshot/common'),
      import('@lib/rootScope'),
      import('@components/dialogElement')
    ]);

    const context = await setup({create});
    Object.assign(context.sortedList, {blockAnimation: () => () => {}});
    await context.loadPage(cached());
    const {list, row, appDialogsManager} = context;
    const peerId = peerIds[0];
    const held: any = row(peerId);
    held.container = document.createElement('a');
    list.managers = {appMessagesManager: {getDialogOnly: async() => dialogOf(peerId)}};

    const renders: CancellablePromise<void>[] = [];
    appDialogsManager.setLastMessageN = ({dialogElement: {dom}}: {dialogElement: any}) => {
      const {deferred} = setPromiseMiddleware(dom, 'setLastMessagePromise');
      renders.push(deferred);
      return deferred.catch(() => {});
    };

    const draft = {peerId};
    const piece = async() => {
      rootScope.dispatchEventSingle('streamed_message_update', {draft, message: {_: 'message'}} as any);
      await vi.waitFor(() => expect(renders.length).toBeGreaterThan(0));
    };
    const end = async() => {
      const count = renders.length;
      rootScope.dispatchEventSingle('streamed_message_remove', {draft} as any);
      await vi.waitFor(() => expect(renders.length).toBe(count + 1));
      // * in an object: a promise returned would be waited for
      return {render: renders[count]};
    };
    const isLeftOut = () => held.container.classList.contains(SNAPSHOT_SKIP_CLASS);
    return {...context, piece, end, renders, isLeftOut};
  };

  test('stays left out until the subtitle without the stream is in', async() => {
    const {list, piece, end, isLeftOut} = await setupStreamed();
    await piece();
    expect(isLeftOut()).toBe(true);

    const {render} = await end();
    await Promise.resolve();
    expect(isLeftOut(), 'the streamed text is still in the row').toBe(true);

    render.resolve();
    await vi.waitFor(() => expect(isLeftOut()).toBe(false));
    list.listenerSetter.removeAll();
  });

  test('a stream\'s end does not let in the row a newer stream shows', async() => {
    const {list, piece, end, renders, isLeftOut} = await setupStreamed();
    await piece();
    const {render: ended} = await end();

    await piece();
    expect(ended.isRejected).toBe(true);
    renders[renders.length - 1].resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(isLeftOut()).toBe(true);

    const {render} = await end();
    render.resolve();
    await vi.waitFor(() => expect(isLeftOut()).toBe(false));
    list.listenerSetter.removeAll();
  });
});

describe('chat lists: the archive\'s row', () => {
  const setupArchive = async() => {
    stubBrowserGlobals();
    const [{AutonomousDialogList}, {FOLDER_ID_ARCHIVE}, {CustomPinnedDialog}] = await Promise.all([
      import('@components/autonomousDialogList/dialogs'),
      import('@appManagers/constants'),
      import('@components/sortedDialogList')
    ]);

    const order: string[] = [];
    const context = await setup({
      create: (appDialogsManager) => Object.assign(new AutonomousDialogList({filterId: FOLDER_ID_ARCHIVE, appDialogsManager} as any), {
        scheduleCommunityProjection: async() => {},
        customPinnedDialog: new CustomPinnedDialog({render: () => document.createElement('div')}),
        archiveDialogState: {hasArchiveDialog: () => true, state: {ensureHydrated: (): undefined => undefined, isReady: () => true}}
      })
    });
    const {sortedList, list, items} = context;
    const addItems = sortedList.virtualList.addItems;
    Object.assign(sortedList, {
      blockAnimation: () => () => {},
      clear: () => items.clear(),
      ensurePinned: vi.fn(async() => void order.push('archive')),
      removePinned: vi.fn()
    });
    sortedList.virtualList.addItems = (added: Item[]) => (order.push('page'), addItems(added));
    list.createPlaceholder = () => ({detach: () => {}, remove: () => {}});
    list.clear();
    list.loadedDialogsAtLeastOnce = false;
    return {...context, order};
  };

  test('goes in with the first page, not before it', async() => {
    const {askPage, sortedList, order, list} = await setupArchive();
    const page = askPage(cached());
    for(let i = 0; i < 10; ++i) await Promise.resolve();
    await list.onHasArchiveDialogChanged(true);
    expect(sortedList.ensurePinned, 'not over the empty list').not.toHaveBeenCalled();

    await page.fetch();
    await vi.waitFor(() => expect(order).toEqual(['page', 'archive']));
    list.listenerSetter.removeAll();
  });

  test('gone before the first page: not put in with it', async() => {
    const {askPage, sortedList, order, list} = await setupArchive();
    const page = askPage(cached());
    for(let i = 0; i < 10; ++i) await Promise.resolve();
    list.archiveDialogState.hasArchiveDialog = () => false;
    await list.onHasArchiveDialogChanged(false);

    await page.fetch();
    for(let i = 0; i < 10; ++i) await Promise.resolve();
    expect(order).toEqual(['page']);
    expect(sortedList.ensurePinned).not.toHaveBeenCalled();
    list.listenerSetter.removeAll();
  });

  test('past the first page: goes in at once', async() => {
    const {loadPage, sortedList, list} = await setupArchive();
    await loadPage(cached());
    sortedList.ensurePinned.mockClear();
    await list.onHasArchiveDialogChanged(true);
    expect(sortedList.ensurePinned).toHaveBeenCalledTimes(1);
    list.listenerSetter.removeAll();
  });
});
