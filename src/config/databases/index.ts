import {IDBStore} from '@lib/files/idb';

export type DatabaseStore<StoreName extends string> = IDBStore & {
  name: StoreName,
  encryptedName?: `${StoreName}__encrypted`,
  /** Revision written beside each encrypted copy, read to tell whether another thread changed it (EncryptedStorageLayer.reloadIfChanged) */
  sharedEncrypted?: boolean
};

export type Database<StoreName extends string> = {
  name: string,
  version: number,
  stores: DatabaseStore<StoreName>[]
};
