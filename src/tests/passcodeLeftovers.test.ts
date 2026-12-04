// Turning the passcode on moves the accounts out of localStorage into the encrypted store, in the worker
// (`encryptEncryptable`). Stopped half way - the tab closed, the worker failed - it left them in localStorage in the
// clear, auth keys and all, where nothing read them with the passcode on: before the encrypted store was written, the
// accounts were gone from the client as well (it reads the encrypted store), while their keys stayed on the disk in
// the clear. The first open of the store with the passcode on finishes the job.
//
// Everything here is fake: the keys xor the payload, the account data are made-up strings.

import type {LocalStorage} from '@lib/localStorage';
import {decryptForTest, encryptForTest, fakeEncryptionKey, setUpFakeIndexedDB, startWithPasscode} from '@/tests/helpers/fakeLocalEncryption';
import withTimeout from '@helpers/schedulers/withTimeout';
import deferred from '@/tests/helpers/deferred';

const tab = vi.hoisted(() => ({
  storage: undefined as LocalStorage<any>,
  // * what another client (Web A) does to localStorage while the worker is busy, before the worker's next write there
  beforeNextWrite: undefined as () => void
}));

vi.mock('@helpers/context', async(importOriginal) => ({...(await importOriginal<object>()), IS_WORKER: true}));

// * the worker reads and writes localStorage through a tab
vi.mock('@lib/mainWorker/mainMessagePort', () => ({
  default: {
    getInstance: () => ({
      invoke: async(_type: string, {type, args}: {type: string, args: any[]}) => {
        if(type !== 'get' && tab.beforeNextWrite) {
          tab.beforeNextWrite();
          tab.beforeNextWrite = undefined;
        }

        return (tab.storage as any)[type](...args);
      },
      invokeVoid: () => {}
    })
  }
}));

vi.mock('@lib/crypto/cryptoMessagePort', async() => (await import('@/tests/helpers/fakeLocalEncryption')).fakeCryptoMessagePort);

const KEY = fakeEncryptionKey(0x2b);
const ANOTHER_KEY = fakeEncryptionKey(0x5d);

const ACCOUNT = {userId: '1', dcId: 2, dc2_auth_key: 'fake-key-of-account-1'};
const USER_AUTH = {id: 1, dcID: 2};
const WEB_A_ACCOUNT = {userId: '7', dcId: 4, dc4_auth_key: 'fake-key-of-web-a'};

// * what the tab's localStorage keeps
const plainValues = () => Object.fromEntries(Object.entries(localStorage).map(([key, value]) => [key, JSON.parse(value)]));

beforeAll(setUpFakeIndexedDB);

// * a page started anew, with the passcode on and entered: what the disk keeps stays
async function start(stored: {plain?: Record<string, any>, encrypted?: Uint8Array}) {
  const {LocalStorageController, LocalStorage, encryptedStore: encrypted} = await startWithPasscode(stored.plain, KEY);
  tab.storage = new LocalStorage();
  if(stored.encrypted) {
    await encrypted.save('data', stored.encrypted);
  }

  return {
    storage: new LocalStorageController<any>(['account1', 'account2', 'user_auth']),
    // * the one the accounts are kept in, as the app makes it
    sessionStorage: (await import('@lib/sessionStorage')).default,
    readEncrypted: async(key = KEY) => {
      const bytes = await encrypted.get('data') as Uint8Array;
      return bytes && decryptForTest(bytes, key);
    }
  };
}

describe('the first open of the encrypted localStorage with the passcode on', () => {
  test('encrypts what turning the passcode on left in the clear before anything was encrypted', async() => {
    const {storage, readEncrypted} = await start({plain: {account1: ACCOUNT, user_auth: USER_AUTH}});

    expect(await storage.get('account1')).toEqual(ACCOUNT);
    expect(await storage.get('user_auth')).toEqual(USER_AUTH);
    expect(await readEncrypted()).toEqual({account1: ACCOUNT, user_auth: USER_AUTH});
    expect(plainValues()).toEqual({});
  });

  test('removes from the clear what was left there after it was encrypted', async() => {
    const {storage, readEncrypted} = await start({
      plain: {account1: ACCOUNT},
      encrypted: encryptForTest({account1: ACCOUNT, user_auth: USER_AUTH}, KEY)
    });

    expect(await storage.get('account1')).toEqual(ACCOUNT);
    expect(plainValues()).toEqual({});
    expect(await readEncrypted()).toEqual({account1: ACCOUNT, user_auth: USER_AUTH});
  });

  test('leaves what Web A keeps in the same keys, and takes none of it', async() => {
    const {storage, readEncrypted} = await start({
      plain: {account1: WEB_A_ACCOUNT, account2: WEB_A_ACCOUNT},
      encrypted: encryptForTest({account1: ACCOUNT}, KEY)
    });

    expect(await storage.get('account1')).toEqual(ACCOUNT);
    expect(await storage.get('account2')).toBeUndefined();
    expect(plainValues()).toEqual({account1: WEB_A_ACCOUNT, account2: WEB_A_ACCOUNT});
    expect(await readEncrypted()).toEqual({account1: ACCOUNT});
  });

  test('leaves an account Web A signs in to while it is encrypting what was left', async() => {
    const {storage} = await start({plain: {account1: ACCOUNT}});
    tab.beforeNextWrite = () => localStorage.setItem('account1', JSON.stringify(WEB_A_ACCOUNT));

    expect(await storage.get('account1')).toEqual(ACCOUNT);
    expect(plainValues()).toEqual({account1: WEB_A_ACCOUNT});
  });

  test('never writes over an encrypted store it could not read, nor removes anything from the clear', async() => {
    const {storage, readEncrypted} = await start({
      plain: {account1: ACCOUNT},
      encrypted: encryptForTest({account1: ACCOUNT, user_auth: USER_AUTH}, ANOTHER_KEY)
    });

    await storage.get('account1');
    expect(plainValues()).toEqual({account1: ACCOUNT});
    expect(await readEncrypted(ANOTHER_KEY)).toEqual({account1: ACCOUNT, user_auth: USER_AUTH});
  });
});

// * turning the passcode on moves the accounts' slots out of the clear as they are kept then: Web A signs in to them and out
// * of them on its own, past what the worker last wrote through its tab
describe('turning the passcode on', () => {
  const BOB = {userId: '2', dcId: 4, dc4_auth_key: 'fake-key-of-account-2'};

  test.each([
    // * it signs that account out of the slot and its own in
    ['Web A', () => localStorage.setItem('account2', JSON.stringify(WEB_A_ACCOUNT))],
    // * a tab of its own writes it: another worker's sign-out has moved the next slot's account there
    ['another worker of the site', async() => {
      const {LocalStorage} = await import('@lib/localStorage');
      new LocalStorage<any>().set({account2: WEB_A_ACCOUNT});
    }]
  ])('takes a slot as %s has filled it since the worker last wrote it', async(_, fill) => {
    const {storage, readEncrypted} = await start({plain: {account1: ACCOUNT}});
    tab.storage.set({account2: BOB});
    await fill();

    await storage.encryptEncryptable();
    expect(await readEncrypted()).toEqual({account1: ACCOUNT, account2: WEB_A_ACCOUNT});
    expect(plainValues()).toEqual({});
  });

  test('keeps no auth key in the clear that Web A writes anew with the same account as it moves the slots', async() => {
    const {sessionStorage, readEncrypted} = await start({plain: {account1: ACCOUNT}});
    tab.beforeNextWrite = () => localStorage.setItem('account1', JSON.stringify({...ACCOUNT, firstName: 'Anna'}));

    await sessionStorage.encryptEncryptable();
    expect(await readEncrypted()).toEqual({account1: ACCOUNT});
    expect(plainValues()).toEqual({});
  });

  test('leaves in the clear what Web A signs in to as it moves the slots', async() => {
    const {storage, readEncrypted} = await start({plain: {account1: ACCOUNT, account2: BOB}});
    tab.beforeNextWrite = () => localStorage.setItem('account2', JSON.stringify(WEB_A_ACCOUNT));

    await storage.encryptEncryptable();
    expect(await readEncrypted()).toEqual({account1: ACCOUNT, account2: BOB});
    expect(plainValues()).toEqual({account2: WEB_A_ACCOUNT});
  });
});

// * every read and write of the worker's localStorage waits while the passcode is turned on, off or changed: one that
// * failed half way must still let them go, or the worker is without its auth keys until the page reloads
describe('the worker\'s localStorage after turning the passcode on or changing it failed half way', () => {
  // * what a read gives, or 'waits' when it does not come within a moment
  const readSoon = (promise: Promise<unknown>) => withTimeout(promise, 200, 'waits' as const);
  // * with the passcode turned on: the account encrypted
  const startEncrypted = async() => {
    const started = await start({plain: {account1: ACCOUNT}});
    await started.storage.encryptEncryptable();
    return started;
  };

  test('is read once a passcode change failed', async() => {
    const {storage} = await startEncrypted();
    const {default: EncryptedStorageLayer} = await import('@lib/encryptedStorageLayer');

    vi.spyOn(EncryptedStorageLayer.prototype, 'reEncrypt').mockRejectedValueOnce(new Error('the crypto worker failed'));
    await expect(storage.reEncryptEncryptable()).rejects.toThrow('the crypto worker failed');

    expect(await readSoon(storage.get('account1'))).toEqual(ACCOUNT);
  });

  // * a passcode change that fails while the passcode is being turned off (in another tab): reads still wait until the
  // * accounts are back in the clear
  test('is read once the passcode is off, though a change failed meanwhile', async() => {
    const {storage} = await startEncrypted();
    const [{default: EncryptedStorageLayer}, {default: DeferredIsUsingPasscode}] = await Promise.all([
      import('@lib/encryptedStorageLayer'),
      import('@lib/passcode/deferredIsUsingPasscode')
    ]);

    const changeFails = deferred();
    vi.spyOn(EncryptedStorageLayer.prototype, 'reEncrypt').mockReturnValueOnce(changeFails.promise);
    // * the turn-off still reads what to copy back
    const readKept = deferred();
    const getAllEntries = EncryptedStorageLayer.prototype.getAllEntries;
    vi.spyOn(EncryptedStorageLayer.prototype, 'getAllEntries').mockImplementationOnce(async function(this: any) {
      await readKept.promise;
      return getAllEntries.call(this);
    });

    const changing = storage.reEncryptEncryptable();
    DeferredIsUsingPasscode.resolveDeferred(false);
    const turningOff = storage.decryptEncryptable();
    changeFails.reject(new Error('the crypto worker failed'));
    await expect(changing).rejects.toThrow('the crypto worker failed');

    const account = storage.get('account1');
    readKept.resolve();
    await turningOff;
    expect(await account).toEqual(ACCOUNT);
  });

  test('is read once a write refused while turning the passcode on', async() => {
    const {storage} = await start({plain: {account1: ACCOUNT}});
    const {default: IDBStorage} = await import('@lib/files/idb');

    vi.spyOn(IDBStorage.prototype, 'save').mockRejectedValueOnce(new DOMException('The disk is full', 'QuotaExceededError'));
    await expect(storage.encryptEncryptable()).rejects.toThrow('The disk is full');

    expect(await readSoon(storage.get('account1'))).toEqual(ACCOUNT);
  });
});

// * a worker the passcode was not announced to (a tab of another URL, a browser without SharedWorker) went on writing the
// * account it had read, keys and all, with what changed since: its start, a new name, a temporary key
describe('an account written in the clear after it was encrypted', () => {
  const STALE_COPY = {...ACCOUNT, date: 1700000500, firstName: 'Anna', temp_auth_keys: {'2': {id: 'fake-temp-key'}}};

  test('goes from the clear, and what the encrypted store keeps stays', async() => {
    const {sessionStorage, readEncrypted} = await start({
      plain: {account1: STALE_COPY},
      encrypted: encryptForTest({account1: {...ACCOUNT, date: 1700000000}}, KEY)
    });

    expect(await sessionStorage.get('account1')).toEqual({...ACCOUNT, date: 1700000000});
    expect(plainValues()).toEqual({});
    expect(await readEncrypted()).toEqual({account1: {...ACCOUNT, date: 1700000000}});
  });

  test.each([
    ['goes from the clear when the account has moved to another slot since', {account2: STALE_COPY}, {}],
    ['Web A\'s account of other keys stays beside it', {account1: STALE_COPY, account2: WEB_A_ACCOUNT}, {account2: WEB_A_ACCOUNT}]
  ])('%s', async(_, plain, staysInTheClear) => {
    const {sessionStorage} = await start({plain, encrypted: encryptForTest({account1: ACCOUNT}, KEY)});

    await sessionStorage.get('account1');
    expect(plainValues()).toEqual(staysInTheClear);
  });
});

// * what a sign-out writes as it moves the slots is read, once it lets them go, by a reader elsewhere - from the disk
describe('a write with the passcode on', () => {
  test('of an account\'s slot is on the disk once the storage says it is saved', async() => {
    const {sessionStorage, readEncrypted} = await start({});
    await sessionStorage.set({account1: ACCOUNT as any});

    await sessionStorage.whenSaved?.();
    expect(await readEncrypted()).toEqual({account1: ACCOUNT});
  });

  test('of what is kept of a slot is on the disk once its store says it is saved', async() => {
    await start({});
    const [{default: AppStorage}, {default: IDBStorage}, {getDatabaseState}] = await Promise.all([
      import('@lib/storage'),
      import('@lib/files/idb'),
      import('@config/databases/state')
    ]);
    const storage = new AppStorage(getDatabaseState(2), 'session');
    storage.set({kept: ACCOUNT});

    await storage.whenSaved();
    const bytes = await new IDBStorage(getDatabaseState(2), 'session__encrypted').get('data') as Uint8Array;
    expect(bytes && decryptForTest(bytes, KEY)).toMatchObject({kept: ACCOUNT});
  });

  test('is waited for as it is written, not till the store stops being written to', async() => {
    await start({});
    const [{default: EncryptedStorageLayer}, {getDatabaseState}, {default: IDBStorage}] = await Promise.all([
      import('@lib/encryptedStorageLayer'),
      import('@config/databases/state'),
      import('@lib/files/idb')
    ]);
    const store = EncryptedStorageLayer.getInstance(getDatabaseState(2), 'session__encrypted');
    // * a write takes the disk a while
    const write = IDBStorage.prototype.save;
    vi.spyOn(IDBStorage.prototype, 'save').mockImplementation(async function(this: any, ...args: any[]) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      return write.apply(this, args as Parameters<typeof write>);
    });
    await store.ensureLoaded();
    await store.save('kept', ACCOUNT);
    const saved = store.whenSaved();

    // * the store is written to all the time meanwhile
    let writes = 0, writing = true;
    (async() => {
      while(writing && writes < 3000) {
        await store.save(`state${++writes}`, writes);
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    })();

    const answered = await Promise.race([
      saved.then(() => 'saved'),
      new Promise((resolve) => setTimeout(resolve, 500, 'still written to'))
    ]);
    writing = false;
    vi.restoreAllMocks();
    expect(answered).toBe('saved');
  });
});

describe('a worker\'s copy of what the passcode keeps', () => {
  // * read once: another worker of the site writes the same store, whole
  test('is told from the disk\'s once another worker has written it, and only by the keys asked about', async() => {
    const {sessionStorage} = await start({encrypted: encryptForTest({account1: ACCOUNT, user_auth: USER_AUTH}, KEY)});
    expect(await sessionStorage.get('account1')).toEqual(ACCOUNT);
    expect(await sessionStorage.isEncryptedAsStored?.(['account1', 'account2'])).toBe(true);

    const [{default: IDBStorage}, {getCommonDatabaseState}] = await Promise.all([
      import('@lib/files/idb'),
      import('@config/databases/state')
    ]);
    await new IDBStorage(getCommonDatabaseState(), 'localStorage__encrypted')
    .save('data', encryptForTest({account1: {...ACCOUNT, userId: '2'}, user_auth: USER_AUTH}, KEY));

    expect(await sessionStorage.isEncryptedAsStored?.(['account1', 'account2'])).toBe(false);
    expect(await sessionStorage.isEncryptedAsStored?.(['user_auth'])).toBe(true);
  });

  test('is the disk\'s once its own writes are there', async() => {
    const {sessionStorage} = await start({encrypted: encryptForTest({account1: ACCOUNT}, KEY)});
    await sessionStorage.set({account2: {...ACCOUNT, userId: '2'} as any});
    expect(await sessionStorage.isEncryptedAsStored?.(['account1', 'account2'])).toBe(true);
  });
});
