import {afterEach, beforeAll, expect, test, vi} from 'vitest';
import '@helpers/peerIdPolyfill';
import {indexedDB} from 'fake-indexeddb';

import IDBStorage from '@lib/files/idb';
import DeferredIsUsingPasscode from '@lib/passcode/deferredIsUsingPasscode';
import AppStorage from '@lib/storage';
import type {ActiveAccountNumber} from '@lib/accounts/types';
import {getDatabaseState} from '@config/databases/state';
import LocalTranscriptions, {TRANSCRIPTIONS_CLEARED_KEY, type LocalTranscriptionsRecords} from '@appManagers/utils/messages/localTranscriptions';
import {decryptForTest, fakeEncryptionKey, setUpFakeIndexedDB} from '@/tests/helpers/fakeLocalEncryption';
import {createEncryptedTranscriptions, saveAsAnotherWorker} from '@/tests/helpers/encryptedTranscriptions';

vi.mock('@lib/crypto/cryptoMessagePort', async() => (await import('@/tests/helpers/fakeLocalEncryption')).fakeCryptoMessagePort);

const KEY = fakeEncryptionKey(0x3c);

beforeAll(() => {
  (globalThis as any).indexedDB = indexedDB;
  setUpFakeIndexedDB();
});

afterEach(() => {
  vi.restoreAllMocks();
});

function failRevisionReads() {
  const get = IDBStorage.prototype.get;
  vi.spyOn(IDBStorage.prototype, 'get').mockImplementation(function(this: IDBStorage<any>, ...args: any[]) {
    if(args[0] === 'revision') return Promise.reject(new Error('revision unreadable'));
    return (get as any).apply(this, args);
  } as any);
}

test('the passcode is not turned off while the transcriptions held here cannot be told fresh: nothing stale is moved', async() => {
  const {db, raw, store} = createEncryptedTranscriptions(2, KEY);
  const USER = 300 as PeerId;

  await store.set(USER, 1, {text: 'cleared elsewhere'}, Date.now());
  await vi.waitFor(async() => expect(decryptForTest(await raw.get('data') as Uint8Array, KEY)).toHaveProperty(`${USER}_1`));
  expect(await store.get(USER, 1)).toEqual({text: 'cleared elsewhere'});

  const after = {[TRANSCRIPTIONS_CLEARED_KEY]: Date.now(), [`${USER}_2`]: {text: 'added elsewhere'}};
  await saveAsAnotherWorker(raw, after, KEY);
  failRevisionReads();

  await expect(AppStorage.reloadSharedEncryptedForAll()).rejects.toThrow('revision unreadable');

  DeferredIsUsingPasscode.resolveDeferred(false);
  await AppStorage.toggleEncryptedForAll(false);
  vi.restoreAllMocks();

  expect(await new IDBStorage(db, 'transcriptions').getAllEntries()).toEqual([]);
  expect(decryptForTest(await raw.get('data') as Uint8Array, KEY)).toEqual(after);
  DeferredIsUsingPasscode.resolveDeferred(true);
});

test('the passcode turned off moves the transcriptions as they are on the disk: another worker\'s adds and clears stay', async() => {
  const {db, raw, store} = createEncryptedTranscriptions(1, KEY);
  const USER = 200 as PeerId;

  await store.set(USER, 1, {text: 'cleared elsewhere'}, Date.now());
  await vi.waitFor(async() => expect(decryptForTest(await raw.get('data') as Uint8Array, KEY)).toHaveProperty(`${USER}_1`));
  expect(await store.get(USER, 1)).toEqual({text: 'cleared elsewhere'});

  const after = {[TRANSCRIPTIONS_CLEARED_KEY]: Date.now(), [`${USER}_2`]: {text: 'added elsewhere'}};
  await saveAsAnotherWorker(raw, after, KEY);

  DeferredIsUsingPasscode.resolveDeferred(false);
  await AppStorage.toggleEncryptedForAll(false);

  expect(Object.fromEntries(await new IDBStorage(db, 'transcriptions').getAllEntries())).toEqual(after);
  expect(await raw.getAllEntries()).toEqual([]);
  expect(await store.get(USER, 1)).toBeUndefined();
  expect(await store.get(USER, 2)).toEqual({text: 'added elsewhere'});
});

test('a store of transcriptions this worker never opened is read before the passcode goes off: one that cannot be read calls it off, and none is left encrypted with the key that goes', async() => {
  const {db, raw} = createEncryptedTranscriptions(3, KEY);
  const kept = {[`${400 as PeerId}_1`]: {text: 'kept elsewhere'}};
  await saveAsAnotherWorker(raw, kept, KEY);

  let failing = true;
  const get = IDBStorage.prototype.get;
  vi.spyOn(IDBStorage.prototype, 'get').mockImplementation(function(this: IDBStorage<any>, ...args: any[]) {
    if(failing && Array.isArray(args[0]) && (this as any).storeName === 'transcriptions__encrypted') {
      return Promise.reject(new Error('the store cannot be read'));
    }

    return (get as any).apply(this, args);
  } as any);

  await expect(AppStorage.reloadSharedEncryptedForAll()).rejects.toThrow('the store cannot be read');

  failing = false;
  await AppStorage.reloadSharedEncryptedForAll();
  failing = true;
  DeferredIsUsingPasscode.resolveDeferred(false);
  await AppStorage.toggleEncryptedForAll(false);
  vi.restoreAllMocks();

  expect(Object.fromEntries(await new IDBStorage(db, 'transcriptions').getAllEntries())).toEqual(kept);
  expect(await raw.getAllEntries()).toEqual([]);
});

test('with the passcode off, a history\'s deletion whose keys could not be read is done again: the transcription does not stay on the disk', async() => {
  const {storage, store} = createEncryptedTranscriptions(4, KEY);
  DeferredIsUsingPasscode.resolveDeferred(false);
  const USER = 500 as PeerId;
  const db = getDatabaseState(4);
  const plain = new IDBStorage(db, 'transcriptions');

  await store.set(USER, 1, {text: 'deleted'}, Date.now());
  expect(await plain.get(`${USER}_1` as any)).toEqual(expect.objectContaining({text: 'deleted'}));

  const getAllKeys = IDBStorage.prototype.getAllKeys;
  let refused = 0;
  vi.spyOn(IDBStorage.prototype, 'getAllKeys').mockImplementation(function(this: IDBStorage<any>, ...args: any[]) {
    if((this as any).storeName === 'transcriptions' && !refused++) return Promise.reject(new Error('refused'));
    return (getAllKeys as any).apply(this, args);
  } as any);

  await expect(storage.getAllKeys(true)).rejects.toThrow('refused');
  refused = 0;

  await store.deletePeer(USER);
  expect(refused).toBe(1);
  expect(await plain.get(`${USER}_1` as any)).toBeDefined();

  await store.get(USER, 2);
  expect(await plain.get(`${USER}_1` as any)).toBeUndefined();
});

test('the passcode turned off moves the transcriptions read as the change began, though their revision cannot be read again as they move', async() => {
  const {db, raw} = createEncryptedTranscriptions(5 as ActiveAccountNumber, KEY);
  const kept = {[`${600 as PeerId}_1`]: {text: 'kept elsewhere'}};
  await saveAsAnotherWorker(raw, kept, KEY);

  await AppStorage.reloadSharedEncryptedForAll();
  failRevisionReads();
  DeferredIsUsingPasscode.resolveDeferred(false);
  await AppStorage.toggleEncryptedForAll(false);
  vi.restoreAllMocks();

  expect(Object.fromEntries(await new IDBStorage(db, 'transcriptions').getAllEntries())).toEqual(kept);
  expect(await raw.getAllEntries()).toEqual([]);
});

function createPlainTranscriptions(slot: number) {
  DeferredIsUsingPasscode.resolveDeferred(false);
  const db = getDatabaseState(slot as ActiveAccountNumber);
  const storage = new AppStorage<LocalTranscriptionsRecords, typeof db>(db, 'transcriptions');
  const store = new LocalTranscriptions(storage, {
    isChannel: () => false,
    getMessage: (): undefined => undefined,
    getUser: () => 1 as PeerId,
    settle: async() => true
  });

  return {plain: new IDBStorage(db, 'transcriptions'), store};
}

test('with the passcode off, a private message\'s deletion whose key by id could not be read is done again: the transcription does not stay on the disk', async() => {
  const {plain, store} = createPlainTranscriptions(7);
  const USER = 700 as PeerId;
  await store.set(USER, 1, {text: 'deleted'}, Date.now());
  expect(await plain.get('index_1')).toBe(`${USER}_1`);

  const get = IDBStorage.prototype.get;
  let refused = 0;
  vi.spyOn(IDBStorage.prototype, 'get').mockImplementation(function(this: IDBStorage<any>, ...args: any[]) {
    if((this as any).storeName === 'transcriptions' && [].concat(args[0]).includes('index_1') && !refused++) {
      return Promise.reject(new Error('refused'));
    }

    return (get as any).apply(this, args);
  } as any);

  await store.deleteLegacyMids([1]);
  expect(refused).toBe(1);
  expect(await plain.get(`${USER}_1`)).toBeDefined();

  await store.get(USER, 2);
  expect(await plain.get(`${USER}_1`)).toBeUndefined();
  expect(await plain.get('index_1')).toBeUndefined();
});

test('with the passcode off, "Clear cache" leaves its own mark in the very write that clears: one whose write of it failed is not the clear before', async() => {
  const {plain, store} = createPlainTranscriptions(6);
  const USER = 800 as PeerId;
  await plain.save(TRANSCRIPTIONS_CLEARED_KEY, 1);
  const startedAt = Date.now();

  const save = IDBStorage.prototype.save;
  vi.spyOn(IDBStorage.prototype, 'save').mockImplementation(function(this: IDBStorage<any>, ...args: any[]) {
    if((this as any).storeName === 'transcriptions' && [].concat(args[0]).includes(TRANSCRIPTIONS_CLEARED_KEY)) {
      return Promise.reject(new Error('refused'));
    }

    return (save as any).apply(this, args);
  } as any);
  await store.clear();
  vi.restoreAllMocks();

  expect(await plain.get(TRANSCRIPTIONS_CLEARED_KEY)).toBeGreaterThanOrEqual(startedAt);

  const {store: other} = createPlainTranscriptions(6);
  await other.set(USER, 5, {text: 'started before the clear'}, startedAt);
  expect(await plain.get(`${USER}_5`)).toBeUndefined();
});
