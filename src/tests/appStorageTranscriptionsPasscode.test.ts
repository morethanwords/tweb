import {beforeAll, expect, test, vi} from 'vitest';
import '@helpers/peerIdPolyfill';
import {indexedDB} from 'fake-indexeddb';

import {getDatabaseState} from '@config/databases/state';
import IDBStorage from '@lib/files/idb';
import DeferredIsUsingPasscode from '@lib/passcode/deferredIsUsingPasscode';
import EncryptionKeyStore from '@lib/passcode/keyStore';
import AppStorage from '@lib/storage';
import EncryptedStorageLayer from '@lib/encryptedStorageLayer';
import deferredPromise from '@helpers/cancellablePromise';
import {AppStoragesManager} from '@appManagers/appStoragesManager';
import {TRANSCRIPTIONS_CLEARED_KEY} from '@appManagers/utils/messages/localTranscriptions';
import {decryptForTest, fakeEncryptionKey, setUpFakeIndexedDB} from '@/tests/helpers/fakeLocalEncryption';
import {createEncryptedTranscriptions, saveAsAnotherWorker} from '@/tests/helpers/encryptedTranscriptions';
import collectUnhandledRejections from '@/tests/helpers/collectUnhandledRejections';

vi.mock('@lib/crypto/cryptoMessagePort', async() => (await import('@/tests/helpers/fakeLocalEncryption')).fakeCryptoMessagePort);

const KEY = fakeEncryptionKey(0x3c);

beforeAll(() => {
  (globalThis as any).indexedDB = indexedDB;
  setUpFakeIndexedDB();
});

test('a passcode turned on before any transcription was asked for encrypts the slot\'s kept ones', async() => {
  DeferredIsUsingPasscode.resolveDeferred(false);
  EncryptionKeyStore.save(undefined);

  const db = getDatabaseState(2);
  const kept = {text: 'Hello there', language: 'en', documentId: '5'};
  await new IDBStorage(db, 'transcriptions').save('100_7', kept);

  const getAllKeys = vi.spyOn(IDBStorage.prototype, 'getAllKeys');
  const manager = new AppStoragesManager(2, Promise.resolve() as any);
  expect(getAllKeys).not.toHaveBeenCalled();
  getAllKeys.mockRestore();

  DeferredIsUsingPasscode.resolveDeferred(true);
  EncryptionKeyStore.save(KEY);
  await AppStorage.toggleEncryptedForAll(true);

  expect(await new IDBStorage(db, 'transcriptions').getAllEntries()).toEqual([]);
  const encrypted = Object.fromEntries(await new IDBStorage(db, 'transcriptions__encrypted').getAllEntries());
  expect(Object.keys(encrypted).sort()).toEqual(['data', 'revision']);
  expect(decryptForTest(encrypted.data, KEY)).toEqual({'100_7': kept});
  expect(await manager.getBotStore('transcriptions').get('100_7')).toEqual(kept);
});

test('with the passcode on, "Clear cache" in another worker is not undone by this one, nor what it cleared served', async() => {
  const {db, store} = createEncryptedTranscriptions(3, KEY);
  const USER = 200 as PeerId;
  const onDisk = async() => {
    return decryptForTest(await new IDBStorage(db, 'transcriptions__encrypted').get('data') as Uint8Array, KEY);
  };

  await store.set(USER, 1, {text: 'cleared'}, Date.now());
  await vi.waitFor(async() => expect(await onDisk()).toHaveProperty(`${USER}_1`));
  expect(await store.get(USER, 1)).toEqual({text: 'cleared'});

  const cleared = Date.now();
  await saveAsAnotherWorker(new IDBStorage(db, 'transcriptions__encrypted'), {[TRANSCRIPTIONS_CLEARED_KEY]: cleared}, KEY);

  expect(await store.get(USER, 1)).toBeUndefined();
  await store.set(USER, 2, {text: 'new'}, cleared + 1);
  await vi.waitFor(async() => expect(await onDisk()).toHaveProperty(`${USER}_2`));
  expect(await onDisk()).toEqual({[TRANSCRIPTIONS_CLEARED_KEY]: cleared, [`${USER}_2`]: {text: 'new', startedAt: cleared + 1}, index_2: `${USER}_2`});
  expect(await store.get(USER, 1)).toBeUndefined();
});

test('with the passcode on, a write holds the store till it is on the disk, encrypted: a clear after it is not overwritten', async() => {
  const {db, raw, store} = createEncryptedTranscriptions(4, KEY);
  const USER = 200 as PeerId;
  const onDisk = async() => decryptForTest(await raw.get('data') as Uint8Array, KEY);

  const encrypt = EncryptedStorageLayer.encrypt.bind(EncryptedStorageLayer);
  const encrypting = deferredPromise<void>();
  const resume = deferredPromise<void>();
  const spy = vi.spyOn(EncryptedStorageLayer, 'encrypt').mockImplementation(async(data) => {
    if(data[`${USER}_3`]) {
      encrypting.resolve();
      await resume;
    }

    return encrypt(data);
  });

  try {
    let written = false;
    const writing = store.set(USER, 3, {text: 'kept'}, Date.now()).then(() => written = true);
    await encrypting;
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(written).toBe(false);

    resume.resolve();
    await writing;
    expect(await onDisk()).toHaveProperty(`${USER}_3`);

    const mark = {[TRANSCRIPTIONS_CLEARED_KEY]: Date.now()};
    await saveAsAnotherWorker(raw, mark, KEY);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(await onDisk()).toEqual(mark);
  } finally {
    resume.resolve();
    spy.mockRestore();
  }
});

test('with the passcode on, a transcription another worker kept after this one missed it is read: the miss is not trusted', async() => {
  const {db, raw, store} = createEncryptedTranscriptions(1, KEY);
  const USER = 200 as PeerId;

  await store.set(USER, 1, {text: 'first'}, Date.now());
  await vi.waitFor(async() => expect(decryptForTest(await raw.get('data') as Uint8Array, KEY)).toHaveProperty(`${USER}_1`));
  expect(await store.get(USER, 2)).toBeUndefined();

  await saveAsAnotherWorker(raw, {[`${USER}_1`]: {text: 'first'}, [`${USER}_2`]: {text: 'second'}}, KEY);

  expect(await store.get(USER, 2)).toEqual({text: 'second'});
  expect(await store.get(USER, 1)).toEqual({text: 'first'});
});

test('with the passcode on, a message\'s transcription another worker deleted is not served from what this one read', async() => {
  const {db, raw, store} = createEncryptedTranscriptions(3, KEY);
  const USER = 200 as PeerId;

  await store.set(USER, 1, {text: 'deleted'}, Date.now());
  await store.set(USER, 2, {text: 'kept'}, Date.now());
  await vi.waitFor(async() => expect(decryptForTest(await raw.get('data') as Uint8Array, KEY)).toHaveProperty(`${USER}_2`));
  expect(await store.get(USER, 1)).toEqual({text: 'deleted'});

  await saveAsAnotherWorker(raw, {[`${USER}_2`]: {text: 'kept'}}, KEY);

  expect(await store.get(USER, 1)).toBeUndefined();
  expect(await store.get(USER, 2)).toEqual({text: 'kept'});
});


test('with the passcode on, a write is called off while the store cannot be checked: another worker\'s write is not undone', async() => {
  const {raw, store} = createEncryptedTranscriptions(2, KEY);
  const USER = 300 as PeerId;
  const onDisk = async() => decryptForTest(await raw.get('data') as Uint8Array, KEY);

  await store.set(USER, 1, {text: 'mine'}, Date.now());
  await vi.waitFor(async() => expect(await onDisk()).toHaveProperty(`${USER}_1`));

  const other = {...await onDisk(), [`${USER}_2`]: {text: 'other'}};
  await saveAsAnotherWorker(raw, other, KEY);

  const get = IDBStorage.prototype.get;
  const spy = vi.spyOn(IDBStorage.prototype, 'get').mockImplementation(function(this: IDBStorage<any>, key: any) {
    if(key === 'revision') return Promise.reject(new Error('not now'));
    return get.call(this, key);
  } as any);

  try {
    await store.deleteMessages(USER, [1]);
  } finally {
    spy.mockRestore();
  }

  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(await onDisk()).toHaveProperty(`${USER}_2`, {text: 'other'});

  await store.deleteMessages(USER, [1]);
  await vi.waitFor(async() => expect(await onDisk()).not.toHaveProperty(`${USER}_1`));
  expect(await onDisk()).toHaveProperty(`${USER}_2`, {text: 'other'});
});

test('with the passcode on, "Clear cache" keeps the clear mark in the very write that clears the rest', async() => {
  const {raw, store} = createEncryptedTranscriptions(4, KEY);
  const USER = 200 as PeerId;
  const onDisk = async() => decryptForTest(await raw.get('data') as Uint8Array, KEY);

  await store.set(USER, 1, {text: 'cleared'}, Date.now());
  await vi.waitFor(async() => expect(await onDisk()).toHaveProperty(`${USER}_1`));

  const clear = vi.spyOn(IDBStorage.prototype, 'clear');
  try {
    await store.clear();
    const encryptedClears = clear.mock.contexts.filter((context: any) => context.storeName === 'transcriptions__encrypted');
    expect(encryptedClears).toEqual([]);
  } finally {
    clear.mockRestore();
  }

  const kept = await onDisk();
  expect(kept).toHaveProperty(TRANSCRIPTIONS_CLEARED_KEY);
  expect(kept).not.toHaveProperty(`${USER}_1`);
  expect(await store.get(USER, 1)).toBeUndefined();
});

test('with the passcode on, what this worker holds is not served while whether another worker changed it cannot be told', async() => {
  const {raw, store} = createEncryptedTranscriptions(1, KEY);
  const USER = 400 as PeerId;

  await store.set(USER, 1, {text: 'deleted'}, Date.now());
  await vi.waitFor(async() => expect(decryptForTest(await raw.get('data') as Uint8Array, KEY)).toHaveProperty(`${USER}_1`));
  expect(await store.get(USER, 1)).toEqual({text: 'deleted'});

  await saveAsAnotherWorker(raw, {}, KEY);
  const get = IDBStorage.prototype.get;
  const spy = vi.spyOn(IDBStorage.prototype, 'get').mockImplementation(function(this: IDBStorage<any>, key: any) {
    if(key === 'revision') return Promise.reject(new Error('not now'));
    return get.call(this, key);
  } as any);

  try {
    expect(await store.get(USER, 1)).toBeUndefined();
  } finally {
    spy.mockRestore();
  }

  expect(await store.get(USER, 1)).toBeUndefined();
});

test('with the passcode on, a deletion whose encrypted write failed is done again: the transcription does not stay on the disk', async() => {
  const {raw, store} = createEncryptedTranscriptions(2, KEY);
  const USER = 500 as PeerId;
  const onDisk = async() => decryptForTest(await raw.get('data') as Uint8Array, KEY);

  await store.set(USER, 1, {text: 'deleted'}, Date.now());
  await vi.waitFor(async() => expect(await onDisk()).toHaveProperty(`${USER}_1`));

  const save = IDBStorage.prototype.save;
  let refused = 0;
  const spy = vi.spyOn(IDBStorage.prototype, 'save').mockImplementation(function(this: IDBStorage<any>, ...args: any[]) {
    if((this as any).storeName === 'transcriptions__encrypted' && !refused++) return Promise.reject(new Error('refused'));
    return (save as any).apply(this, args);
  } as any);

  try {
    const unhandled = await collectUnhandledRejections(async() => {
      await store.deleteMessages(USER, [1]);
      expect(refused).toBe(1);
      expect(await onDisk()).toHaveProperty(`${USER}_1`);

      await store.get(USER, 2);
      expect(await onDisk()).not.toHaveProperty(`${USER}_1`);
    });
    expect(unhandled).toEqual([]);
  } finally {
    spy.mockRestore();
  }
});
