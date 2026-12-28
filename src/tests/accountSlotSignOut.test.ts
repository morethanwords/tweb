// @vitest-environment ./src/tests/domEnv.ts
import {IDBFactory} from 'fake-indexeddb';
import {getDatabaseState} from '@config/databases/state';
import {announcePasscodeChange, PASSCODE_CHANGE_LOCK, SLOTS_SHIFT_LOCK, unversionedMainBroadcastChannelName, whileSlotsStay} from '@config/broadcastChannel';
import type {MainBroadcastChannelEvents} from '@config/broadcastChannel';
import {createBroadcastChannelWrapper} from '@lib/broadcastChannelWrapper';
import {ACCOUNT_NUMBERS} from '@lib/accounts/constants';
import IDBStorage from '@lib/files/idb';
import {MTAuthKey} from '@lib/mtproto/authKey';
import bytesFromHex from '@helpers/bytes/bytesFromHex';
import bytesToHex from '@helpers/bytes/bytesToHex';
import deferredPromise, {CancellablePromise} from '@helpers/cancellablePromise';
import noop from '@helpers/noop';
import pause from '@helpers/schedulers/pause';
import withTimeout from '@helpers/schedulers/withTimeout';
import apiError from '@/tests/helpers/apiError';
import makeAccountApiManager from '@/tests/helpers/accountApiManager';
import {installWebLocks, removeWebLocks} from '@/tests/helpers/webLocks';
import {setUpFakeIndexedDB} from '@/tests/helpers/fakeLocalEncryption';
import {accountRecord as record, authKeyOf as key} from '@/tests/fixtures/authKey';
import compareAndWrite from '@/tests/helpers/compareAndWrite';
import type {ActiveAccountNumber} from '@lib/accounts/types';
import type {BroadcastEvents} from '@lib/rootScope';

const {WALLET_STORAGE_LOCK} = vi.hoisted(() => ({WALLET_STORAGE_LOCK: 'tweb-wallet-storage'}));

const device = vi.hoisted(() => ({
  values: {} as Record<string, any>,
  wiped: [] as number[],
  wipedAll: 0,
  walletSealed: false,
  commonCleared: 0,
  cachesDeleted: 0,
  onDelete: undefined as ((key: string) => void) | undefined,
  afterRead: undefined as ((key: string) => Promise<void>) | undefined,
  anotherTabAnswersFirst: false,
  authorize: undefined as ((dcId: number) => Promise<unknown>) | undefined,
  told: [] as {accountNumber: number}[]
}));

vi.mock('@lib/crypto/cryptoMessagePort', async() => (await import('@/tests/helpers/fakeLocalEncryption')).fakeCryptoMessagePort);
vi.mock('@lib/passcode/deferredIsUsingPasscode', () => ({
  default: {
    isUsingPasscode: async() => false,
    isUsingPasscodeUndeferred: () => false,
    resolveDeferred: () => {},
    resetDeferred: () => {}
  }
}));
vi.mock('@lib/commonStateStorage', () => ({
  default: {
    clear: async() => {
      ++device.commonCleared;
    },
    get: async(): Promise<any> => undefined,
    getFromCache: (): any => undefined,
    set: async() => {},
    isAvailable: () => true
  },
  readIsUsingPasscode: async() => false
}));
vi.mock('@lib/files/cacheStorage', async(importOriginal) => {
  const {default: CacheStorageController} = await importOriginal<typeof import('@lib/files/cacheStorage')>();
  return {
    default: class extends CacheStorageController {
      public static async deleteAllStorages() {
        ++device.cachesDeleted;
      }
    }
  };
});
vi.mock('@lib/wallet/vault', () => ({
  default: class {
    public static async wipeAll() {
      await navigator.locks.request(WALLET_STORAGE_LOCK, async() => {
        device.walletSealed = false;
        ++device.wipedAll;
      });
    }

    constructor(private userId: number) {}

    public async wipe() {
      await navigator.locks.request(WALLET_STORAGE_LOCK, async() => device.wiped.push(this.userId));
    }
  }
}));

const ALICE = 1000;
const BOB = 2000;
const CAROL = 3000;

const ALICE_KEY = key(0xa1);
const ALICE_KEY_ANEW = key(0xa2);
const BOB_KEY = key(0xb1);
const BOB_KEY_ON_2 = key(0xb2);
const CAROL_KEY = key(0xc1);

const ALICE_RECORD = record(ALICE, 2, {2: ALICE_KEY});
const ALICE_ANEW_RECORD = record(ALICE, 2, {2: ALICE_KEY_ANEW});
const BOB_RECORD = record(BOB, 4, {4: BOB_KEY, 2: BOB_KEY_ON_2});
const CAROL_KEY_ON_4 = key(0xc2);
const CAROL_RECORD = record(CAROL, 2, {2: CAROL_KEY, 4: CAROL_KEY_ON_4});
const MADE_KEY = key(0xd1);
const DAN = 4000;
const DAN_RECORD = record(DAN, 2, {2: key(0xd3)});

function makeSessionStorage() {
  const worker = {stalled: undefined as Promise<unknown> | undefined, passcode: false, encrypted: false};
  const cache: Record<string, any> = {};
  const clone = (value: any) => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
  const remove = (key: string) => {
    delete device.values[key];
    delete cache[key];
    device.onDelete?.(key);
  };

  let copy: Record<string, any>;
  const encryptedCopy = () => copy ??= clone(device.values);
  const write = (key: string, value: any) => {
    if(worker.encrypted) {
      value === undefined ? delete encryptedCopy()[key] : encryptedCopy()[key] = clone(value);
    }

    value === undefined ? remove(key) : device.values[key] = cache[key] = clone(value);
  };

  const storage = {
    get: async(key: string, useCache?: boolean) => {
      await worker.stalled;
      const copied = worker.encrypted && encryptedCopy();
      const value = clone(useCache === false ?
        device.values[key] :
        copied ? copied[key] : key in cache ? cache[key] : device.values[key]);
      await device.afterRead?.(key);
      return value;
    },
    set: async(obj: Record<string, any>) => {
      await worker.stalled;
      for(const key in obj) write(key, obj[key]);
    },
    delete: async(key: string) => {
      await worker.stalled;
      write(key, undefined);
    },
    whenSaved: async() => {},
    setIfEqual: async(key: string, value: any, expected: any) => {
      await worker.stalled;
      const answer = () => compareAndWrite(clone(device.values[key]), value, expected, () => write(key, value));
      // A tab that compares after another tab has removed the entry can be the first to answer.
      const first = answer();
      return worker.encrypted || !device.anotherTabAnswersFirst ? first : answer();
    },
    deleteIfEqual: (key: string, value: any) => storage.setIfEqual(key, undefined, value),
    clearsOf: async(): Promise<number | undefined> => undefined
  };

  return {worker, storage};
}

const KEPT_STORES = ['session', 'webapp'] as const;
const store = (accountNumber: ActiveAccountNumber, name: typeof KEPT_STORES[number]) => {
  return new IDBStorage(getDatabaseState(accountNumber), name);
};

async function keep(accountNumber: ActiveAccountNumber, userId: number) {
  await Promise.all([
    ...KEPT_STORES.map((name) => store(accountNumber, name).save('kept', {userId})),
    store(accountNumber, 'session').save('userId', userId)
  ]);
}

async function keptOf(accountNumber: ActiveAccountNumber) {
  return Promise.all(KEPT_STORES.map(async(name) => (await store(accountNumber, name).get('kept') as {userId: number})?.userId));
}

function makeServer() {
  const server = {
    ended: new Set<string>(),
    requests: [] as {method: string, dcId: number, key: string}[],
    signOutAnswered: undefined as Promise<unknown> | undefined
  };

  const networkerFactory = {
    getNetworker: ({dcId, permAuthKey}: {dcId: number, permAuthKey: MTAuthKey}) => {
      const authKeyHex = bytesToHex(permAuthKey.key);
      return {
        dcId,
        isFileNetworker: false,
        activeRequests: 0,
        isOnline: true,
        isStopped: () => false,
        changeTransport: noop,
        attachPromise: noop,
        setDrainTimeout: noop,
        wrapApiCall: async(method: string) => {
          server.requests.push({method, dcId, key: authKeyHex});
          if(method === 'auth.logOut') await server.signOutAnswered;
          if(server.ended.has(authKeyHex)) throw apiError('SESSION_REVOKED', 401);
          return true;
        }
      };
    }
  };

  return {server, networkerFactory};
}

let server: ReturnType<typeof makeServer>['server'];
let networkerFactory: ReturnType<typeof makeServer>['networkerFactory'];

type Worker = Awaited<ReturnType<typeof startWorker>>;

function startModules() {
  vi.resetModules();
  // * a mock made by vi.mock outlives vi.resetModules: every worker would share one tab
  const {worker: storage, storage: sessionStorage} = makeSessionStorage();
  vi.doMock('@lib/sessionStorage', () => ({default: sessionStorage}));
  // * the modes of its own - a worker of the test servers is one of a page that has the flag in its address - with no
  // * temporary keys: the permanent ones talk
  vi.doMock('@config/modes', async(importOriginal) => {
    const {default: Modes} = await importOriginal<typeof import('@config/modes')>();
    return {default: {...Modes, pfs: false}};
  });
  vi.doMock('@lib/passcode/deferredIsUsingPasscode', () => ({
    default: {
      isUsingPasscode: async() => (await storage.stalled, storage.passcode),
      isUsingPasscodeUndeferred: () => false,
      resolveDeferred: noop,
      resetDeferred: noop
    }
  }));

  return storage;
}

async function startWorker(
  accountNumber: ActiveAccountNumber,
  userId: number | undefined,
  {waitFirst = true, alongside}: {waitFirst?: boolean, alongside?: {storage: ReturnType<typeof startModules>}} = {}
) {
  const storage = alongside?.storage ?? startModules();
  const loggedOut = deferredPromise<BroadcastEvents['logging_out']>();
  const {apiManager} = await makeAccountApiManager(accountNumber, {
    rootScope: {
      myId: userId,
      dispatchEvent: (name: string, payload: any) => {
        if(name !== 'logging_out') return;
        device.told.push(payload);
        loggedOut.resolve(payload);
      }
    },
    networkerFactory,
    authorizer: {auth: (dcId: number) => device.authorize ? device.authorize(dcId) : Promise.reject(new Error('NO_KEYS_MADE'))},
    getAuthKeyFromHex: async(hex: string) => new MTAuthKey(bytesFromHex(hex), new Uint8Array(8))
  });
  const [{default: AccountController}, channels, {default: EncryptionKeyStore}, {default: modes}] = await Promise.all([
    import('@lib/accounts/accountController'),
    import('@config/broadcastChannel') as Promise<Partial<typeof import('@config/broadcastChannel')>>,
    import('@lib/passcode/keyStore'),
    import('@config/modes')
  ]);
  const {listenPasscodeChangesElsewhere} = channels;

  const hearing: ((stage: 'changing' | 'changed') => void)[] = [];
  listenPasscodeChangesElsewhere!({on: (_: string, callback: typeof hearing[0]) => hearing.push(callback)} as any, {
    onChanging: () => {
      storage.stalled = new Promise(noop);
      EncryptionKeyStore.resetDeferred();
    },
    onChanged: noop
  });
  const hear = (stage: 'changing' | 'changed') => hearing.forEach((callback) => callback(stage));

  const first = apiManager.invokeApi('help.getConfig');
  if(waitFirst) await first;
  return {apiManager, loggedOut, storage, AccountController, EncryptionKeyStore, hear, first, channels, modes};
}

async function aliceAndCarol() {
  device.values.account1 = ALICE_RECORD;
  device.values.account2 = CAROL_RECORD;
  await keep(1, ALICE);
  await keep(2, CAROL);
  return startWorker(1, ALICE);
}

async function refuse(worker: Worker) {
  await worker.apiManager.invokeApi('help.getConfig').catch(noop);
  return within(worker.loggedOut);
}

const HANDOFF = 'encryption_key_handoff';
const passcodeKey = (byte: number) => {
  return crypto.subtle.importKey('raw', new Uint8Array(32).fill(byte), 'AES-GCM', true, ['encrypt', 'decrypt']);
};
const passcodeKeyBase64 = (byte: number) => btoa(String.fromCharCode(...new Uint8Array(32).fill(byte)));

const STUCK = 'stuck';
const within = <T>(promise: Promise<T>) => withTimeout(promise, 2000, STUCK);

const sentOver = (...keys: string[]) => server.requests.filter((request) => keys.includes(request.key));
const signOutsOver = (...keys: string[]) => sentOver(...keys).filter(({method}) => method === 'auth.logOut');

const isShiftingSlots = async() => !!(await navigator.locks.query()).held?.some(({name, mode}) => {
  return name === SLOTS_SHIFT_LOCK && mode === 'exclusive';
});
const waitsToShiftSlots = async() => !!(await navigator.locks.query()).pending?.some(({name, mode}) => {
  return name === SLOTS_SHIFT_LOCK && mode === 'exclusive';
});
const waitsForPasscode = async() => !!(await navigator.locks.query()).pending?.some(({name, mode}) => {
  return name === PASSCODE_CHANGE_LOCK && mode === 'shared';
});
const waitsToReadSlots = async() => !!(await navigator.locks.query()).pending?.some(({name, mode}) => {
  return name === SLOTS_SHIFT_LOCK && mode === 'shared';
});

async function startTab() {
  vi.resetModules();
  const {storage: sessionStorage} = makeSessionStorage();
  vi.doMock('@lib/sessionStorage', () => ({default: sessionStorage}));
  const {default: loadStateForAllAccountsOnce} = await import('@appManagers/utils/state/loadState');
  let loaded = false;
  const loading = loadStateForAllAccountsOnce().finally(() => loaded = true);
  await vi.waitFor(async() => expect(loaded || await waitsToReadSlots()).toBe(true));
  return {
    loaded: async() => {
      const states = await within(loading);
      expect(states, 'the tab has loaded the accounts').not.toBe(STUCK);
      return states as Awaited<typeof loading>;
    }
  };
}

// * one device for the file: this file's own connections to its databases stay open from one test to the next
beforeAll(async() => {
  setUpFakeIndexedDB();
  (globalThis as any).indexedDB = new IDBFactory();

  // * their first load is long, and the tests time what comes after it; one that timed out goes on in the slots of the next
  startModules();
  await Promise.all([
    import('@appManagers/apiManager'),
    import('@lib/accounts/accountController'),
    import('@lib/passcode/keyStore'),
    import('@appManagers/utils/state/loadState')
  ]);
}, 120_000);

beforeEach(async() => {
  await Promise.all(ACCOUNT_NUMBERS.flatMap((accountNumber) => {
    return KEPT_STORES.map((name) => store(accountNumber, name).clear());
  }));
  installWebLocks();
  ({server, networkerFactory} = makeServer());
  for(const key in device.values) delete device.values[key];
  Object.assign(device, {
    wiped: [], wipedAll: 0, walletSealed: false, commonCleared: 0, cachesDeleted: 0,
    onDelete: undefined, afterRead: undefined, anotherTabAnswersFirst: false, authorize: undefined, told: []
  });
});

afterEach(() => {
  removeWebLocks();
});

describe('a worker the server has ended the session of', () => {
  const changes: [string, () => Promise<void>][] = [
    ['another user signed in to it', async() => {
      device.values.account1 = BOB_RECORD;
      await keep(1, BOB);
    }],
    ['the same user signed in to it anew', async() => {
      device.values.account1 = ALICE_ANEW_RECORD;
      await keep(1, ALICE);
    }]
  ];

  describe.each(changes)('leaves its slot as it is once Web A has %s', (_, change) => {
    test('and the other slots, and sends nothing over the keys the slot has now', async() => {
      const zombie = await aliceAndCarol();

      server.ended.add(ALICE_KEY);
      delete device.values.account1;
      await change();
      const slot1 = device.values.account1;
      const kept1 = await keptOf(1);

      const loggedOut = await refuse(zombie);
      expect(device.values.account1).toMatchObject(slot1);
      expect(device.values.account2).toMatchObject(CAROL_RECORD);
      expect(await keptOf(1)).toEqual(kept1);
      expect(await keptOf(2)).toEqual([CAROL, CAROL]);
      expect(sentOver(BOB_KEY, BOB_KEY_ON_2, ALICE_KEY_ANEW, CAROL_KEY)).toEqual([]);
      expect(device.wiped).toEqual([]);
      expect(loggedOut).toEqual({accountNumber: 1, userId: ALICE, migrateTo: undefined, slotsStay: true});
    });
  });

  test('leaves a slot Web A has signed it out of, and the slots after it', async() => {
    const zombie = await aliceAndCarol();

    server.ended.add(ALICE_KEY);
    delete device.values.account1;

    const loggedOut = await refuse(zombie);
    expect(device.values.account1).toBeUndefined();
    expect(device.values.account2).toMatchObject(CAROL_RECORD);
    expect(await keptOf(2)).toEqual([CAROL, CAROL]);
    expect(loggedOut).toMatchObject({accountNumber: 1, slotsStay: true});
  });

  test('as the last account of the device, takes nothing of the account Web A has put in its slot', async() => {
    device.values.account1 = ALICE_RECORD;
    const zombie = await startWorker(1, ALICE);

    server.ended.add(ALICE_KEY);
    device.values.account1 = BOB_RECORD;
    await keep(1, BOB);

    const loggedOut = await refuse(zombie);
    expect(device.values.account1).toMatchObject(BOB_RECORD);
    expect(await keptOf(1)).toEqual([BOB, BOB]);
    expect(sentOver(BOB_KEY, BOB_KEY_ON_2)).toEqual([]);
    expect([device.wiped, device.wipedAll, device.commonCleared, device.cachesDeleted]).toEqual([[], 0, 0, 0]);
    expect(loggedOut).toMatchObject({accountNumber: 1, slotsStay: true});
  });

  test('reads its slot as it is stored, not as its tab keeps it from its own write', async() => {
    const zombie = await aliceAndCarol();
    await zombie.AccountController.update(1, {date: 1});

    server.ended.add(ALICE_KEY);
    delete device.values.account1;
    device.values.account1 = BOB_RECORD;
    await keep(1, BOB);

    const loggedOut = await refuse(zombie);
    expect(device.values.account1).toEqual(BOB_RECORD);
    expect(device.values.account2).toMatchObject(CAROL_RECORD);
    expect(await keptOf(1)).toEqual([BOB, BOB]);
    expect(sentOver(BOB_KEY, BOB_KEY_ON_2)).toEqual([]);
    expect(device.wiped).toEqual([]);
    expect(loggedOut).toMatchObject({accountNumber: 1, slotsStay: true});
  });

  test('leaves its slot to what Web A puts there right after it is read for the sign-out', async() => {
    const alices = await aliceAndCarol();
    server.ended.add(ALICE_KEY);
    device.afterRead = async(key) => {
      if(key !== 'account1' || !await isShiftingSlots()) return;
      device.afterRead = undefined;
      device.values.account1 = BOB_RECORD;
      await keep(1, BOB);
    };

    const loggedOut = await refuse(alices);
    expect(device.values.account1).toEqual(BOB_RECORD);
    expect(device.values.account2).toMatchObject(CAROL_RECORD);
    expect(await keptOf(1)).toEqual([BOB, BOB]);
    expect(await keptOf(2)).toEqual([CAROL, CAROL]);
    expect(device.wiped).toEqual([ALICE]);
    expect(loggedOut).toMatchObject({accountNumber: 1, slotsStay: true});
  });

  test('beside the worker of the account Web A has put in its slot, which signs out of it as before', async() => {
    const zombie = await aliceAndCarol();

    server.ended.add(ALICE_KEY);
    device.values.account1 = BOB_RECORD;
    const bobs = await startWorker(1, BOB);
    await keep(1, BOB);

    await refuse(zombie);
    expect(device.values.account1).toMatchObject(BOB_RECORD);

    bobs.apiManager.logOut();
    expect(await within(bobs.loggedOut)).toEqual({accountNumber: 1, userId: BOB, migrateTo: undefined, slotsStay: undefined});
    expect(sentOver(BOB_KEY).map(({method}) => method)).toContain('auth.logOut');
    expect(device.values.account1).toMatchObject(CAROL_RECORD);
    expect(device.values.account2).toBeUndefined();
    expect(await keptOf(1)).toEqual([CAROL, CAROL]);
    expect(await keptOf(2)).toEqual([undefined, undefined]);
    expect(device.wiped).toEqual([BOB]);
  });
});

describe('a worker signing out', () => {
  test('sends over the keys of the session it held, whatever its slot holds by the time they connect', async() => {
    device.values.account1 = {...BOB_RECORD, push_key: '00', auth_key_fingerprint: '00000000'};
    const bobs = await startWorker(1, BOB);

    device.afterRead = async(key) => {
      if(key !== 'account1') return;
      device.afterRead = undefined;
      device.values.account1 = CAROL_RECORD;
    };

    bobs.apiManager.logOut();
    expect(await within(bobs.loggedOut)).toMatchObject({accountNumber: 1, slotsStay: true});
    expect(signOutsOver(BOB_KEY, BOB_KEY_ON_2).map(({key}) => key).sort()).toEqual([BOB_KEY, BOB_KEY_ON_2].sort());
    expect(sentOver(CAROL_KEY, CAROL_KEY_ON_4)).toEqual([]);
    expect(device.values.account1).toEqual(CAROL_RECORD);
  });

  test('signs out on the server too, of the slot another sign-out has moved it into before', async() => {
    device.values.account1 = ALICE_RECORD;
    device.values.account2 = BOB_RECORD;
    device.values.account3 = CAROL_RECORD;
    await keep(2, BOB);
    await keep(3, CAROL);
    const alices = await startWorker(1, ALICE);
    const bobs = await startWorker(2, BOB);

    alices.apiManager.logOut();
    await within(alices.loggedOut);
    bobs.apiManager.logOut();

    expect(await within(bobs.loggedOut)).toMatchObject({accountNumber: 1});
    expect(signOutsOver(BOB_KEY, BOB_KEY_ON_2)).toHaveLength(2);
    expect(device.values.account1).toMatchObject(CAROL_RECORD);
    expect(await keptOf(1)).toEqual([CAROL, CAROL]);
  });

  test('signs out of its slot when another tab of its worker answers first', async() => {
    const alices = await aliceAndCarol();
    device.anotherTabAnswersFirst = true;

    alices.apiManager.logOut();
    expect(await within(alices.loggedOut)).toEqual({accountNumber: 1, userId: ALICE, migrateTo: undefined, slotsStay: undefined});
    expect(device.values.account1).toMatchObject(CAROL_RECORD);
    expect(device.values.account2).toBeUndefined();
    expect(await keptOf(1)).toEqual([CAROL, CAROL]);
    expect(device.wiped).toEqual([ALICE]);
  });

  test('signs a second sign-in of an account out on the server too, while its user is still on its way to the slot', async() => {
    device.values.account1 = ALICE_RECORD;
    await keep(1, ALICE);
    const signingIn: Record<string, any> = {...BOB_RECORD, sign_in_dc_id: 4};
    delete signingIn.userId;
    delete signingIn.dcId;
    device.values.account2 = signingIn;
    const bobs = await startWorker(2, BOB);

    device.afterRead = async(key) => {
      if(key !== 'account2') return;
      device.afterRead = undefined;
      await pause(20);
    };
    const recorded = bobs.AccountController.update(2, {userId: BOB, dcId: 4, sign_in_dc_id: undefined});
    bobs.apiManager.logOut(1);

    expect(await within(bobs.loggedOut)).toMatchObject({accountNumber: 2, migrateTo: 1});
    await recorded;
    expect(signOutsOver(BOB_KEY)).toHaveLength(1);
    expect(device.values.account2).toBeUndefined();
    expect(device.values.account1).toMatchObject(ALICE_RECORD);
  });

  test('keeps out of its slot a key it was making as it signed out', async() => {
    device.values.account1 = ALICE_RECORD;
    device.values.account2 = BOB_RECORD;
    await keep(1, ALICE);
    await keep(2, BOB);
    const bobs = await startWorker(2, BOB);

    const made = deferredPromise<unknown>();
    let asked = false;
    device.authorize = () => (asked = true, made);
    const request = bobs.apiManager.invokeApi('help.getConfig', {}, {dcId: 1}).catch(noop);
    await vi.waitFor(() => expect(asked).toBe(true));
    device.onDelete = (key) => key === 'account2' && made.resolve({
      authKey: new MTAuthKey(bytesFromHex(MADE_KEY), new Uint8Array(8)),
      serverSalt: new Uint8Array(8)
    });

    bobs.apiManager.logOut();
    expect(await within(bobs.loggedOut)).toMatchObject({accountNumber: 2});
    await request;
    await bobs.AccountController.whenUpdated(2);
    expect(device.values.account2).toBeUndefined();
    expect(device.values.account1).toMatchObject(ALICE_RECORD);
  });

  test('of a sign-in under way leaves no record of it in its slot, though the key of its DC was being made', async() => {
    device.values.account1 = ALICE_RECORD;
    await keep(1, ALICE);
    device.values.account2 = {sign_in_dc_id: 4};
    const made = deferredPromise<unknown>();
    let asked = false;
    device.authorize = () => (asked = true, made);
    const signingIn = await startWorker(2, undefined, {waitFirst: false});
    await vi.waitFor(() => expect(asked).toBe(true));

    signingIn.apiManager.logOut();
    made.resolve({authKey: new MTAuthKey(bytesFromHex(MADE_KEY), new Uint8Array(8)), serverSalt: new Uint8Array(8)});
    await signingIn.first.catch(noop);

    expect(await within(signingIn.loggedOut)).toMatchObject({accountNumber: 2, slotsStay: undefined});
    expect(device.values.account2).toBeUndefined();
    expect(device.values.account1).toMatchObject(ALICE_RECORD);
  });

  test('as the last account of the device, once the wallets of the device are gone', async() => {
    device.values.account1 = ALICE_RECORD;
    await keep(1, ALICE);
    const alices = await startWorker(1, ALICE);
    let wipedAllAsSlotWent: number | undefined;
    device.onDelete = (key) => {
      if(key === 'account1') wipedAllAsSlotWent ??= device.wipedAll;
    };

    alices.apiManager.logOut();
    expect(await within(alices.loggedOut)).toEqual({accountNumber: 1, userId: ALICE, migrateTo: undefined, slotsStay: undefined});
    expect(wipedAllAsSlotWent).toBe(1);
    expect([device.wipedAll, device.commonCleared]).toEqual([2, 1]);
    expect(device.values.account1).toBeUndefined();
  });

  test('as the last account of the device, with nothing of it brought back by a tab that starts as its slot goes', async() => {
    device.values.account1 = ALICE_RECORD;
    await keep(1, ALICE);
    const alices = await startWorker(1, ALICE);
    await alices.AccountController.update(1, {});
    expect(device.values.user_auth).toMatchObject({id: ALICE});

    let tab: Awaited<ReturnType<typeof startTab>> | undefined;
    device.afterRead = async(key) => {
      if(key !== 'account1' || device.values.account1 || !await isShiftingSlots()) return;
      device.afterRead = undefined;
      tab = await startTab();
    };

    alices.apiManager.logOut();
    expect(await within(alices.loggedOut)).toEqual({accountNumber: 1, userId: ALICE, migrateTo: undefined, slotsStay: undefined});
    expect(tab).toBeDefined();
    const loaded = await tab!.loaded();
    expect(device.values.account1?.userId).toBeUndefined();
    expect([device.values.user_auth, device.values.dc2_auth_key]).toEqual([undefined, undefined]);
    expect(loaded[1].userId).toBeUndefined();
  });

  test('as the last account of the device, with nothing left of the wallets a change of the passcode elsewhere seals anew meanwhile', async() => {
    device.values.account1 = ALICE_RECORD;
    await keep(1, ALICE);
    const alices = await startWorker(1, ALICE);
    let change: Promise<unknown> | undefined;
    device.afterRead = async(key) => {
      if(key !== 'account1' || !await isShiftingSlots()) return;
      device.afterRead = undefined;
      const sealed = deferredPromise<void>();
      change = navigator.locks.request(WALLET_STORAGE_LOCK, async() => {
        device.walletSealed = true;
        sealed.resolve();
        await announcePasscodeChange({emit: noop} as any, async() => {});
      });
      await sealed;
    };

    alices.apiManager.logOut();
    expect(await within(alices.loggedOut)).toEqual({accountNumber: 1, userId: ALICE, migrateTo: undefined, slotsStay: undefined});
    expect(change).toBeDefined();
    await change;
    expect(device.walletSealed).toBe(false);
  });

  test('waits 3 seconds for the server and goes without its answer then', async() => {
    const alices = await aliceAndCarol();
    server.signOutAnswered = new Promise(noop);
    alices.apiManager.logOut();
    await vi.waitFor(() => expect(signOutsOver(ALICE_KEY)).toHaveLength(1));

    await pause(2000);
    expect(device.values.account1, 'the keys stay while the server may still answer').toMatchObject(ALICE_RECORD);
    expect(await within(alices.loggedOut)).toMatchObject({accountNumber: 1, slotsStay: undefined});
    expect(device.values.account1).toMatchObject(CAROL_RECORD);
  });

  test('as the last account only while no other one is: another sign-out of it may move one into its slot meanwhile', async() => {
    device.values.account1 = ALICE_RECORD;
    device.values.account2 = BOB_RECORD;
    await keep(1, ALICE);
    await keep(2, BOB);
    const alices = await startWorker(1, ALICE);
    const answer = server.signOutAnswered = deferredPromise<void>();
    alices.apiManager.logOut();
    await vi.waitFor(() => expect(signOutsOver(ALICE_KEY)).toHaveLength(1));

    device.afterRead = async(key) => {
      if(key !== 'account1') return;
      device.afterRead = undefined;
      device.values.account1 = BOB_RECORD;
      delete device.values.account2;
    };
    answer.resolve();

    expect(await within(alices.loggedOut)).toMatchObject({accountNumber: 1, slotsStay: true});
    expect(device.wipedAll).toBe(0);
    expect(device.values.account1).toMatchObject(BOB_RECORD);
  });

  test('of a sign-in under way leaves no record of it, though the key of its DC comes as the record is compared', async() => {
    device.values.account1 = ALICE_RECORD;
    await keep(1, ALICE);
    device.values.account2 = {sign_in_dc_id: 4};
    const made = deferredPromise<unknown>();
    let asked = false;
    device.authorize = () => (asked = true, made);
    const signingIn = await startWorker(2, undefined, {waitFirst: false});
    await vi.waitFor(() => expect(asked).toBe(true));

    device.afterRead = async(key) => {
      if(key !== 'account2' || !await isShiftingSlots()) return;
      device.afterRead = undefined;
      made.resolve({authKey: new MTAuthKey(bytesFromHex(MADE_KEY), new Uint8Array(8)), serverSalt: new Uint8Array(8)});
      await pause(10);
    };
    signingIn.apiManager.logOut();

    expect(await within(signingIn.loggedOut)).toMatchObject({accountNumber: 2, slotsStay: undefined});
    await signingIn.first.catch(noop);
    expect(device.values.account2).toBeUndefined();
  });

  test('of a sign-in under way leaves another tab\'s sign-in to its slot, with a key of its own', async() => {
    device.values.account1 = ALICE_RECORD;
    await keep(1, ALICE);
    device.values.account2 = {sign_in_dc_id: 4};
    const made = deferredPromise<unknown>();
    let asked = false;
    device.authorize = () => (asked = true, made);
    const signingIn = await startWorker(2, undefined, {waitFirst: false});
    await vi.waitFor(() => expect(asked).toBe(true));

    const othersSignIn = {sign_in_dc_id: 4, dc4_auth_key: BOB_KEY, dc4_server_salt: '00'.repeat(8)};
    device.afterRead = async(key) => {
      if(key !== 'account2' || !await isShiftingSlots()) return;
      device.afterRead = undefined;
      device.values.account2 = othersSignIn;
    };
    signingIn.apiManager.logOut();
    made.resolve({authKey: new MTAuthKey(bytesFromHex(MADE_KEY), new Uint8Array(8)), serverSalt: new Uint8Array(8)});

    expect(await within(signingIn.loggedOut)).toMatchObject({accountNumber: 2, slotsStay: true});
    await signingIn.first.catch(noop);
    expect(device.values.account2).toEqual(othersSignIn);
    expect(device.values.account1).toMatchObject(ALICE_RECORD);
  });

  test('signs out of its slot though Web A writes its account\'s record anew as it is compared', async() => {
    const alices = await aliceAndCarol();
    let writes = 0;
    device.afterRead = async(key) => {
      if(key !== 'account1' || !await isShiftingSlots() || writes === 2) return;
      ++writes;
      device.values.account1 = {...device.values.account1, dc2_server_salt: ('0' + writes).repeat(8)};
    };

    alices.apiManager.logOut();
    expect(await within(alices.loggedOut)).toEqual({accountNumber: 1, userId: ALICE, migrateTo: undefined, slotsStay: undefined});
    expect(writes).toBe(2);
    expect(device.values.account1).toMatchObject(CAROL_RECORD);
    expect(device.values.account2).toBeUndefined();
    expect(device.wiped).toEqual([ALICE]);
  });

  test('never over a connection it opened while its slot held another account\'s key', async() => {
    device.values.account1 = ALICE_RECORD;
    device.values.account2 = BOB_RECORD;
    device.values.account3 = CAROL_RECORD;
    await keep(1, ALICE);
    await keep(2, BOB);
    await keep(3, CAROL);
    const alices = await startWorker(1, ALICE);
    const bobs = await startWorker(2, BOB);

    alices.apiManager.logOut();
    await within(alices.loggedOut);
    await bobs.apiManager.invokeApi('help.getConfig', {}, {dcId: 2});
    expect(sentOver(CAROL_KEY)).toHaveLength(1);

    bobs.apiManager.logOut();
    expect(await within(bobs.loggedOut)).toMatchObject({accountNumber: 1});
    expect(signOutsOver(CAROL_KEY, CAROL_KEY_ON_4)).toEqual([]);
    expect(signOutsOver(BOB_KEY)).toHaveLength(1);
    expect(device.values.account1).toMatchObject(CAROL_RECORD);
  });

  test('leaves nothing in its slot of what its worker was writing there meanwhile', async() => {
    device.values.account1 = ALICE_RECORD;
    device.values.account2 = BOB_RECORD;
    await keep(1, ALICE);
    await keep(2, BOB);
    const bobs = await startWorker(2, BOB);

    const read = deferredPromise<void>();
    whileSlotsStay(() => read);
    bobs.apiManager.logOut();
    await vi.waitFor(async() => expect(await waitsToShiftSlots()).toBe(true));

    device.afterRead = async(key) => {
      if(key !== 'account2') return;
      device.afterRead = undefined;
      read.resolve();
      for(let i = 0; i < 20 && device.values.account2; ++i) await pause(10);
    };
    const salted = bobs.AccountController.update(2, {dc4_server_salt: 'ff'.repeat(8)});

    expect(await within(bobs.loggedOut)).toMatchObject({accountNumber: 2});
    await salted;
    expect(device.values.account2).toBeUndefined();
    expect(device.values.account1).toMatchObject(ALICE_RECORD);
  });

  test('of two accounts of one worker at once, before its tabs end it: the slots after them move whole', async() => {
    device.values.account1 = ALICE_RECORD;
    device.values.account2 = BOB_RECORD;
    device.values.account3 = CAROL_RECORD;
    await keep(1, ALICE);
    await keep(2, BOB);
    await keep(3, CAROL);
    const worker = await startWorker(1, ALICE);
    const bobs = await startWorker(2, BOB, {alongside: worker});
    const [{IDB}, {AppStoragesManager}] = await Promise.all([import('@lib/files/idb'), import('@appManagers/appStoragesManager')]);

    const recordsMoved = deferredPromise<void>(), ended = deferredPromise<void>();
    const shiftStorages = AppStoragesManager.shiftStorages.bind(AppStoragesManager);
    let shifts = 0;
    vi.spyOn(AppStoragesManager, 'shiftStorages').mockImplementation(async(upTo) => {
      if(++shifts === 2) {
        recordsMoved.resolve();
        await Promise.race([ended, pause(50)]);
      }

      await shiftStorages(upTo);
    });
    Promise.race([worker.loggedOut, bobs.loggedOut]).then(async() => {
      await recordsMoved;
      worker.storage.stalled = new Promise(noop);
      IDB.closeDatabases();
      ended.resolve();
    });

    worker.apiManager.logOut();
    bobs.apiManager.logOut();
    await Promise.race([Promise.all([worker.loggedOut, bobs.loggedOut]), pause(1000)]);
    for(const accountNumber of [1, 2, 3] as const) {
      const userId = device.values[`account${accountNumber}`]?.userId;
      expect(await keptOf(accountNumber), `slot ${accountNumber}`).toEqual(userId ? [+userId, +userId] : [undefined, undefined]);
    }
    expect(device.values.account1).toMatchObject(CAROL_RECORD);
  });

  test('of two accounts of one worker, its tabs are told of in the order they moved the slots, however long each takes after', async() => {
    device.values.account1 = ALICE_RECORD;
    device.values.account2 = BOB_RECORD;
    device.values.account3 = CAROL_RECORD;
    device.values.account4 = DAN_RECORD;
    await keep(1, ALICE);
    await keep(4, DAN);
    const worker = await startWorker(1, ALICE);
    const dans = await startWorker(4, DAN, {alongside: worker});

    const {AppStoragesManager} = await import('@appManagers/appStoragesManager');
    const shiftStorages = AppStoragesManager.shiftStorages.bind(AppStoragesManager);
    let shifts = 0;
    vi.spyOn(AppStoragesManager, 'shiftStorages').mockImplementation(async(upTo) => {
      await shiftStorages(upTo);
      worker.storage.passcode = ++shifts === 1;
    });

    worker.apiManager.logOut();
    await vi.waitFor(() => expect(shifts).toBe(1));
    dans.apiManager.logOut();
    await vi.waitFor(() => expect(shifts).toBe(2));
    await vi.waitFor(() => expect(device.values.account3).toBeUndefined());
    await pause(50);
    worker.EncryptionKeyStore.save(await passcodeKey(2));

    await within(Promise.all([worker.loggedOut, dans.loggedOut]));
    expect(device.told.map(({accountNumber}) => accountNumber)).toEqual([1, 3]);
    window.sessionStorage.removeItem(HANDOFF);
  });

  test('leaves the slot another sign-out has moved it into', async() => {
    device.values.account1 = ALICE_RECORD;
    device.values.account2 = BOB_RECORD;
    device.values.account3 = CAROL_RECORD;
    await keep(1, ALICE);
    await keep(2, BOB);
    await keep(3, CAROL);
    const alices = await startWorker(1, ALICE);
    const bobs = await startWorker(2, BOB);

    const answer = server.signOutAnswered = deferredPromise<void>();
    bobs.apiManager.logOut();
    await vi.waitFor(() => expect(signOutsOver(BOB_KEY, BOB_KEY_ON_2)).toHaveLength(2));
    server.signOutAnswered = undefined;

    alices.apiManager.logOut();
    expect(await within(alices.loggedOut)).toMatchObject({accountNumber: 1});
    expect(device.values.account1).toMatchObject(BOB_RECORD);

    answer.resolve();
    expect(await within(bobs.loggedOut)).toEqual({accountNumber: 1, userId: BOB, migrateTo: undefined, slotsStay: undefined});
    expect(device.values.account1).toMatchObject(CAROL_RECORD);
    expect(device.values.account2).toBeUndefined();
    expect(await keptOf(1)).toEqual([CAROL, CAROL]);
    expect(await keptOf(2)).toEqual([undefined, undefined]);
    expect(device.wiped).toEqual([ALICE, BOB]);
  });
});

describe('the slots move after a sign-out', () => {
  beforeEach(async() => {
    device.values.account1 = BOB_RECORD;
    device.values.account2 = CAROL_RECORD;
    await keep(1, BOB);
    await keep(2, CAROL);
  });

  const readSlot = () => whileSlotsStay(async() => [device.values.account1?.userId, ...await keptOf(1)].map(Number));

  test('once the wallet\'s keys of the account are gone: its worker may be let go of as soon as its slot goes', async() => {
    const bobs = await startWorker(1, BOB);
    let wipedAsSlotWent: number[] | undefined;
    device.onDelete = (key) => {
      if(key === 'account1') wipedAsSlotWent ??= [...device.wiped];
    };

    bobs.apiManager.logOut();
    await within(bobs.loggedOut);
    expect(wipedAsSlotWent).toEqual([BOB]);
    expect(device.wiped).toEqual([BOB]);
  });

  test('as one step to a reader that comes while they move', async() => {
    const bobs = await startWorker(1, BOB);
    let seen: Promise<number[]> | undefined;
    device.onDelete = (key) => {
      if(key === 'account1') seen ??= readSlot();
    };

    bobs.apiManager.logOut();
    await within(bobs.loggedOut);
    expect(await seen).toEqual([CAROL, CAROL, CAROL]);
  });

  test('on the disk as a reader that waited for them reads them, with the passcode on', async() => {
    const bobs = await startWorker(1, BOB);
    bobs.storage.encrypted = true;

    let seen: Promise<number[]> | undefined;
    device.afterRead = async() => {
      if(!await isShiftingSlots()) return;
      device.afterRead = undefined;
      seen = readSlot();
    };

    bobs.apiManager.logOut();
    await within(bobs.loggedOut);
    expect(await seen).toEqual([CAROL, CAROL, CAROL]);
  });

  describe('whole, though the worker closes meanwhile - every tab of the site starts again', () => {
    const beginToClose = async() => {
      const apiManagerModule = await import('@appManagers/apiManager');
      await (apiManagerModule as Partial<typeof apiManagerModule>).closeSignOuts?.();
    };
    const slotLeft = async() => [device.values.account1?.userId, ...await keptOf(1)].map(Number);
    const end = async(worker: Worker) => {
      const {IDB} = await import('@lib/files/idb');
      worker.storage.stalled = new Promise(noop);
      IDB.closeDatabases();
    };

    test('as it moves them', async() => {
      const bobs = await startWorker(1, BOB);
      let closed: Promise<void> | undefined;
      device.onDelete = (key) => {
        if(key === 'account1') closed ??= beginToClose().then(() => end(bobs));
      };

      bobs.apiManager.logOut();
      await Promise.race([bobs.loggedOut, pause(500)]);
      await closed;
      expect(await slotLeft()).toEqual([CAROL, CAROL, CAROL]);
    });

    test('and not at all once it has begun to close: it may be gone the moment after', async() => {
      const bobs = await startWorker(1, BOB);
      const answer = server.signOutAnswered = deferredPromise<void>();
      bobs.apiManager.logOut();
      await vi.waitFor(() => expect(signOutsOver(BOB_KEY, BOB_KEY_ON_2)).toHaveLength(2));

      await beginToClose();
      let ended: Promise<void> | undefined;
      device.onDelete = (key) => {
        if(key === 'account1') ended ??= end(bobs);
      };
      answer.resolve();
      await Promise.race([bobs.loggedOut, pause(200)]);
      await ended;
      expect(await slotLeft()).toEqual([BOB, BOB, BOB]);
      expect(device.values.account2).toMatchObject(CAROL_RECORD);
    });

    test.each([false, true])('but retiring as another worker has moved them, lets its own sign-out under way get to them: the server may not have it signed out (passcode: %s)', async(passcode) => {
      const bobs = await startWorker(1, BOB);
      const carols = await startWorker(2, CAROL);
      for(const {storage, EncryptionKeyStore} of passcode ? [bobs, carols] : []) {
        storage.passcode = storage.encrypted = true;
        EncryptionKeyStore.save(await passcodeKey(1));
      }
      const apiManagerModule: Partial<typeof import('@appManagers/apiManager')> = await import('@appManagers/apiManager');

      const answer = server.signOutAnswered = deferredPromise<void>();
      carols.apiManager.logOut();
      await vi.waitFor(() => expect(signOutsOver(CAROL_KEY, CAROL_KEY_ON_4)).toHaveLength(2));
      server.signOutAnswered = undefined;

      bobs.apiManager.logOut();
      await within(bobs.loggedOut);
      const retired = (async() => {
        await apiManagerModule.whenSignOutsLetGo?.();
        await apiManagerModule.closeSignOuts?.();
        await end(carols);
      })();
      answer.resolve();

      await retired;
      await Promise.race([carols.loggedOut, pause(1500)]);
      expect(device.values.account1).toBeUndefined();
      expect(device.values.account2).toBeUndefined();
    });

    test('and, with the passcode on, as its worker has not heard yet that another one moved them: from where they are', async() => {
      const bobs = await startWorker(1, BOB);
      const carols = await startWorker(2, CAROL);
      for(const {storage, EncryptionKeyStore} of [bobs, carols]) {
        storage.passcode = storage.encrypted = true;
        EncryptionKeyStore.save(await passcodeKey(1));
      }

      const answer = server.signOutAnswered = deferredPromise<void>();
      carols.apiManager.logOut();
      await vi.waitFor(() => expect(signOutsOver(CAROL_KEY, CAROL_KEY_ON_4)).toHaveLength(2));
      server.signOutAnswered = undefined;

      bobs.apiManager.logOut();
      await within(bobs.loggedOut);
      answer.resolve();

      await Promise.race([carols.loggedOut, pause(1500)]);
      expect(device.values.account1).toBeUndefined();
      expect(device.values.account2).toBeUndefined();
    });

    test('nor for one still on its way to them: it may never get there', async() => {
      const bobs = await startWorker(1, BOB);
      const read = deferredPromise<void>();
      const reading = whileSlotsStay(() => read);
      const waitsForSlots = async() => !!(await navigator.locks.query()).pending?.some(({name}) => name === SLOTS_SHIFT_LOCK);
      bobs.apiManager.logOut();
      await vi.waitFor(async() => expect(await waitsForSlots()).toBe(true), {timeout: 2000});

      expect(await within(beginToClose())).not.toBe(STUCK);
      read.resolve();
      await reading;
      await vi.waitFor(async() => expect((await navigator.locks.query()).held).toEqual([]));
      await pause(100);
      expect(await slotLeft()).toEqual([BOB, BOB, BOB]);
      expect(device.values.account2).toMatchObject(CAROL_RECORD);
    });
  });

  test('to a tab that starts while they move, each slot with what is kept of its own account', async() => {
    const bobs = await startWorker(1, BOB);
    const {AppStoragesManager} = await import('@appManagers/appStoragesManager');
    const shiftStorages = AppStoragesManager.shiftStorages.bind(AppStoragesManager);
    let tab: Awaited<ReturnType<typeof startTab>> | undefined;
    vi.spyOn(AppStoragesManager, 'shiftStorages').mockImplementation(async(upTo) => {
      tab = await startTab();
      await shiftStorages(upTo);
    });

    bobs.apiManager.logOut();
    await within(bobs.loggedOut);
    expect(tab).toBeDefined();
    const loaded = await tab!.loaded();
    expect([loaded[1].userId, loaded[1].state.userId]).toEqual([CAROL, CAROL]);
    expect([...loaded[1].resetStorages.keys()], 'nothing kept of her is reset').toEqual([]);
    expect(await keptOf(1)).toEqual([CAROL, CAROL]);
  });

  test.each([
    ['moved down', false, [CAROL, CAROL, CAROL]],
    ['emptied as the last account goes', true, [NaN, NaN, NaN]]
  ] as const)('and the other workers of the site are told, which hold the accounts by the slots\' numbers as they were: %s', async(_, last, slotAfter) => {
    if(last) {
      delete device.values.account2;
    }

    const bobs = await startWorker(1, BOB);
    const another = last ? await startWorker(1, BOB) : await startWorker(2, CAROL);
    const heard = new Map<Worker, number>([[bobs, 0], [another, 0]]);
    const channels = [...heard.keys()].map((worker) => {
      const channel = createBroadcastChannelWrapper<MainBroadcastChannelEvents>(unversionedMainBroadcastChannelName);
      worker.channels.listenSlotsMovedElsewhere?.(channel, () => heard.set(worker, (heard.get(worker) ?? 0) + 1));
      return channel;
    });

    try {
      bobs.apiManager.logOut();
      await within(bobs.loggedOut);
      expect(await readSlot()).toEqual(slotAfter);
      await vi.waitFor(() => expect(heard.get(another), 'the other worker').toBe(1));
      await pause(50);
      expect(heard.get(bobs), 'the one that moved them').toBe(0);
    } finally {
      channels.forEach((channel) => channel.close());
    }
  });

  test('and not the workers of the other servers: those of the test servers keep slots of their own', async() => {
    const bobs = await startWorker(1, BOB);
    const carols = await startWorker(2, CAROL);
    expect(bobs.modes).not.toBe(carols.modes);
    bobs.modes.test = true;
    let heard = 0;
    const channel = createBroadcastChannelWrapper<MainBroadcastChannelEvents>(unversionedMainBroadcastChannelName);
    carols.channels.listenSlotsMovedElsewhere?.(channel, () => ++heard);

    try {
      bobs.apiManager.logOut();
      await within(bobs.loggedOut);
      await pause(50);
      expect(heard).toBe(0);
    } finally {
      channel.close();
    }
  });

  test('and not when they stay: the account was not in its slot any more', async() => {
    const bobs = await startWorker(1, BOB);
    const carols = await startWorker(2, CAROL);
    let heard = 0;
    const channel = createBroadcastChannelWrapper<MainBroadcastChannelEvents>(unversionedMainBroadcastChannelName);
    carols.channels.listenSlotsMovedElsewhere?.(channel, () => ++heard);

    try {
      device.values.account1 = ALICE_RECORD;
      bobs.apiManager.logOut();
      expect(await within(bobs.loggedOut)).toMatchObject({slotsStay: true});
      await pause(50);
      expect(heard).toBe(0);
    } finally {
      channel.close();
    }
  });

  test('only once a reader that was there before them is done', async() => {
    const bobs = await startWorker(1, BOB);
    const readRecord = deferredPromise<void>();
    const goOn = deferredPromise<void>();
    const seen = whileSlotsStay(async() => {
      const userId = +device.values.account1.userId;
      readRecord.resolve();
      await goOn;
      return [userId, ...await keptOf(1)];
    });

    await readRecord;
    bobs.apiManager.logOut();
    await pause(50);
    goOn.resolve();

    expect(await seen).toEqual([BOB, BOB, BOB]);
    await within(bobs.loggedOut);
    expect(device.values.account1).toMatchObject(CAROL_RECORD);
  });

  test('and a change of the passcode that reads them meanwhile never wait for each other', async() => {
    const bobs = await startWorker(1, BOB);
    const answer = server.signOutAnswered = deferredPromise<void>();
    bobs.apiManager.logOut();
    await vi.waitFor(() => expect(signOutsOver(BOB_KEY, BOB_KEY_ON_2)).toHaveLength(2));

    const over = deferredPromise<void>();
    const change = announcePasscodeChange({emit: noop} as any, async() => {
      bobs.storage.stalled = over;
      answer.resolve();
      await pause(50);
      await readSlot();
    });

    try {
      expect(await within(change.then(() => 'changed'))).toBe('changed');
    } finally {
      over.resolve();
      bobs.storage.stalled = undefined;
    }

    await within(bobs.loggedOut);
    expect(device.values.account1).toMatchObject(CAROL_RECORD);
  });

  test('and a change of the passcode elsewhere that holds the wallet\'s storage meanwhile never wait for each other, and the tabs learn where the accounts went', async() => {
    const bobs = await startWorker(1, BOB);

    let change: Promise<unknown> | undefined;
    device.afterRead = async(key) => {
      if(key !== 'account1' || !await isShiftingSlots()) return;
      device.afterRead = undefined;
      const walletHeld = deferredPromise<void>();
      const channel = {emit: (_: string, stage: 'changing' | 'changed') => bobs.hear(stage)};
      change = navigator.locks.request(WALLET_STORAGE_LOCK, async() => {
        walletHeld.resolve();
        await announcePasscodeChange(channel as any, async() => {});
      });
      await walletHeld;
    };

    bobs.apiManager.logOut();
    expect(await within(bobs.loggedOut)).toMatchObject({accountNumber: 1});
    expect(change).toBeDefined();
    expect(await within(change!.then(() => 'changed'))).toBe('changed');
    expect(device.values.account1).toMatchObject(CAROL_RECORD);
    expect(device.wiped).toEqual([BOB]);
  });

  test('and the tabs are handed the passcode\'s key as it is once a change of it in a tab of the worker went through', async() => {
    const bobs = await startWorker(1, BOB);
    const {AppStoragesManager} = await import('@appManagers/appStoragesManager');
    const shiftStorages = AppStoragesManager.shiftStorages.bind(AppStoragesManager);
    vi.spyOn(AppStoragesManager, 'shiftStorages').mockImplementation(async(upTo) => {
      await shiftStorages(upTo);
      bobs.storage.passcode = true;
    });
    const [before, after] = await Promise.all([passcodeKey(1), passcodeKey(2)]);
    bobs.EncryptionKeyStore.save(before);

    let change: Promise<unknown> | undefined;
    device.afterRead = async(key) => {
      if(key !== 'account1' || !await isShiftingSlots()) return;
      device.afterRead = undefined;
      const walletHeld = deferredPromise<void>();
      change = navigator.locks.request(WALLET_STORAGE_LOCK, async() => {
        walletHeld.resolve();
        await announcePasscodeChange({emit: noop} as any, async() => bobs.EncryptionKeyStore.save(after));
      });
      await walletHeld;
    };

    bobs.apiManager.logOut();
    expect(await within(bobs.loggedOut)).toMatchObject({accountNumber: 1});
    expect(change).toBeDefined();
    await change;
    expect(window.sessionStorage.getItem(HANDOFF)?.split(':').pop()).toBe(passcodeKeyBase64(2));
    window.sessionStorage.removeItem(HANDOFF);
  });

  test('and the tabs learn where the accounts went from a worker a change of the passcode elsewhere stops right after', async() => {
    const bobs = await startWorker(1, BOB);
    const {AppStoragesManager} = await import('@appManagers/appStoragesManager');
    const shiftStorages = AppStoragesManager.shiftStorages.bind(AppStoragesManager);
    vi.spyOn(AppStoragesManager, 'shiftStorages').mockImplementation(async(upTo) => {
      await shiftStorages(upTo);
      bobs.storage.passcode = true;
    });
    bobs.EncryptionKeyStore.save(await passcodeKey(1));

    let change: Promise<unknown> | undefined;
    device.afterRead = async(key) => {
      if(key !== 'account1' || !await isShiftingSlots()) return;
      device.afterRead = undefined;
      const channel = {emit: (_: string, stage: 'changing' | 'changed') => bobs.hear(stage)};
      change = announcePasscodeChange(channel as any, async() => {});
    };

    bobs.apiManager.logOut();
    expect(await within(bobs.loggedOut)).toMatchObject({accountNumber: 1});
    expect(change).toBeDefined();
    expect(await within(change!.then(() => 'changed'))).toBe('changed');
    expect(device.values.account1).toMatchObject(CAROL_RECORD);
  });

  test('even when the disk refuses a copy of what is kept of a slot that moves', async() => {
    const bobs = await startWorker(1, BOB);
    const {default: AppStorage} = await import('@lib/storage');
    vi.spyOn(AppStorage.prototype as any, 'write').mockRejectedValueOnce(new Error('QuotaExceededError'));

    bobs.apiManager.logOut();
    expect(await within(bobs.loggedOut)).toEqual({accountNumber: 1, userId: BOB, migrateTo: undefined, slotsStay: undefined});
    expect(device.values.account1).toMatchObject(CAROL_RECORD);
    expect(device.values.account2).toBeUndefined();
  });

  test('never by a worker another one\'s change of the passcode has stopped, nor held by it', async() => {
    const bobs = await startWorker(1, BOB);
    const answer = server.signOutAnswered = deferredPromise<void>();
    bobs.apiManager.logOut();
    await vi.waitFor(() => expect(signOutsOver(BOB_KEY, BOB_KEY_ON_2)).toHaveLength(2));

    const change = announcePasscodeChange({emit: noop} as any, async() => {
      answer.resolve();
      await vi.waitFor(async() => expect(await waitsForPasscode()).toBe(true));
      bobs.hear('changing');
      await pause(50);
    });
    expect(await within(change.then(() => 'changed'))).toBe('changed');

    expect(await within(announcePasscodeChange({emit: noop} as any, async() => {}).then(() => 'changed'))).toBe('changed');
    expect(await within(whileSlotsStay(async() => 'read'))).toBe('read');
    expect(device.values.account1).toMatchObject(BOB_RECORD);
  });
});
