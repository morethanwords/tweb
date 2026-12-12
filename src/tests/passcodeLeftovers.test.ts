import type {LocalStorage} from '@lib/localStorage';
import {decryptForTest, encryptForTest, fakeEncryptionKey, setUpFakeIndexedDB, startWithPasscode} from '@/tests/helpers/fakeLocalEncryption';
import withTimeout from '@helpers/schedulers/withTimeout';
import deferred from '@/tests/helpers/deferred';

const tab = vi.hoisted(() => ({
  storage: undefined as LocalStorage<any>,
  beforeNextWrite: undefined as () => void
}));

vi.mock('@helpers/context', async(importOriginal) => ({...(await importOriginal<object>()), IS_WORKER: true}));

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

const plainValues = () => Object.fromEntries(Object.entries(localStorage).map(([key, value]) => [key, JSON.parse(value)]));

beforeAll(setUpFakeIndexedDB);

async function start(stored: {plain?: Record<string, any>, encrypted?: Uint8Array}) {
  const {LocalStorageController, LocalStorage, encryptedStore: encrypted} = await startWithPasscode(stored.plain, KEY);
  tab.storage = new LocalStorage();
  if(stored.encrypted) {
    await encrypted.save('data', stored.encrypted);
  }

  return {
    storage: new LocalStorageController<any>(['account1', 'account2', 'user_auth']),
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

describe('turning the passcode on', () => {
  const BOB = {userId: '2', dcId: 4, dc4_auth_key: 'fake-key-of-account-2'};

  test.each([
    ['Web A', () => localStorage.setItem('account2', JSON.stringify(WEB_A_ACCOUNT))],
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

describe('the worker\'s localStorage after turning the passcode on or changing it failed half way', () => {
  const readSoon = (promise: Promise<unknown>) => withTimeout(promise, 200, 'waits' as const);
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

  test('is read once the passcode is off, though a change failed meanwhile', async() => {
    const {storage} = await startEncrypted();
    const [{default: EncryptedStorageLayer}, {default: DeferredIsUsingPasscode}] = await Promise.all([
      import('@lib/encryptedStorageLayer'),
      import('@lib/passcode/deferredIsUsingPasscode')
    ]);

    const changeFails = deferred();
    vi.spyOn(EncryptedStorageLayer.prototype, 'reEncrypt').mockReturnValueOnce(changeFails.promise);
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
    const write = IDBStorage.prototype.save;
    vi.spyOn(IDBStorage.prototype, 'save').mockImplementation(async function(this: any, ...args: any[]) {
      await new Promise((resolve) => setTimeout(resolve, 20));
      return write.apply(this, args as Parameters<typeof write>);
    });
    await store.ensureLoaded();
    await store.save('kept', ACCOUNT);
    const saved = store.whenSaved();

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
