import {afterEach, beforeAll, expect, test, vi} from 'vitest';
import {getDatabaseState} from '@config/databases/state';
import deferredPromise from '@helpers/cancellablePromise';
import EncryptedStorageLayer from '@lib/encryptedStorageLayer';
import IDBStorage from '@lib/files/idb';
import AppStorage from '@lib/storage';
import {decryptForTest, fakeCryptoMessagePort, fakeEncryptionKey, markPasscodeOn, setUpFakeIndexedDB} from '@/tests/helpers/fakeLocalEncryption';

vi.mock('@lib/crypto/cryptoMessagePort', async() => (await import('@/tests/helpers/fakeLocalEncryption')).fakeCryptoMessagePort);

const key = fakeEncryptionKey(47);

beforeAll(() => {
  setUpFakeIndexedDB();
  return markPasscodeOn(key);
});

afterEach(() => {
  vi.restoreAllMocks();
});

// Pause the crypto worker after it has taken a copy, before the result can reach disk.
function holdSnapshot() {
  const started = deferredPromise<void>();
  const resume = deferredPromise<void>();
  const port = fakeCryptoMessagePort.default;
  const invoke = port.invokeCryptoNew;
  vi.spyOn(port, 'invokeCryptoNew').mockImplementation(async(options) => {
    const bytes = await invoke(options);
    if(options.method === 'aes-local-encrypt' && !started.isFulfilled) {
      started.resolve();
      await resume;
    }
    return bytes;
  });
  return {started, resume};
}

test('a commit waits for the deletion and edit queued behind an encrypted snapshot', async() => {
  const db = getDatabaseState(1);
  const storage = new AppStorage(db, 'session');
  const snapshot = holdSnapshot();
  await storage.set({draft: 'edit', selection: [3, 5], position: 1});
  await snapshot.started;
  await Promise.all([storage.delete('draft'), storage.set({position: 2})]);
  const committed = storage.whenSaved(true);
  snapshot.resume.resolve();
  await committed;

  const bytes = await new IDBStorage(db, 'session__encrypted').get<Uint8Array>('data');
  expect(decryptForTest(bytes, key)).toEqual({selection: [3, 5], position: 2});
});

test('retrying a refused encrypted deletion needs no further edit', async() => {
  const layer = EncryptedStorageLayer.getInstance(getDatabaseState(2), 'widgets__encrypted');
  await layer.loadDecrypted({first: 'keep', second: 'remove'});
  vi.spyOn(IDBStorage.prototype, 'save').mockRejectedValueOnce(new DOMException('Full', 'QuotaExceededError'));
  await layer.delete('second');
  await expect(layer.whenSaved(true)).rejects.toMatchObject({name: 'QuotaExceededError'});
  await layer.whenSaved(true);
  expect(await layer.getAllEntries(true)).toEqual([['first', 'keep']]);
});

test('a conditional edit cannot overwrite a record replaced during encryption', async() => {
  const layer = EncryptedStorageLayer.getInstance(getDatabaseState(3), 'session__encrypted');
  await layer.loadDecrypted({user: {id: 1}});
  const snapshot = holdSnapshot();
  const editing = layer.writeAsStored({user: {id: 1, name: 'Ada'}}, {user: {id: 1}});
  await snapshot.started;
  await layer.writeAsStored({user: {id: 2}});
  snapshot.resume.resolve();

  expect(await editing).toBe(false);
  expect(await layer.getAllEntries(true)).toEqual([['user', {id: 2}]]);
});

test('encrypted records with the same key stay separate by account and store after a lock', async() => {
  const first = getDatabaseState(1);
  const stores = [new AppStorage(first, 'users'), new AppStorage(getDatabaseState(2), 'users'), new AppStorage(first, 'chats')];
  const titles = ['Ada', 'Bo', 'Team'];
  await Promise.all(stores.map((store, i) => store.set({42: titles[i]})));
  await Promise.all(stores.map((store) => store.whenSaved(true)));
  AppStorage.forgetEncryptedForAll();

  expect(await Promise.all(stores.map((store) => store.get('42')))).toEqual(titles);
});
