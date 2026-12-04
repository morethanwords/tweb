import {Database} from '@config/databases';
import DEBUG from '@config/debug';
import toArray from '@helpers/array/toArray';
import convertToUint8Array from '@helpers/bytes/convertToUint8Array';
import {IS_WORKER} from '@helpers/context';
import formatBytesPure from '@helpers/formatBytesPure';
import asyncThrottle from '@helpers/schedulers/asyncThrottle';
import deferredPromise, {CancellablePromise} from '@helpers/cancellablePromise';
import noop from '@helpers/noop';

import cryptoMessagePort from '@lib/crypto/cryptoMessagePort';
import IDBStorage from '@lib/files/idb';
import {logger, Logger} from '@lib/logger';
import MTProtoMessagePort from '@lib/mainWorker/mainMessagePort';
import EncryptionKeyStore from '@lib/passcode/keyStore';
import {getMiddleware} from '@helpers/middleware';


export interface StorageLayer {
  save: (entryName: string | string[], value: any | any[]) => Promise<unknown>;
  get: <T>(entryNames: string[]) => Promise<T[]>;
  getAllEntries: () => Promise<IDBStorage.Entries>;
  getAll: <T>() => Promise<T[]>;
  getAllKeys: () => Promise<IDBValidKey[]>;
  delete: (entryName: string | string[]) => Promise<void>;
  clear: () => Promise<void>;
  // * once what was written is on the disk, for a layer that answers before
  whenSaved?: () => Promise<void>;
};

type StoredData = Record<string, any>;

export default class EncryptedStorageLayer<T extends Database<any>> implements StorageLayer
{
  private static STORAGE_KEY = 'data';
  // private static STORAGE_THROTTLE_TIME_MS = 250;
  /**
   * Having a delay here can break the app after logout, due to the fact that some updates might be queued in here before the
   * storages were disabled, and after the timeout it will save the data anyway (that might have been cleared for logout)
   */
  private static STORAGE_THROTTLE_TIME_MS = 0;

  private static instances = new Map<string, EncryptedStorageLayer<Database<any>>>();

  private storage: IDBStorage<T>;
  private data: StoredData;

  private log: Logger;

  private loadingDataPromise: Promise<unknown>;

  /**
   * The store could not be read when it was opened, which is not the same as one with nothing in it: what is in memory
   * then is only what was written since, and written as it is it would take the place of all that is kept (the
   * accounts' auth keys, in `localStorage__encrypted`). The next write reads the store again first
   */
  private unread: boolean;
  private deletedWhileUnread = new Set<string>();
  /**
   * Moved in meanwhile from the unencrypted store (`mergeDecrypted`) and not written since: what is kept is newer
   */
  private mergedWhileUnread = new Set<string>();
  // * a clear cleans it: a write after a change of what was there before the clear must not land after it
  private clearsMiddleware = getMiddleware();

  private constructor(private db: T, private encryptedStoreName: T['stores'][number]['encryptedName']) {
    this.storage = new IDBStorage(db, encryptedStoreName);
    this.log = logger(`encrypted-storage-${encryptedStoreName}`)
  }

  public static getInstance<T extends Database<any>>(db: T, encryptedStoreName: T['stores'][number]['encryptedName']): EncryptedStorageLayer<T> {
    const key = this.getStorageKey(db.name, encryptedStoreName);
    if(this.instances.has(key)) return this.instances.get(key) as EncryptedStorageLayer<T>;

    const instance = new EncryptedStorageLayer(db, encryptedStoreName);
    this.instances.set(key, instance);
    return instance;
  }

  private static getStorageKey(dbName: string, storeName: string) {
    return `${dbName}**${storeName}`;
  }

  /**
   * `data` as JSON under the passcode's key, nothing for nothing
   */
  public static async encrypt(data: StoredData): Promise<Uint8Array | null> {
    if(!Object.keys(data).length) return null;

    const key = await EncryptionKeyStore.get();
    const dataAsBuffer = convertToUint8Array(JSON.stringify(data));

    const result = await cryptoMessagePort.invokeCryptoNew({
      method: 'aes-local-encrypt',
      args: [{
        key,
        data: dataAsBuffer
      }],
      transfer: [dataAsBuffer.buffer]
    });

    return result;
  }

  /**
   * `data` decrypted with `key`, the passcode's key unless given. Transfers `data`'s buffer
   */
  public static async decrypt(data: Uint8Array, key?: CryptoKey): Promise<StoredData> {
    key ??= await EncryptionKeyStore.get();

    const result = await cryptoMessagePort.invokeCryptoNew({
      method: 'aes-local-decrypt',
      args: [{
        key,
        encryptedData: data
      }],
      transfer: [data.buffer]
    });

    const decoded = new TextDecoder().decode(result);
    return JSON.parse(decoded);
  }

  /**
   * Whether `key` opens what the store keeps - nothing kept opens with any. One of a passcode changed since it was taken
   * does not: read with it, the store would be taken for an empty one, and what is written then would take the place of
   * all it keeps
   */
  public static async opensWith<T extends Database<any>>(
    db: T,
    encryptedStoreName: T['stores'][number]['encryptedName'],
    key: CryptoKey
  ) {
    try {
      const storageData = await new IDBStorage(db, encryptedStoreName).get<Uint8Array>(EncryptedStorageLayer.STORAGE_KEY);
      if(storageData !== null && storageData !== undefined) {
        await EncryptedStorageLayer.decrypt(storageData, key);
      }

      return true;
    } catch(error) {
      return false;
    }
  }

  public loadEncrypted() {
    (async() => {
      this.loadingDataPromise = this.loadFromIDB();
      await this.loadingDataPromise;
      this.loadingDataPromise = undefined;
    })();
  }

  /**
   * Unlike `loadEncrypted`, will not re-read the store when the data is already in memory
   */
  public async ensureLoaded() {
    if(!this.data && !this.loadingDataPromise) this.loadEncrypted();
    await this.waitToLoad();
  }

  /**
   * Whether anything is written in the store: what is in memory is empty as well when that could not be read
   */
  public async hasStored() {
    const stored = await this.storage.get(EncryptedStorageLayer.STORAGE_KEY);
    return stored !== undefined && stored !== null;
  }

  public async loadDecrypted(data: StoredData) {
    // * the names only: the values are what the passcode protects (the accounts' auth keys among them), and a log may
    // * be collected and sent (Settings -> Experimental)
    this.log('loading decrypted', Object.keys(data));
    this.data = data;
    this.setRead(); // * all of it, as it is to be kept
    await this.saveToIDB();
  }

  /**
   * Folds data that was left in the unencrypted store into this one. \
   * The already encrypted values win, they are the newer ones
   */
  public async mergeDecrypted(data: StoredData) {
    await this.ensureLoaded();

    this.log('merging decrypted', Object.keys(data));
    if(this.unread) {
      for(const name in data) {
        if(!(name in this.data)) this.mergedWhileUnread.add(name);
      }
    }

    this.data = {...data, ...this.data};
    await this.saveToIDB();
  }

  private waitToLoad() {
    if(this.loadingDataPromise) return this.loadingDataPromise;
  }

  /**
   * Loaded, and read again first if it could not be read (`readBeforeWriting`): false while it still cannot be
   */
  private async loadReadable() {
    await this.waitToLoad();
    return !this.unread || this.readBeforeWriting();
  }

  /**
   * `afterChange`: a write after a change waits for the next one when the store still cannot be read. One asked for
   * directly (a store moved in, re-encrypted) is written all the same, as it always was: its caller lets go of the
   * source after it, and the store it fills is new more often than not (the passcode just turned on)
   */
  private saveToIDB = async(afterChange?: boolean) => {
    const middleware = this.clearsMiddleware.get();
    if(!(await this.loadReadable()) && afterChange) {
      return;
    }

    const startTime = performance.now();


    const encryptedData = await EncryptedStorageLayer.encrypt(this.data);
    // * cleared meanwhile (signing out): what was encrypted went with the store. A write asked for directly is written
    // * all the same, as it always was: its caller lets go of the source of what it carries after it
    if(afterChange && !middleware()) {
      return;
    }

    if(!encryptedData) { // * nothing left to store, the previous value must not stay behind
      await this.storage.delete(EncryptedStorageLayer.STORAGE_KEY);
      return;
    }

    const encryptedDataSize = encryptedData.length;

    const encryptionTime = performance.now();

    await this.storage.save(EncryptedStorageLayer.STORAGE_KEY, encryptedData);


    const endTime = performance.now();

    if(DEBUG && IS_WORKER) {
      /**
       * The time it takes is very random, it might be because of the busy-ness of the crypto worker and the indexed DB
       *
       * Can be a log for 5.5 KB in 8ms, and then another for 40 KB in just 3ms
       * Or a whole MegaByte in just 20ms which is not proportional at all
       */
      const f = (n: number) => n.toFixed(2);
      const port = MTProtoMessagePort.getInstance<false>();
      port.invokeVoid('log', `[${this.db.name}-${this.encryptedStoreName}] Encrypted and saved ` +
        `${encryptedDataSize} bytes (${formatBytesPure(encryptedDataSize, 2)}) of data in ${f(endTime - startTime)}ms ` +
        `-- (encrypted in ${f(encryptionTime - startTime)}ms, saved in ${f(endTime - encryptionTime)}ms)`)
    }
  };

  // * the changes asked to be written and not on the disk yet, and the write under way (`whenSaved`)
  private unsaved: CancellablePromise<void>;
  private saving: Promise<void>;

  private saveToIDBThrottled = asyncThrottle(async() => {
    // * this write carries every change made till now
    const unsaved = this.unsaved;
    this.unsaved = undefined;
    const saving = this.saving = this.saveToIDB(true);
    try {
      await saving;
    } finally {
      if(this.saving === saving) this.saving = undefined;
      unsaved?.resolve();
    }
  }, EncryptedStorageLayer.STORAGE_THROTTLE_TIME_MS);

  /** A change is written, a moment later (`whenSaved`) */
  private saveChange() {
    this.unsaved ??= deferredPromise();
    this.saveToIDBThrottled();
  }

  /**
   * Once the changes made so far are on the disk - or will not be, the store could not be read: `save` and `delete`
   * answer once they are in memory, and a reader elsewhere reads the disk. The write that carries them, not the store
   * gone quiet: one kept busy would keep it waiting
   */
  public async whenSaved() {
    await (this.unsaved ?? this.saving)?.catch(noop);
  }

  /**
   * Whether this copy holds `keys` as the disk does, once its own writes are there: it is read once, and another
   * worker of the site writes the same store
   */
  public async isAsStored(keys: string[]) {
    await this.ensureLoaded();
    await this.whenSaved();
    const stored = await this.readStored();
    return keys.every((key) => JSON.stringify(stored[key]) === JSON.stringify(this.data[key]));
  }

  /**
   * What is kept, decrypted: nothing when nothing is kept or it cannot be decrypted. Throws when the store cannot be read
   */
  private async readStored(): Promise<StoredData> {
    const storageData = await this.storage.get(EncryptedStorageLayer.STORAGE_KEY);

    try {
      if(storageData === null || storageData === undefined) throw null;
      if(!(storageData instanceof Uint8Array)) throw new Error('Stored data in encrypted store is not a Uint8Array'); // Should not happen but anyway))

      return await EncryptedStorageLayer.decrypt(storageData);
    } catch(error) {
      if(error) this.log(error);
      return {};
    }
  }

  private async loadFromIDB() {
    try {
      this.data = await this.readStored();
      this.setRead();
    } catch(error) {
      this.log.error('cannot read the store', error);
      this.data = {};
      this.unread = true;
    }

    return this.data;
  }

  private setRead() {
    this.unread = false;
    this.deletedWhileUnread.clear();
    this.mergedWhileUnread.clear();
  }

  /**
   * What is kept goes under what was written since the store could not be read, over what was moved in since, without
   * what was deleted since. False while it still cannot be read
   */
  private async readBeforeWriting() {
    let stored: StoredData;
    try {
      stored = await this.readStored();
    } catch(error) {
      this.log.error('cannot read the store again', error);
      return false;
    }

    if(this.unread) { // * not read meanwhile, by a write before this one
      this.data = {...stored, ...this.data};
      this.mergedWhileUnread.forEach((name) => {
        if(name in stored) this.data[name] = stored[name];
      });
      this.deletedWhileUnread.forEach((name) => delete this.data[name]);
      this.setRead();
    }

    return true;
  }

  public async reEncrypt() {
    await this.saveToIDB();
  }

  public async save(entryName: string | string[], value: any | any[]): Promise<void> {
    await this.waitToLoad();

    const names = toArray(entryName);
    const values = toArray(value);

    names.forEach((name, idx) => {
      this.data[name] = values[idx];
      this.deletedWhileUnread.delete(name);
      this.mergedWhileUnread.delete(name);
    });

    this.saveChange();
  }

  public async get<T>(entryNames: string[]): Promise<T[]> {
    await this.waitToLoad();

    return entryNames.map((entryName) => this.data[entryName]);
  }

  /**
   * Everything kept - what moving the store out (the passcode turned off) copies before it clears the store. One that
   * could not be read is read again here, and throws while it still cannot: taken for an empty one, nothing would be
   * copied and what it keeps would be cleared for good
   */
  public async getAllEntries(): Promise<IDBStorage.Entries> {
    if(!(await this.loadReadable())) {
      throw new Error('the store cannot be read');
    }

    return Object.entries(this.data);
  }

  public async getAll<T>(): Promise<T[]> {
    await this.waitToLoad();

    return Object.values(this.data);
  }

  public async getAllKeys(): Promise<IDBValidKey[]> {
    await this.waitToLoad();

    return Object.keys(this.data);
  }

  public async delete(entryName: string | string[]): Promise<void> {
    await this.waitToLoad();

    const names = toArray(entryName);
    names.forEach(name => {
      delete this.data[name];
      if(this.unread) this.deletedWhileUnread.add(name);
    });

    this.saveChange();
  }

  public async clear(): Promise<void> {
    // await this.waitToLoad();

    this.clearsMiddleware.clean();
    this.data = {};
    this.setRead(); // * nothing kept is to come back
    await this.storage.clear();
  }
}
