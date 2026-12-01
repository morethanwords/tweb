import {beforeAll, expect, test, vi} from 'vitest';

import {getDatabaseState} from '@config/databases/state';
import pause from '@helpers/schedulers/pause';
import EncryptedStorageLayer from '@lib/encryptedStorageLayer';
import IDBStorage from '@lib/files/idb';
import EncryptionKeyStore from '@lib/passcode/keyStore';
import collectUnhandledRejections from '@/tests/helpers/collectUnhandledRejections';
import {decryptForTest, fakeEncryptionKey, setUpFakeIndexedDB} from '@/tests/helpers/fakeLocalEncryption';

vi.mock('@lib/crypto/cryptoMessagePort', async() => (await import('@/tests/helpers/fakeLocalEncryption')).fakeCryptoMessagePort);

const KEY = fakeEncryptionKey(0x3c);

beforeAll(() => {
  setUpFakeIndexedDB();
  EncryptionKeyStore.save(KEY);
});

// * with the passcode on, a store is written whole, encrypted, after each change: one write the browser refused (the
// * disk full, the connection closed) must not leave every later change in memory only, lost with the next reload
test('an encrypted store goes on saving after a write that failed', async() => {
  const db = getDatabaseState(1);
  const layer = EncryptedStorageLayer.getInstance(db, 'session__encrypted');
  await layer.ensureLoaded();

  const refused = new DOMException('The quota has been exceeded.', 'QuotaExceededError');
  const save = vi.spyOn(IDBStorage.prototype, 'save').mockRejectedValueOnce(refused);
  const unhandled = await collectUnhandledRejections(async() => {
    await layer.save('first', 1);
    await pause(20);
  });
  expect(save).toHaveBeenCalledTimes(1);
  expect(unhandled).toEqual([refused]);

  await layer.save('second', 2);
  await pause(20);

  const stored = await new IDBStorage(db, 'session__encrypted').get<Uint8Array>('data');
  expect(stored && decryptForTest(stored, KEY)).toEqual({first: 1, second: 2});
});
