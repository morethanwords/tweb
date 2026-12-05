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

/** The name `db` has in IndexedDB: the test servers' (`?test=1`) are apart from the others' */
export function getIDBDatabaseName(db: Database<any>) {
  return Modes.test ? db.name + '_test' : db.name;
}

/**
 * https://developer.mozilla.org/en-US/docs/Web/API/IDBObjectStore/createIndex
 */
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
// * how long an open waits for an upgrade the connections of an older version's tab or worker hold back (they do not
// * close on versionchange): it goes on once those tabs have reloaded, which askOlderVersionsToReload asks for
const BLOCKED_OPEN_TIMEOUT = 20e3;

let askedOlderVersionsToReload = false;
/**
 * The tabs of older builds are asked to reload, once, on the channel every version reloads on
 * (apiManagerProxy; a tab of this build or a newer one does not, by `olderThan`). Sent from wherever the upgrade is
 * found held back — the worker opens the account's databases before the page does
 */
function askOlderVersionsToReload() {
  if(askedOlderVersionsToReload) {
    return;
  }

  askedOlderVersionsToReload = true;
  try {
    emitOnMainChannel('reload', {dropFlags: [], olderThan: App.build});
  } catch(err) {}
}

export class IDB {
  private static INSTANCES: IDB[] = [];
  /**
   * An upgrade of a database is held back by connections at its older version: the tabs of older versions are asked
   * to reload, which closes them
   */
  public static onUpgradeBlocked: (name: string) => void = askOlderVersionsToReload;
  private openDbPromise: MaybePromise<IDBDatabase>;
  private db: IDBDatabase;
  /**
   * The connection was lost - the browser closed it, or a transaction aborted - and a new one is not open yet: an open
   * that fails meanwhile is not kept, the next call opens again
   */
  private reopening: boolean;
  /**
   * Closed by the app (logout, a database deleted): a connection asked for before and opened after is not used either
   */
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

  public openDatabase(createNew = false): IDB['openDbPromise'] {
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

    // * an upgrade older connections hold back is waited for longer: given up after 3 s, the account's state was read
    // * as empty, and the start went on as a new one (no update message). The request that asked for the upgrade
    // * hears `blocked`; one queued behind it (the page's, behind the worker's) hears nothing, and the version the
    // * database is at tells it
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
    // * bounded: a storage that does not answer an open may not answer this either, and the open still gives up
    const isUpgradePending = async() => {
      try {
        const databases = await Promise.race([indexedDB.databases?.(), pause(1000)]);
        const found = databases ? databases.find((database) => database.name === this.name) : undefined;
        return !!found && found.version < this.version;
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
      request.onerror(makeError('IDB_CREATE_TIMEOUT') as any as Event);
    };
    setTimeout(checkTimeout, 3000);
    request.onblocked = waitForUpgrade;

    const promise = new Promise<IDBDatabase>((resolve, reject) => {
      request.onsuccess = (event) => {
        finished = true;
        const db = request.result;
        // * answered after it was given up: nothing uses it, and a later open may hold the database by now (a reopen
        // * that failed is not kept) - left open, it would hold back the database's deletion and upgrades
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

        // * closed by the browser (the site's data cleared, the store failed): a new connection, or every later
        // * transaction throws until the page reloads. `openDatabase()` alone would hand back this closed one. With a
        // * transaction in flight its abort comes first, and has opened one already
        db.onclose = (e) => {
          this.log.error('closed:', e);
          if(calledNew) {
            return;
          }

          Promise.resolve(reopen()).catch(noop); // * a failed one is opened again by the next call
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

        if(this.closedByApp) { // * asked for before the app closed the database, opened after it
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
          /* if(db.objectStoreNames.contains(store.name)) {
            //if(event.oldVersion === 1) {
              db.deleteObjectStore(store.name);
            //}
          } */

          if(!db.objectStoreNames.contains(store.name)) {
            createObjectStore(db, store);
          } else {
            const txn = target.transaction;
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

    // * while the browser still clears the site's data, an open fails too (Chrome: AbortError, "The connection was
    // * closed", for some tens of ms): kept, it would fail every later transaction just the same
    return this.openDbPromise = forgetFailedRequest(promise, () => this.openDbPromise, () => {
      if(this.reopening) this.openDbPromise = undefined;
    });
  }

  // * can't return promise here since some connections can be opened in other threads and it won't resolve
  public async closeDatabase() {
    if(!this.db) {
      return;
    }

    // * overwrite handler to prevent reopening. A reopen still on its way is closed once open, and kept if it fails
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
   * ! WARNING ! function requires at least one opened connection
   */
  /* public static clearObjectStores() {
    const storage = this.STORAGES[0];
    this.closeDatabases(storage);

    const names = Array.from(storage.db.objectStoreNames);
    const promises = names.map((name) => storage.clear(name));
    return Promise.all(promises);
  } */

  /* public static deleteDatabase() {
    this.closeDatabases();

    const storages = this.STORAGES;
    const dbNames = Array.from(new Set(storages.map((storage) => storage.name)));
    const promises = dbNames.map((dbName) => {
      this.deleteDatabaseByName(dbName);
    });

    return Promise.all(promises);
  } */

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
    // return Promise.resolve();
    const isArray = Array.isArray(entryName);
    if(!isArray) {
      entryName = [].concat(entryName);
    }

    return this.getObjectStore('readwrite', (objectStore) => {
      const promises = (entryName as string[]).map((entryName) => objectStore.delete(entryName));
      return isArray ? promises : promises[0];
    }, DEBUG ? 'delete: ' + (entryName as string[]).join(', ') : '', storeName);
  }

  public clear(storeName?: StoreName): Promise<void> {
    return this.getObjectStore('readwrite', (objectStore) => objectStore.clear(), DEBUG ? 'clear' : '', storeName);
  }

  public save(entryName: string | string[], value: any | any[], storeName?: StoreName) {
    // const handleError = (error: Error) => {
    //   this.log.error('save: transaction error:', entryName, value, db, error, error && error.name);
    //   if((!error || error.name === 'InvalidStateError')/*  && false */) {
    //     setTimeout(() => {
    //       this.save(entryName, value);
    //     }, 2e3);
    //   } else {
    //     //console.error('IndexedDB saveFile transaction error:', error, error && error.name);
    //   }
    // };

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

  /**
   * Reads the entry and writes what `update` makes of it in the same transaction, so that nothing is written between
   * the two: `undefined` leaves it as it is. Resolves with the value read
   */
  public update<T>(entryName: string, update: (current: T) => T | undefined, storeName?: StoreName): Promise<T> {
    return this.readThenWrite<T>(entryName, update, DEBUG ? 'update: ' + entryName : '', storeName);
  }

  /**
   * Makes the store `owner`'s, whose it is being kept under `entryName`, in one transaction - unless whose it is now
   * `keeps` it: one that was another's is emptied first, one that was nobody's is only marked. With no `owner` one that
   * was another's is only emptied. Resolves with whose it was, and whose it is then
   */
  public claim<T extends IDBValidKey>(entryName: string, owner: T | undefined, keeps: (current: T) => boolean, storeName?: StoreName) {
    let claimed: T;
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
  public replaceIf<T>(entryName: string, isAsRead: (current: T) => boolean, value: T | undefined, storeName?: StoreName) {
    let replaced = false;
    return this.readThenWrite<T>(entryName, (current, objectStore) => {
      if(!isAsRead(current)) {
        return;
      }

      replaced = true;
      if(value === undefined) {
        objectStore.delete(entryName);
      }

      return value;
    }, DEBUG ? 'replaceIf: ' + entryName : '', storeName).then(() => replaced);
  }

  /** Everything the store keeps goes but what is under `entryName`, in one transaction */
  public clearAllBut(entryName: string, storeName?: StoreName) {
    return this.readThenWrite(entryName, (current, objectStore) => {
      objectStore.clear();
      return current;
    }, DEBUG ? 'clearAllBut: ' + entryName : '', storeName);
  }

  /** What is under `entryName`, then what `write` gives back put under it, when anything: in one transaction */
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

  // public saveFile(fileName: string, blob: Blob | Uint8Array) {
  //   //return Promise.resolve(blobConstruct([blob]));
  //   if(!(blob instanceof Blob)) {
  //     blob = blobConstruct(blob);
  //   }

  //   return this.save(fileName, blob);
  // }

  /* public saveFileBase64(db: IDBDatabase, fileName: string, blob: Blob | any): Promise<Blob> {
    if(this.getBlobSize(blob) > 10 * 1024 * 1024) {
      return Promise.reject();
    }

    if(!(blob instanceof Blob)) {
      var safeMimeType = blobSafeMimeType(blob.type || 'image/jpeg');
      var address = 'data:' + safeMimeType + ';base64,' + bytesToBase64(blob);
      return this.storagePutB64String(db, fileName, address).then(() => {
        return blob;
      });
    }

    try {
      var reader = new FileReader();
    } catch (e) {
      this.storageIsAvailable = false;
      return Promise.reject();
    }

    let promise = new Promise<Blob>((resolve, reject) => {
      reader.onloadend = () => {
        this.storagePutB64String(db, fileName, reader.result as string).then(() => {
          resolve(blob);
        }, reject);
      }

      reader.onerror = reject;
    });


    try {
      reader.readAsDataURL(blob);
    } catch (e) {
      this.storageIsAvailable = false;
      return Promise.reject();
    }

    return promise;
  }

  public storagePutB64String(db: IDBDatabase, fileName: string, b64string: string) {
    try {
      var objectStore = db.transaction([this.storeName], 'readwrite')
        .objectStore(this.storeName);
      var request = objectStore.put(b64string, fileName);
    } catch(error) {
      this.storageIsAvailable = false;
      return Promise.reject(error);
    }

    return new Promise((resolve, reject) => {
      request.onsuccess = function(event) {
        resolve();
      };

      request.onerror = reject;
    });
  }

  public getBlobSize(blob: any) {
    return blob.size || blob.byteLength || blob.length;
  } */

  public get<T>(entryName: string[], storeName?: StoreName): Promise<T[]>;
  public get<T>(entryName: string, storeName?: StoreName): Promise<T>;
  public get<T>(entryName: string | string[], storeName?: StoreName): Promise<T> | Promise<T[]> {
    // return Promise.reject();

    const isArray = Array.isArray(entryName);
    if(!isArray) {
      if(!entryName) {
        return undefined;
      }

      entryName = [].concat(entryName);
    } else if(!entryName.length) {
      return Promise.resolve([]) as any;
    }

    return this.getObjectStore<T>('readonly', (objectStore) => {
      const promises = (entryName as string[]).map((entryName) => objectStore.get(entryName));
      return isArray ? promises : promises[0];
    }, DEBUG ? 'get: ' + (entryName as string[]).join(', ') : '', storeName);
  }

  private async getObjectStore<T>(
    mode: IDBTransactionMode,
    callback: (objectStore: IDBObjectStore, onComplete: () => void, onError: () => void) => IDBRequest | IDBRequest[],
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

    // the watchdog starts only once there is a transaction to watch: it used to
    // be armed before the database was even awaited, and its callback reads
    // `transaction` — so whenever opening the database was itself what hung (a
    // blocked upgrade, say), the timeout fired against the temporal dead zone
    // and the ReferenceError killed the worker instead of logging the stall
    const timeout = setTimeout(() => {
      this.log.error('transaction not finished', transaction, log);
    }, 10000);

    const onError = () => {
      clearTimeout(timeout);
      reject(transaction.error);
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

    // * have to wait while clearing or setting something
    const waitForTransactionComplete = mode === 'readwrite';
    if(waitForTransactionComplete) {
      transaction.oncomplete = () => onComplete(/* 'transaction' */);
    }

    const callbackResult = callback(transaction.objectStore(storeName), onComplete, onError);
    const isArray = Array.isArray(callbackResult);
    const requests: IDBRequest[] = isArray ? callbackResult : [].concat(callbackResult) as any;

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

  /* public getAllKeys(): Promise<Array<string>> {
    console.time('getAllEntries');
    return this.openDatabase().then((db) => {
      var objectStore = db.transaction([this.storeName], 'readonly')
        .objectStore(this.storeName);
      var request = objectStore.getAllKeys();

      return new Promise((resolve, reject) => {
        request.onsuccess = function(event) {
          // @ts-ignore
          var result = event.target.result;
          resolve(result);
          console.timeEnd('getAllEntries');
        }

        request.onerror = reject;
      });
    });
  } */

  /* public isFileExists(fileName: string): Promise<boolean> {
    console.time('isFileExists');
    return this.openDatabase().then((db) => {
      var objectStore = db.transaction([this.storeName], 'readonly')
        .objectStore(this.storeName);
      var request = objectStore.openCursor(fileName);

      return new Promise((resolve, reject) => {
        request.onsuccess = function(event) {
          // @ts-ignore
          var cursor = event.target.result;
          resolve(!!cursor);
          console.timeEnd('isFileExists');
        }

        request.onerror = reject;
      });
    });
  } */

  /* public getFileWriter(fileName: string, mimeType: string) {
    var fakeWriter = FileManager.getFakeFileWriter(mimeType, (blob) => {
      return this.saveFile(fileName, blob);
    });

    return Promise.resolve(fakeWriter);
  } */
}

export default IDBStorage;
