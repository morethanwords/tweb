import {afterEach, beforeAll, expect, test, vi} from 'vitest';

import {getDatabaseState} from '@config/databases/state';
import EncryptedStorageLayer from '@lib/encryptedStorageLayer';
import IDBStorage from '@lib/files/idb';
import EncryptionKeyStore from '@lib/passcode/keyStore';
import AppStorage from '@lib/storage';
import {decryptForTest, encryptForTest, fakeEncryptionKey, setUpFakeIndexedDB} from '@/tests/helpers/fakeLocalEncryption';

vi.mock('@lib/crypto/cryptoMessagePort', async() => (await import('@/tests/helpers/fakeLocalEncryption')).fakeCryptoMessagePort);

const KEY = fakeEncryptionKey(0x47);

beforeAll(() => {
  setUpFakeIndexedDB();
  EncryptionKeyStore.save(KEY);
});

afterEach(() => {
  vi.restoreAllMocks();
});

const refused = () => new DOMException('Connection lost', 'UnknownError');
// * a change is written on its own time (`save` only schedules it): what is on disk is waited for
const expectStored = (disk: IDBStorage<any>, expected: Record<string, unknown>) => vi.waitFor(async() => {
  expect(decryptForTest(await disk.get<Uint8Array>('data'), KEY)).toEqual(expected);
});

// * a store of the account that keeps `kept`, opened while the browser refuses its first read
async function openUnreadable(accountNumber: 1 | 2 | 3, kept: Record<string, unknown>) {
  const db = getDatabaseState(accountNumber);
  const disk = new IDBStorage(db, 'session__encrypted');
  await disk.save('data', encryptForTest(kept, KEY));

  const layer = EncryptedStorageLayer.getInstance(db, 'session__encrypted');
  vi.spyOn(IDBStorage.prototype, 'get').mockRejectedValueOnce(refused());
  await layer.ensureLoaded();
  return {disk, layer};
}

// * with the passcode on, a store is kept as one encrypted record and written whole after each change (the accounts'
// * auth keys among them, in `localStorage__encrypted`). One that could not be read when it was opened is not an empty
// * one: written as it was in memory then, it would take the place of all that is kept
test('a store that could not be read is not written over with only what came since', async() => {
  const {disk, layer} = await openUnreadable(3, {kept: 1, gone: 2});

  await layer.save('added', 3);
  await layer.delete('gone');

  await expectStored(disk, {kept: 1, added: 3});
  // * and what is kept is there to read now
  expect(await layer.get(['kept', 'added', 'gone'])).toEqual([1, 3, undefined]);
});

test('a store with nothing in it is written as before', async() => {
  const db = getDatabaseState(4);
  const disk = new IDBStorage(db, 'session__encrypted');

  const layer = EncryptedStorageLayer.getInstance(db, 'session__encrypted');
  await layer.ensureLoaded();
  await layer.save('first', 1);

  await expectStored(disk, {first: 1});
});

// * moving a store in (the leftovers of an unencrypted one) after a read that failed: what is kept stays beside it, and
// * over it where both have a value, as the newer one
test('a store moved in after a failed read is written beside what is kept', async() => {
  const {disk, layer} = await openUnreadable(2, {kept: 1});

  await layer.mergeDecrypted({kept: 0, leftover: 2});
  expect(decryptForTest(await disk.get<Uint8Array>('data'), KEY)).toEqual({kept: 1, leftover: 2});
  expect(await layer.get(['kept'])).toEqual([1]);
});

// * turning the passcode off copies each store back into the clear, then clears it: one that could not be read is not
// * taken for an empty one while it still cannot - nothing would be copied, and what it keeps would be cleared for good.
// * The store goes on in the clear all the same: what is written after it is kept
test('a store that could not be read is not cleared by turning the passcode off, and goes on in the clear', async() => {
  const db = getDatabaseState(1);
  const {disk} = await openUnreadable(1, {kept: 1});
  const storage = new AppStorage(db, 'session');
  // * and it cannot be read when the passcode is turned off either
  const readAgain = vi.spyOn(IDBStorage.prototype, 'get').mockImplementation(() => Promise.reject(refused()));

  await AppStorage.toggleEncryptedForAll(false);
  readAgain.mockRestore();

  const stored = await disk.get<Uint8Array>('data');
  expect(stored && decryptForTest(stored, KEY)).toEqual({kept: 1});

  storage.set({after: 2}); // * not awaited: written on its own time, or never
  await vi.waitFor(async() => expect(await new IDBStorage(db, 'session').get('after')).toBe(2));
});
