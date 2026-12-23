import {afterEach, beforeAll, expect, test, vi} from 'vitest';
import {forceCloseDatabase} from 'fake-indexeddb';

import type {Database} from '@config/databases';
import pause from '@helpers/schedulers/pause';
import withTimeout from '@helpers/schedulers/withTimeout';
import IDBStorage, {IDB} from '@lib/files/idb';
import {setUpFakeIndexedDB} from '@/tests/helpers/fakeLocalEncryption';

beforeAll(setUpFakeIndexedDB);
afterEach(() => {
  vi.restoreAllMocks();
});

// Use a new database name per test because IDB reuses the connection for a name.
let databases = 0;
async function openSessionStore() {
  const db: Database<'session'> = {name: `idb-reopen-${++databases}`, version: 1, stores: [{name: 'session'}]};
  const storage = new IDBStorage(db, 'session');
  await storage.save('before', 1);
  const connection = await IDB.create(db).openDatabase();
  return {db, storage, connection};
}

async function expectWritable(storage: IDBStorage<any>) {
  expect(await trySave(storage)).toBe('saved');
  expect(await storage.get('after')).toBe(2);
  expect(await storage.get('before')).toBe(1);
}

function trySave(storage: IDBStorage<any>) {
  return storage.save('after', 2).then(() => 'saved', (err: any) => err?.name ?? err?.target?.error?.name ?? err);
}

function failNextOpen() {
  const request = {error: new DOMException('The connection was closed.', 'AbortError')} as IDBOpenDBRequest;
  return vi.spyOn(indexedDB, 'open').mockImplementationOnce(() => {
    setTimeout(() => request.onerror({target: request} as unknown as Event));
    return request;
  });
}

test('a connection the browser closed is opened again', async() => {
  const {db, storage, connection} = await openSessionStore();

  forceCloseDatabase(connection as any);

  await expectWritable(storage);
  expect(await IDB.create(db).openDatabase()).not.toBe(connection);
});

test('a connection the browser closed is opened again once an open made meanwhile failed', async() => {
  const {storage, connection} = await openSessionStore();

  const open = failNextOpen();
  forceCloseDatabase(connection as any);
  expect(open).toHaveBeenCalledTimes(1);
  await pause(10);

  await expectWritable(storage);
});

test('a connection the browser closed with a transaction in flight is opened again once an open made meanwhile failed', async() => {
  const {storage, connection} = await openSessionStore();

  const open = failNextOpen();
  const transaction = connection.transaction(['session'], 'readwrite');
  // The browser aborts in-flight transactions before closing their connection, so the abort can trigger the first reopen.
  const aborted = new Promise((resolve) => transaction.addEventListener('abort', resolve));
  transaction.abort();
  await aborted;
  forceCloseDatabase(connection as any);
  expect(open).toHaveBeenCalledTimes(1);
  await pause(10);

  await expectWritable(storage);
});

test('a connection the browser closed is not opened again once the app closed the database meanwhile', async() => {
  const {db, storage, connection} = await openSessionStore();

  forceCloseDatabase(connection as any);
  IDB.create(db).closeDatabase();

  expect(await trySave(storage)).not.toBe('saved');
});

test('an open given up and answered late does not hold the database', async() => {
  const {db, storage, connection} = await openSessionStore();

  const realOpen = indexedDB.open.bind(indexedDB);
  let answerLate: () => void;
  vi.spyOn(indexedDB, 'open').mockImplementationOnce((name: string, version?: number) => {
    const request = realOpen(name, version);
    const late = {} as IDBOpenDBRequest;
    request.onsuccess = (event) => answerLate = () => {
      Object.assign(late, {result: request.result});
      late.onsuccess(event);
    };
    return late;
  });
  forceCloseDatabase(connection as any);
  await pause(3500);
  await expectWritable(storage);

  answerLate();
  const deleted = IDB.deleteDatabaseByName(db.name).then(() => 'deleted');
  expect(await withTimeout(deleted, 500, 'blocked')).toBe('deleted');
}, 10e3);

test('a connection the app closed itself is not opened again', async() => {
  const {db, connection} = await openSessionStore();

  IDB.closeDatabases();

  expect(await IDB.create(db).openDatabase()).toBe(connection);
});
