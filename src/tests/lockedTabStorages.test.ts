import {getDatabaseState} from '@config/databases/state';
import IDBStorage from '@lib/files/idb';
import AppStorage from '@lib/storage';
import EncryptionKeyStore from '@lib/passcode/keyStore';
import pause from '@helpers/schedulers/pause';
import {encryptForTest, fakeEncryptionKey, markPasscodeOn, setUpFakeIndexedDB} from '@/tests/helpers/fakeLocalEncryption';

vi.mock('@lib/crypto/cryptoMessagePort', async() => (await import('@/tests/helpers/fakeLocalEncryption')).fakeCryptoMessagePort);

beforeAll(setUpFakeIndexedDB);

test('a tab locked where it is reads its encrypted storages anew, once it has the key again', async() => {
  const key = fakeEncryptionKey(7);
  const db = getDatabaseState(1);
  const keep = (value: string) => new IDBStorage(db, 'session__encrypted').save('data', encryptForTest({drafts: value}, key));
  await markPasscodeOn(key);
  await keep('before the lock');
  const storage = new AppStorage<{drafts: string}, typeof db>(db, 'session');
  expect(await storage.get('drafts')).toBe('before the lock');

  EncryptionKeyStore.resetDeferred();
  AppStorage.forgetEncryptedForAll();
  expect(storage.getCache()).toEqual({});
  await keep('written since by the worker');

  let read: string | undefined;
  const reading = storage.get('drafts').then((value) => read = value);
  await pause(50);
  expect(read, 'nothing without the key').toBeUndefined();

  EncryptionKeyStore.save(key);
  await reading;
  expect(read).toBe('written since by the worker');
});

test('a locked tab keeps none of the keys it has read from localStorage', async() => {
  const {LocalStorage} = await import('@lib/localStorage');
  const storage = new LocalStorage<{dc2_auth_key: string, dc: number}>();
  storage.set({dc2_auth_key: 'ab', dc: 2});
  // taken from the disk by another tab
  localStorage.removeItem('dc2_auth_key');
  expect(storage.get('dc2_auth_key')).toBe('ab');

  storage.forgetCache();
  expect(storage.get('dc2_auth_key')).toBeUndefined();
  expect(storage.get('dc')).toBe(2);
});
