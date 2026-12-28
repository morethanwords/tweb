import SuperMessagePort from '@lib/superMessagePort';
import {EncryptionKeyBytes, exportEncryptionKey, importEncryptionKey} from '@lib/passcode/keyStore';

const IV_LENGTH = 12;

/** WebKit cannot clone a CryptoKey into a SharedWorker (the call is dropped and never answers), so a key crossing into one goes as its raw bytes: `toLocalDataKeyBytes`. */
export type LocalDataKey = CryptoKey | EncryptionKeyBytes;

const exportedKeys: WeakMap<CryptoKey, Promise<EncryptionKeyBytes>> = new WeakMap();
export function toLocalDataKeyBytes(key: CryptoKey) {
  let bytes = exportedKeys.get(key);
  if(!bytes) exportedKeys.set(key, bytes = exportEncryptionKey(key));
  return bytes;
}

// * imported for each call (some 0.01 ms): this worker goes on through the client's lock, and must be left with no key then
function toCryptoKey(key: LocalDataKey): Promise<CryptoKey> | CryptoKey {
  return ArrayBuffer.isView(key) ? importEncryptionKey(key) : key;
}

export type EncryptLocalDataArgs = {
  key: LocalDataKey;
  data: Uint8Array;
};

export async function encryptLocalData({key, data}: EncryptLocalDataArgs) {
  const iv = crypto.getRandomValues(new Uint8Array(IV_LENGTH));

  const encrypted = await crypto.subtle.encrypt(
    {name: 'AES-GCM', iv: iv as BufferSource},
    await toCryptoKey(key),
    data as BufferSource
  );

  const combined = new Uint8Array(iv.length + encrypted.byteLength);
  combined.set(iv, 0);
  combined.set(new Uint8Array(encrypted), iv.length);

  return new SuperMessagePort.TransferableResult(combined, [combined.buffer]);
}

export type DecryptLocalDataArgs = {
  key: LocalDataKey;
  encryptedData: Uint8Array;
};

export async function decryptLocalData({key, encryptedData}: DecryptLocalDataArgs) {
  const iv = encryptedData.slice(0, IV_LENGTH);
  const ciphertext = encryptedData.slice(IV_LENGTH);

  const decrypted = await crypto.subtle.decrypt(
    {name: 'AES-GCM', iv: iv as BufferSource},
    await toCryptoKey(key),
    ciphertext as BufferSource
  );

  return new SuperMessagePort.TransferableResult(decrypted, [decrypted])
}
