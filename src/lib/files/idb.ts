/*
 * Originally from:
 * https://github.com/zhukov/webogram
 * Copyright (C) 2014 Igor Zhukov <igor.beatle@gmail.com>
 * https://github.com/zhukov/webogram/blob/master/LICENSE
 */

import {Database} from '@config/databases';
import Modes from '@config/modes';
import makeError from '@helpers/makeError';
import safeAssign from '@helpers/object/safeAssign';
import {logger} from '@lib/logger';
import App from '@config/app';
import {emitOnMainChannel} from '@config/broadcastChannel';
import pause from '@helpers/schedulers/pause';
import noop from '@helpers/noop';
import forgetFailedRequest from '@helpers/forgetFailedRequest';

export function getIDBDatabaseName(db: Database<any>) {
  return Modes.test ? db.name + '_test' : db.name;
}

export type IDBIndex = {
  indexName: string,
  keyPath: string,
  objectParameters: IDBIndexParameters
};

export type IDBStore = {
  name: string,
  encryptedName?: string,
  indexes?: IDBIndex[]
};

export type IDBOptions = {
  name?: string,
  storeName: string,
  stores?: IDBStore[],
  version?: number
};

const DEBUG = false;
// how long an open waits for an upgrade that connections of an older version's tab or worker hold back (they do not close on versionchange)
const BLOCKED_OPEN_TIMEOUT = 20e3;

let askedOlderVersionsToReload = false;
/** Asks the tabs of older builds to reload, once; sent from wherever the upgrade is found held back (the worker opens the account's databases before the page) */
function askOlderVersionsToReload() {
  if(askedOlderVersionsToReload) {
    return;
  }

  askedOlderVersionsToReload = true;
  try {
    // Send reload on the unversioned channel so the older tabs holding the upgrade open can hear it.
    emitOnMainChannel('reload', {dropFlags: [], olderThan: App.build});
  } catch(err) {}
}

export class IDB {
  private static INSTANCES: IDB[] = [];
  public static onUpgradeBlocked: (name: string) => void = askOlderVersionsToReload;
  private openDbPromise: MaybePromise<IDBDatabase> | undefined;
  private db: IDBDatabase;
  /** The connection was lost and a new one is not open yet: an open that fails meanwhile is not kept */
  private reopening: boolean;
  /** Closed by the app (logout, a database deleted): a connection asked for before and opened after is not used */
  private closedByApp: boolean;
  private storageIsAvailable: boolean;
  private log: ReturnType<typeof logger>;
  private name: string;
  private version: number;
  private stores: IDBStore[];

  constructor(db: Database<any>) {
    safeAssign(this, db);
    this.name = getIDBDatabaseName(db);

    this.storageIsAvailable = true;
    this.log = logger(['IDB', db.name].join('-'));
    this.log('constructor');

    this.openDatabase(true);

    IDB.INSTANCES.push(this);
  }

  public isAvailable() {
    return this.storageIsAvailable;
  }

  public openDatabase(createNew = false): MaybePromise<IDBDatabase> {
    if(this.openDbPromise && !createNew) {
      return this.openDbPromise;
    }

    const createIndexes = (os: IDBObjectStore, store: IDBStore) => {
      const indexNames = Array.from(os.indexNames);
      for(const indexName of indexNames) {
        os.deleteIndex(indexName);
      }

      if(!store.indexes?.length) {
        return;
      }

      for(const index of store.indexes) {
        if(os.indexNames.contains(index.indexName)) {
          continue;
        }

        os.createIndex(index.indexName, index.keyPath, index.objectParameters);
      }
    };

    const createObjectStore = (db: IDBDatabase, store: IDBStore) => {
      const os = db.createObjectStore(store.name);
      createIndexes(os, store);
    };

    try {
      var request = indexedDB.open(this.name, this.version);
      if(!request) {
        return Promise.reject();
      }
    } catch(error) {
      this.log.error('error opening db', (error as Error).message);
      this.storageIsAvailable = false;
      return Promise.reject(error);
    }

    // an upgrade older connections hold back is waited for longer: given up after 3 s, the account's state was read as empty and the start went on as a new one. The request that asked for it hears `blocked`; one queued behind it hears nothing, and the version the database is at tells it
    let finished = false, waiting = false, gaveUp = false;
    const startedAt = Date.now();
    const waitForUpgrade = () => {
      if(waiting) {
        return;
      }

      waiting = true;
      this.log.warn('the upgrade waits for the connections of an older version to close');
      IDB.onUpgradeBlocked?.(this.name);
    };
    const isUpgradePending = async() => {
      try {
        // The same stalled IndexedDB backend can hang databases(), so bound this probe too.
        const databases = await Promise.race([indexedDB.databases?.(), pause(1000)]);
        const found = databases ? databases.find((database) => database.name === this.name) : undefined;
        return !!found && found.version !== undefined && found.version < this.version;
      } catch(err) {
        return false;
      }
    };
    const checkTimeout = async() => {
      if(finished) {
        return;
      }

      if(!waiting && await isUpgradePending()) {
        waitForUpgrade();
      }

      if(finished) {
        return;
      }

      if(waiting && Date.now() - startedAt < BLOCKED_OPEN_TIMEOUT) {
        setTimeout(checkTimeout, 1000);
        return;
      }

      gaveUp = true;
      request.onerror?.(makeError('IDB_CREATE_TIMEOUT') as any as Event);
    };
    setTimeout(checkTimeout, 3000);
    request.onblocked = waitForUpgrade;

    const promise = new Promise<IDBDatabase>((resolve, reject) => {
      request.onsuccess = (event) => {
        finished = true;
        const db = request.result;
        // answered after it was given up: left open, it would hold back the database's deletion and upgrades
        if(gaveUp) {
          db.close();
          return;
        }

        let calledNew = false;

        this.log('Opened');

        db.onerror = (error) => {
          this.storageIsAvailable = false;
          this.log.error('Error creating/accessing IndexedDB database', error);
          reject(error);
        };

        const reopen = () => {
          this.reopening = true;
          return this.openDatabase(calledNew = true);
        };

        // closed by the browser (site data cleared, the store failed): every later transaction throws until a new connection; `openDatabase()` alone would hand back this closed one
        db.onclose = (e) => {
          this.log.error('closed:', e);
          // An in-flight transaction aborts before the browser fires close and has already started the reopen.
          if(calledNew) {
            return;
          }

          Promise.resolve(reopen()).catch(noop);
        };

        db.onabort = (e) => {
          this.log.error('abort:', e);
          const transaction = e.target as IDBTransaction;

          reopen();

          if(transaction.onerror) {
            transaction.onerror(e);
          }

          db.close();
        };

        db.onversionchange = (e) => {
          this.log.error('onversionchange, lol?');
        };

        if(this.closedByApp) {
          db.close();
        }

        resolve(this.db = db);
      };

      request.onerror = (event) => {
        finished = true;
        this.storageIsAvailable = false;
        this.log.error('Error creating/accessing IndexedDB database', event);
        reject(event);
      };

      request.onupgradeneeded = (event) => {
        finished = true;
        this.log.warn('performing idb upgrade from', event.oldVersion, 'to', event.newVersion);

        const target = event.target as IDBOpenDBRequest;
        const db = target.result;
        this.stores.forEach((store) => {
          if(!db.objectStoreNames.contains(store.name)) {
            createObjectStore(db, store);
          } else {
            const txn = target.transaction!;
            const os = txn.objectStore(store.name);
            createIndexes(os, store);
          }

          if(store.encryptedName && !db.objectStoreNames.contains(store.encryptedName)) {
            db.createObjectStore(store.encryptedName);
          }
        });
      };
    }).then((db) => {
      this.reopening = false;
      return this.openDbPromise = db;
    });

    // while the browser clears the site's data an open fails too (Chrome: AbortError for some tens of ms): kept, it would fail every later transaction
    return this.openDbPromise = forgetFailedRequest(promise, () => this.openDbPromise, () => {
      if(this.reopening) this.openDbPromise = undefined;
    });
  }

  // * can't return promise here since some connections can be opened in other threads and it won't resolve
  public async closeDatabase() {
    if(!this.db) {
      return;
    }

    // overwrite handler to prevent reopening; a reopen on its way is closed once open
    this.db.onclose = () => {};
    this.closedByApp = true;
    this.reopening = false;
    this.db.close();
  }

  public static create<T extends Database<any>>(db: T) {
    return this.INSTANCES.find((instance) => instance.name === db.name) ?? new IDB(db);
  }

  public static closeDatabases(preserve?: IDB) {
    this.INSTANCES.forEach((storage) => {
      if(preserve && preserve === storage) {
        return;
      }

      storage.closeDatabase();
    });
  }

  /**
   * Promise will be resolved only when all connections are closed \
   * You can skip waiting since it'll be deleted after all connections are closed
   */
  public static deleteDatabaseByName(dbName: string) {
    return new Promise<void>((resolve, reject) => {
      this.INSTANCES.forEach((storage) => {
        if(storage.name === dbName) {
          return storage.closeDatabase();
        }
      });

      const request = indexedDB.deleteDatabase(dbName);
      request.onerror = () => reject();
      request.onsuccess = () => resolve();
    });
  }
}

namespace IDBStorage {
  export type Entries = Array<[IDBValidKey, any]>
}

class IDBStorage<T extends Database<any>, StoreName extends string = T['stores'][number]['name']> {
  private log: ReturnType<typeof logger>;
  private storeName: T['stores'][0]['name'];
  private idb: IDB;

  constructor(db: T, storeName: T['stores'][0]['name' | 'encryptedName']) {
    this.storeName = storeName;
    this.log = logger(['IDB', db.name, storeName].join('-'));
    this.idb = IDB.create(db);
  }

  public close() {
    return this.idb.closeDatabase();
  }

  public delete(entryName: string | string[], storeName?: StoreName): Promise<void> {
    const isArray = Array.isArray(entryName);
    const entryNames = isArray ? entryName : [entryName];

    return this.getObjectStore('readwrite', (objectStore) => {
      const promises = entryNames.map((entryName) => objectStore.delete(entryName));
      return isArray ? promises : promises[0];
    }, DEBUG ? 'delete: ' + entryNames.join(', ') : '', storeName);
  }

  public clear(storeName?: StoreName): Promise<void> {
    return this.getObjectStore('readwrite', (objectStore) => objectStore.clear(), DEBUG ? 'clear' : '', storeName);
  }

  public save(entryName: string | string[], value: any | any[], storeName?: StoreName) {
    const isArray = Array.isArray(entryName);
    if(!isArray) {
      entryName = [entryName] as string[];
      value = [value];
    }

    return this.getObjectStore('readwrite', (objectStore) => {
      const promises = (entryName as string[]).map((entryName, idx) => objectStore.put(value[idx], entryName));
      return isArray ? promises : promises[0];
    }, DEBUG ? 'save: ' + (entryName as string[]).join(', ') : '', storeName);
  }

  // Reads and writes in one transaction. Returns the previous value. An undefined update leaves the entry unchanged.
  public update<T>(entryName: string, update: (current: T) => T | undefined, storeName?: StoreName): Promise<T> {
    return this.readThenWrite<T>(entryName, update, DEBUG ? 'update: ' + entryName : '', storeName);
  }

  /** Makes the store `owner`'s, in one transaction, unless it is `keeps`'s: one that was another's is emptied first, nobody's only marked. Resolves with whose it was, and whose it is then */
  public claim<T extends IDBValidKey>(entryName: string, owner: T | undefined, keeps: (current: T) => boolean, storeName?: StoreName) {
    let claimed: T | undefined;
    return this.readThenWrite<T>(entryName, (current, objectStore) => {
      claimed = current;
      if(current !== undefined && (current === owner || keeps(current))) {
        return;
      }

      if(current !== undefined) {
        objectStore.clear();
      }

      return claimed = owner;
    }, DEBUG ? 'claim: ' + entryName : '', storeName).then((was) => ({was, is: claimed}));
  }

  /**
   * Puts `value` under `entryName` - removes what is there, for none - only while what is there `isAsRead` takes for what
   * was read before, in one transaction with that check. Whether it did
   */
  public replaceIf<T>(
    entryName: string,
    isAsRead: (current: T) => boolean,
    value: T | undefined,
    storeName?: StoreName,
    also?: Record<string, any>
  ) {
    let replaced = false;
    return this.readThenWrite<T>(entryName, (current, objectStore) => {
      if(!isAsRead(current)) {
        return;
      }

      replaced = true;
      for(const name in also) objectStore.put(also[name], name);
      if(value === undefined) {
        objectStore.delete(entryName);
      }

      return value;
    }, DEBUG ? 'replaceIf: ' + entryName : '', storeName).then(() => replaced);
  }

  public clearAllBut(entryName: string | string[], storeName?: StoreName, written?: Record<string, any>) {
    const entryNames = Array.isArray(entryName) ? entryName : [entryName];
    return this.getObjectStore<void>('readwrite', (objectStore) => {
      const requests = entryNames.map((entryName) => objectStore.get(entryName));
      let left = requests.length;
      const onRead = () => {
        if(--left) return;
        objectStore.clear();
        requests.forEach((request, idx) => {
          if(request.result !== undefined) objectStore.put(request.result, entryNames[idx]);
        });
        for(const name in written) {
          objectStore.put(written[name], name);
        }
      };
      requests.forEach((request) => request.onsuccess = onRead);
      return requests;
    }, DEBUG ? 'clearAllBut: ' + entryNames.join(', ') : '', storeName);
  }

  private readThenWrite<T>(
    entryName: string,
    write: (current: T, objectStore: IDBObjectStore) => T | undefined,
    log: string,
    storeName?: StoreName
  ): Promise<T> {
    let current: T;
    return this.getObjectStore<unknown>('readwrite', (objectStore) => {
      const request = objectStore.get(entryName);
      request.onsuccess = () => {
        current = request.result;
        const value = write(current, objectStore);
        if(value !== undefined) {
          objectStore.put(value, entryName);
        }
      };

      return request;
    }, log, storeName).then(() => current);
  }

  public get<T>(entryName: string[], storeName?: StoreName): Promise<T[]>;
  public get<T>(entryName: string, storeName?: StoreName): Promise<T>;
  public get<T>(entryName: string | string[], storeName?: StoreName): Promise<T> | Promise<T[]> | undefined {
    const isArray = Array.isArray(entryName);
    let entryNames: string[];
    if(!isArray) {
      if(!entryName) {
        return undefined;
      }

      entryNames = [entryName];
    } else if(!entryName.length) {
      return Promise.resolve([]) as any;
    } else {
      entryNames = entryName;
    }

    return this.getObjectStore<T>('readonly', (objectStore) => {
      const promises = entryNames.map((entryName) => objectStore.get(entryName));
      return isArray ? promises : promises[0];
    }, DEBUG ? 'get: ' + entryNames.join(', ') : '', storeName);
  }

  private async getObjectStore<T>(
    mode: IDBTransactionMode,
    callback: (objectStore: IDBObjectStore, onComplete: () => void, onError: (event: Event) => void) => IDBRequest | IDBRequest[],
    log?: string,
    storeName = this.storeName
  ) {
    let perf: number;

    if(log) {
      perf = performance.now();
      this.log(log + ': start');
    }

    const _db = this.idb.openDatabase();
    const db = _db instanceof Promise ? await _db : _db;

    let resolve: (value: T) => void, reject: (reason?: any) => void;
    const promise = new Promise<T>((a, b) => [resolve, reject] = [a, b]);

    // * https://developer.chrome.com/blog/indexeddb-durability-mode-now-defaults-to-relaxed
    const transaction = db.transaction([storeName], mode, {durability: 'relaxed'});

    // the watchdog starts only once there is a transaction: armed before the database was awaited, a hung open (a blocked upgrade) fired it against the temporal dead zone and the ReferenceError killed the worker
    const timeout = setTimeout(() => {
      this.log.error('transaction not finished', transaction, log);
    }, 10000);

    const onError = (event: Event) => {
      clearTimeout(timeout);
      // a failed request tells of itself before its transaction is aborted and gets the error
      reject(transaction.error ?? (event.target as IDBRequest | IDBTransaction).error);
    };

    const onComplete = (/* what: string */) => {
      clearTimeout(timeout);

      if(log) {
        this.log(log + ': end', performance.now() - perf/* , what */);
      }

      const results = requests.map((r) => r.result);
      resolve(isArray ? results : results[0]);

      if(log) {
        this.log(log + ': resolved', isArray ? results : results[0]);
      }
    };

    transaction.onerror = onError;

    const waitForTransactionComplete = mode === 'readwrite';
    if(waitForTransactionComplete) {
      transaction.oncomplete = () => onComplete(/* 'transaction' */);
    }

    const callbackResult = callback(transaction.objectStore(storeName), onComplete, onError);
    const isArray = Array.isArray(callbackResult);
    const requests: IDBRequest[] = isArray ? callbackResult : [callbackResult];

    if(waitForTransactionComplete) {
      return promise;
    }

    const length = requests.length;
    let left = length;

    const onRequestFinished = () => {
      if(transaction.error) {
        return;
      }

      if(!--left) {
        onComplete(/* 'requests' */);
      }
    };

    for(let i = 0; i < length; ++i) {
      const request = requests[i];
      request.onerror = onError;
      request.onsuccess = onRequestFinished;
    }

    return promise;
  }

  public getAll<T>(storeName?: StoreName): Promise<T[]> {
    return this.getObjectStore<T[]>('readonly', (objectStore) => objectStore.getAll(), DEBUG ? 'getAll' : '', storeName);
  }

  public getAllKeys(storeName?: StoreName): Promise<IDBValidKey[]> {
    return this.getObjectStore<IDBValidKey[]>('readonly', (objectStore) => objectStore.getAllKeys(), DEBUG ? 'getAll' : '', storeName);
  }

  public getAllEntries(storeName?: StoreName) {
    const entries: IDBStorage.Entries = [];
    return new Promise<IDBStorage.Entries>((resolve, reject) => {
      this.getObjectStore<T[]>('readonly', (objectStore, onComplete, onError) => {
        const request = objectStore.openCursor();
        request.onsuccess = (event) => {
          const cursor = (event.target as IDBRequest<IDBCursorWithValue | null>).result;
          if(cursor) {
            entries.push([cursor.key, cursor.value])
            cursor.continue();
          } else {
            onComplete();
            resolve(entries);
          }
        };
        request.onerror = onError;
        return [];
      }, DEBUG ? 'getAllEntries' : '', storeName).catch(reject);
    });
  }
}

export default IDBStorage;
