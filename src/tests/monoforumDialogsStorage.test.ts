import '@helpers/peerIdPolyfill';
import makeError from '@helpers/makeError';
import pause from '@helpers/schedulers/pause';
import getDialogIndex from '@appManagers/utils/dialogs/getDialogIndex';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import {makeTimeManager} from '@/tests/helpers/deviceClock';
import {inputPeerUser} from '@/tests/helpers/dialogFilter';
import {makeMonoforumDialog, makeMonoforumDialogsStorage, makeSavedDialogsResult} from '@/tests/helpers/monoforumDialogs';

describe('monoforum dialogs: the by-id refresh queue', () => {
  const parentPeerId = (1000 as ChatId).toPeerId(true);
  const firstUserPeerId = (1 as UserId).toPeerId(false);
  const secondUserPeerId = (2 as UserId).toPeerId(false);

  function setup() {
    const byIdRequests: PeerId[][] = [];
    let refuseNext = true;

    const invokeApiSingleProcess = vi.fn(({method, params, processResult}: any) => {
      if(method === 'messages.getSavedDialogs') {
        return Promise.resolve(processResult(makeSavedDialogsResult([])));
      }

      const ids: PeerId[] = params.ids.map(getPeerId);
      byIdRequests.push(ids);
      if(refuseNext) {
        refuseNext = false;
        return Promise.reject(makeError('CHANNEL_PRIVATE'));
      }

      return Promise.resolve(processResult(makeSavedDialogsResult(ids.map((peerId) => makeMonoforumDialog(peerId, 10)))));
    });

    const storage = makeMonoforumDialogsStorage({
      apiManager: {invokeApiSingleProcess},
      appPeersManager: {
        getInputPeerById: (peerId: PeerId) => peerId?.isUser() ?
          inputPeerUser(+peerId.toUserId()) :
          {_: 'inputPeerChannel', channel_id: peerId?.toChatId(), access_hash: '0'}
      }
    });

    return {storage, byIdRequests};
  }

  test('a refused batch does not stop the batches after it', async() => {
    const {storage, byIdRequests} = setup();

    storage.updateDialogsByPeerId({parentPeerId, ids: [firstUserPeerId]});
    await pause(0);
    await pause(0);
    expect(byIdRequests).toEqual([[firstUserPeerId]]);

    storage.updateDialogsByPeerId({parentPeerId, ids: [secondUserPeerId]});
    await pause(0);
    await pause(0);

    expect(byIdRequests).toEqual([[firstUserPeerId], [secondUserPeerId]]);
    expect(storage.getDialogByParent(parentPeerId, secondUserPeerId)?.peerId).toBe(secondUserPeerId);
  });
});

describe('monoforum dialogs: threads of one second', () => {
  const parentPeerId = (1000 as ChatId).toPeerId(true);
  const [first, second, third, fourth] = [1, 2, 3, 4].map((userId) => (userId as UserId).toPeerId(false));
  const topMessages = new Map([[first, 40], [second, 31], [third, 30], [fourth, 10]]);
  const dates = new Map([[40, 1000], [31, 900], [30, 900], [10, 800]]);

  function setup(topMessages: Map<PeerId, number>, dates: Map<number, number>) {
    const pages = new Map<PeerId | undefined, PeerId[]>([
      [undefined, [first, second]],
      [second, [third, fourth]],
      [fourth, []]
    ]);
    const invokeApiSingleProcess = vi.fn(({params, processResult}: any) => {
      const threads = pages.get(params.offset_peer ? getPeerId(params.offset_peer) : undefined)!;
      const dialogs = threads.map((peerId) => makeMonoforumDialog(peerId, topMessages.get(peerId)!));
      return Promise.resolve(processResult(makeSavedDialogsResult(dialogs, 4)));
    });

    return makeMonoforumDialogsStorage({
      apiManager: {invokeApiSingleProcess},
      appPeersManager: {getInputPeerById: (peerId: PeerId) => peerId?.isUser() ? inputPeerUser(+peerId.toUserId()) : undefined},
      appMessagesManager: {getMessageByPeer: (_peerId: PeerId, mid: number) => dates.has(mid) ? {date: dates.get(mid)} : undefined},
      appDraftsManager: {addMissedDialogsOrVoid: (): undefined => undefined}
    });
  }

  test('a page that ends on one of them goes on with the other', async() => {
    const storage = setup(topMessages, dates);

    const firstPage = await storage.getDialogs({parentPeerId, limit: 2});
    expect(firstPage.dialogs.map((dialog) => dialog.peerId)).toEqual([first, second]);

    const offsetIndex = Math.min(...firstPage.dialogs.map((dialog) => getDialogIndex(dialog, 'index_0')!));
    const secondPage = await storage.getDialogs({parentPeerId, limit: 2, offsetIndex});
    expect(secondPage.dialogs.map((dialog) => dialog.peerId)).toEqual([third, fourth]);
  });

  test('the next page is asked for from the last thread\'s time by the server\'s clock', async() => {
    const serverTimeOffset = 3 * 3600;
    const storage = setup(topMessages, dates);
    Object.assign(storage, {timeManager: makeTimeManager(serverTimeOffset)});

    await storage.getDialogs({parentPeerId, limit: 2});
    await storage.getDialogs({parentPeerId, limit: 2, offsetIndex: getDialogIndex(storage.getDialogByParent(parentPeerId, second)!, 'index_0')});

    const requests = (storage as any).apiManager.invokeApiSingleProcess.mock.calls;
    expect(requests.map(([{params}]: any) => params.offset_date)).toEqual([0, dates.get(topMessages.get(second)!)! + serverTimeOffset]);
  });

  test.each([
    ['', topMessages, dates],
    [' across 65536', new Map([[first, 65540], [second, 65537], [third, 65535], [fourth, 10]]), new Map([[65540, 1000], [65537, 900], [65535, 900], [10, 800]])]
  ])('they stand in the order the server gives them, by their last message%s', async(_, topMessages, dates) => {
    const storage = setup(topMessages, dates);

    await storage.getDialogs({parentPeerId, limit: 2});
    await storage.getDialogs({parentPeerId, limit: 2, offsetIndex: getDialogIndex(storage.getDialogByParent(parentPeerId, second)!, 'index_0')});

    const all = await storage.getDialogs({parentPeerId, limit: 4});
    expect(all.dialogs.map((dialog) => dialog.peerId)).toEqual([first, second, third, fourth]);
    const indexes = all.dialogs.map((dialog) => getDialogIndex(dialog, 'index_0')!);
    expect(indexes).toEqual(indexes.slice().sort((a, b) => b - a));
  });
});

describe('monoforum dialogs: the number of threads', () => {
  const parentPeerId = (1000 as ChatId).toPeerId(true);
  const [first, second, third] = [1, 2, 3].map((userId) => (userId as UserId).toPeerId(false));

  async function setup() {
    const threads = [first, second, third];
    const answers = {full: false};
    const invokeApiSingleProcess = vi.fn(({method, params, processResult}: any) => {
      if(method === 'messages.getSavedDialogsByID') {
        const ids: PeerId[] = params.ids.map(getPeerId);
        return Promise.resolve(processResult(makeSavedDialogsResult(ids.map((peerId) => makeMonoforumDialog(peerId, 10 - +peerId)))));
      }

      const start = params.offset_peer ? threads.indexOf(getPeerId(params.offset_peer)) + 1 : 0;
      const dialogs = threads.slice(start, start + params.limit).map((peerId) => makeMonoforumDialog(peerId, 10 - +peerId));
      return Promise.resolve(processResult(makeSavedDialogsResult(dialogs, answers.full ? undefined : threads.length)));
    });
    const storage = makeMonoforumDialogsStorage({
      apiManager: {invokeApiSingleProcess},
      appPeersManager: {getInputPeerById: (peerId: PeerId) => peerId?.isUser() ? inputPeerUser(+peerId.toUserId()) : undefined},
      appMessagesManager: {getMessageByPeer: (_peerId: PeerId, mid: number) => ({date: mid})},
      appDraftsManager: {addMissedDialogsOrVoid: (): undefined => undefined}
    });
    expect(await storage.getDialogs({parentPeerId, limit: 2})).toMatchObject({count: 3, isEnd: false});
    return {storage, threads, answers};
  }

  test('goes down with a thread deleted before the list was loaded to its end', async() => {
    const {storage, threads} = await setup();
    threads.splice(threads.indexOf(first), 1);
    storage.dropDeletedDialogs(parentPeerId, [first]);
    expect((await storage.getDialogs({parentPeerId, limit: 1})).count).toBe(2);

    const page = await storage.getDialogs({parentPeerId, limit: 3});
    expect(page.dialogs.map((dialog) => dialog.peerId)).toEqual([second, third]);
    expect(page).toMatchObject({count: 2, isEnd: true});
  });

  test('is the server\'s, a thread not loaded yet deleted meanwhile', async() => {
    const {storage, threads} = await setup();
    threads.splice(threads.indexOf(third), 1);
    storage.dropDeletedDialogs(parentPeerId, [third]);

    const page = await storage.getDialogs({parentPeerId, limit: 3});
    expect(page.dialogs.map((dialog) => dialog.peerId)).toEqual([first, second]);
    expect(page).toMatchObject({count: 2, isEnd: true});
  });

  test('goes down with a list given whole', async() => {
    const {storage, threads, answers} = await setup();
    threads.splice(threads.indexOf(third), 1);
    answers.full = true;
    await (storage as any).fetchAndSaveDialogs({parentPeerId, limit: 20});

    expect(await storage.getDialogs({parentPeerId, limit: 3})).toMatchObject({count: 2, isEnd: true});
  });

  test('is the same after a new thread came and was deleted, and the list still goes on to its end', async() => {
    const {storage, threads} = await setup();
    const fourth = (4 as UserId).toPeerId(false);
    threads.unshift(fourth);
    await (storage as any).fetchAndSaveDialogsById({parentPeerId, ids: [fourth]});
    expect((await storage.getDialogs({parentPeerId, limit: 1})).count).toBe(4);
    threads.shift();
    storage.dropDeletedDialogs(parentPeerId, [fourth]);

    const page = await storage.getDialogs({parentPeerId, limit: 3});
    expect(page.dialogs.map((dialog) => dialog.peerId)).toEqual([first, second, third]);
    expect(page).toMatchObject({count: 3, isEnd: true});
  });

  test.each([
    ['a thread', first],
    ['an old thread not loaded yet', third]
  ])('stays with %s asked for by its id', async(_, peerId) => {
    const {storage} = await setup();
    await (storage as any).fetchAndSaveDialogsById({parentPeerId, ids: [peerId]});

    expect(await storage.getDialogs({parentPeerId, limit: 1})).toMatchObject({count: 3, isEnd: false});
  });
});

describe('monoforum dialogs: keeping the threads in order', () => {
  const [firstChannel, secondChannel] = [1000, 2000].map((chatId) => (chatId as ChatId).toPeerId(true));
  const [older, newer] = [1, 2].map((userId) => (userId as UserId).toPeerId(false));

  function setup() {
    const dates = new Map([[10, 100], [20, 200]]);
    const storage = makeMonoforumDialogsStorage({
      appMessagesManager: {getMessageByPeer: (_peerId: PeerId, mid: number) => ({date: dates.get(mid)})}
    });

    for(const parentPeerId of [firstChannel, secondChannel]) {
      (storage as any).saveDialogs({
        parentPeerId,
        dialogs: [makeMonoforumDialog(newer, 20), makeMonoforumDialog(older, 10)],
        count: 2
      });
    }

    const order = (parentPeerId: PeerId) => (storage as any).getDialogCollection(parentPeerId).items.map((dialog: any) => dialog.peerId);
    return {storage, order};
  }

  test.each([3600, -3600])('a draft and a message of one moment put a thread in one place, the server %i s ahead', (serverTimeOffset) => {
    const {storage} = setup();
    Object.assign(storage, {timeManager: makeTimeManager(serverTimeOffset)});
    const dialog = storage.getDialogByParent(firstChannel, newer)!;
    storage.updateDialogIndex(dialog);
    const byMessage = getDialogIndex(dialog, 'index_0');

    dialog.draft = {_: 'draftMessage', pFlags: {}, message: 'hi', date: 200 + serverTimeOffset};
    storage.updateDialogIndex(dialog);

    expect(getDialogIndex(dialog, 'index_0')).toBe(byMessage);
  });

  test('a message newer than the draft puts the thread by the message', () => {
    const {storage} = setup();
    const dialog = storage.getDialogByParent(firstChannel, newer)!;
    storage.updateDialogIndex(dialog);
    const byMessage = getDialogIndex(dialog, 'index_0');

    dialog.draft = {_: 'draftMessage', pFlags: {}, message: 'hi', date: 50};
    storage.updateDialogIndex(dialog);
    expect(getDialogIndex(dialog, 'index_0')).toBe(byMessage);
  });

  test('threads of two channels changed in one tick are both put in order', async() => {
    const {storage, order} = setup();
    expect(order(firstChannel)).toEqual([newer, older]);
    expect(order(secondChannel)).toEqual([newer, older]);

    for(const parentPeerId of [firstChannel, secondChannel]) {
      const dialog = storage.getDialogByParent(parentPeerId, older)!;
      dialog.draft = {_: 'draftMessage', pFlags: {}, message: 'hi', date: 300};
      storage.updateDialogIndex(dialog);
    }

    await Promise.resolve();
    expect(order(firstChannel)).toEqual([older, newer]);
    expect(order(secondChannel)).toEqual([older, newer]);
  });
});
