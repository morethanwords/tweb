import {beforeAll, expect, test, vi} from 'vitest';
import '@helpers/peerIdPolyfill';
import type {User} from '@layer';
import type {ActiveAccountNumber} from '@lib/accounts/types';
import isUser from '@appManagers/utils/peers/isUser';
import {getDatabaseState} from '@config/databases/state';
import pause from '@helpers/schedulers/pause';
import {oneDayInSeconds} from '@lib/constants';
import IDBStorage from '@lib/files/idb';
import AppStorage from '@lib/storage';
import DeferredIsUsingPasscode from '@lib/passcode/deferredIsUsingPasscode';
import PeersStorage from '@lib/storages/peers';
import {makeUser, makeUserSavingManager} from '@/tests/helpers/contactsManager';
import {setUpFakeIndexedDB} from '@/tests/helpers/fakeLocalEncryption';

beforeAll(() => {
  setUpFakeIndexedDB();
  DeferredIsUsingPasscode.resolveDeferred(false);
});

const peerIdOf = (user: User.user) => user.id.toPeerId(false);
const topPeersOf = (...users: User.user[]) => users.map((user) => ({id: peerIdOf(user), rating: 1}));

// * a session started over the users a previous one kept on disk, and the lists of its state naming them (no chat has a
// * dialog)
async function start(accountNumber: ActiveAccountNumber, users: User.user[], state: Record<string, unknown>) {
  const db = getDatabaseState(accountNumber);
  const disk = new IDBStorage(db, 'users');
  await disk.save(users.map((user) => '' + user.id), users);

  const storage = new AppStorage(db, 'users');
  const results = await storage.getAll(); // * what loadStorages hands the manager

  const {manager, invokeApi} = makeUserSavingManager();
  Object.assign(manager as any, {
    peersStorage: new PeersStorage(),
    appStateManager: {getState: async() => state, pushToState: vi.fn()},
    appStoragesManager: {loadStorage: async() => ({results, storage})},
    apiUpdatesManager: {addMultipleEventsListeners: vi.fn()},
    appChatsManager: {saveApiChats: vi.fn()},
    appPeersManager: {isUser}
  });
  Object.assign((manager as any).rootScope, {addEventListener: vi.fn()});
  vi.spyOn(globalThis, 'setInterval').mockReturnValue(0 as any);
  await (manager as any).after();

  return {manager, invokeApi, disk};
}

// * the users kept on disk are the ones something needs (peers storage): one that stops being needed is dropped from
// * there, whether it was written in this session or read back from the disk at the start
test('a user kept from a previous session goes from the disk once nothing needs it', async() => {
  const searched = makeUser(10, 'Searched');
  const closed = makeUser(20, 'Closed');
  const topBot = makeUser(30, 'Top bot');

  // * a previous session kept them for the recent search, the recently closed chats and the inline bots' top peers
  // * (served from state for a day)
  const {manager, disk} = await start(4, [searched, closed, topBot], {
    recentSearch: [peerIdOf(searched), peerIdOf(topBot)],
    recentlyClosedChats: [peerIdOf(closed)],
    topPeersCache: {bots_inline: {peers: topPeersOf(topBot), cachedTime: Date.now()}}
  });

  await manager.clearRecentSearch();
  await pause(50); // * AppStorage writes on its own time

  expect(await disk.get('10')).toBeUndefined();
  // * still needed: by the recently closed chats, by the kept top peers
  expect(await disk.get('20')).toEqual(closed);
  expect(await disk.get('30')).toEqual(topBot);
});

// * "Suggest frequent contacts" turned off empties every list: what they named is kept for them no more
test('a top peer goes from the disk once the lists are turned off and nothing else needs it', async() => {
  const frequent = makeUser(10, 'Frequent');
  const {manager, invokeApi, disk} = await start(1, [frequent], {
    recentSearch: [peerIdOf(frequent)],
    topPeersCache: {correspondents: {peers: topPeersOf(frequent), cachedTime: Date.now(), disabled: false}}
  });
  invokeApi.mockResolvedValue(true); // * contacts.toggleTopPeers

  await manager.toggleTopPeers(false);
  await manager.clearRecentSearch();
  await pause(50);

  expect(await disk.get('10')).toBeUndefined();
});

// * a list kept past its day is asked anew: a peer it names no more is kept for it no more, one another list still
// * names stays, and one it names now is kept
test('a peer a list asked anew names no more goes from the disk, unless another list names it', async() => {
  const dropped = makeUser(10, 'Dropped');
  const newcomer = makeUser(20, 'Newcomer');
  const inTwoLists = makeUser(30, 'In two lists');
  const {manager, invokeApi, disk} = await start(2, [dropped, inTwoLists], {
    topPeersCache: {
      correspondents: {peers: topPeersOf(dropped, inTwoLists), cachedTime: Date.now() - 2 * oneDayInSeconds * 1000, disabled: false},
      bots_app: {peers: topPeersOf(inTwoLists), cachedTime: Date.now(), disabled: false}
    }
  });
  invokeApi.mockResolvedValue({
    _: 'contacts.topPeers',
    categories: [{
      _: 'topPeerCategoryPeers',
      category: {_: 'topPeerCategoryCorrespondents'},
      count: 1,
      peers: [{_: 'topPeer', peer: {_: 'peerUser', user_id: newcomer.id}, rating: 1}]
    }],
    users: [newcomer],
    chats: []
  });

  await manager.getTopPeers('correspondents');
  await pause(50);

  expect(await disk.get('10')).toBeUndefined();
  expect(await disk.get('30')).toEqual(inTwoLists);
  expect(await disk.get<User.user>('20')).toMatchObject({id: newcomer.id});
});
