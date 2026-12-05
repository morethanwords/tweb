import {Database} from '@config/databases';
import DEBUG from '@config/debug';
import toArray from '@helpers/array/toArray';
import convertToUint8Array from '@helpers/bytes/convertToUint8Array';
import {IS_WORKER} from '@helpers/context';
import formatBytesPure from '@helpers/formatBytesPure';
import asyncThrottle from '@helpers/schedulers/asyncThrottle';
import deferredPromise, {CancellablePromise} from '@helpers/cancellablePromise';
import noop from '@helpers/noop';
import deepEqual from '@helpers/object/deepEqual';
import compareUint8Arrays from '@helpers/bytes/compareUint8Arrays';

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

/** `changes` made to `data`: a name with nothing goes */
function applyChanges(data: StoredData, changes: StoredData) {
  for(const name in changes) {
    if(changes[name] === undefined) delete data[name];
    else data[name] = changes[name];
  }

  return data;
}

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
   * gone quiet: one kept busy would keep it waiting. And the writes over the disk under way (`writeAsStored`)
   */
  public async whenSaved() {
    await Promise.all([
      (this.unsaved ?? this.saving)?.catch(noop),
      ...Array.from(this.writesAsStored, (writing) => writing.catch(noop))
    ]);
  }

  // * the writes over what the disk keeps under way (`writeAsStored`), and the reads of it past this copy
  private writesAsStored: Set<Promise<unknown>> = new Set();
  private readsAsStored: Set<Promise<unknown>> = new Set();
  // * a change of the key under way (`whileKeyChanges`)
  private keyChanging: Promise<unknown>;

  /**
   * `operation` over the disk, past this copy, kept in `under` while it goes: not while the key changes - it would read
   * with one key and write with the other - and waited for by a change of it. Checked and kept at once
   */
  private async overTheDisk<T>(under: Set<Promise<unknown>>, operation: () => Promise<T>): Promise<T> {
    while(this.keyChanging) {
      await this.keyChanging.catch(noop);
    }

    const promise = operation();
    under.add(promise);
    promise.catch(noop).finally(() => under.delete(promise));
    return promise;
  }

  /**
   * `change` - the key replaced: the store read with the old one (`reload`) and written whole with the new one - with
   * nothing written over the disk or read from it past this copy meanwhile: what is asked for waits for it, what is
   * under way is done first. Over once `change` is, settled either way
   */
  public async whileKeyChanges<T>(change: () => Promise<T>): Promise<T> {
    const changing = (async() => {
      await Promise.all([this.whenSaved(), ...Array.from(this.readsAsStored, (reading) => reading.catch(noop))]);
      return change();
    })();
    this.keyChanging = changing;
    try {
      return await changing;
    } finally {
      if(this.keyChanging === changing) this.keyChanging = undefined;
    }
  }

  /** `bytes` as the store keeps them, decrypted: nothing for nothing kept. `copy`: the bytes stay as they are */
  private async decryptStored(bytes: Uint8Array, copy?: boolean): Promise<StoredData> {
    if(bytes === null || bytes === undefined) return {};
    if(!(bytes instanceof Uint8Array)) throw new Error('Stored data in encrypted store is not a Uint8Array'); // Should not happen but anyway))

    // * decrypting hands the bytes over to the crypto worker
    return EncryptedStorageLayer.decrypt(copy ? new Uint8Array(bytes) : bytes);
  }

  /**
   * What the disk keeps, as it is and decrypted. Throws when it cannot be read or decrypted - kept with another key (the
   * passcode changed elsewhere), it is not nothing
   */
  private async readAsStored(): Promise<{bytes?: Uint8Array, data: StoredData}> {
    const bytes = await this.storage.get<Uint8Array>(EncryptedStorageLayer.STORAGE_KEY);
    return {bytes, data: await this.decryptStored(bytes, true)};
  }

  /** What the disk keeps once this worker's writes are there, past this copy */
  private readFresh() {
    return this.overTheDisk(this.readsAsStored, async() => {
      await this.whenSaved();
      return (await this.readAsStored()).data;
    });
  }

  /**
   * Writes `changes` (a name with nothing goes) over what the disk keeps, not over this copy: it is read once, and another
   * worker of the site writes the same store. `expected`: only while the disk keeps these values, else nothing is
   * written (false). Nor once the store is cleared (signing out) after it was asked for - or after the `clears` counted
   * then (`getClears`), when what is written was read before: nothing is written, and the answer is nothing - not to be
   * asked again. What is kept is read and written in one transaction, and read again when another write comes in
   * between; this copy takes only the names written. Throws when what is kept cannot be read: taken for nothing, it would
   * be written over
   */
  public writeAsStored(changes: StoredData, expected?: StoredData, clears = this.clears): Promise<boolean | undefined> {
    const middleware = () => this.clears === clears;
    return this.overTheDisk(this.writesAsStored, () => this.writeOverStored(middleware, changes, expected));
  }

  private async writeOverStored(middleware: () => boolean, changes: StoredData, expected?: StoredData) {
    await this.waitToLoad();
    for(;;) {
      const {bytes, data: stored} = await this.readAsStored();
      if(!middleware()) {
        return undefined;
      }

      if(expected && Object.keys(expected).some((name) => !deepEqual(stored[name], expected[name]))) {
        return false;
      }

      const encryptedData = await EncryptedStorageLayer.encrypt(applyChanges({...stored}, changes));
      const isAsRead = (current: Uint8Array) => {
        return middleware() && (!current || !bytes ? !current === !bytes : compareUint8Arrays(current, bytes));
      };
      if(await this.storage.replaceIf(EncryptedStorageLayer.STORAGE_KEY, isAsRead, encryptedData ?? undefined)) {
        // * cleared meanwhile, the copy keeps nothing
        if(this.data && middleware()) {
          this.takeInMemory(changes);
        }

        return true;
      }
    }
  }

  /**
   * The copy read from the disk anew, once its own writes are there: what is to be written whole next (re-encrypted, or
   * moved out with the passcode turned off) is what is kept, not what this worker read at its start
   */
  public async reload() {
    await this.ensureLoaded();
    for(;;) {
      await this.whenSaved();
      const changes = this.changes;
      const {data} = await this.readAsStored();
      // * written meanwhile: read again
      if(changes === this.changes && !this.unsaved && !this.saving && !this.writesAsStored.size) {
        this.data = data;
        this.setRead();
        return;
      }
    }
  }

  /**
   * What is kept, decrypted: nothing when nothing is kept or it cannot be decrypted. Throws when the store cannot be read
   */
  private async readStored(): Promise<StoredData> {
    const storageData = await this.storage.get<Uint8Array>(EncryptedStorageLayer.STORAGE_KEY);

    try {
      return await this.decryptStored(storageData);
    } catch(error) {
      this.log(error);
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

  // * how many times the copy has been changed: a read of the disk that a change came during is not the copy's
  private changes = 0;

  /** `changes` (a name with nothing goes) into the copy, to be written by whoever writes it */
  private takeInMemory(changes: StoredData) {
    ++this.changes;
    applyChanges(this.data, changes);
    for(const name in changes) {
      if(changes[name] !== undefined) {
        this.deletedWhileUnread.delete(name);
        this.mergedWhileUnread.delete(name);
      } else if(this.unread) {
        this.deletedWhileUnread.add(name);
      }
    }
  }

  public async save(entryName: string | string[], value: any | any[]): Promise<void> {
    await this.waitToLoad();

    const values = toArray(value);
    this.takeInMemory(Object.fromEntries(toArray(entryName).map((name, idx) => [name, values[idx]])));
    this.saveChange();
  }

  /** `fresh`: as the disk keeps them, past this copy (`writeAsStored`) */
  public async get<T>(entryNames: string[], fresh?: boolean): Promise<T[]> {
    let data: StoredData;
    if(fresh) {
      data = await this.readFresh();
    } else {
      await this.waitToLoad();
      data = this.data;
    }

    return entryNames.map((entryName) => data[entryName]);
  }

  /**
   * Everything kept - what moving the store out (the passcode turned off) copies before it clears the store. One that
   * could not be read is read again here, and throws while it still cannot: taken for an empty one, nothing would be
   * copied and what it keeps would be cleared for good. `fresh`: as the disk keeps it, past this copy
   */
  public async getAllEntries(fresh?: boolean): Promise<IDBStorage.Entries> {
    if(!fresh && !(await this.loadReadable())) {
      throw new Error('the store cannot be read');
    }

    return Object.entries(fresh ? await this.readFresh() : this.data);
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

    this.takeInMemory(Object.fromEntries(toArray(entryName).map((name): [string, undefined] => [name, undefined])));
    this.saveChange();
  }

  // * how many times the store has been cleared (`clear`): what was read before one is not written after it
  private clears = 0;

  public getClears() {
    return this.clears;
  }

  public async clear(): Promise<void> {
    // await this.waitToLoad();

    ++this.clears;
    this.clearsMiddleware.clean();
    this.data = {};
    this.setRead(); // * nothing kept is to come back
    await this.storage.clear();
  }
}
