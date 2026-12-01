import {beforeAll, expect, test, vi} from 'vitest';
import '@helpers/peerIdPolyfill';
import type {User} from '@layer';
import {getDatabaseState} from '@config/databases/state';
import pause from '@helpers/schedulers/pause';
import IDBStorage from '@lib/files/idb';
import AppStorage from '@lib/storage';
import DeferredIsUsingPasscode from '@lib/passcode/deferredIsUsingPasscode';
import PeersStorage from '@lib/storages/peers';
import {makeUserSavingManager} from '@/tests/helpers/contactsManager';
import {setUpFakeIndexedDB} from '@/tests/helpers/fakeLocalEncryption';

beforeAll(() => {
  setUpFakeIndexedDB();
  DeferredIsUsingPasscode.resolveDeferred(false);
});

const makeUser = (id: UserId, first_name: string): User.user => ({
  _: 'user',
  id,
  access_hash: '1',
  first_name,
  pFlags: {}
});

// * the users kept on disk are the ones something needs (peers storage): one that stops being needed is dropped from
// * there, whether it was written in this session or read back from the disk at the start
test('a user kept from a previous session goes from the disk once nothing needs it', async() => {
  const db = getDatabaseState(4);
  const searched = makeUser(10, 'Searched');
  const closed = makeUser(20, 'Closed');
  const topBot = makeUser(30, 'Top bot');

  // * a previous session kept them for the recent search, the recently closed chats and the inline bots' top peers
  // * (served from state for a day), and no chat has a dialog
  const disk = new IDBStorage(db, 'users');
  await disk.save(['10', '20', '30'], [searched, closed, topBot]);

  const storage = new AppStorage(db, 'users');
  const results = await storage.getAll(); // * what loadStorages hands the manager
  const state = {
    recentSearch: [searched.id.toPeerId(false), topBot.id.toPeerId(false)],
    recentlyClosedChats: [closed.id.toPeerId(false)],
    topPeersCache: {
      bots_inline: {peers: [{id: topBot.id.toPeerId(false), rating: 1}], cachedTime: Date.now()}
    }
  };

  const {manager} = makeUserSavingManager();
  Object.assign(manager as any, {
    peersStorage: new PeersStorage(),
    appStateManager: {getState: async() => state, pushToState: vi.fn()},
    appStoragesManager: {loadStorage: async() => ({results, storage})},
    apiUpdatesManager: {addMultipleEventsListeners: vi.fn()},
    appPeersManager: {isUser: (peerId: PeerId) => peerId.isUser()}
  });
  Object.assign((manager as any).rootScope, {addEventListener: vi.fn()});
  vi.spyOn(globalThis, 'setInterval').mockReturnValue(0 as any);
  await (manager as any).after();

  await manager.clearRecentSearch();
  await pause(50); // * AppStorage writes on its own time

  expect(await disk.get('10')).toBeUndefined();
  // * still needed: by the recently closed chats, by the kept top peers
  expect(await disk.get('20')).toEqual(closed);
  expect(await disk.get('30')).toEqual(topBot);
});
