import {beforeAll, expect, test, vi} from 'vitest';
import {indexedDB} from 'fake-indexeddb';

import {getDatabaseState} from '@config/databases/state';
import IDBStorage from '@lib/files/idb';
import DeferredIsUsingPasscode from '@lib/passcode/deferredIsUsingPasscode';
import EncryptionKeyStore from '@lib/passcode/keyStore';
import AppStorage from '@lib/storage';
import {changePasscodeKey, decryptForTest, encryptForTest, fakeEncryptionKey, setUpFakeIndexedDB, turnPasscodeOn} from '@/tests/helpers/fakeLocalEncryption';

const KEY_A = fakeEncryptionKey(0x2b);
const KEY_B = fakeEncryptionKey(0x5d);

vi.mock('@lib/crypto/cryptoMessagePort', async() => (await import('@/tests/helpers/fakeLocalEncryption')).fakeCryptoMessagePort);

const flush = () => new Promise((resolve) => setTimeout(resolve, 50));

const plainEntries = (accountNumber: 1 | 2 | 3 | 4) => new IDBStorage(getDatabaseState(accountNumber), 'webapp').getAllEntries();
const encryptedEntries = (accountNumber: 1 | 2 | 3 | 4) => new IDBStorage(getDatabaseState(accountNumber), 'webapp__encrypted').getAllEntries();

beforeAll(() => {
  (globalThis as any).indexedDB = indexedDB;
  setUpFakeIndexedDB();
});

test('encrypts a store that was never opened before the passcode was enabled', async() => {
  DeferredIsUsingPasscode.resolveDeferred(false);
  EncryptionKeyStore.save(undefined);

  const db = getDatabaseState(1);

  await new IDBStorage(db, 'webapp').save('bot:device:token', 'secret');

  const storage = new AppStorage(db, 'webapp');

  await turnPasscodeOn(KEY_A);

  expect(await plainEntries(1)).toEqual([]);
  expect(await encryptedEntries(1)).toHaveLength(1);
  expect(await storage.get('bot:device:token')).toBe('secret');
});

test('encrypts leftovers of an already enabled passcode when the store is opened', async() => {
  const db = getDatabaseState(2);

  const storage = new AppStorage(db, 'webapp');
  await storage.set({'bot:device:fresh': 'new-value'});
  await flush();

  await new IDBStorage(db, 'webapp').save('bot:device:leftover', 'leaked');

  const anotherStorage = new AppStorage(db, 'webapp');
  expect(await anotherStorage.get('bot:device:leftover')).toBe('leaked');
  expect(await anotherStorage.get('bot:device:fresh')).toBe('new-value');

  await flush();
  expect(await plainEntries(2)).toEqual([]);
  expect(decryptForTest((await encryptedEntries(2))[0][1], KEY_A)).toEqual({
    'bot:device:fresh': 'new-value',
    'bot:device:leftover': 'leaked'
  });
});

test('re-encrypts a store that was never opened when the passcode changes', async() => {
  const db = getDatabaseState(3);

  await new IDBStorage(db, 'webapp__encrypted').save('data', encryptForTest({'bot:device:token': 'secret'}, KEY_A));

  const storage = new AppStorage(db, 'webapp');

  await changePasscodeKey(KEY_B);
  await flush();

  expect(await storage.get('bot:device:token')).toBe('secret');
  expect(decryptForTest((await encryptedEntries(3))[0][1], KEY_B)).toEqual({'bot:device:token': 'secret'});
});

test('moves the data back when the passcode is disabled, opened store or not', async() => {
  const db = getDatabaseState(4);
  await new IDBStorage(db, 'webapp__encrypted').save('data', encryptForTest({'bot:device:lazy': 'kept'}, KEY_B));
  const lazyStorage = new AppStorage(db, 'webapp');

  // The worker clears the passcode flag before migrating the stores and keeps the decryption key until migration finishes.
  DeferredIsUsingPasscode.resolveDeferred(false);
  await AppStorage.toggleEncryptedForAll(false);
  EncryptionKeyStore.save(undefined);

  expect(await plainEntries(1)).toEqual([['bot:device:token', 'secret']]);
  expect(await encryptedEntries(1)).toEqual([]);

  expect(await plainEntries(4)).toEqual([['bot:device:lazy', 'kept']]);
  expect(await encryptedEntries(4)).toEqual([]);
  expect(await lazyStorage.get('bot:device:lazy')).toBe('kept');
});

test('clears both stores without waiting for the passcode key', async() => {
  const db = getDatabaseState(3);
  await new IDBStorage(db, 'webapp').save('bot:device:plain', 'left');
  await new IDBStorage(db, 'webapp__encrypted').save('data', encryptForTest({'bot:device:token': 'secret'}, KEY_B));

  DeferredIsUsingPasscode.resolveDeferred(true);
  EncryptionKeyStore.resetDeferred();

  await new AppStorage(db, 'webapp').clear();

  expect(await plainEntries(3)).toEqual([]);
  expect(await encryptedEntries(3)).toEqual([]);
});
