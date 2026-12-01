import {afterEach, beforeAll, expect, test, vi} from 'vitest';
import {forceCloseDatabase} from 'fake-indexeddb';

import type {Database} from '@config/databases';
import pause from '@helpers/schedulers/pause';
import withTimeout from '@helpers/schedulers/withTimeout';
import IDBStorage, {IDB} from '@lib/files/idb';
import {setUpFakeIndexedDB} from '@/tests/helpers/fakeLocalEncryption';

// * `indexedDB` is fake-indexeddb's already (tests/setup.ts)
beforeAll(setUpFakeIndexedDB);
afterEach(() => {
  vi.restoreAllMocks();
});

// * a database of its own for each test: IDB keeps one instance, and its connection, per name
let databases = 0;
async function openSessionStore() {
  const db: Database<'session'> = {name: `idb-reopen-${++databases}`, version: 1, stores: [{name: 'session'}]};
  const storage = new IDBStorage(db, 'session');
  await storage.save('before', 1);
  const connection = await IDB.create(db).openDatabase();
  return {db, storage, connection};
}

// * a write after the close goes through, and what was there before it is still there to read
async function expectWritable(storage: IDBStorage<any>) {
  expect(await trySave(storage)).toBe('saved');
  expect(await storage.get('after')).toBe(2);
  expect(await storage.get('before')).toBe(1);
}

// * a transaction's failure is its error's name, an open's is its request's
function trySave(storage: IDBStorage<any>) {
  return storage.save('after', 2).then(() => 'saved', (err: any) => err?.name ?? err?.target?.error?.name ?? err);
}

// * Chrome clearing the site's data: an open made while it still clears fails ("The connection was closed")
function failNextOpen() {
  const request = {error: new DOMException('The connection was closed.', 'AbortError')} as IDBOpenDBRequest;
  return vi.spyOn(indexedDB, 'open').mockImplementationOnce(() => {
    setTimeout(() => request.onerror({target: request} as unknown as Event));
    return request;
  });
}

// * the browser closes a connection itself when the site's data is cleared or its store fails: the "close" event. The
// * storage opens the database again then, or nothing is read or written until the page reloads
test('a connection the browser closed is opened again', async() => {
  const {db, storage, connection} = await openSessionStore();

  // * idle: no transaction is in flight, so no abort reopens it first
  forceCloseDatabase(connection as any);

  await expectWritable(storage);
  expect(await IDB.create(db).openDatabase()).not.toBe(connection);
});

// * an open made while the browser still clears fails, and one made after it does not - the failed one is not what
// * every later transaction gets
test('a connection the browser closed is opened again once an open made meanwhile failed', async() => {
  const {storage, connection} = await openSessionStore();

  const open = failNextOpen();
  forceCloseDatabase(connection as any);
  expect(open).toHaveBeenCalledTimes(1);
  await pause(10);

  await expectWritable(storage);
});

// * the browser aborts the transactions in flight before it closes their connection: the abort opens the database
// * again first, and a failure of that open is not kept either
test('a connection the browser closed with a transaction in flight is opened again once an open made meanwhile failed', async() => {
  const {storage, connection} = await openSessionStore();

  const open = failNextOpen();
  const transaction = connection.transaction(['session'], 'readwrite');
  const aborted = new Promise((resolve) => transaction.addEventListener('abort', resolve));
  transaction.abort();
  await aborted;
  forceCloseDatabase(connection as any);
  expect(open).toHaveBeenCalledTimes(1);
  await pause(10);

  await expectWritable(storage);
});

// * the app closes its databases on logout: a connection the browser's close asked for, opened after that, is not
// * written to
test('a connection the browser closed is not opened again once the app closed the database meanwhile', async() => {
  const {db, storage, connection} = await openSessionStore();

  forceCloseDatabase(connection as any);
  IDB.create(db).closeDatabase();

  expect(await trySave(storage)).not.toBe('saved');
});

// * an open the storage does not answer in time is given up (IDB_CREATE_TIMEOUT), and after a forced close the next
// * call opens again: when the first one is answered at last, it is not left open beside the one in use, holding back
// * the database's deletion (a logout) for good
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
  await pause(3500); // * past the open's timeout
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
