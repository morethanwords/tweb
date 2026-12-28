/*
 * Originally from:
 * https://github.com/zhukov/webogram
 * Copyright (C) 2014 Igor Zhukov <igor.beatle@gmail.com>
 * https://github.com/zhukov/webogram/blob/master/LICENSE
 */

import {CommonDatabase, getCommonDatabaseState} from '@config/databases/state';
import Modes from '@config/modes';
import deferredPromise, {CancellablePromise} from '@helpers/cancellablePromise';
import {IS_WORKER} from '@helpers/context';
import makeError from '@helpers/makeError';
import deepEqual from '@helpers/object/deepEqual';
import {StringKey, WorkerTaskTemplate} from '@types';
import EncryptedStorageLayer from '@lib/encryptedStorageLayer';
import {logger} from '@lib/logger';
import MTProtoMessagePort from '@lib/mainWorker/mainMessagePort';
import DeferredIsUsingPasscode from '@lib/passcode/deferredIsUsingPasscode';

// the side that keeps the encrypted store: the MTProto worker, or the tab when that worker's code runs in it (`Modes.noWorker`)
const KEEPS_ENCRYPTED_STORAGE = IS_WORKER || Modes.noWorker;

export class LocalStorage<Storage extends Record<string, any>> {
  private prefix = '';
  private cache: Partial<Storage> = {};
  private useStorage = true;

  constructor() {
    if(Modes.test) {
      this.prefix = 't_';
    }
  }

  public get<T extends keyof Storage>(key: T, useCache = true): Storage[T] | undefined {
    if(this.cache.hasOwnProperty(key) && useCache) {
      return this.cache[key];
    } else if(this.useStorage) {
      let rawValue: string | null;
      try {
        rawValue = localStorage.getItem(this.prefix + (key as string));
      } catch(err) {
        this.useStorage = false;
        throw makeError('STORAGE_OFFLINE');
      }

      let value: Storage[T] | undefined;
      if(rawValue !== null) {
        try {
          value = JSON.parse(rawValue);
        } catch(err) {
          value = rawValue as unknown as Storage[T];
        }
      }

      return value;
    } else {
      throw makeError('STORAGE_OFFLINE');
    }
  }

  public set(obj: Partial<Storage>, onlyLocal = false) {
    let lastError: any;
    for(const key in obj) {
      if(obj.hasOwnProperty(key)) {
        const value = obj[key];
        this.cache[key] = value;

        if(!onlyLocal) {
          try {
            if(!this.useStorage) {
              throw makeError('STORAGE_OFFLINE');
            }

            const stringified = JSON.stringify(value);
            localStorage.setItem(this.prefix + key, stringified);
          } catch(err) {
            this.useStorage = false;
            lastError = err;
          }
        }
      }
    }

    if(lastError) {
      throw lastError;
    }
  }

  public delete(key: keyof Storage, saveLocal = false) {
    key = '' + (key as string);

    if(!saveLocal) {
      delete this.cache[key];
    }

    try {
      localStorage.removeItem(this.prefix + (key as string));
    } catch(err) {

    }
  }

  public deleteIfEqual(key: keyof Storage, value: Storage[keyof Storage]) {
    return this.setIfEqual(key, undefined, value);
  }

  /** Writes `value` (none: removes the key) only while the key still holds `expected`: another client (Web A), or another worker of the site through its tab, may have written it since. Whether it did; every tab of a worker is asked, and the worker hears the first to answer */
  // An already-equal value counts as success because another tab may have applied the write before this one compares.
  public setIfEqual<T extends keyof Storage>(key: T, value: Storage[T] | undefined, expected: Storage[T] | undefined) {
    const current = this.get(key, false);
    if(!deepEqual(current, value)) {
      if(!deepEqual(current, expected)) {
        return false;
      }

      if(value === undefined) this.delete(key);
      else this.set({[key]: value} as unknown as Partial<Storage>);
      return true;
    }

    if(value === undefined) delete this.cache[key];
    else this.cache[key] = value;
    return true;
  }

  public forgetCache() {
    this.cache = {};
  }

  public clear(preserveKeys: (keyof Storage)[] = []) {
    try {
      const obj: Partial<Storage> = {};
      if(preserveKeys?.length) {
        preserveKeys.forEach((key) => {
          const value = this.get(key);
          if(value !== undefined) {
            obj[key] = value;
          }
        });
      }

      localStorage.clear();

      if(preserveKeys?.length) {
        this.set(obj);
      }
    } catch(err) {

    }
  }

  public toggleStorage(enabled: boolean, clearWrite: boolean) {
    this.useStorage = enabled;

    if(!clearWrite) {
      return;
    }

    if(enabled) {
      return this.set(this.cache);
    }
  }
}

export interface LocalStorageProxyTask extends WorkerTaskTemplate {
  type: 'localStorageProxy',
  payload: {
    type: 'set' | 'get' | 'delete' | 'deleteIfEqual' | 'setIfEqual' | 'clear' | 'toggleStorage',
    args: any[]
  }
};

type EncryptedLocalStorageProxyTaskType = 'get' | 'writeAsStored' | 'getClears';

export interface LocalStorageEncryptedProxyTaskPayload {
  type: EncryptedLocalStorageProxyTaskType;
  args: Parameters<EncryptedStorageLayer<any>[EncryptedLocalStorageProxyTaskType]>;
};

export default class LocalStorageController<Storage extends Record<string, any>> {
  private static STORAGES: LocalStorageController<any>[] = [];

  private static ENCRYPTION_DB = getCommonDatabaseState();
  private static ENCRYPTION_DB_STORE_NAME = 'localStorage__encrypted' as const;

  private log = logger('[local-storage-controller]');

  private storage: LocalStorage<Storage>;
  private encryptedStorage: EncryptedStorageLayer<CommonDatabase>;
  private encryptedStoragePromise: Promise<EncryptedStorageLayer<CommonDatabase>>;

  private encryptableKeys: Set<keyof Storage>;
  private encryptionDeferred: CancellablePromise<void> | undefined;
  private encryptions = 0;

  constructor(encryptableKeys: (keyof Storage)[] = [], private getSecrets?: (value: Storage[keyof Storage]) => string[]) {
    LocalStorageController.STORAGES.push(this);
    this.encryptableKeys = new Set(encryptableKeys);

    if(!IS_WORKER) {
      this.storage = new LocalStorage();
    }
  }

  private getEncryptedStorage() {
    return this.encryptedStoragePromise ??= this.openEncryptedStorage();
  }

  private async openEncryptedStorage() {
    if(this.encryptedStorage) return this.encryptedStorage;

    const encryptedStorage = this.encryptedStorage = EncryptedStorageLayer.getInstance(
      LocalStorageController.ENCRYPTION_DB, LocalStorageController.ENCRYPTION_DB_STORE_NAME
    );

    await encryptedStorage.ensureLoaded();
    await this.encryptLeftovers(encryptedStorage);

    return encryptedStorage;
  }

  /** Finishes a passcode-on move that stopped half way and left values in the clear: those not yet encrypted are folded in and written first, then what the encrypted store keeps goes from localStorage, a value with a secret it keeps under any key (`getSecrets`) included. Any other value that differs from the encrypted one is not this client's (Web A keeps its accounts in the same keys) and stays */
  private async encryptLeftovers(encryptedStorage: EncryptedStorageLayer<CommonDatabase>) {
    try {
      const leftovers = await this.readEncryptableInTheClear();
      if(!leftovers.length) return;

      this.log.warn('found unencrypted values, encrypting them', leftovers.map(([key]) => key));


      // Initialize only when the encrypted store is confirmed absent. A read failure leaves the existing data alone.
      if(!(await encryptedStorage.hasStored())) {
        await encryptedStorage.mergeDecrypted(Object.fromEntries(leftovers));
      }

      await this.removeEncryptedFromTheClear(encryptedStorage, leftovers);
    } catch(err) {
      this.log.error('encrypt leftovers error', err);
    }
  }

  private async readEncryptableInTheClear() {
    const keys = Array.from(this.encryptableKeys) as StringKey<keyof Storage>[];
    const values = await Promise.all(keys.map((key) => this.localStorageProxy<Storage[keyof Storage]>('get', key, false)));
    return keys
    .map((key, idx) => [key, values[idx]] as const)
    .filter(([, value]) => value !== undefined);
  }

  /** What the encrypted store keeps goes from the clear, each value only while it is still the one read: an equal one, or one with a secret the store keeps under any key (`getSecrets`). Any other value is not this client's (Web A keeps its accounts in the same keys) and stays */
  private async removeEncryptedFromTheClear(
    encryptedStorage: EncryptedStorageLayer<CommonDatabase>,
    inTheClear: Awaited<ReturnType<LocalStorageController<Storage>['readEncryptableInTheClear']>>
  ) {
    const keys = Array.from(this.encryptableKeys) as StringKey<keyof Storage>[];
    const encrypted = await encryptedStorage.get<Storage[keyof Storage]>(keys);
    const secrets = new Set(encrypted.flatMap((value) => value !== undefined && this.getSecrets?.(value) || []));
    await Promise.all(inTheClear.map(([key, value]) => {
      if(this.getSecrets?.(value).some((secret) => secrets.has(secret))) {
        return this.deleteIfEqual(key, value);
      }

      const encryptedValue = encrypted[keys.indexOf(key)];
      return encryptedValue !== undefined && this.deleteIfEqual(key, encryptedValue);
    }));
  }

  private async shouldUseEncryptableStorage(key: keyof Storage) {
    const isEncryptable = this.encryptableKeys.has(key);
    if(isEncryptable === false) return false;

    return DeferredIsUsingPasscode.isUsingPasscode();
  }

  public async localStorageProxy<T>(type: LocalStorageProxyTask['payload']['type'], ...args: LocalStorageProxyTask['payload']['args']): Promise<T> {
    if(IS_WORKER) {
      const port = MTProtoMessagePort.getInstance<false>();
      return port.invoke('localStorageProxy', {type, args});
    }

    args = Array.prototype.slice.call(args);

    // @ts-ignore
    return this.storage[type].apply(this.storage, args as any);
  }

  public async encryptedStorageProxy<T extends EncryptedLocalStorageProxyTaskType>(
    type: T,
    ...args: Parameters<EncryptedStorageLayer<any>[T]>
  ): Promise<Awaited<ReturnType<EncryptedStorageLayer<any>[T]>>> {
    if(!KEEPS_ENCRYPTED_STORAGE) {
      const port = MTProtoMessagePort.getMasterInstance();
      return port.invoke('localStorageEncryptedProxy', {type, args});
    }

    const encryptedStorage = await this.getEncryptedStorage();
    // @ts-ignore
    return encryptedStorage[type](...args);
  }

  private async waitEncryptionToFinish() {
    if(this.encryptionDeferred) await this.encryptionDeferred;
  }

  /** Re-writes the encrypted part while every read and write waits, and lets them go however it ends (a failure half way would leave them waiting for good). They wait for every change under way, not only the first */
  private async whileEncrypting(callback: () => Promise<void>) {
    const deferred = this.encryptionDeferred ??= deferredPromise();
    ++this.encryptions;
    try {
      await callback();
    } finally {
      if(!--this.encryptions) {
        this.encryptionDeferred = undefined;
        deferred.resolve();
      }
    }
  }


  /** `useCache: false` - as stored, past the tab that answers last and the worker's copy of the encrypted part: Web A and other workers write the same keys */
  public async get<Key extends keyof Storage>(key: StringKey<Key>, useCache?: boolean) {
    await this.waitEncryptionToFinish();

    if(await this.shouldUseEncryptableStorage(key)) {
      const result = await this.encryptedStorageProxy('get', [key], useCache === false);
      return result[0] as Storage[Key];
    }

    return this.localStorageProxy<Storage[Key]>('get', key, useCache);
  }

  public async set(obj: Partial<Storage>) {
    await this.waitEncryptionToFinish();

    obj = {...obj};

    const encryptableKeys = Object.keys(obj).filter(key => this.encryptableKeys.has(key));

    if(encryptableKeys.length && await this.shouldUseEncryptableStorage(encryptableKeys[0])) {
      await this.encryptedStorageProxy('writeAsStored', Object.fromEntries(encryptableKeys.map((key) => [key, obj[key]])));
      encryptableKeys.forEach((key) => {
        delete obj[key];
      });
    }

    if(Object.keys(obj).length) {
      return this.localStorageProxy<void>('set', obj);
    }
  }

  public async delete(key: StringKey<keyof Storage>) {
    await this.waitEncryptionToFinish();

    if(await this.shouldUseEncryptableStorage(key)) {
      await this.encryptedStorageProxy('writeAsStored', {[key]: undefined});
      return;
    }

    return this.localStorageProxy<void>('delete', key);
  }

  /** Writes `value` (none: removes it) only while the key, as stored, still holds `expected`, wherever it is kept. Whether it did; nothing when the store was cleared since it was asked for or since `clears` were counted (`clearsOf`) */
  public async setIfEqual<Key extends keyof Storage>(
    key: StringKey<Key>,
    value: Storage[Key] | undefined,
    expected: Storage[Key] | undefined,
    clears?: number
  ) {
    await this.waitEncryptionToFinish();

    if(await this.shouldUseEncryptableStorage(key)) {
      return this.encryptedStorageProxy('writeAsStored', {[key]: value}, {[key]: expected}, clears);
    }

    return this.localStorageProxy<boolean>('setIfEqual', key, value, expected);
  }

  public async clearsOf<Key extends keyof Storage>(key: StringKey<Key>): Promise<number | undefined> {
    await this.waitEncryptionToFinish();

    if(await this.shouldUseEncryptableStorage(key)) {
      return this.encryptedStorageProxy('getClears');
    }
  }

  public deleteIfEqual<Key extends keyof Storage>(key: StringKey<Key>, value: Storage[Key]) {
    return this.localStorageProxy<boolean>('deleteIfEqual', key, value);
  }

  public toggleStorage(enabled: boolean, clearWrite: boolean) {
    return this.localStorageProxy<void>('toggleStorage', enabled, clearWrite);
  }

  /** What a tab has read or been told goes from its memory, as with the page: the keys of the time before the passcode too, which another tab has taken from the disk */
  public forgetCache() {
    this.storage.forgetCache();
  }

  private warnAboutEncrypting(methodName: string) {
    if(KEEPS_ENCRYPTED_STORAGE) return false;

    this.log.warn(`${methodName} should not be called in a window client, call it only in the MTProto worker`);
    return true;
  }

  public async whenSaved() {
    if(KEEPS_ENCRYPTED_STORAGE) {
      await this.encryptedStorage?.whenSaved();
    }
  }

  public isEncryptedWith(key: CryptoKey) {
    return EncryptedStorageLayer.opensWith(
      LocalStorageController.ENCRYPTION_DB, LocalStorageController.ENCRYPTION_DB_STORE_NAME, key
    );
  }

  public async encryptEncryptable() {
    if(this.warnAboutEncrypting('encryptEncryptable')) return;

    await this.whileEncrypting(async() => {
      const filteredEntries = (await this.readEncryptableInTheClear()).filter(([, value]) => value);

      const data = Object.fromEntries(filteredEntries);

      this.encryptedStorage = EncryptedStorageLayer.getInstance(
        LocalStorageController.ENCRYPTION_DB, LocalStorageController.ENCRYPTION_DB_STORE_NAME
      );
      await this.encryptedStorage.loadDecrypted(data);

      // Let window clients have the values in cache while we delete them, they might not have the values yet tho
      await Promise.all(filteredEntries.map(([key]) => this.localStorageProxy('set', key, /* onlyLocal = */true)));

      await this.removeEncryptedFromTheClear(this.encryptedStorage, await this.readEncryptableInTheClear());
    });
  }

  /** Reads the encrypted store into memory with the current key, to be awaited before that key is replaced: from the disk, not as this worker read it at its start - another worker may have written it since */
  public async loadEncryptable() {
    if(this.warnAboutEncrypting('loadEncryptable')) return;

    const encryptedStorage = await this.getEncryptedStorage();
    await encryptedStorage.reload();
  }

  /** `change` - the passcode's key replaced: the encrypted part read with the old key and written whole with the new one, none of it written over or read from the disk meanwhile (a write between would go with the old key) */
  public async whileKeyChanges(change: () => Promise<void>) {
    if(this.warnAboutEncrypting('whileKeyChanges')) return change();

    const encryptedStorage = await this.getEncryptedStorage();
    await encryptedStorage.whileKeyChanges(change);
  }

  public async reEncryptEncryptable() {
    if(this.warnAboutEncrypting('reEncryptEncryptable')) return;

    await this.whileEncrypting(async() => {
      const encryptedStorage = await this.getEncryptedStorage();
      await encryptedStorage.reEncrypt();
    });
  }

  public async decryptEncryptable() {
    if(this.warnAboutEncrypting('decryptEncryptable')) return;

    await this.whileEncrypting(async() => {
      const encryptedStorage = await this.getEncryptedStorage();

      const entries = await encryptedStorage.getAllEntries(true);
      const filteredEntries = entries.filter((entry) => this.encryptableKeys.has(entry[0] as any));

      const data = Object.fromEntries(filteredEntries);

      await this.localStorageProxy('set', data);
      await encryptedStorage.clear();
    });
  }
}
