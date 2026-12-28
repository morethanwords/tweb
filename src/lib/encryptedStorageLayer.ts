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
  whenSaved?: (committed?: boolean) => Promise<void>;
};

type StoredData = Record<string, any>;

function applyChanges(data: StoredData, changes: StoredData) {
  for(const name in changes) {
    if(changes[name] === undefined) delete data[name];
    else data[name] = changes[name];
  }

  return data;
}

function makeRevision() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

export default class EncryptedStorageLayer<T extends Database<any>> implements StorageLayer
{
  private static STORAGE_KEY = 'data';
  private static REVISION_KEY = 'revision';
  /**
   * Having a delay here can break the app after logout, due to the fact that some updates might be queued in here before the
   * storages were disabled, and after the timeout it will save the data anyway (that might have been cleared for logout)
   */
  private static STORAGE_THROTTLE_TIME_MS = 0;

  private static instances = new Map<string, EncryptedStorageLayer<Database<any>>>();

  private storage: IDBStorage<T>;
  private data: StoredData;

  private log: Logger;

  private loadingDataPromise: Promise<unknown> | undefined;

  /** Unreadable when opened is not empty: written as it is, memory would replace all that is kept (the accounts' auth keys). The next write reads the store first */
  private unread: boolean;
  private deletedWhileUnread = new Set<string>();
  private mergedWhileUnread = new Set<string>();
  private clearsMiddleware = getMiddleware();
  /** Another thread of the site writes the store too: each write puts a revision beside the value in the same transaction, `lastRevision` is the one this thread last saw; read alone it tells whether the value changed elsewhere. */
  private readonly revised: boolean;
  private lastRevision: string | undefined;

  private constructor(private db: T, private encryptedStoreName: T['stores'][number]['encryptedName']) {
    this.storage = new IDBStorage(db, encryptedStoreName);
    this.log = logger(`encrypted-storage-${encryptedStoreName}`)
    this.revised = !!db.stores.find((store) => store.encryptedName === encryptedStoreName)?.sharedEncrypted;
  }

  public static getInstance<T extends Database<any>>(db: T, encryptedStoreName: T['stores'][number]['encryptedName']): EncryptedStorageLayer<T> {
    const key = this.getStorageKey(db.name, encryptedStoreName);
    if(this.instances.has(key)) return this.instances.get(key) as EncryptedStorageLayer<T>;

    const instance = new EncryptedStorageLayer(db, encryptedStoreName);
    this.instances.set(key, instance);
    return instance;
  }

  /** What this thread has decrypted goes: the client is locked. The next to ask for a store reads the disk with the key it is unlocked with */
  public static forgetInstances() {
    this.instances.clear();
  }

  private static getStorageKey(dbName: string, storeName: string | undefined) {
    return `${dbName}**${storeName}`;
  }

  public static async encrypt(data: StoredData, key?: CryptoKey): Promise<Uint8Array | null> {
    if(!Object.keys(data).length) return null;

    const resolvedKey = key ?? await EncryptionKeyStore.get();
    if(!resolvedKey) throw new Error('No encryption key');
    const dataAsBuffer = convertToUint8Array(JSON.stringify(data));

    const result = await cryptoMessagePort.invokeCryptoNew({
      method: 'aes-local-encrypt',
      args: [{
        key: resolvedKey,
        data: dataAsBuffer
      }],
      transfer: [dataAsBuffer.buffer]
    });

    return result;
  }

  /** Transfers `data`'s buffer */
  public static async decrypt(data: Uint8Array, key?: CryptoKey): Promise<StoredData> {
    const resolvedKey = key ?? await EncryptionKeyStore.get();
    if(!resolvedKey) throw new Error('No encryption key');

    const result = await cryptoMessagePort.invokeCryptoNew({
      method: 'aes-local-decrypt',
      args: [{
        key: resolvedKey,
        encryptedData: data
      }],
      transfer: [data.buffer]
    });

    const decoded = new TextDecoder().decode(result);
    return JSON.parse(decoded);
  }

  /** Whether `key` opens what the store keeps (nothing kept opens with any). A key of a passcode changed since must not: the store would be taken for empty and overwritten */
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

  /** Unlike `loadEncrypted`, does not re-read the store when the data is already in memory */
  public async ensureLoaded() {
    if(!this.data && !this.loadingDataPromise) this.loadEncrypted();
    await this.waitToLoad();
  }

  public async hasStored() {
    const stored = await this.storage.get(EncryptedStorageLayer.STORAGE_KEY);
    return stored !== undefined && stored !== null;
  }

  public async loadDecrypted(data: StoredData) {
    // names only: the values are what the passcode protects, and a log may be sent
    this.log('loading decrypted', Object.keys(data));
    this.data = data;
    this.setRead();
    await this.saveToIDB();
  }

  /** Folds data left in the unencrypted store into this one; the already encrypted values win */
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

  /** Loaded, read again first if it could not be (`readBeforeWriting`): false while it still cannot be */
  private async loadReadable() {
    await this.waitToLoad();
    return !this.unread || this.readBeforeWriting();
  }

  /**
   * `afterChange`: a write after a change waits for the next one when the store still cannot be read. One asked for
   * directly (a store moved in, re-encrypted) is written all the same, as it always was: its caller lets go of the
   * source after it, and the store it fills is new more often than not (the passcode just turned on)
   */
  private saveToIDB = async(afterChange?: boolean): Promise<boolean> => {
    const middleware = this.clearsMiddleware.get();
    if(!(await this.loadReadable()) && afterChange) {
      return false;
    }

    const startTime = performance.now();


    const encryptedData = await EncryptedStorageLayer.encrypt(this.data);
    // cleared meanwhile (signing out): what was encrypted went with the store. A write asked for directly is written all the same
    if(afterChange && !middleware()) {
      return true;
    }

    if(!encryptedData) {
      await this.storage.delete(this.revised ? [EncryptedStorageLayer.STORAGE_KEY, EncryptedStorageLayer.REVISION_KEY] : EncryptedStorageLayer.STORAGE_KEY);
      this.lastRevision = undefined;
      return true;
    }

    const encryptedDataSize = encryptedData.length;

    const encryptionTime = performance.now();

    if(this.revised) {
      const revision = makeRevision();
      await this.storage.save([EncryptedStorageLayer.STORAGE_KEY, EncryptedStorageLayer.REVISION_KEY], [encryptedData, revision]);
      this.lastRevision = revision;
    } else {
      await this.storage.save(EncryptedStorageLayer.STORAGE_KEY, encryptedData);
    }


    const endTime = performance.now();

    if(DEBUG && IS_WORKER) {
      const f = (n: number) => n.toFixed(2);
      const port = MTProtoMessagePort.getInstance<false>();
      port.invokeVoid('log', `[${this.db.name}-${this.encryptedStoreName}] Encrypted and saved ` +
        `${encryptedDataSize} bytes (${formatBytesPure(encryptedDataSize, 2)}) of data in ${f(endTime - startTime)}ms ` +
        `-- (encrypted in ${f(encryptionTime - startTime)}ms, saved in ${f(endTime - encryptionTime)}ms)`)
    }

    return true;
  };

  private unsaved: CancellablePromise<void> | undefined;
  private saving: Promise<void> | undefined;
  private uncommitted = false;

  private saveToIDBThrottled = asyncThrottle(async() => {
    const unsaved = this.unsaved;
    this.unsaved = undefined;
    let unreadable = false;
    const saving = this.saving = this.saveToIDB(true).then((written) => {
      if(written) return;
      unreadable = true;
      throw new Error('the store cannot be read: the change is not on the disk');
    });
    try {
      await saving;
      this.uncommitted = false;
      unsaved?.resolve();
    } catch(error) {
      this.uncommitted = true;
      unsaved?.reject(error);
      if(!unreadable) this.log.error('cannot write the store', error);
    } finally {
      if(this.saving === saving) this.saving = undefined;
    }
  }, EncryptedStorageLayer.STORAGE_THROTTLE_TIME_MS);

  private saveChange() {
    if(!this.unsaved) {
      this.unsaved = deferredPromise();
      this.unsaved.catch(noop);
    }

    this.saveToIDBThrottled();
  }

  /** `committed`: throws when the changes are not on the disk, so what must not stay there (a deletion) is done again. */
  public async whenSaved(committed?: boolean) {
    // A failed flush can leave dirty changes with no pending write to wait for.
    if(committed && this.uncommitted && !this.unsaved && !this.saving) this.saveChange();
    // Wait for the write that carries these changes. Waiting for the store to go quiet could stall indefinitely.
    const writing = this.unsaved ?? this.saving;
    await Promise.all([
      committed ? writing : writing?.catch(noop),
      ...Array.from(this.writesAsStored, (writing) => writing.catch(noop))
    ]);
  }

  private writesAsStored: Set<Promise<unknown>> = new Set();
  private readsAsStored: Set<Promise<unknown>> = new Set();
  private keyChanging: Promise<unknown> | undefined;

  /** `operation` over the disk, past this copy, kept in `under` while it goes; not while the key changes (it would read with one key and write with the other) */
  private async overTheDisk<T>(under: Set<Promise<unknown>>, operation: () => Promise<T>): Promise<T> {
    while(this.keyChanging) {
      await this.keyChanging.catch(noop);
    }

    // Register the operation in the same turn as the key check so a key change cannot miss it.
    const promise = operation();
    under.add(promise);
    promise.catch(noop).finally(() => under.delete(promise));
    return promise;
  }

  /** `change` - the key replaced: the store read with the old one and written whole with the new one, nothing over the disk or read from it meanwhile */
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

  private async decryptStored(bytes: Uint8Array | null | undefined, copy?: boolean): Promise<StoredData> {
    if(bytes === null || bytes === undefined) return {};
    if(!(bytes instanceof Uint8Array)) throw new Error('Stored data in encrypted store is not a Uint8Array');

    // decrypting hands the bytes over to the crypto worker
    return EncryptedStorageLayer.decrypt(copy ? new Uint8Array(bytes) : bytes);
  }

  private async readValue(): Promise<{bytes?: Uint8Array, revision?: string}> {
    if(!this.revised) return {bytes: await this.storage.get<Uint8Array>(EncryptedStorageLayer.STORAGE_KEY)};
    const [bytes, revision] = await this.storage.get<any>([EncryptedStorageLayer.STORAGE_KEY, EncryptedStorageLayer.REVISION_KEY]);
    return {bytes, revision};
  }

  /** Throws when it cannot be read or decrypted: kept with another key (the passcode changed elsewhere) it is not nothing. */
  private async readAsStored(): Promise<{bytes?: Uint8Array, revision?: string, data: StoredData}> {
    const {bytes, revision} = await this.readValue();
    return {bytes, revision, data: await this.decryptStored(bytes, true)};
  }

  private readFresh() {
    return this.overTheDisk(this.readsAsStored, async() => {
      await this.whenSaved();
      return (await this.readAsStored()).data;
    });
  }

  /** Writes `changes` over what the disk keeps, not over this copy: another worker of the site writes the same store. `expected`: only while the disk keeps these values (else false). Nothing is written (answer nothing, not to be asked again) once the store is cleared after the request or after the `clears` counted then (`getClears`). Throws when what is kept cannot be read: taken for nothing, it would be overwritten */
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
      // Another worker can write while encryption is in flight, so compare the stored bytes atomically before committing and retry on mismatch.
      const isAsRead = (current: Uint8Array) => {
        return middleware() && (!current || !bytes ? !current === !bytes : compareUint8Arrays(current, bytes));
      };
      // Keep this copy's old revision so a later reload picks up the other entries it has never read.
      const revision = this.revised ? {[EncryptedStorageLayer.REVISION_KEY]: makeRevision()} : undefined;
      if(await this.storage.replaceIf(EncryptedStorageLayer.STORAGE_KEY, isAsRead, encryptedData ?? undefined, undefined, revision)) {
        if(this.data && middleware()) {
          this.takeInMemory(changes);
        }

        return true;
      }
    }
  }

  public async reload() {
    await this.ensureLoaded();
    for(;;) {
      await this.whenSaved();
      const changes = this.changes;
      const {revision, data} = await this.readAsStored();
      if(changes === this.changes && !this.unsaved && !this.saving && !this.writesAsStored.size) {
        this.data = data;
        this.lastRevision = revision;
        this.setRead();
        return;
      }
    }
  }

  /** What is kept, decrypted: nothing when nothing is kept or it cannot be decrypted. Throws when the store cannot be read */
  private async readStored(): Promise<StoredData> {
    const {bytes, revision} = await this.readValue();

    try {
      const data = await this.decryptStored(bytes);
      this.lastRevision = revision;
      return data;
    } catch(error) {
      // * not decrypted is not undecryptable: the crypto worker went with the bytes, and they are to be read again
      if((error as ApiError)?.type === 'PORT_DISCONNECTED') {
        throw error;
      }

      this.log(error);
      return {};
    }
  }

  private async loadFromIDB() {
    this.lastRevision = undefined;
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

  /** What is kept goes under what was written since the store could not be read, over what was moved in since, without what was deleted since. False while it still cannot be read */
  private async readBeforeWriting() {
    let stored: StoredData;
    try {
      stored = await this.readStored();
    } catch(error) {
      this.log.error('cannot read the store again', error);
      return false;
    }

    if(this.unread) {
      this.data = {...stored, ...this.data};
      this.mergedWhileUnread.forEach((name) => {
        if(name in stored) this.data[name] = stored[name];
      });
      this.deletedWhileUnread.forEach((name) => delete this.data[name]);
      this.setRead();
    }

    return true;
  }

  /** Reads the store again when another thread wrote it since: each keeps it whole in memory and writes it back, so a clear in the other one would come back. `forWrite`: whether it is stale has to be known, so one that cannot be told throws and the write is called off. */
  public async reloadIfChanged(forWrite?: boolean) {
    await this.waitToLoad();
    if(!this.revised || !this.data || this.unread) return false;
    await this.whenSaved();
    let revision: string;
    try {
      revision = await this.storage.get<string>(EncryptedStorageLayer.REVISION_KEY);
    } catch(error) {
      if(forWrite) throw error;
      return false;
    }

    if(revision === this.lastRevision) return false;

    try {
      await this.reload();
    } catch(error) {
      this.log.error('cannot read the store again', error);
      if(forWrite) throw error;
      return false;
    }

    return true;
  }

  public async reEncrypt() {
    await this.saveToIDB();
  }

  private changes = 0;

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

  /** Everything kept, for moving the store out (passcode turned off) before it is cleared. Throws while an unreadable store still cannot be read: taken for empty, it would be cleared for good. `fresh`: as the disk keeps it, past this copy */
  public async getAllEntries(fresh?: boolean): Promise<IDBStorage.Entries> {
    if(!fresh) await this.ensureReadable();

    return Object.entries(fresh ? await this.readFresh() : this.data);
  }

  /** One that could not be read is read again here and throws while it still cannot: taken for an empty one before being written whole, what it keeps would be lost. */
  public async ensureReadable() {
    await this.ensureLoaded();
    if(!(await this.loadReadable())) {
      throw new Error('the store cannot be read');
    }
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

  private clears = 0;

  public getClears() {
    return this.clears;
  }

  /** `kept` goes on the disk in the same write as the rest goes, never a moment without it for another worker. */
  public async clear(kept?: StoredData): Promise<void> {
    ++this.clears;
    this.clearsMiddleware.clean();
    this.uncommitted = false;
    this.data = {...kept};
    this.lastRevision = undefined;
    this.setRead();
    const encryptedData = kept && await EncryptedStorageLayer.encrypt(this.data);
    if(!encryptedData) {
      await this.storage.clear();
      return;
    }

    if(this.revised) {
      const revision = makeRevision();
      await this.storage.save([EncryptedStorageLayer.STORAGE_KEY, EncryptedStorageLayer.REVISION_KEY], [encryptedData, revision]);
      this.lastRevision = revision;
    } else {
      await this.storage.save(EncryptedStorageLayer.STORAGE_KEY, encryptedData);
    }
  }
}
