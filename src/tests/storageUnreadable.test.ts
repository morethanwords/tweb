import {afterEach, beforeAll, expect, test, vi} from 'vitest';
import '@helpers/peerIdPolyfill';
import {IDBObjectStore} from 'fake-indexeddb';

import IDBStorage from '@lib/files/idb';
import DeferredIsUsingPasscode from '@lib/passcode/deferredIsUsingPasscode';
import AppStorage from '@lib/storage';
import {getDatabaseState} from '@config/databases/state';
import createStorages from '@appManagers/utils/storages/createStorages';
import loadStorages from '@appManagers/utils/storages/loadStorages';
import pause from '@helpers/schedulers/pause';
import {setUpFakeIndexedDB} from '@/tests/helpers/fakeLocalEncryption';

beforeAll(() => {
  setUpFakeIndexedDB();
  DeferredIsUsingPasscode.resolveDeferred(false);
});

afterEach(() => {
  vi.restoreAllMocks();
  // * a refused store turns off those made after it
  AppStorage.toggleStorage(true, false);
});

test('a value the disk cannot give is told of with its error', async() => {
  const disk = new IDBStorage(getDatabaseState(1), 'session');
  await disk.save('kept', 1);

  vi.spyOn(IDBObjectStore.prototype, 'get').mockImplementationOnce(() => {
    const request = {error: new DOMException('Failed to read large IndexedDB value', 'DataError')} as any;
    setTimeout(() => request.onerror({target: request}));
    return request;
  });

  await expect(disk.get('kept')).rejects.toMatchObject({name: 'DataError'});
});

test('a read refused with no error at all is asked once more and ends', async() => {
  const storage = new AppStorage(getDatabaseState(2), 'session');
  let reads = 0;
  // * the refusals end by themselves: a loop would hang the run
  vi.spyOn(IDBStorage.prototype, 'get').mockImplementation((() => pause(0).then(() => {
    if(++reads <= 5) throw null;
    return ['late'];
  })) as any);

  expect(await storage.get('userId')).toBeUndefined();
  expect(reads).toBe(2);
  expect(storage.isAvailable()).toBe(false);
});

test('a read refused once does not turn the store off', async() => {
  const storage = new AppStorage(getDatabaseState(3), 'session');
  vi.spyOn(IDBStorage.prototype, 'get')
  .mockRejectedValueOnce(new DOMException('', 'UnknownError'))
  .mockResolvedValueOnce(['kept'] as any);

  expect(await storage.get('userId')).toBe('kept');
  expect(storage.isAvailable()).toBe(true);
});

test('people the disk refused: the chats kept are not taken without them', async() => {
  const dialog = {_: 'dialog', peerId: 1};
  await new IDBStorage(getDatabaseState(4), 'dialogs').save('1', dialog);
  const storages = createStorages(4);
  const reset = Promise.resolve({storages: new Map(), callback: async() => {}});
  expect(await loadStorages(4, storages, reset as any)).toEqual({
    results: {users: [], chats: [], dialogs: [dialog]},
    unreadable: false
  });

  vi.spyOn(IDBStorage.prototype, 'getAll').mockRejectedValueOnce(new DOMException('', 'UnknownError'));
  expect(await loadStorages(4, storages, reset as any)).toEqual({
    results: {users: [], chats: [], dialogs: []},
    unreadable: true
  });
  // * nor are they left for the next start
  await vi.waitFor(async() => expect(await new IDBStorage(getDatabaseState(4), 'dialogs').getAll()).toEqual([]));
});

test('a state the disk refused: nothing is taken, as it may be another account\'s, and nothing is wiped', async() => {
  const user = {_: 'user', id: 1};
  const disk = new IDBStorage(getDatabaseState(3), 'users');
  await disk.save('1', user);
  const reset = Promise.resolve({storages: new Map(), callback: async() => {}, unreadable: true});

  expect(await loadStorages(3, createStorages(3), reset as any)).toEqual({
    results: {users: [], chats: [], dialogs: []},
    unreadable: false
  });
  expect(await disk.getAll()).toEqual([user]);
});
