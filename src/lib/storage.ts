/*
 * Originally from:
 * https://github.com/zhukov/webogram
 * Copyright (C) 2014 Igor Zhukov <igor.beatle@gmail.com>
 * https://github.com/zhukov/webogram/blob/master/LICENSE
 */

import {Database} from '@config/databases';
import DEBUG, {MOUNT_CLASS_TO} from '@config/debug';
import deferredPromise, {CancellablePromise} from '@helpers/cancellablePromise';
import {IS_WORKER} from '@helpers/context';
import throttleWith from '@helpers/schedulers/throttleWith';
import IDBStorage from '@lib/files/idb';
import {logger} from '@lib/logger';
import DeferredIsUsingPasscode from '@lib/passcode/deferredIsUsingPasscode';
import EncryptedStorageLayer, {StorageLayer} from '@lib/encryptedStorageLayer';

function noop() {}

const THROTTLE_TIME = 16;

export default class AppStorage<
  Storage extends Record<string, any>,
  T extends Database<any>
> {
  private static STORAGES: AppStorage<any, Database<any>>[] = [];

  private storage: StorageLayer;
  private storagePromise: Promise<StorageLayer>;

  private cache: Partial<Storage>;
  private useStorage: boolean;
  private savingFreezed: boolean;

  private getPromises: Map<keyof Storage, CancellablePromise<Storage[keyof Storage]>>;
  private getThrottled: () => void;

  private keysToSet: Set<keyof Storage>;
  private saveThrottled: () => void;
  private saveDeferred: CancellablePromise<void>;
  private saved: Promise<unknown>;
  private savedTo: StorageLayer;

  private keysToDelete: Set<keyof Storage>;
  private deleteThrottled: () => void;
  private deleteDeferred: CancellablePromise<void>;

  private isEncryptable: boolean;
  private encryptedStoreName?: T['stores'][number]['encryptedName'];

  private log: ReturnType<typeof logger>;

  constructor(private db: T, private storeName: T['stores'][number]['name']) {
    this.log = logger(`AS-${db.name}-${storeName}`);

    this.cache = {};
    this.getPromises = new Map();
    this.keysToSet = new Set();
    this.saveDeferred = deferredPromise();
    this.keysToDelete = new Set();
    this.deleteDeferred = deferredPromise();

    const store = db.stores.find(store => store.name === storeName);
    this.isEncryptable = !!store?.encryptedName;
    this.encryptedStoreName = store?.encryptedName;

    if(AppStorage.STORAGES.length) {
      this.useStorage = AppStorage.STORAGES[0].useStorage;
    } else {
      this.useStorage = true;
    }

    this.savingFreezed = false;

    AppStorage.STORAGES.push(this);

    this.saveThrottled = throttleWith(queueMicrotask, this._save, false);
    this.deleteThrottled = throttleWith(queueMicrotask, this._delete, false);
    this.getThrottled = throttleWith(queueMicrotask, this._get, false);
  }


  private getPlainStorage() {
    return new IDBStorage(this.db, this.storeName);
  }

  private getEncryptedStorage() {
    return EncryptedStorageLayer.getInstance(this.db, this.encryptedStoreName);
  }

  private getStorage(): Promise<StorageLayer> {
    if(this.storage) return Promise.resolve(this.storage);

    return this.storagePromise ??= this.createStorage()
    .then((storage) => this.storage ??= storage)
    .finally(() => this.storagePromise = undefined); // * a failed open must not be cached, the next call retries
  }

  private async createStorage(): Promise<StorageLayer> {
    const isEncryptable = this.isEncryptable ?
      await DeferredIsUsingPasscode.isUsingPasscode() :
      false;

    if(!isEncryptable) {
      return this.getPlainStorage();
    }

    const storage = this.getEncryptedStorage();
    await storage.ensureLoaded();
    await this.encryptLeftovers(storage);

    return storage;
  }

  /** A store never opened while the passcode was being enabled had nothing to migrate then (`toggleEncrypted`): its data is left in the unencrypted store, fold it in on the first open. */
  private async encryptLeftovers(encryptedStorage: EncryptedStorageLayer<T>) {
    const plainStorage = this.getPlainStorage();

    // * best effort: the store has to open whatever happens here, the leftovers get another try next time
    try {
      const entries = await plainStorage.getAllEntries();
      if(!entries.length) return;

      this.log.warn('found unencrypted entries, encrypting them', entries.length);

      await encryptedStorage.mergeDecrypted(Object.fromEntries(entries));
      await plainStorage.clear();
    } catch(err) {
      this.log.error('encrypt leftovers error', err);
    }
  }

  private _save = async() => {
    const deferred = this.saveDeferred;
    this.saveDeferred = deferredPromise();

    const set = this.keysToSet;
    if(set.size) {
      const keys = Array.from(set.values()) as string[];
      set.clear();

      const values = keys.map((key) => this.cache[key]);
      try {
        const storage = await this.getStorage();
        this.saved = this.write(storage, keys, values);
        this.savedTo = storage;
      } catch(e) {
        this.log.error('set error', e, keys, values);
      }
    }

    deferred.resolve();

    if(set.size) {
      this.saveThrottled();
    }
  };

  private _delete = async() => {
    const deferred = this.deleteDeferred;
    this.deleteDeferred = deferredPromise();

    const set = this.keysToDelete;
    if(set.size) {
      const keys = Array.from(set.values()) as string[];
      set.clear();

      try {
        const storage = await this.getStorage();
        storage.delete(keys);
      } catch(e) {
        this.log.error('delete error', e, keys);
      }
    }

    deferred.resolve();

    if(set.size) {
      this.deleteThrottled();
    }
  };

  private _get = async() => {
    const keys = Array.from(this.getPromises.keys());

    const storage = await this.getStorage();
    storage.get(keys as string[]).then((values) => {
      for(let i = 0, length = keys.length; i < length; ++i) {
        const key = keys[i];
        const deferred = this.getPromises.get(key);
        if(deferred) {
          // @ts-ignore
          deferred.resolve(this.cache[key] = values[i]);
          this.getPromises.delete(key);
        }
      }
    }, (error: ApiError) => {
      const ignoreErrors: Set<ErrorType> = new Set(['NO_ENTRY_FOUND', 'STORAGE_OFFLINE']);
      if(!ignoreErrors.has(error.type)) {
        this.useStorage = false;
        this.log.error('get error', error, keys, this.storeName);
      }

      for(let i = 0, length = keys.length; i < length; ++i) {
        const key = keys[i];
        const deferred = this.getPromises.get(key);
        if(deferred) {
          deferred.resolve(undefined);
          this.getPromises.delete(key);
        }
      }
    }).finally(() => {
      if(this.getPromises.size) {
        this.getThrottled();
      }
    });
  };

  public isAvailable() {
    return this.useStorage;
  }

  public getCache() {
    return this.cache;
  }

  public getFromCache<T extends keyof Storage>(key: T) {
    return this.cache[key];
  }

  public setToCache(key: keyof Storage, value: Storage[typeof key]) {
    return this.cache[key] = value;
  }

  public async get<T extends keyof Storage>(key: T, useCache = true): Promise<Storage[T]> {
    if(this.cache.hasOwnProperty(key) && useCache) {
      return this.getFromCache(key);
    } else if(this.useStorage) {
      const r = this.getPromises.get(key);
      if(r) return r as any;

      const p = deferredPromise<Storage[T]>();
      this.getPromises.set(key, p as any);

      this.getThrottled();

      return p;
    }
  }

  public async getAll(): Promise<any[]> {
    const storage = await this.getStorage();
    return storage.getAll().catch(() => [] as any[]);
  }

  public async getAllKeys(): Promise<IDBValidKey[]> {
    const storage = await this.getStorage();
    return storage.getAllKeys().catch(() => [] as IDBValidKey[]);
  }

  /** `fresh`: as the disk keeps them, past the copy the encrypted layer keeps (another thread writes the same store); a disk that cannot be read now is not taken for an empty one. */
  public async getAllEntries(fresh?: boolean) {
    const storage = await this.getStorage();
    if(fresh && storage instanceof EncryptedStorageLayer) {
      const entries = await storage.getAllEntries(true).catch((): IDBStorage.Entries => undefined);
      if(entries) {
        return entries;
      }
    }

    return storage.getAllEntries().catch(() => [] as IDBStorage.Entries);
  }

  private warnAboutSaving() {
    // TODO: Save data only in worker
  }

  protected write(storage: StorageLayer, keys: string[], values: any[]): Promise<unknown> {
    return storage.save(keys, values);
  }

  /** `set` answers once the data is handed to the database; a thread that closes before the disk has it loses it. */
  public async whenSaved() {
    if(this.keysToSet.size) await this.saveDeferred;
    await this.saved;
    // * an encrypted store answers before its write is on the disk
    await this.savedTo?.whenSaved?.();
  }

  protected willWrite(onlyLocal?: boolean) {
    return this.useStorage && !onlyLocal && !this.savingFreezed;
  }

  public set(obj: Partial<Storage>, onlyLocal = false) {
    const canUseStorage = this.willWrite(onlyLocal);

    this.warnAboutSaving();

    let setSomething = false;
    for(const key in obj) {
      if(obj.hasOwnProperty(key)) {
        const value = obj[key];
        this.setToCache(key, value);

        if(canUseStorage) {
          this.keysToSet.add(key);
          this.keysToDelete.delete(key);
          this.saveThrottled();
        }

        setSomething = true;
      }
    }

    return canUseStorage && setSomething ? this.saveDeferred : Promise.resolve();
  }

  public delete(key: keyof Storage, saveLocal = false) {
    this.warnAboutSaving();

    // ! it is needed here
    key = '' + (key as string);

    if(!saveLocal) {
      delete this.cache[key];
    }

    if(this.useStorage) {
      this.keysToSet.delete(key);
      this.keysToDelete.add(key);
      this.deleteThrottled();
    }

    return this.useStorage ? this.deleteDeferred : Promise.resolve();
  }

  public forgetCache() {
    for(const key in this.cache) {
      delete this.cache[key];
    }
  }

  public async clear(saveLocal = false) {
    if(!saveLocal) {
      this.forgetCache();
    }

    // * both stores are wiped directly, without opening the storage: opening the encrypted one waits for
    // * the passcode key, and clearing has to work while locked (logging out from the lock screen)
    try {
      await Promise.all([
        this.getPlainStorage().clear(),
        this.isEncryptable && this.getEncryptedStorage().clear()
      ]);
    } catch{}
  }

  /** All that `clear` takes but what is under `kept`, from the disk too (also what this thread never read, and once a read failed). The layer in the clear keeps `kept` in one transaction; the encrypted one is saved whole from this thread's copy, `kept` too, and nothing written after it (written back, it would go over what another thread put there meanwhile). */
  public async clearAllBut(kept: keyof Storage & string) {
    const cached = this.cache[kept];
    this.forgetCache();
    if(cached !== undefined) this.cache[kept] = cached;

    const storage = await this.getStorage();
    if(storage instanceof EncryptedStorageLayer) {
      delete this.cache[kept];
      await storage.clear();
    } else {
      await (storage as IDBStorage<T>).clearAllBut(kept);
    }

    if(!this.isEncryptable) return;
    // Clear the inactive layer too so plaintext leftovers cannot be folded back in at the next encrypted open.
    await (storage instanceof EncryptedStorageLayer ? this.getPlainStorage() : this.getEncryptedStorage()).clear();
  }

  public async unfreezeAsync(callback: () => Promise<unknown>) {
    const prevFreezed = this.savingFreezed;
    this.savingFreezed = false;
    try {
      await callback();
    } catch(err) {
      console.error('unfreezeAsync callback error:', err);
    }
    this.savingFreezed = prevFreezed;
  }

  public static toggleStorage(enabled: boolean, clearWrite: boolean) {
    return Promise.all(this.STORAGES.map((storage) => {
      storage.useStorage = enabled;

      if(!IS_WORKER || !clearWrite) {
        return;
      }

      if(!enabled) {
        storage.keysToSet.clear();
        storage.keysToDelete.clear();
        storage.getPromises.forEach((deferred) => deferred.resolve(undefined));
        storage.getPromises.clear();
      } else {
        return storage.set(storage.cache);
      }
    })).catch(noop);
  }

  public static freezeSaving<T extends Database<any>>(callback: () => any, names: T['stores'][number]['name'][]) {
    this.STORAGES.forEach((storage) => storage.savingFreezed = true);
    try {
      callback();
    } catch(err) {
      console.error('freezeSaving callback error:', err);
    }
    this.STORAGES.forEach((storage) => storage.savingFreezed = false);
  }

  public static async freezeSavingAsync(callback: () => Promise<unknown>) {
    this.STORAGES.forEach((storage) => storage.savingFreezed = true);
    try {
      await callback();
    } catch(err) {
      console.error('freezeSavingAsync callback error:', err);
    }
    this.STORAGES.forEach((storage) => storage.savingFreezed = false);
  }

  /** The direction is taken from the argument, never from `this.storage`: by the time this runs `getStorage` would answer with the layer the new flag dictates, and the data would be read from the empty destination. */
  private async toggleEncrypted(shouldEncrypt: boolean) {
    if(!this.isEncryptable) return;

    const encryptedStorage = this.getEncryptedStorage();
    const plainStorage = this.getPlainStorage();

    if(shouldEncrypt) {
      // an unreadable store is left alone rather than wiped, `encryptLeftovers` picks it up on the next open
      const entries = await plainStorage.getAllEntries().catch((err) => {
        this.log.error('toggle encrypted read error', err);
        return undefined as IDBStorage.Entries;
      });

      await encryptedStorage.mergeDecrypted(Object.fromEntries(entries || []));
      if(entries) await plainStorage.clear();

      this.storage = encryptedStorage;
    } else {
      await encryptedStorage.ensureLoaded();
      // a store that cannot be read even now is left alone rather than wiped, and goes on in the clear: what is written from now on is kept
      const entries = await encryptedStorage.getAllEntries().catch((err) => {
        this.log.error('toggle decrypted read error', err);
        return undefined as IDBStorage.Entries;
      });

      if(entries?.length) {
        await plainStorage.save(entries.map((entry) => entry[0] as string), entries.map((entry) => entry[1]));
      }

      if(entries) await encryptedStorage.clear();

      this.storage = plainStorage;
    }

    this.storagePromise = undefined;
  }

  /** Has to be awaited BEFORE the encryption key is replaced, or a store nobody opened yet stays encrypted with the old key and becomes unreadable. */
  private async loadEncrypted() {
    if(!this.isEncryptable) return;
    if(!(await DeferredIsUsingPasscode.isUsingPasscode())) return;

    await this.getStorage();
  }

  private async reEncrypt() {
    if(!(this.storage instanceof EncryptedStorageLayer)) return;

    await this.storage.reEncrypt();
  }

  public static async toggleEncryptedForAll(shouldEncrypt: boolean) {
    await this.freezeSavingAsync(async() => {
      await Promise.all(
        this.STORAGES.map((storage) => storage.toggleEncrypted(shouldEncrypt))
      );
    });
  }

  public static async loadEncryptedForAll() {
    await Promise.all(
      this.STORAGES.map((storage) => storage.loadEncrypted().catch((err) => {
        storage.log.error('load encrypted error', err);
      }))
    );
  }

  public static async reEncryptEncrypted() {
    await this.freezeSavingAsync(async() => {
      await Promise.all(
        this.STORAGES.map((storage) => storage.reEncrypt())
      );
    });
  }
}

MOUNT_CLASS_TO && (MOUNT_CLASS_TO.AppStorage = AppStorage);
