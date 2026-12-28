import deferredPromise, {CancellablePromise} from '@helpers/cancellablePromise';
import StaticUtilityClass from '@lib/staticUtilityClass';

/** The key as it crosses the MTProto worker's port: WebKit cannot clone a CryptoKey into a SharedWorker or out of one - the message is dropped where it arrives ('messageerror') and the waiter waits forever (Safari stayed on the lock screen after the right passcode) - so it goes over as raw bytes */
export type EncryptionKeyBytes = Uint8Array;

export function exportEncryptionKey(key: CryptoKey): Promise<EncryptionKeyBytes>;
export function exportEncryptionKey(key: CryptoKey | null | undefined): Promise<EncryptionKeyBytes | null>;
export async function exportEncryptionKey(key: CryptoKey | null | undefined): Promise<EncryptionKeyBytes | null> {
  return key ? new Uint8Array(await crypto.subtle.exportKey('raw', key)) : null;
}

export function importEncryptionKey(bytes: EncryptionKeyBytes): Promise<CryptoKey>;
export function importEncryptionKey(bytes: EncryptionKeyBytes | null | undefined): Promise<CryptoKey | null>;
export async function importEncryptionKey(bytes: EncryptionKeyBytes | null | undefined): Promise<CryptoKey | null> {
  return bytes ? crypto.subtle.importKey('raw', bytes as BufferSource, {name: 'AES-GCM'}, true, ['encrypt', 'decrypt']) : null;
}


export default class EncryptionKeyStore extends StaticUtilityClass {
  private static key: CryptoKey | null = null;

  private static deferred: CancellablePromise<void> | undefined = deferredPromise<void>();

  public static async get() {
    if(this.deferred) await this.deferred;
    return this.key;
  }

  public static getUndeferred() {
    return this.key;
  }

  public static async getAsBase64() {
    const key = await this.get();
    if(!key) return null;

    const base64Key = btoa(String.fromCharCode(...await exportEncryptionKey(key)));

    return base64Key;
  }

  public static save(key?: CryptoKey | null) {
    this.key = key || null;
    this.deferred?.resolve();
    this.deferred = undefined;
  }

  public static resetDeferred() {
    this.key = null;
    // whoever waits for the key since an earlier lock goes on waiting for the same one
    this.deferred ??= deferredPromise();
  }
}
