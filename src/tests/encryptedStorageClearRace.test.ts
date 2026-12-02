import {beforeAll, expect, test, vi} from 'vitest';

import {getDatabaseState} from '@config/databases/state';
import IDBStorage from '@lib/files/idb';
import EncryptionKeyStore from '@lib/passcode/keyStore';
import EncryptedStorageLayer from '@lib/encryptedStorageLayer';
import deferredPromise, {CancellablePromise} from '@helpers/cancellablePromise';
import pause from '@helpers/schedulers/pause';
import {fakeEncryptionKey, setUpFakeIndexedDB} from '@/tests/helpers/fakeLocalEncryption';

const encrypting = vi.hoisted(() => ({gate: undefined as Promise<void>, started: 0}));

// * the local encryption of the crypto worker, faked, and held up for as long as the test says
vi.mock('@lib/crypto/cryptoMessagePort', async() => {
  const {fakeCryptoMessagePort} = await import('@/tests/helpers/fakeLocalEncryption');
  return {default: {
    invokeCryptoNew: async(options: {method: string}) => {
      if(options.method === 'aes-local-encrypt') {
        ++encrypting.started;
        await encrypting.gate;
      }

      return fakeCryptoMessagePort.default.invokeCryptoNew(options);
    }
  }};
});

beforeAll(setUpFakeIndexedDB);

// * what signing in keeps there
const AUTH_KEY = {auth_key: 'secret'};

/**
 * Starts `write` on an account's encrypted store, clears the store while what it writes is being encrypted, and lets
 * the encryption finish: what `write` returned, and what the store keeps after it
 */
async function clearWhileEncrypting(accountNumber: number, write: (layer: EncryptedStorageLayer<any>) => Promise<unknown>) {
  EncryptionKeyStore.save(fakeEncryptionKey(7));
  const db = getDatabaseState(accountNumber as any);
  const layer = EncryptedStorageLayer.getInstance(db, 'webapp__encrypted');
  await layer.ensureLoaded();

  const gate: CancellablePromise<void> = deferredPromise();
  encrypting.gate = gate;
  const started = encrypting.started;
  const writing = write(layer);
  await vi.waitFor(() => expect(encrypting.started).toBe(started + 1));

  await layer.clear();
  gate.resolve();
  await writing;
  await pause(50);

  return {layer, kept: await new IDBStorage(db, 'webapp__encrypted').getAllEntries()};
}

// * Signing out clears the encrypted stores; a save already encrypting what was there wrote it back after the clear,
// * and the accounts' auth keys came back
test('a clear while a save is encrypting keeps the store empty', async() => {
  const {layer, kept} = await clearWhileEncrypting(1, (layer) => layer.save(Object.keys(AUTH_KEY), Object.values(AUTH_KEY)));

  expect(kept).toEqual([]);
  expect(await layer.getAllEntries()).toEqual([]);
});

// * what a store takes in from elsewhere (the leftovers of the unencrypted store, the passcode turned on) is let go of
// * there once it is written: dropped after a clear, it would be lost from both
test('a move into the store that a clear overtakes is still written', async() => {
  const {kept} = await clearWhileEncrypting(2, (layer) => layer.mergeDecrypted(AUTH_KEY));

  expect(kept).toHaveLength(1);
});
