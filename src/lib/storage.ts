/*
 * Originally from:
 * https://github.com/zhukov/webogram
 * Copyright (C) 2014 Igor Zhukov <igor.beatle@gmail.com>
 * https://github.com/zhukov/webogram/blob/master/LICENSE
 */

import {Database} from '@config/databases';
import DEBUG, {MOUNT_CLASS_TO} from '@config/debug';
// import DATABASE_SESSION from "@config/databases/session";
import deferredPromise, {CancellablePromise} from '@helpers/cancellablePromise';
import {IS_WORKER} from '@helpers/context';
import throttleWith from '@helpers/schedulers/throttleWith';
// import { WorkerTaskTemplate } from "@types";
import IDBStorage from '@lib/files/idb';
import {logger} from '@lib/logger';
import DeferredIsUsingPasscode from '@lib/passcode/deferredIsUsingPasscode';
import EncryptedStorageLayer, {StorageLayer} from '@lib/encryptedStorageLayer';

function noop() {}

/* export interface LocalStorageProxySetTask extends WorkerTaskTemplate {
  type: 'localStorageProxy',
  payload: {
    type: 'set',
    keys: string[],
    values: any[]
  }
};

export interface LocalStorageProxyDeleteTask extends WorkerTaskTemplate {
  type: 'localStorageProxy',
  payload: {
    type: 'delete',
    keys: string[]
  }
}; */

const THROTTLE_TIME = 16;

/* Storage extends {[name: string]: any} *//* Storage extends Record<string, any> */
export default class AppStorage<
  Storage extends Record<string, any>,
  T extends Database<any>
> {
  private static STORAGES: AppStorage<any, Database<any>>[] = [];

  private storage: StorageLayer;
  private storagePromise: Promise<StorageLayer>;

  // private cache: Partial<{[key: string]: Storage[typeof key]}> = {};
  private cache: Partial<Storage>;
  private useStorage: boolean;
  private savingFreezed: boolean;

  private getPromises: Map<keyof Storage, CancellablePromise<Storage[keyof Storage]>>;
  private getThrottled: () => void;

  private keysToSet: Set<keyof Storage>;
  private saveThrottled: () => void;
  private saveDeferred: CancellablePromise<void>;
  // * the last writes handed to the database: done once they are on the disk (`whenSaved`)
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

    this.saveThrottled = throttleWith(queueMicrotask, this._save, /* THROTTLE_TIME,  */false);
    this.deleteThrottled = throttleWith(queueMicrotask, this._delete, /* THROTTLE_TIME,  */false);
    this.getThrottled = throttleWith(queueMicrotask, this._get, /* THROTTLE_TIME,  */false);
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

  /**
   * A store that was never opened while the passcode was being enabled had nothing to migrate back then
   * (see `toggleEncrypted`), so its data was left lying in the unencrypted store - fold it in on the first open
   */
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
        // console.log('setItem: will set', key/* , value */);
        // await this.cacheStorage.delete(key); // * try to prevent memory leak in Chrome leading to 'Unexpected internal error.'
        // await this.storage.save(key, new Response(value, {headers: {'Content-Type': 'application/json'}}));

        /* if(db === DATABASE_SESSION && !('localStorage' in self)) { // * support legacy Webogram's localStorage
          self.postMessage({
            type: 'localStorageProxy',
            payload: {
              type: 'set',
              keys,
              values
            }
          } as LocalStorageProxySetTask);
        } */

        const storage = await this.getStorage();
        this.saved = this.write(storage, keys, values);
        this.savedTo = storage;
        // console.log('setItem: have set', key/* , value */);
      } catch(e) {
        // this.useCS = false;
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
        /* if(db === DATABASE_SESSION && !('localStorage' in self)) { // * support legacy Webogram's localStorage
          self.postMessage({
            type: 'localStorageProxy',
            payload: {
              type: 'delete',
              keys
            }
          } as LocalStorageProxyDeleteTask);
        } */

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

      // console.log('[AS]: get time', keys, performance.now() - perf);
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
          // deferred.reject(error);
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
    }/*  else {
      throw 'something went wrong';
    } */
  }

  public async getAll(): Promise<any[]> {
    const storage = await this.getStorage();
    return storage.getAll().catch(() => [] as any[]);
  }

  public async getAllKeys(): Promise<IDBValidKey[]> {
    const storage = await this.getStorage();
    return storage.getAllKeys().catch(() => [] as IDBValidKey[]);
  }

  /**
   * `fresh`: as the disk keeps them, past the copy the encrypted layer keeps (another thread writes the same store). A disk
   * that cannot be read now is not taken for an empty one: the copy is, as without `fresh`
   */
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
    // if(DEBUG && typeof window !== 'undefined' && this.isEncryptable) {
    //   const message = 'Encryptable storages should not be used in a window client, only in the shared worker. This avoids data mismatches when the lock screen feature is activated';
    //   this.log.error(message);
    //   throw new Error(message);
    // }
  }

  // * what is set, onto the disk
  protected write(storage: StorageLayer, keys: string[], values: any[]): Promise<unknown> {
    return storage.save(keys, values);
  }

  /**
   * Once what was set so far is written: `set` answers once it is handed to the database, and a thread that closes
   * before the database has it on the disk loses it
   */
  public async whenSaved() {
    if(this.keysToSet.size) await this.saveDeferred;
    await this.saved;
    // * an encrypted store answers before its write is on the disk
    await this.savedTo?.whenSaved?.();
  }

  // * whether `set` writes what it is given, or keeps it in the cache only (the storage is off, or saving is frozen)
  protected willWrite(onlyLocal?: boolean) {
    return this.useStorage && !onlyLocal && !this.savingFreezed;
  }

  public set(obj: Partial<Storage>, onlyLocal = false) {
    // console.log('storageSetValue', obj, callback, arguments);

    const canUseStorage = this.willWrite(onlyLocal);

    this.warnAboutSaving();

    let setSomething = false;
    for(const key in obj) {
      if(obj.hasOwnProperty(key)) {
        const value = obj[key];
        this.setToCache(key, value);

        // let perf = /* DEBUG */false ? performance.now() : 0;
        // value = JSON.stringify(value);

        // if(perf) {
        //   let elapsedTime = performance.now() - perf;
        //   if(elapsedTime > 10) {
        //     console.warn('LocalStorage set: stringify time by JSON.stringify:', elapsedTime, key);
        //   }
        // }

        /* perf = performance.now();
        value = stringify(value);
        console.log('LocalStorage set: stringify time by own stringify:', performance.now() - perf); */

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
    /* if(!this.cache.hasOwnProperty(key)) {
      return;
    } */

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

  /** Forgets what this thread keeps of the storage in memory: what is read next comes from the disk */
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

  /**
   * All that `clear` takes but what is under `kept`: what this storage holds, and from the disk - also what this thread
   * never read, and once a read failed, after which it writes nothing more. The layer in use in the clear keeps `kept`
   * throughout, in one transaction. Encrypted, it is saved whole, from what this thread keeps of it: cleared, `kept` too,
   * and nothing written after (what a save on its way would write goes with it) - written back, it would go over what
   * another thread put there meanwhile. On the disk when this resolves. The other layer whole: the one in the clear with
   * the passcode on (what a move into the encrypted one left there, folded in at the next open: `encryptLeftovers`), the
   * encrypted one without it
   */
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

  // public close() { // This closes the whole database, not the store!
  //   return this.getStorage().then(storage => storage.close());
  // }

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

  /**
   * The direction is taken from the argument, never from `this.storage`: the store might not have been
   * opened yet, and by the time this runs `getStorage` would already answer with the layer the new flag
   * dictates, so the data would be read from the empty destination and left in the source
   */
  private async toggleEncrypted(shouldEncrypt: boolean) {
    if(!this.isEncryptable) return;

    const encryptedStorage = this.getEncryptedStorage();
    const plainStorage = this.getPlainStorage();

    if(shouldEncrypt) {
      // * an unreadable store is left alone rather than wiped, `encryptLeftovers` picks it up on the next open
      const entries = await plainStorage.getAllEntries().catch((err) => {
        this.log.error('toggle encrypted read error', err);
        return undefined as IDBStorage.Entries;
      });

      await encryptedStorage.mergeDecrypted(Object.fromEntries(entries || []));
      if(entries) await plainStorage.clear();

      this.storage = encryptedStorage;
    } else {
      await encryptedStorage.ensureLoaded();
      // * a store that cannot be read even now (`getAllEntries` refuses to pass it for an empty one) is left alone
      // * rather than wiped, and the store goes on in the clear all the same: what is written from now on is kept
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

  /**
   * Has to be awaited BEFORE the encryption key is replaced, otherwise a store nobody has opened yet
   * would stay encrypted with the old key and become unreadable
   */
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
    // this.freezeSaving()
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

  /* public deleteDatabase() {
    return IDBStorage.deleteDatabase().catch(noop);
  } */
}

MOUNT_CLASS_TO && (MOUNT_CLASS_TO.AppStorage = AppStorage);
