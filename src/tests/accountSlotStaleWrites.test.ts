/*
 * Two workers of this client may serve the device's accounts at once - one of another build, or of a tab without a
 * SharedWorker - and either signs an account out, moving the slots after it down by one. The other goes on writing the
 * records of its own accounts meanwhile (their keys, their salts, the temporary keys bound to them). Such a write is
 * made into the record as it is stored by then, and only while the slot holds that worker's session: the slots another
 * worker has moved stay as it left them. An account signed out does not come back, and the record of another account is
 * not written over - not by a write read before the slots moved, not by one that comes after with the number the slot
 * had before, and, with the passcode on, not by the worker's copy of the encrypted store, read before they moved. Writes
 * of two workers at once both land. The stores of the slots a sign-out moves go from where they are on the disk.
 *
 * Everything here is fake: the keys xor the payload, the records are made-up strings.
 */
import type {LocalStorage} from '@lib/localStorage';
import type IDBStorage from '@lib/files/idb';
import type {StoredTempAuthKey} from '@lib/mtproto/tempAuthKeys';
import type {ActiveAccountNumber} from '@lib/accounts/types';
import {ACCOUNT_NUMBERS} from '@lib/accounts/constants';
import {decryptForTest, encryptForTest, fakeEncryptionKey, setUpFakeIndexedDB, startDevice} from '@/tests/helpers/fakeLocalEncryption';
import {accountRecord, authKeyOf} from '@/tests/fixtures/authKey';
import makeAccountApiManager from '@/tests/helpers/accountApiManager';
import bytesFromHex from '@helpers/bytes/bytesFromHex';
import deferredPromise from '@helpers/cancellablePromise';
import pause from '@helpers/schedulers/pause';
import {MTAuthKey} from '@lib/mtproto/authKey';

// * the tabs of the site, every one of which a worker asks
const tab = {
  storages: [] as LocalStorage<any>[],
  // * what happens before a write a worker asks of its tabs
  beforeWrite: undefined as (worker: number) => Promise<void> | void
};

vi.mock('@helpers/context', async(importOriginal) => ({...(await importOriginal<object>()), IS_WORKER: true}));

// * a worker's port to the tabs, through which it reads and writes localStorage: for the modules imported next. Each tab
// * does what is asked, and the worker hears the last of them first
function connectToTab(worker: number) {
  vi.doMock('@lib/mainWorker/mainMessagePort', () => ({
    default: {
      getInstance: () => ({
        invoke: async(_type: string, {type, args}: {type: string, args: any[]}) => {
          if(type !== 'get') {
            await tab.beforeWrite?.(worker);
          }

          return tab.storages.map((storage) => (storage as any)[type](...args)).pop();
        },
        invokeVoid: () => {}
      })
    }
  }));
}

vi.mock('@lib/crypto/cryptoMessagePort', async() => (await import('@/tests/helpers/fakeLocalEncryption')).fakeCryptoMessagePort);
// * the settings, none kept: whether the passcode is on is the test's (`startWorker`)
vi.mock('@lib/commonStateStorage', () => ({
  default: {
    get: async(): Promise<any> => undefined,
    getFromCache: (): any => undefined,
    set: async() => {},
    isAvailable: () => true
  },
  readIsUsingPasscode: async(): Promise<boolean> => undefined
}));

const KEY = fakeEncryptionKey(0x2b);

const ALICE = 1000;
const BOB = 2000;
const CAROL = 3000;

const BOB_KEY = authKeyOf(0xb1);
const CAROL_KEY = authKeyOf(0xc1);

/** An account's record in its slot, whole: nothing the client would add to it */
function record(userId: number, dcId: number, keys: Record<number, string>) {
  return {
    ...accountRecord(userId, dcId, keys),
    auth_key_fingerprint: 'fingerprint-of-' + userId,
    push_key: 'push-key-of-' + userId
  };
}

const ALICE_RECORD = record(ALICE, 2, {2: authKeyOf(0xa1)});
const BOB_RECORD = record(BOB, 4, {4: BOB_KEY, 2: authKeyOf(0xb2)});
const CAROL_RECORD = record(CAROL, 2, {2: CAROL_KEY});

// * a salt the server gives a session over the key
const SALT = '22'.repeat(8);

const tempAuthKey = (permAuthKey: string): StoredTempAuthKey => ({
  key: 'temporary-key-bound-to-' + permAuthKey.slice(0, 8),
  salt: '00'.repeat(8),
  expiresAt: 2e9,
  permKeyId: permAuthKey.slice(0, 16)
});

// * the session a worker acts for: its user, its DC, the key it talks over there, and the slot it took it from
type Session = {slot: ActiveAccountNumber, userId: number, dcId: number, permAuthKey: string};
const BOBS: Session = {slot: 2, userId: BOB, dcId: 4, permAuthKey: BOB_KEY};
const CAROLS: Session = {slot: 3, userId: CAROL, dcId: 2, permAuthKey: CAROL_KEY};

let passcode: boolean;
// * the store the encrypted values of localStorage are kept in, on the device's disk
let encryptedStore: IDBStorage<any>;

beforeAll(setUpFakeIndexedDB);

afterEach(() => {
  tab.beforeWrite = undefined;
});

// * the device, with `records` in the slots: in localStorage, or with the passcode on, encrypted
async function startDeviceWith(withPasscode: boolean, records: Record<string, any>[]) {
  connectToTab(0);
  passcode = withPasscode;
  const slots = Object.fromEntries(records.map((data, idx) => [`account${idx + 1}`, data]));
  const device = await startDevice(withPasscode ? {} : slots);
  tab.storages = [new device.LocalStorage(), new device.LocalStorage()];
  encryptedStore = device.encryptedStore;
  if(withPasscode) {
    await encryptedStore.save('data', encryptForTest(slots, KEY));
  }
}

// * the slots' records on the device's disk; with the passcode on, as `key` opens them
async function slots(key = KEY) {
  let stored: Record<string, any>;
  if(passcode) {
    const bytes = await encryptedStore.get('data') as Uint8Array;
    stored = bytes ? decryptForTest(bytes, key) : {};
  } else {
    stored = Object.fromEntries(Object.keys(localStorage).map((name) => [name, JSON.parse(localStorage.getItem(name))]));
  }

  return ACCOUNT_NUMBERS.map((n) => stored[`account${n}`]);
}

/**
 * A worker started on the device, with the passcode entered if it is on: the slots read as it starts (with the passcode,
 * that reads its copy of the encrypted store), and the managers of `session`, connected
 */
async function startWorker(n: number, session?: Session) {
  vi.resetModules();
  connectToTab(n);
  const [
    {default: sessionStorage},
    {default: AccountController},
    {default: EncryptedStorageLayer},
    {default: DeferredIsUsingPasscode},
    {default: EncryptionKeyStore},
    {getCommonDatabaseState},
    {default: Modes}
  ] = await Promise.all([
    import('@lib/sessionStorage'),
    import('@lib/accounts/accountController'),
    import('@lib/encryptedStorageLayer'),
    import('@lib/passcode/deferredIsUsingPasscode'),
    import('@lib/passcode/keyStore'),
    import('@config/databases/state'),
    import('@config/modes')
  ]);
  DeferredIsUsingPasscode.resolveDeferred(passcode);
  if(passcode) EncryptionKeyStore.save(KEY);

  const {apiManager, timeManager}: {apiManager?: any, timeManager?: any} = session ?
    await makeAccountApiManager(session.slot, {
      // * the user signed in through the managers is theirs at once (a sign-in)
      rootScope: {myId: session.userId, dispatchEvent(name: string, {id}: any) { if(name === 'user_auth') this.myId = +id; }},
      appAccountManager: {saveSessionUser: () => {}},
      baseDcId: session.dcId
    }) :
    {};
  apiManager?.permAuthKeysInUse.set(session.dcId, session.permAuthKey);
  const {NetworkerFactory} = await import('@appManagers/networkerFactory');
  const networkerFactory = new NetworkerFactory();
  Object.assign(networkerFactory, {accountNumber: session?.slot, apiManager, timeManager});

  await AccountController.getAccounts();

  return {
    apiManager,
    sessionStorage,
    AccountController,
    EncryptedStorageLayer,
    EncryptionKeyStore,
    // * the store the worker keeps the encrypted part of localStorage in, as the last sign-out clears it
    encryptedStorage: () => EncryptedStorageLayer.getInstance(getCommonDatabaseState(), 'localStorage__encrypted'),
    // * a temporary key of the session's DC bound, kept in its slot's record; settles once it is on the disk
    keepTempAuthKey: async() => {
      apiManager.storeTempAuthKey(`${session.dcId}`, tempAuthKey(session.permAuthKey));
      await AccountController.whenUpdated(session.slot);
      await sessionStorage.whenSaved();
    },
    // * the server gives the session's connection to its DC, over its permanent key, a salt; settles once it is kept
    keepServerSalt: async() => {
      const permAuthKey = new MTAuthKey(bytesFromHex(session.permAuthKey), new Uint8Array(8));
      const networker = networkerFactory.getNetworker({
        dcId: session.dcId,
        permAuthKey,
        authKey: permAuthKey,
        isFileUpload: false,
        isFileDownload: false
      });
      (networker as any).onServerSalt(bytesFromHex(SALT));
      await AccountController.whenUpdated(session.slot);
      await sessionStorage.whenSaved();
    },
    // * the session connects to `dcId` with no key of it to talk over in the record, and the server makes one, `made`;
    // * settles once it is on the disk. The permanent key talks: no temporary ones
    keepMadeAuthKey: async(dcId: number, made: string) => {
      Modes.pfs = false;
      Object.assign(apiManager, {
        authorizer: {auth: async() => ({authKey: new MTAuthKey(bytesFromHex(made), new Uint8Array(8)), serverSalt: new Uint8Array(8)})},
        networkerFactory: {getNetworker: () => connection}
      });
      await apiManager.getNetworker(dcId);
      await AccountController.whenUpdated(session.slot);
      await sessionStorage.whenSaved();
    }
  };
}

// * a connection to a DC, sending nothing
const connection = {
  isFileNetworker: false,
  activeRequests: 0,
  isOnline: true,
  isStopped: () => false,
  changeTransport: () => {},
  attachPromise: () => {},
  setDrainTimeout: () => {}
};

type Worker = Awaited<ReturnType<typeof startWorker>>;

// * Alice signs out of the first slot in `worker`, and the slots after it move down by one
async function signOutAlice(worker: Worker) {
  expect(await worker.AccountController.removeIf(1, (data) => data.userId === ALICE)).toBe(true);
  await worker.AccountController.shiftAccounts(1);
  await worker.sessionStorage.whenSaved();
}

// * Alice's worker and Bob's, on a device with Alice, Bob and Carol in the slots
async function startAlicesAndBobs(withPasscode: boolean) {
  await startDeviceWith(withPasscode, [ALICE_RECORD, BOB_RECORD, CAROL_RECORD]);
  const alices = await startWorker(1);
  return {alices, bobs: await startWorker(2, BOBS)};
}

// * the worker's next encryption waits for `meanwhile` first: what it is to write is read by then
function whileWorkerEncrypts(worker: Worker, meanwhile: () => Promise<unknown> | void) {
  const encrypt = worker.EncryptedStorageLayer.encrypt;
  let done = false;
  vi.spyOn(worker.EncryptedStorageLayer, 'encrypt').mockImplementationOnce(async(data) => {
    await meanwhile();
    done = true;
    return encrypt.call(worker.EncryptedStorageLayer, data);
  });

  return () => done;
}

// * the worker's last started: what the widgets of an account keep, in its slot's database, and the sign-out's move of
// * the slots' stores
async function storesOf() {
  const [{default: AppStorage}, {default: IDBStorage}, {getDatabaseState}, {AppStoragesManager}] = await Promise.all([
    import('@lib/storage'),
    import('@lib/files/idb'),
    import('@config/databases/state'),
    import('@appManagers/appStoragesManager')
  ]);
  const widgets = (slot: number) => new AppStorage(getDatabaseState(slot as ActiveAccountNumber), 'widgets');
  return {AppStoragesManager, IDBStorage, widgets};
}

// * what the widgets of the slot's account keep on the device's disk, encrypted
async function onTheDisk(slot: number) {
  const {default: IDBStorage} = await import('@lib/files/idb');
  const {getDatabaseState} = await import('@config/databases/state');
  const bytes = await new IDBStorage(getDatabaseState(slot as ActiveAccountNumber), 'widgets__encrypted').get('data');
  return bytes ? decryptForTest(bytes as Uint8Array, KEY) : {};
}

const withTempAuthKey = (data: Record<string, any>, permAuthKey: string, dcId: number) => ({
  ...data,
  temp_auth_keys: {[dcId]: tempAuthKey(permAuthKey)}
});

describe('a worker writes the record of its account', () => {
  test('not into the slot its number names, after another worker moved the slots', async() => {
    const {alices, bobs} = await startAlicesAndBobs(false);

    await signOutAlice(alices);
    await bobs.keepTempAuthKey();
    await bobs.keepServerSalt();

    expect(await slots()).toEqual([BOB_RECORD, CAROL_RECORD, undefined, undefined]);
  });

  test('not over the record another worker moved into its slot after it was read', async() => {
    const {alices, bobs} = await startAlicesAndBobs(false);

    // * Bob's worker has read his record, and is about to write it: Alice's moves the slots first
    let moved = false;
    tab.beforeWrite = async(worker) => {
      if(worker !== 2) return;
      tab.beforeWrite = undefined;
      await signOutAlice(alices);
      moved = true;
    };
    await bobs.keepTempAuthKey();

    expect(moved).toBe(true);
    expect(await slots()).toEqual([BOB_RECORD, CAROL_RECORD, undefined, undefined]);
  });

  test('into its own slot, as it is stored', async() => {
    const {bobs} = await startAlicesAndBobs(false);
    // * Web A writes Bob's salt meanwhile
    const bobAsWebAWroteIt = {...BOB_RECORD, dc4_server_salt: '11'.repeat(8)};
    localStorage.setItem('account2', JSON.stringify(bobAsWebAWroteIt));

    await bobs.keepTempAuthKey();
    await bobs.keepServerSalt();

    expect(await slots()).toEqual([
      ALICE_RECORD,
      {...withTempAuthKey(bobAsWebAWroteIt, BOB_KEY, 4), dc4_server_salt: SALT},
      CAROL_RECORD,
      undefined
    ]);
  });

  test('with the first key of its DC over one the record keeps that is not one', async() => {
    const notAKey = 'ab'.repeat(8);
    const MADE_KEY = authKeyOf(0xd1);
    await startDeviceWith(false, [ALICE_RECORD, {...BOB_RECORD, dc4_auth_key: notAKey}]);
    const bobs = await startWorker(2, BOBS);

    await bobs.keepMadeAuthKey(4, MADE_KEY);

    expect(await slots()).toEqual([ALICE_RECORD, {...BOB_RECORD, dc4_auth_key: MADE_KEY}, undefined, undefined]);
  });

  test('with the first key of its DC, though the sign-in made over it is recorded before the key\'s turn: both', async() => {
    const DAVE = 4000;
    const MADE_KEY = authKeyOf(0xd2);
    await startDeviceWith(false, [ALICE_RECORD]);
    const signingIn = await startWorker(1, {slot: 2, dcId: 2} as Session);
    // * the slot's writes wait their turn behind one under way
    const ahead = deferredPromise<void>();
    (signingIn.AccountController as any).queue(2, () => ahead);

    const making = signingIn.keepMadeAuthKey(2, MADE_KEY);
    await vi.waitFor(() => expect(signingIn.apiManager.permAuthKeysInUse.get(2)).toBe(MADE_KEY));
    const recording = signingIn.apiManager.setUserAuth({id: DAVE, dcID: 2, date: 1});
    ahead.resolve();
    await Promise.all([making, recording]);

    expect((await slots())[1]).toEqual(expect.objectContaining({userId: '' + DAVE, dcId: 2, dc2_auth_key: MADE_KEY}));
  });

  test('as written, whichever tab the worker hears first: every one of them is asked, and keeps up with it', async() => {
    await startDeviceWith(false, [ALICE_RECORD, BOB_RECORD]);
    const worker = await startWorker(1);

    expect(await worker.sessionStorage.setIfEqual('account3', CAROL_RECORD, undefined)).toBe(true);
    expect(await worker.sessionStorage.setIfEqual('account2', CAROL_RECORD, undefined)).toBe(false);
    expect(await slots()).toEqual([ALICE_RECORD, BOB_RECORD, CAROL_RECORD, undefined]);

    // * every tab writes the record, then it changes again: what a tab answers from its own writes is the record as it
    // * is now
    await worker.sessionStorage.set({account3: CAROL_RECORD});
    const carolAnew = {...CAROL_RECORD, dc2_server_salt: SALT};
    expect(await worker.sessionStorage.setIfEqual('account3', carolAnew, CAROL_RECORD)).toBe(true);
    expect(await worker.sessionStorage.get('account3')).toEqual(carolAnew);
    expect(await worker.sessionStorage.setIfEqual('account3', undefined, carolAnew)).toBe(true);
    expect(await worker.sessionStorage.get('account3')).toBeUndefined();
  });

  describe('with the passcode on', () => {
    test('not bringing back what another worker moved, as its worker read the store before', async() => {
      const {alices, bobs} = await startAlicesAndBobs(true);

      await signOutAlice(alices);
      expect(await slots()).toEqual([BOB_RECORD, CAROL_RECORD, undefined, undefined]);
      await bobs.keepTempAuthKey();

      expect(await slots()).toEqual([BOB_RECORD, CAROL_RECORD, undefined, undefined]);
    });

    test('not over what another worker writes at the same moment', async() => {
      await startDeviceWith(true, [ALICE_RECORD, BOB_RECORD, CAROL_RECORD]);
      const carols = await startWorker(1, CAROLS);
      const bobs = await startWorker(2, BOBS);

      // * Carol's worker writes her record while Bob's encrypts what it is about to write
      const between = whileWorkerEncrypts(bobs, () => carols.keepTempAuthKey());
      await bobs.keepTempAuthKey();

      expect(between()).toBe(true);
      expect(await slots()).toEqual([
        ALICE_RECORD,
        withTempAuthKey(BOB_RECORD, BOB_KEY, 4),
        withTempAuthKey(CAROL_RECORD, CAROL_KEY, 2),
        undefined
      ]);
    });

    test('not once the store is cleared (the last account signed out), though it was asked for before', async() => {
      const {bobs} = await startAlicesAndBobs(true);

      // * a record written into a free slot, as the store is cleared
      const cleared = whileWorkerEncrypts(bobs, () => bobs.encryptedStorage().clear());
      await bobs.sessionStorage.set({account4: CAROL_RECORD});

      expect(cleared()).toBe(true);
      expect(await slots()).toEqual([undefined, undefined, undefined, undefined]);
    });

    test('nor the first key of a sign-in into a free slot, written as the store is cleared: not again after', async() => {
      await startDeviceWith(true, [ALICE_RECORD]);
      const signingIn = await startWorker(1, {slot: 2, dcId: 2} as Session);

      const cleared = whileWorkerEncrypts(signingIn, () => signingIn.encryptedStorage().clear());
      await signingIn.keepMadeAuthKey(2, authKeyOf(0xd3));

      expect(cleared()).toBe(true);
      expect(await slots()).toEqual([undefined, undefined, undefined, undefined]);
    });

    test('under the new key, as it comes while the passcode\'s key changes: once it has', async() => {
      const {bobs} = await startAlicesAndBobs(true);
      const NEW_KEY = fakeEncryptionKey(0x3c);

      // * as the worker changes it: the store read with the old key, the new one saved a moment later (the passcode's
      // * own data is written first), the store written whole with it. The store is next read for Bob's worker's write,
      // * if it is under way by then, once the new key is saved
      const saved = deferredPromise<void>();
      let writing: Promise<void>;
      await bobs.sessionStorage.whileKeyChanges(async() => {
        await bobs.sessionStorage.loadEncryptable();
        const decrypt = bobs.EncryptedStorageLayer.decrypt;
        vi.spyOn(bobs.EncryptedStorageLayer, 'decrypt').mockImplementationOnce(async(bytes) => {
          await saved;
          return decrypt.call(bobs.EncryptedStorageLayer, bytes);
        });
        writing = bobs.keepTempAuthKey();
        await pause(0);
        bobs.EncryptionKeyStore.save(NEW_KEY);
        saved.resolve();
        await bobs.sessionStorage.reEncryptEncryptable();
      });
      await writing;

      expect(await slots(NEW_KEY)).toEqual([ALICE_RECORD, withTempAuthKey(BOB_RECORD, BOB_KEY, 4), CAROL_RECORD, undefined]);
    });

    test('nor the first key of a sign-in into a free slot, read before the store is cleared: not after', async() => {
      await startDeviceWith(true, [ALICE_RECORD]);
      const signingIn = await startWorker(1, {slot: 2, dcId: 2} as Session);
      // * the slot's writes wait their turn behind one under way
      const ahead = deferredPromise<void>();
      (signingIn.AccountController as any).queue(2, () => ahead);
      const making = signingIn.keepMadeAuthKey(2, authKeyOf(0xd4));
      await vi.waitFor(() => expect(signingIn.apiManager.permAuthKeysInUse.get(2)).toBe(authKeyOf(0xd4)));

      // * the key's turn: the store is cleared as the slot is read for it
      const read = signingIn.sessionStorage.get;
      let cleared = false;
      vi.spyOn(signingIn.sessionStorage, 'get').mockImplementation(async(...args: Parameters<typeof read>) => {
        if(!cleared && args[0] === 'account2') {
          cleared = true;
          await signingIn.encryptedStorage().clear();
        }

        return read.apply(signingIn.sessionStorage, args);
      });
      ahead.resolve();
      await making;

      expect(cleared).toBe(true);
      expect(await slots()).toEqual([undefined, undefined, undefined, undefined]);
    });

    test('and the stores of the slots, moved by both, go with their accounts: from where they are', async() => {
      await startDeviceWith(true, [ALICE_RECORD, BOB_RECORD, CAROL_RECORD]);
      await startWorker(1);
      const alices = await storesOf();
      await startWorker(2, BOBS);
      const bobs = await storesOf();
      for(const [slot, kept] of [[2, 'Bob\'s'], [3, 'Carol\'s']] as const) {
        const widgets = alices.widgets(slot);
        await widgets.set({kept});
        await widgets.whenSaved();
      }

      // * Bob's worker reads them, then Alice signs out in hers, and Bob in his - from the first slot, his by then
      expect(await bobs.widgets(2).get('kept')).toBe('Bob\'s');
      expect(await bobs.widgets(3).get('kept')).toBe('Carol\'s');
      await alices.AppStoragesManager.shiftStorages(1);
      await bobs.AppStoragesManager.shiftStorages(1);

      expect(await Promise.all([1, 2, 3].map(onTheDisk))).toEqual([{kept: 'Carol\'s'}, {}, {}]);
    });

    test('and the stores of the slots, moved by a sign-out as the disk cannot be read: as the worker has them', async() => {
      await startDeviceWith(true, [ALICE_RECORD, BOB_RECORD]);
      await startWorker(1);
      const stores = await storesOf();
      const widgets = stores.widgets(2);
      await widgets.set({kept: 'Bob\'s'});
      await widgets.whenSaved();

      // * the next read of what Bob's widgets keep fails, as IndexedDB's can, as Alice signs out
      let failed = false;
      const read = stores.IDBStorage.prototype.get;
      vi.spyOn(stores.IDBStorage.prototype, 'get').mockImplementation(function(this: any, ...args: [string]) {
        if(!failed && this.storeName === 'widgets__encrypted' && this.idb.name.includes('account-2')) {
          failed = true;
          return Promise.reject(new Error('the store cannot be read'));
        }

        return read.apply(this, args);
      } as any);
      await stores.AppStoragesManager.shiftStorages(1);
      vi.mocked(stores.IDBStorage.prototype.get).mockRestore();

      expect(failed).toBe(true);
      expect(await Promise.all([1, 2].map(onTheDisk))).toEqual([{kept: 'Bob\'s'}, {}]);
    });

    test('kept as the passcode is turned off, though it was on its way to the store then', async() => {
      const {bobs} = await startAlicesAndBobs(true);

      // * turned off as Bob's worker encrypts what it is about to write: what the store keeps moves out to localStorage
      let turnedOff: Promise<void>;
      whileWorkerEncrypts(bobs, () => void(turnedOff = bobs.sessionStorage.decryptEncryptable()));
      await bobs.keepTempAuthKey();
      await turnedOff;

      passcode = false;
      expect(await slots()).toEqual([ALICE_RECORD, withTempAuthKey(BOB_RECORD, BOB_KEY, 4), CAROL_RECORD, undefined]);
    });
  });
});
