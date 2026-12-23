import {afterEach, beforeAll, expect, test, vi} from 'vitest';
import '@helpers/peerIdPolyfill';
import {indexedDB} from 'fake-indexeddb';

import IDBStorage from '@lib/files/idb';
import EncryptionKeyStore from '@lib/passcode/keyStore';
import AppStorage from '@lib/storage';
import {TRANSCRIPTIONS_CLEARED_KEY} from '@appManagers/utils/messages/localTranscriptions';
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

test('a passcode change re-encrypts the transcriptions as they are on the disk: another worker\'s adds and clears stay', async() => {
  const {raw, store} = createEncryptedTranscriptions(1, KEY);
  const USER = 200 as PeerId;

  await store.set(USER, 1, {text: 'cleared elsewhere'}, Date.now());
  await vi.waitFor(async() => expect(decryptForTest(await raw.get('data') as Uint8Array, KEY)).toHaveProperty(`${USER}_1`));
  expect(await store.get(USER, 1)).toEqual({text: 'cleared elsewhere'});

  const after = {[TRANSCRIPTIONS_CLEARED_KEY]: Date.now(), [`${USER}_2`]: {text: 'added elsewhere'}};
  await saveAsAnotherWorker(raw, after, KEY);

  const NEW_KEY = fakeEncryptionKey(0x5a);
  await AppStorage.loadEncryptedForAll();
  EncryptionKeyStore.save(NEW_KEY);
  await AppStorage.reEncryptEncrypted();

  expect(decryptForTest(await raw.get('data') as Uint8Array, NEW_KEY)).toEqual(after);
});

test('a passcode change is called off while the transcriptions held here cannot be told fresh', async() => {
  const OLD_KEY = fakeEncryptionKey(0x5a);
  const {raw, store} = createEncryptedTranscriptions(2, OLD_KEY);
  const USER = 300 as PeerId;

  await store.set(USER, 1, {text: 'cleared elsewhere'}, Date.now());
  await vi.waitFor(async() => expect(decryptForTest(await raw.get('data') as Uint8Array, OLD_KEY)).toHaveProperty(`${USER}_1`));
  expect(await store.get(USER, 1)).toEqual({text: 'cleared elsewhere'});

  const after = {[TRANSCRIPTIONS_CLEARED_KEY]: Date.now(), [`${USER}_2`]: {text: 'added elsewhere'}};
  await saveAsAnotherWorker(raw, after, OLD_KEY);

  const get = IDBStorage.prototype.get;
  vi.spyOn(IDBStorage.prototype, 'get').mockImplementation(function(this: IDBStorage<any>, ...args: any[]) {
    if(args[0] === 'revision') return Promise.reject(new Error('revision unreadable'));
    return (get as any).apply(this, args);
  } as any);

  await expect(AppStorage.loadEncryptedForAll()).rejects.toThrow('revision unreadable');
  vi.restoreAllMocks();
  expect(decryptForTest(await raw.get('data') as Uint8Array, OLD_KEY)).toEqual(after);
});

function failValueReads(times: number) {
  const get = IDBStorage.prototype.get;
  let left = times;
  vi.spyOn(IDBStorage.prototype, 'get').mockImplementation(function(this: IDBStorage<any>, ...args: any[]) {
    if(Array.isArray(args[0]) && args[0].includes('data') && left > 0) {
      --left;
      return Promise.reject(new Error('value unreadable'));
    }

    return (get as any).apply(this, args);
  } as any);
}

test('transcriptions whose first read failed are read with the old key before a passcode change re-encrypts them', async() => {
  const OLD_KEY = fakeEncryptionKey(0x5a);
  const {raw, store} = createEncryptedTranscriptions(3, OLD_KEY);
  const USER = 400 as PeerId;

  const kept = {[`${USER}_1`]: {text: 'kept before'}};
  await saveAsAnotherWorker(raw, kept, OLD_KEY);

  failValueReads(1);
  expect(await store.get(USER, 1)).toBeUndefined();
  vi.restoreAllMocks();

  const NEW_KEY = fakeEncryptionKey(0x21);
  await AppStorage.loadEncryptedForAll();
  EncryptionKeyStore.save(NEW_KEY);
  await AppStorage.reEncryptEncrypted();

  expect(decryptForTest(await raw.get('data') as Uint8Array, NEW_KEY)).toEqual(kept);
});

test('a passcode change is called off while transcriptions whose first read failed still cannot be read', async() => {
  const OLD_KEY = fakeEncryptionKey(0x21);
  const {raw, store} = createEncryptedTranscriptions(4, OLD_KEY);
  const USER = 500 as PeerId;

  const kept = {[`${USER}_1`]: {text: 'kept before'}};
  await saveAsAnotherWorker(raw, kept, OLD_KEY);

  failValueReads(1);
  expect(await store.get(USER, 1)).toBeUndefined();
  failValueReads(Infinity);

  await expect(AppStorage.loadEncryptedForAll()).rejects.toThrow('the store cannot be read');
  vi.restoreAllMocks();
  expect(decryptForTest(await raw.get('data') as Uint8Array, OLD_KEY)).toEqual(kept);
});
