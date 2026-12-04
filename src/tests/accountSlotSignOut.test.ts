/*
 * Web A signs accounts in and out of the same slots as this client, and a worker of this client may live on meanwhile -
 * one of another build, or of a tab without a SharedWorker. When the server ends the session such a worker served, it
 * signs out of the slot only while the slot still holds that session: what Web A has done to the slot since - signed
 * the account out, put another user there, signed the same one in anew - stays as it is, and so does every other slot,
 * what is kept of them on this device and their keys on the server.
 *
 * The slot is read as it is stored, not as the tab answering the worker keeps it from its own writes, and removed only
 * while it is still what was read; the sign-out's requests go with the keys of the record it read, whatever the slot
 * holds by the time they connect. A session another sign-out has moved into another slot is signed out of there.
 *
 * A sign-out moves the slots after its own down by one - the records, then the storages - as one step: whoever reads
 * which account a slot holds and what its storages keep (`whileSlotsStay`) sees them before it or after it. The slots'
 * lock is always taken inside the passcode's, so a change of the passcode and a sign-out never wait for each other, and a
 * worker another one's change of the passcode has stopped takes it no more.
 */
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
import type {ActiveAccountNumber} from '@lib/accounts/types';
import type {BroadcastEvents} from '@lib/rootScope';

const {WALLET_STORAGE_LOCK} = vi.hoisted(() => ({WALLET_STORAGE_LOCK: 'tweb-wallet-storage'}));

const device = vi.hoisted(() => ({
  // * localStorage: the slots' records, as Web A and this client keep them
  values: {} as Record<string, any>,
  // * whose wallet keys went; the wallets of all, the common state, the caches - what the last account takes with it
  wiped: [] as number[],
  wipedAll: 0,
  // * the wallets' storage has a key sealed under the passcode, as a change of the passcode leaves it
  walletSealed: false,
  commonCleared: 0,
  cachesDeleted: 0,
  // * what happens as a record goes, and right after one is read (before the reader has it)
  onDelete: undefined as (key: string) => void,
  afterRead: undefined as (key: string) => Promise<void>,
  // * the worker's tabs all compare and remove, and the first to answer is one that found it gone already
  anotherTabAnswersFirst: false,
  // * the server making a worker a key for a DC it has none for
  authorize: undefined as (dcId: number) => Promise<unknown>,
  // * what the workers tell their tabs of their sign-outs, in the order told
  told: [] as {accountNumber: number}[]
}));

// * with the passcode on, what is kept of a slot is encrypted as it moves
vi.mock('@lib/crypto/cryptoMessagePort', async() => (await import('@/tests/helpers/fakeLocalEncryption')).fakeCryptoMessagePort);
vi.mock('@lib/passcode/deferredIsUsingPasscode', () => ({
  default: {
    isUsingPasscode: async() => false,
    isUsingPasscodeUndeferred: () => false,
    resolveDeferred: () => {},
    resetDeferred: () => {}
  }
}));
// * the settings, as a tab starting reads them: none kept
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
// * under the wallet storage's own lock, as the vault wipes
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

const key = (byte: number) => byte.toString(16).padStart(2, '0').repeat(256);
const ALICE_KEY = key(0xa1);
const ALICE_KEY_ANEW = key(0xa2);
const BOB_KEY = key(0xb1);
const BOB_KEY_ON_2 = key(0xb2);
const CAROL_KEY = key(0xc1);

/** An account's record in its slot, as Web A writes it: its user, its DC, and its keys by DC */
function record(userId: number, dcId: number, keys: Record<number, string>) {
  const data: Record<string, any> = {userId: '' + userId, dcId};
  for(const dc in keys) {
    data[`dc${dc}_auth_key`] = keys[dc];
    data[`dc${dc}_server_salt`] = '00'.repeat(8);
  }

  return data;
}

const ALICE_RECORD = record(ALICE, 2, {2: ALICE_KEY});
const ALICE_ANEW_RECORD = record(ALICE, 2, {2: ALICE_KEY_ANEW});
const BOB_RECORD = record(BOB, 4, {4: BOB_KEY, 2: BOB_KEY_ON_2});
const CAROL_KEY_ON_4 = key(0xc2);
const CAROL_RECORD = record(CAROL, 2, {2: CAROL_KEY, 4: CAROL_KEY_ON_4});
const MADE_KEY = key(0xd1);
const DAN = 4000;
const DAN_RECORD = record(DAN, 2, {2: key(0xd3)});

/**
 * A worker's session storage (`@lib/sessionStorage`): localStorage, through the tab answering the worker, which keeps
 * what it wrote and answers with it unless asked past it (LocalStorage). A worker that heard another one change the
 * passcode reads and writes nothing till it starts again (`stalled`). With the passcode on (`encrypted`) the records are
 * the worker's encrypted store: a write is in its memory at once, and on the disk - where another worker reads - a
 * moment later (`whenSaved`)
 */
function makeSessionStorage() {
  const worker = {stalled: undefined as Promise<unknown>, passcode: false, encrypted: false};
  const cache: Record<string, any> = {};
  const clone = (value: any) => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
  const remove = (key: string) => {
    delete device.values[key];
    delete cache[key];
    device.onDelete?.(key);
  };

  const GONE = Symbol('gone');
  // * with the passcode on, the slots' records are the worker's copy of the encrypted store: read from the disk once,
  // * and written back whole, a moment after it is changed
  let copy: Record<string, any>;
  const encryptedCopy = () => copy ??= clone(device.values);
  let landing: Promise<void>;
  const write = (key: string, value: any) => {
    if(!worker.encrypted) {
      value === GONE ? remove(key) : device.values[key] = value;
      return;
    }

    value === GONE ? delete encryptedCopy()[key] : encryptedCopy()[key] = value;
    landing ??= pause(50).then(() => {
      landing = undefined;
      for(const key in device.values) if(!(key in copy)) remove(key);
      Object.assign(device.values, clone(copy));
    });
  };

  const storage = {
    get: async(key: string, useCache?: boolean) => {
      await worker.stalled;
      const value = clone(worker.encrypted ?
        encryptedCopy()[key] :
        useCache !== false && key in cache ? cache[key] : device.values[key]);
      await device.afterRead?.(key);
      return value;
    },
    set: async(obj: Record<string, any>) => {
      await worker.stalled;
      for(const key in obj) write(key, cache[key] = clone(obj[key]));
    },
    delete: async(key: string) => {
      await worker.stalled;
      delete cache[key];
      write(key, GONE);
    },
    whenSaved: async() => {
      while(landing) await landing;
    },
    isEncryptedAsStored: async(keys: string[]) => {
      await worker.stalled;
      while(landing) await landing;
      return !worker.encrypted || keys.every((key) => JSON.stringify(encryptedCopy()[key]) === JSON.stringify(device.values[key]));
    },
    deleteIfEqual: async(key: string, value: any) => {
      await worker.stalled;
      if(JSON.stringify(device.values[key]) !== JSON.stringify(value)) return false;
      remove(key);
      return !device.anotherTabAnswersFirst;
    }
  };

  return {worker, storage};
}

/** What is kept of a slot's account on this device: its state, and what its Mini Apps keep */
const KEPT_STORES = ['session', 'webapp'] as const;
const store = (accountNumber: ActiveAccountNumber, name: typeof KEPT_STORES[number]) => {
  return new IDBStorage(getDatabaseState(accountNumber), name);
};

async function keep(accountNumber: ActiveAccountNumber, userId: number) {
  await Promise.all([
    ...KEPT_STORES.map((name) => store(accountNumber, name).save('kept', {userId})),
    // * whose state it is, as a start reads it
    store(accountNumber, 'session').save('userId', userId)
  ]);
}

/** Whose what is kept in the slot is, by store (undefined: nothing) */
async function keptOf(accountNumber: ActiveAccountNumber) {
  return Promise.all(KEPT_STORES.map(async(name) => (await store(accountNumber, name).get('kept') as {userId: number})?.userId));
}

/** The server: the sessions it has ended, and every request, with the key it came over */
function makeServer() {
  const server = {
    ended: new Set<string>(),
    requests: [] as {method: string, dcId: number, key: string}[],
    // * the answer to a sign-out waits for it
    signOutAnswered: undefined as Promise<unknown>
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

/** A worker's own modules, as it imports them from here on: its session storage, and whether the passcode is on */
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
  // * whether the passcode is on, which a worker stopped by another one's change of it waits to learn as it restarts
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

/**
 * A worker of its own - another build's, or a tab's without a SharedWorker - serving the account in the slot `userId`
 * is signed in to there: its first request goes to the account's DC over the key the slot has. `alongside`: the worker
 * serves it beside that one's account
 */
async function startWorker(
  accountNumber: ActiveAccountNumber,
  userId: number,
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
  // * this worker's own, as it imports them
  const [{default: AccountController}, channels, {default: EncryptionKeyStore}, {default: modes}] = await Promise.all([
    import('@lib/accounts/accountController'),
    import('@config/broadcastChannel') as Promise<Partial<typeof import('@config/broadcastChannel')>>,
    import('@lib/passcode/keyStore'),
    import('@config/modes')
  ]);
  const {listenPasscodeChangesElsewhere} = channels;

  // * what this worker hears of another one changing the passcode: it reads and writes nothing more, till its tabs
  // * start it again
  const hearing: ((stage: 'changing' | 'changed') => void)[] = [];
  listenPasscodeChangesElsewhere({on: (_: string, callback: typeof hearing[0]) => hearing.push(callback)} as any, {
    onChanging: () => {
      storage.stalled = new Promise(noop);
      EncryptionKeyStore.resetDeferred();
    },
    onChanged: noop
  });
  const hear = (stage: 'changing' | 'changed') => hearing.forEach((callback) => callback(stage));

  // * the first request, which a worker of a sign-in still under way may send before it has its key
  const first = apiManager.invokeApi('help.getConfig');
  if(waitFirst) await first;
  return {apiManager, loggedOut, storage, AccountController, EncryptionKeyStore, hear, first, channels, modes};
}

/** Alice in the first slot and Carol in the second, with what is kept of them, and a worker serving Alice */
async function aliceAndCarol() {
  device.values.account1 = ALICE_RECORD;
  device.values.account2 = CAROL_RECORD;
  await keep(1, ALICE);
  await keep(2, CAROL);
  return startWorker(1, ALICE);
}

/** The server ends the session the worker served (it was signed out of in Web A): the worker's next request is refused */
async function refuse(worker: Worker) {
  await worker.apiManager.invokeApi('help.getConfig').catch(noop);
  return within(worker.loggedOut);
}

// * a passcode's key, of bytes `byte`, as the tabs are handed it on a sign-out
const HANDOFF = 'encryption_key_handoff';
const passcodeKey = (byte: number) => {
  return crypto.subtle.importKey('raw', new Uint8Array(32).fill(byte), 'AES-GCM', true, ['encrypt', 'decrypt']);
};
const passcodeKeyBase64 = (byte: number) => btoa(String.fromCharCode(...new Uint8Array(32).fill(byte)));

const STUCK = 'stuck';
const within = <T>(promise: Promise<T>) => withTimeout(promise, 2000, STUCK);

const sentOver = (...keys: string[]) => server.requests.filter((request) => keys.includes(request.key));
const signOutsOver = (...keys: string[]) => sentOver(...keys).filter(({method}) => method === 'auth.logOut');

// * a sign-out is moving the slots: it holds their lock alone
const isShiftingSlots = async() => (await navigator.locks.query()).held.some(({name, mode}) => {
  return name === SLOTS_SHIFT_LOCK && mode === 'exclusive';
});
const waitsToShiftSlots = async() => (await navigator.locks.query()).pending.some(({name, mode}) => {
  return name === SLOTS_SHIFT_LOCK && mode === 'exclusive';
});
// * something waits for a change of the passcode to be over: a sign-out on its way to the slots, among others
const waitsForPasscode = async() => (await navigator.locks.query()).pending.some(({name, mode}) => {
  return name === PASSCODE_CHANGE_LOCK && mode === 'shared';
});
// * a reader of the slots waits for a sign-out to have moved them
const waitsToReadSlots = async() => (await navigator.locks.query()).pending.some(({name, mode}) => {
  return name === SLOTS_SHIFT_LOCK && mode === 'shared';
});

/**
 * A tab of another worker starts - another build's, or one without a SharedWorker: it loads the accounts, reading their
 * slots and what is kept of them itself. Settles once it has loaded them, or waits for its turn to
 */
async function startTab() {
  vi.resetModules();
  const {storage: sessionStorage} = makeSessionStorage();
  vi.doMock('@lib/sessionStorage', () => ({default: sessionStorage}));
  const {default: loadStateForAllAccountsOnce} = await import('@appManagers/utils/state/loadState');
  let loaded = false;
  const loading = loadStateForAllAccountsOnce().finally(() => loaded = true);
  await vi.waitFor(async() => expect(loaded || await waitsToReadSlots()).toBe(true));
  // * what it has loaded, once it has: it gets stuck no longer than a sign-out does
  return {
    loaded: async() => {
      const states = await within(loading);
      expect(states, 'the tab has loaded the accounts').not.toBe(STUCK);
      return states as Awaited<typeof loading>;
    }
  };
}

// * one device for the file: this file's own connections to its databases stay open from one test to the next
beforeAll(() => {
  setUpFakeIndexedDB();
  (globalThis as any).indexedDB = new IDBFactory();
});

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

      // * Web A signs Alice out - her session ends - and signs an account in to the first free slot, hers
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
      // * its tabs start again where they are: no slot has moved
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
    // * the worker writes its slot: the tab answering it keeps what it wrote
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
    // * the server ends Alice's session, and Web A signs her out and Bob in to her slot - just as her worker reads it
    // * to sign out of it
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
    // * hers only: she is signed out of the device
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

    // * Bob signs out in his own: his slot goes, Carol's moves into it with what is kept of her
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
    // * with what this client adds to the record of its own: nothing is written to it as the worker starts, and the
    // * tab answering the worker keeps none of it
    device.values.account1 = {...BOB_RECORD, push_key: '00', auth_key_fingerprint: '00000000'};
    const bobs = await startWorker(1, BOB);

    // * Bob signs out, and the slot is Carol's the moment after his worker has read it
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

    // * Alice signs out, and Bob's slot moves into hers; then Bob signs out from a tab of his worker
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
    // * Bob signs in to the second slot: his keys are there, his user is being written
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
    // * ... and is dropped as he is announced: his account is in another slot already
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

    // * Bob's worker asks for a key of a DC it has none of, and the server answers as his slot is let go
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
    // * the second slot: a sign-in on DC 4, which has no key yet, nor a user
    device.values.account2 = {sign_in_dc_id: 4};
    const made = deferredPromise<unknown>();
    let asked = false;
    device.authorize = () => (asked = true, made);
    const signingIn = await startWorker(2, undefined, {waitFirst: false});
    await vi.waitFor(() => expect(asked).toBe(true));

    // * it is given up, and the key comes as it is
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
    let wipedAllAsSlotWent: number;
    device.onDelete = (key) => {
      if(key === 'account1') wipedAllAsSlotWent ??= device.wipedAll;
    };

    alices.apiManager.logOut();
    expect(await within(alices.loggedOut)).toEqual({accountNumber: 1, userId: ALICE, migrateTo: undefined, slotsStay: undefined});
    expect(wipedAllAsSlotWent).toBe(1);
    // * and once more after: a change of the passcode may seal them anew meanwhile
    expect([device.wipedAll, device.commonCleared]).toEqual([2, 1]);
    expect(device.values.account1).toBeUndefined();
  });

  test('as the last account of the device, with nothing of it brought back by a tab that starts as its slot goes', async() => {
    device.values.account1 = ALICE_RECORD;
    await keep(1, ALICE);
    const alices = await startWorker(1, ALICE);
    // * the first account's keys the old way too, as the client keeps them beside its slot for Web A
    await alices.AccountController.update(1, {});
    expect(device.values.user_auth).toMatchObject({id: ALICE});

    // * her slot has gone, the rest of what is kept of her not yet: a tab of another worker starts
    let tab: Awaited<ReturnType<typeof startTab>>;
    device.afterRead = async(key) => {
      if(key !== 'account1' || device.values.account1 || !await isShiftingSlots()) return;
      device.afterRead = undefined;
      tab = await startTab();
    };

    alices.apiManager.logOut();
    expect(await within(alices.loggedOut)).toEqual({accountNumber: 1, userId: ALICE, migrateTo: undefined, slotsStay: undefined});
    const loaded = await tab.loaded();
    expect(device.values.account1?.userId).toBeUndefined();
    expect([device.values.user_auth, device.values.dc2_auth_key]).toEqual([undefined, undefined]);
    expect(loaded[1].userId).toBeUndefined();
  });

  test('as the last account of the device, with nothing left of the wallets a change of the passcode elsewhere seals anew meanwhile', async() => {
    device.values.account1 = ALICE_RECORD;
    await keep(1, ALICE);
    const alices = await startWorker(1, ALICE);
    // * as the slot goes, another worker changes the passcode: it seals the wallets' storage under it, and waits for the
    // * passcode's lock
    let change: Promise<unknown>;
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
    await change;
    expect(device.walletSealed).toBe(false);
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

    // * as her sign-out finds her session, another worker of hers signs her out first, and Bob moves into her slot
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

    // * the key comes just as the sign-out reads the slot to remove it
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

    // * it is given up as its key comes; another tab signs in to the slot meanwhile, with a key of its own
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
    // * Web A goes on with Alice: her salt, written anew right after the sign-out reads her record, twice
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

    // * Alice signs out, and Bob's slot moves into hers; Bob's worker, which knows nothing of it, connects to another
    // * DC over the key its slot has there by then - Carol's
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

    // * a reader of the slots holds Bob's sign-out back
    const read = deferredPromise<void>();
    whileSlotsStay(() => read);
    bobs.apiManager.logOut();
    await vi.waitFor(async() => expect(await waitsToShiftSlots()).toBe(true));

    // * meanwhile his worker learns a new server salt and writes it to his slot: it reads the record, and the reader
    // * lets the sign-out go before the write lands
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

    // * its tabs end the worker as soon as they are told of a sign-out, the moment the second one has moved the
    // * slots' records: it reads and writes nothing more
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
    // * whoever's record a slot holds, what is kept in it is theirs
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

    // * the passcode is on as Alice's sign-out moves the slots, and off as Dan's does: the first hands its key to the
    // * tabs, which it has once one is entered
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
    // * Dan's slot - the third, by then - goes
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

    // * Bob signs out: the server is slow to answer
    const answer = server.signOutAnswered = deferredPromise<void>();
    bobs.apiManager.logOut();
    await vi.waitFor(() => expect(signOutsOver(BOB_KEY, BOB_KEY_ON_2)).toHaveLength(2));
    server.signOutAnswered = undefined;

    // * meanwhile Alice signs out, and Bob's slot moves into hers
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

  /** Whose the first slot is, by its record and by what is kept of it, as a reader of the slots sees it */
  const readSlot = () => whileSlotsStay(async() => [device.values.account1?.userId, ...await keptOf(1)].map(Number));

  test('once the wallet\'s keys of the account are gone: its worker may be let go of as soon as its slot goes', async() => {
    const bobs = await startWorker(1, BOB);
    let wipedAsSlotWent: number[];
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
    let seen: Promise<number[]>;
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

    // * a tab of another worker starts as they move: its worker reads the disk
    let seen: Promise<number[]>;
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
    // * the worker begins to close: settles once what it waits for is done - nothing, on a build that waits for none of it
    const beginToClose = async() => {
      const apiManagerModule = await import('@appManagers/apiManager');
      await (apiManagerModule as Partial<typeof apiManagerModule>).closeSignOuts?.();
    };
    // * and is gone: it reads and writes nothing more, and holds nothing - the first slot as it is left then
    const slotLeft = async() => [device.values.account1?.userId, ...await keptOf(1)].map(Number);
    const end = async(worker: Worker) => {
      const {IDB} = await import('@lib/files/idb');
      worker.storage.stalled = new Promise(noop);
      IDB.closeDatabases();
    };

    test('as it moves them', async() => {
      const bobs = await startWorker(1, BOB);
      let closed: Promise<void>;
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
      let ended: Promise<void>;
      device.onDelete = (key) => {
        if(key === 'account1') ended ??= end(bobs);
      };
      answer.resolve();
      await Promise.race([bobs.loggedOut, pause(200)]);
      await ended;
      expect(await slotLeft()).toEqual([BOB, BOB, BOB]);
      expect(device.values.account2).toMatchObject(CAROL_RECORD);
    });

    test('but retiring as another worker has moved them, lets its own sign-out under way get to them: the server may not have it signed out', async() => {
      const bobs = await startWorker(1, BOB);
      const carols = await startWorker(2, CAROL);
      // * this worker's, the one started last
      const apiManagerModule: Partial<typeof import('@appManagers/apiManager')> = await import('@appManagers/apiManager');

      // * Carol signs out: the server is slow to answer, and her sign-out waits for it
      const answer = server.signOutAnswered = deferredPromise<void>();
      carols.apiManager.logOut();
      await vi.waitFor(() => expect(signOutsOver(CAROL_KEY, CAROL_KEY_ON_4)).toHaveLength(2));
      server.signOutAnswered = undefined;

      // * Bob signs out meanwhile, and his worker moves the slots: Carol's hears it and retires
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

    test('but not with the passcode on: it would write them back as its worker read them before they moved', async() => {
      const bobs = await startWorker(1, BOB);
      const carols = await startWorker(2, CAROL);
      const apiManagerModule: Partial<typeof import('@appManagers/apiManager')> = await import('@appManagers/apiManager');
      for(const {storage, EncryptionKeyStore} of [bobs, carols]) {
        storage.passcode = storage.encrypted = true;
        EncryptionKeyStore.save(await passcodeKey(1));
      }

      // * Carol signs out, and her worker reads the slots as they are: the server is slow to answer
      const answer = server.signOutAnswered = deferredPromise<void>();
      carols.apiManager.logOut();
      await vi.waitFor(() => expect(signOutsOver(CAROL_KEY, CAROL_KEY_ON_4)).toHaveLength(2));
      server.signOutAnswered = undefined;

      // * Bob signs out meanwhile, and his worker moves the slots: Carol's hears it and retires
      bobs.apiManager.logOut();
      await within(bobs.loggedOut);
      const retired = (async() => {
        await apiManagerModule.whenSignOutsLetGo?.();
        await apiManagerModule.closeSignOuts?.();
      })();
      answer.resolve();

      await retired;
      await Promise.race([carols.loggedOut, pause(1500)]);
      // * as Bob's sign-out left them: Carol's goes at the next start, the server refusing her session
      expect(device.values.account1).toMatchObject(CAROL_RECORD);
      expect(device.values.account2).toBeUndefined();
    });

    test('nor, with the passcode on, as its worker has not heard yet that another one moved them', async() => {
      const bobs = await startWorker(1, BOB);
      const carols = await startWorker(2, CAROL);
      for(const {storage, EncryptionKeyStore} of [bobs, carols]) {
        storage.passcode = storage.encrypted = true;
        EncryptionKeyStore.save(await passcodeKey(1));
      }

      // * Carol signs out, and her worker reads the slots as they are: the server is slow to answer
      const answer = server.signOutAnswered = deferredPromise<void>();
      carols.apiManager.logOut();
      await vi.waitFor(() => expect(signOutsOver(CAROL_KEY, CAROL_KEY_ON_4)).toHaveLength(2));
      server.signOutAnswered = undefined;

      // * Bob signs out meanwhile, and his worker moves the slots: Carol's has not heard it as her sign-out goes on
      bobs.apiManager.logOut();
      await within(bobs.loggedOut);
      answer.resolve();

      await Promise.race([carols.loggedOut, pause(1500)]);
      // * as Bob's sign-out left them: Carol's goes at the next start, the server refusing her session
      expect(device.values.account1).toMatchObject(CAROL_RECORD);
      expect(device.values.account2).toBeUndefined();
    });

    test('nor for one still on its way to them: it may never get there', async() => {
      const bobs = await startWorker(1, BOB);
      // * a tab of another worker reads the slots as it starts: Bob's sign-out waits to move them
      const read = deferredPromise<void>();
      const reading = whileSlotsStay(() => read);
      const waitsForSlots = async() => (await navigator.locks.query()).pending.some(({name}) => name === SLOTS_SHIFT_LOCK);
      bobs.apiManager.logOut();
      await vi.waitFor(async() => expect(await waitsForSlots()).toBe(true), {timeout: 2000});

      expect(await within(beginToClose())).not.toBe(STUCK);
      read.resolve();
      await reading;
      // * whatever the sign-out does once the slots are let go
      await vi.waitFor(async() => expect((await navigator.locks.query()).held).toEqual([]));
      await pause(100);
      expect(await slotLeft()).toEqual([BOB, BOB, BOB]);
      expect(device.values.account2).toMatchObject(CAROL_RECORD);
    });
  });

  test('to a tab that starts while they move, each slot with what is kept of its own account', async() => {
    const bobs = await startWorker(1, BOB);
    // * the records have moved, what is kept of them is about to: a tab of another worker starts
    const {AppStoragesManager} = await import('@appManagers/appStoragesManager');
    const shiftStorages = AppStoragesManager.shiftStorages.bind(AppStoragesManager);
    let tab: Awaited<ReturnType<typeof startTab>>;
    vi.spyOn(AppStoragesManager, 'shiftStorages').mockImplementation(async(upTo) => {
      tab = await startTab();
      await shiftStorages(upTo);
    });

    bobs.apiManager.logOut();
    await within(bobs.loggedOut);
    const loaded = await tab.loaded();
    expect([loaded[1].userId, loaded[1].state.userId]).toEqual([CAROL, CAROL]);
    expect([...loaded[1].resetStorages.keys()], 'nothing kept of her is reset').toEqual([]);
    expect(await keptOf(1)).toEqual([CAROL, CAROL]);
  });

  test.each([
    ['moved down', false, [CAROL, CAROL, CAROL]],
    // * Carol has signed out before, elsewhere: Bob's is the last account, and another worker still holds him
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
      worker.channels.listenSlotsMovedElsewhere?.(channel, () => heard.set(worker, heard.get(worker) + 1));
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
    // * Bob's worker is of the test servers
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
      // * Web A has put Alice in Bob's slot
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
    // * the reader reads the slot's record, and then, holding the slots still, what is kept of it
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
    // * Bob signs out: the server is slow to answer
    const answer = server.signOutAnswered = deferredPromise<void>();
    bobs.apiManager.logOut();
    await vi.waitFor(() => expect(signOutsOver(BOB_KEY, BOB_KEY_ON_2)).toHaveLength(2));

    // * another worker changes the passcode, and looks at the slots in it, as it marks their storages: Bob's worker,
    // * stopped by it, reads nothing till it is over - as the answer comes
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

    // * as Bob's sign-out moves the slots, a tab of another worker changes the passcode: it holds the wallet's storage,
    // * which the change re-seals, and waits for the passcode's lock. Bob's worker hears of it once it begins
    let change: Promise<unknown>;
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
    expect(await within(change.then(() => 'changed'))).toBe('changed');
    expect(device.values.account1).toMatchObject(CAROL_RECORD);
    expect(device.wiped).toEqual([BOB]);
  });

  test('and the tabs are handed the passcode\'s key as it is once a change of it in a tab of the worker went through', async() => {
    const bobs = await startWorker(1, BOB);
    // * the passcode is on - from the end of the move of what is kept of the slots: the stores under it are not here
    const {AppStoragesManager} = await import('@appManagers/appStoragesManager');
    const shiftStorages = AppStoragesManager.shiftStorages.bind(AppStoragesManager);
    vi.spyOn(AppStoragesManager, 'shiftStorages').mockImplementation(async(upTo) => {
      await shiftStorages(upTo);
      bobs.storage.passcode = true;
    });
    const [before, after] = await Promise.all([passcodeKey(1), passcodeKey(2)]);
    bobs.EncryptionKeyStore.save(before);

    // * as Bob's sign-out moves the slots, a tab of his worker changes the passcode: it holds the wallet's storage and
    // * waits for the passcode's lock, then goes through before the wallet's keys are wiped
    let change: Promise<unknown>;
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
    await change;
    expect(window.sessionStorage.getItem(HANDOFF)?.split(':').pop()).toBe(passcodeKeyBase64(2));
    window.sessionStorage.removeItem(HANDOFF);
  });

  test('and the tabs learn where the accounts went from a worker a change of the passcode elsewhere stops right after', async() => {
    const bobs = await startWorker(1, BOB);
    // * the passcode is on - from the end of the move of what is kept of the slots: the stores under it are not here
    const {AppStoragesManager} = await import('@appManagers/appStoragesManager');
    const shiftStorages = AppStoragesManager.shiftStorages.bind(AppStoragesManager);
    vi.spyOn(AppStoragesManager, 'shiftStorages').mockImplementation(async(upTo) => {
      await shiftStorages(upTo);
      bobs.storage.passcode = true;
    });
    bobs.EncryptionKeyStore.save(await passcodeKey(1));

    // * as Bob's sign-out moves the slots, another worker asks to change the passcode: it goes once they are let go,
    // * and Bob's worker hears of it - its key is forgotten till its tabs start it again
    let change: Promise<unknown>;
    device.afterRead = async(key) => {
      if(key !== 'account1' || !await isShiftingSlots()) return;
      device.afterRead = undefined;
      const channel = {emit: (_: string, stage: 'changing' | 'changed') => bobs.hear(stage)};
      change = announcePasscodeChange(channel as any, async() => {});
    };

    bobs.apiManager.logOut();
    expect(await within(bobs.loggedOut)).toMatchObject({accountNumber: 1});
    expect(await within(change.then(() => 'changed'))).toBe('changed');
    expect(device.values.account1).toMatchObject(CAROL_RECORD);
  });

  test('even when the disk refuses a copy of what is kept of a slot that moves', async() => {
    const bobs = await startWorker(1, BOB);
    // * the worker's own storage: full as Carol's state moves into the first slot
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

    // * another worker changes the passcode: Bob's sign-out asks for the slots meanwhile, and his worker hears of it
    const change = announcePasscodeChange({emit: noop} as any, async() => {
      answer.resolve();
      await vi.waitFor(async() => expect(await waitsForPasscode()).toBe(true));
      bobs.hear('changing');
      await pause(50);
    });
    expect(await within(change.then(() => 'changed'))).toBe('changed');

    // * the next change goes on: nothing of the site waits for the stopped worker
    expect(await within(announcePasscodeChange({emit: noop} as any, async() => {}).then(() => 'changed'))).toBe('changed');
    expect(await within(whileSlotsStay(async() => 'read'))).toBe('read');
    // * its tabs start it again, and the server's refusal signs Bob out then
    expect(device.values.account1).toMatchObject(BOB_RECORD);
  });
});
