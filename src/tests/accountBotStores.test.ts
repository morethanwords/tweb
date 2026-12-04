// * Web A signs accounts in and out of the same slots and knows nothing of what is kept of them here: what the bots of
// * a slot kept on this device - its Mini Apps' storage and its widgets' - is the user's it was kept for, and the next
// * user of the slot starts without it. Nothing else of the slot goes, nothing of another slot, nothing kept for a user
// * signed in to a slot of the site still, and nothing while the slots cannot be read as the next user's. With the
// * passcode on Web A sees none of the slots: they are settled as it goes on, and only checked while it is on
import {storage, clearStorage} from '@/tests/helpers/sessionStorageFake';
import '@helpers/peerIdPolyfill';

import {IDBDatabase, IDBObjectStore} from 'fake-indexeddb';
import {BOT_STORE_NAMES, BotStoreName, getDatabaseState, STORE_OWNER_KEY} from '@config/databases/state';
import {announcePasscodeChange, holdWebLock, SLOTS_SHIFT_LOCK, whileShiftingSlots} from '@config/broadcastChannel';
import {ACCOUNT_NUMBERS} from '@lib/accounts/constants';
import {AppStoragesManager} from '@appManagers/appStoragesManager';
import AccountController from '@lib/accounts/accountController';
import AppBotsManager from '@appManagers/appBotsManager';
import AppWidgetsManager from '@appManagers/appWidgetsManager';
import {makeFullMid} from '@appManagers/utils/messages/fullMid';
import IDBStorage from '@lib/files/idb';
import DeferredIsUsingPasscode from '@lib/passcode/deferredIsUsingPasscode';
import EncryptionKeyStore from '@lib/passcode/keyStore';
import AppStorage from '@lib/storage';
import EncryptedStorageLayer from '@lib/encryptedStorageLayer';
import deferredPromise from '@helpers/cancellablePromise';
import pause from '@helpers/schedulers/pause';
import withTimeout from '@helpers/schedulers/withTimeout';
import {installWebLocks, removeWebLocks} from '@/tests/helpers/webLocks';
import {SiteBroadcastChannel} from '@/tests/helpers/siteBroadcastChannel';
import {changePasscodeKey, decryptForTest, encryptForTest, fakeEncryptionKey, setUpFakeIndexedDB} from '@/tests/helpers/fakeLocalEncryption';
import {AUTH_KEY} from '@/tests/fixtures/authKey';
import type {ActiveAccountNumber} from '@lib/accounts/types';

vi.mock('@lib/crypto/cryptoMessagePort', async() => (await import('@/tests/helpers/fakeLocalEncryption')).fakeCryptoMessagePort);
// * whether the passcode is on, as stored (the setting the worker changing it writes)
const stored = vi.hoisted(() => ({isUsingPasscode: false as boolean | undefined}));
vi.mock('@lib/commonStateStorage', () => ({default: {}, readIsUsingPasscode: async() => stored.isUsingPasscode}));

const ALICE = 1000;
const BOB = 2000;
const CAROL = 3000;
const DAN = 4000;

const BOT_ID = 777 as BotId;
const PEER_ID = 100 as PeerId;
const MID = 7;
const WIDGET_KEY = makeFullMid(PEER_ID, MID);

type Kept = Record<string, any>;
// * the bots' stores of a slot, and some of the rest of it
const SLOT_STORES = [...BOT_STORE_NAMES, 'session', 'users'] as const;
type Slot = Record<typeof SLOT_STORES[number], Kept>;

/**
 * A slot as `userId` left it: what their bots kept, as the managers keep it (appBotsManager, appWidgetsManager), marked as
 * theirs (`owner`), or not (null) when kept by a version before; and the rest of it, their state and their peers
 */
function slotOf(userId: number, owner: number | null = userId): Slot {
  const mark = owner === null ? {} : {[STORE_OWNER_KEY]: owner};
  return {
    webapp: {[`${BOT_ID}:device:token`]: `token-of-${userId}`, [`${BOT_ID}:internal:locationPermission`]: 'true', ...mark},
    widgets: {[WIDGET_KEY]: {values: {visitor: `${userId}`}}, heights: [[WIDGET_KEY, 120, '904_16']], ...mark},
    session: {userId, drafts: {[PEER_ID]: 'hello'}},
    users: {[userId]: {_: 'user', id: userId}}
  };
}

/** The slot `userId` left, with nothing of what their bots kept: its stores are `owner`'s */
function emptiedOf(userId: number, owner: number): Slot {
  return {...slotOf(userId), webapp: {[STORE_OWNER_KEY]: owner}, widgets: {[STORE_OWNER_KEY]: owner}};
}

const store = (accountNumber: ActiveAccountNumber, name: string) => new IDBStorage(getDatabaseState(accountNumber), name as any);

async function write(accountNumber: ActiveAccountNumber, stores: Partial<Slot>) {
  for(const name in stores) {
    const kept = stores[name as keyof Slot];
    const keys = Object.keys(kept);
    await store(accountNumber, name).save(keys, keys.map((key) => kept[key]));
  }
}

async function read(accountNumber: ActiveAccountNumber): Promise<Slot> {
  const stores = await Promise.all(SLOT_STORES.map((name) => store(accountNumber, name).getAllEntries()));
  return Object.fromEntries(SLOT_STORES.map((name, i) => [name, Object.fromEntries(stores[i] as [string, any][])])) as Slot;
}

/** The slot's record as Web A writes it */
const account = (userId?: number, extra: Kept = {}) => ({dcId: 2, dc2_auth_key: AUTH_KEY, ...(userId ? {userId: '' + userId} : {}), ...extra});

/**
 * With the passcode on, the bots' stores of the fourth slot kept encrypted as `kept` - nothing of them in the clear - for
 * `test` to run with: they go after it, as the passcode does
 */
async function withPasscode(kept: Pick<Slot, BotStoreName>, test: () => Promise<void>) {
  turnPasscodeOn();
  const stores = BOT_STORE_NAMES.map((storeName) => new AppStorage(getDatabaseState(4), storeName));
  try {
    await Promise.all(BOT_STORE_NAMES.map((storeName, i) => stores[i].set(kept[storeName])));
    expect(await read(4)).toEqual({webapp: {}, widgets: {}, session: {}, users: {}});
    await test();
  } finally {
    await Promise.all(stores.map((stored) => stored.clear()));
    EncryptionKeyStore.save(undefined);
  }
}

/** Bob signed in to the fourth slot with the passcode on (withPasscode), with what his bots keep there (`bobs`) */
function withBobsPasscode(test: (bobs: Slot) => Promise<void>) {
  const bobs = slotOf(BOB);
  return withPasscode({webapp: bobs.webapp, widgets: bobs.widgets}, async() => {
    storage.values.account4 = account(BOB);
    await test(bobs);
  });
}

/** What the bots' stores of the fourth slot keep, encrypted, as another worker reads them */
async function readEncrypted() {
  return Promise.all(BOT_STORE_NAMES.map(async(storeName) => {
    return Object.fromEntries(await new AppStorage(getDatabaseState(4), storeName).getAllEntries());
  }));
}

// * the one entry an encrypted store keeps everything under, encrypted whole (EncryptedStorageLayer)
const ENCRYPTED_ENTRY: string = (EncryptedStorageLayer as any).STORAGE_KEY;

/** What the slot's store `storeName` keeps encrypted on the disk, read with `key`: as a worker that starts finds it */
async function encryptedOnDisk(accountNumber: ActiveAccountNumber, storeName: BotStoreName, key = PASSCODE_KEY) {
  return decryptForTest(await store(accountNumber, `${storeName}__encrypted`).get(ENCRYPTED_ENTRY) as Uint8Array, key);
}

const PASSCODE_KEY = fakeEncryptionKey(0x2b);
const ANOTHER_PASSCODE_KEY = fakeEncryptionKey(0x5d);

/** The passcode as the worker that turned it on knows it, entered */
function turnPasscodeOn() {
  DeferredIsUsingPasscode.resolveDeferred(stored.isUsingPasscode = true);
  EncryptionKeyStore.save(PASSCODE_KEY);
}

/** Whether both bots' stores of the slot are the user's, for the managers to read and write (settleBotStore) */
async function settle(storages: AppStoragesManager) {
  const settled = await Promise.all(BOT_STORE_NAMES.map((storeName) => storages.settleBotStore(storeName)));
  return settled.every(Boolean);
}

/** The slots' records read as `answer` gives them while `test` runs, out of what is stored (`get`) or not */
async function whileSlotsRead(answer: (key: string, useCache: boolean | undefined, get: (key: string) => Promise<unknown>) => Promise<unknown>, test: () => Promise<void>) {
  const get = storage.get.getMockImplementation();
  storage.get.mockImplementation((key: string, useCache?: boolean) => key.startsWith('account') ? answer(key, useCache, get) : get(key));
  try {
    await test();
  } finally {
    storage.get.mockImplementation(get);
  }
}

/** The slots cannot be read while `test` runs */
function whileSlotsUnreadable(test: () => Promise<void>) {
  return whileSlotsRead(() => Promise.reject(new Error('STORAGE_OFFLINE')), test);
}

/** The first read of the store `storeName` by `method` fails, as IndexedDB's can. Whether it did */
function failFirstRead(method: 'get' | 'getAllEntries', storeName: string) {
  const read = IDBStorage.prototype[method] as (...args: unknown[]) => Promise<unknown>;
  let failed = false;
  vi.spyOn(IDBStorage.prototype, method).mockImplementation(function(this: IDBStorage<any>, ...args: unknown[]) {
    if(!failed && (this as any).storeName === storeName) {
      failed = true;
      return Promise.reject(new Error('the store cannot be read'));
    }

    return read.apply(this, args);
  } as any);
  return () => failed;
}

/**
 * `task`, and what it opened of the slots goes after it, as with a worker that ends: AppStorage's registry, which a change
 * of the passcode goes through, and the encrypted layers it read
 */
async function forgettingWhatOpens(task: () => Promise<void>) {
  const registry: AppStorage<any, any>[] = (AppStorage as any).STORAGES;
  const layers: Map<string, EncryptedStorageLayer<any>> = (EncryptedStorageLayer as any).instances;
  const opened = new Set(registry);
  const layersOpened = new Set(layers.keys());
  try {
    await task();
  } finally {
    registry.splice(0, registry.length, ...registry.filter((storage) => opened.has(storage)));
    [...layers.keys()].forEach((key) => layersOpened.has(key) || layers.delete(key));
  }
}

/**
 * `task`, the part of a sign-out that moves the slots or wipes them, as ApiManager.logOut runs it. The worker it runs in
 * ends with it (forgettingWhatOpens)
 */
async function signOut(task: () => Promise<void>) {
  try {
    await forgettingWhatOpens(() => whileShiftingSlots(task));
  } finally {
    AccountController.shifting = false;
  }
}

/** A sign-out of the first slot of two or more: the slots after it move up, and their stores with them */
function signOutOfFirstSlot() {
  return signOut(async() => {
    await AccountController.shiftAccounts(1);
    await AppStoragesManager.shiftStorages(1);
  });
}

/** Alice, Bob and Carol signed in to the first three slots, with what their bots keep */
async function signInThree() {
  for(const [accountNumber, userId] of [[1, ALICE], [2, BOB], [3, CAROL]] as [ActiveAccountNumber, number][]) {
    await write(accountNumber, slotOf(userId));
    storage.values[`account${accountNumber}`] = account(userId);
  }
}

/** A worker's storages of the slot, as it starts, of the managers acting for `userId` */
function worker(accountNumber: ActiveAccountNumber, userId: number) {
  const storages = new AppStoragesManager(accountNumber, deferredPromise());
  (storages as any).rootScope = {myId: userId};
  return storages;
}

beforeAll(() => {
  setUpFakeIndexedDB();
  // * the workers of the site, which tell each other of a store taken from its user (AppStoragesManager)
  vi.stubGlobal('BroadcastChannel', SiteBroadcastChannel);
});

afterAll(() => {
  vi.unstubAllGlobals();
});

beforeEach(async() => {
  clearStorage();
  installWebLocks();
  DeferredIsUsingPasscode.resolveDeferred(stored.isUsingPasscode = false);
  for(const accountNumber of ACCOUNT_NUMBERS) {
    await Promise.all(getDatabaseState(accountNumber).stores.map(({name}) => store(accountNumber, name).clear()));
  }
});

afterEach(() => {
  removeWebLocks();
  vi.restoreAllMocks();
});

describe('the bots\' stores of a slot Web A gave to another user', () => {
  test('go as the next user comes to the slot, as the managers read them - and nothing else of the slot, nor of another', async() => {
    await write(2, slotOf(ALICE));
    await write(3, slotOf(CAROL));
    // * Alice signed out of the second slot in Web A, and Bob signed in to it
    storage.values.account2 = account(BOB);
    storage.values.account3 = account(CAROL);

    const storages = worker(2, BOB);
    expect(await settle(storages)).toBe(true);

    expect(await read(2)).toEqual(emptiedOf(ALICE, BOB));
    expect(await storages.getBotStore('webapp').get(`${BOT_ID}:device:token`)).toBeUndefined();
    expect(await storages.getBotStore('widgets').get(WIDGET_KEY)).toBeUndefined();
    expect(await read(3)).toEqual(slotOf(CAROL));
  });

  test.each([
    ['with the same user, who signed in again', ALICE],
    ['kept by a version before they were marked, marked as the user\'s of the slot now', null]
  ])('stay %s', async(_, owner) => {
    await write(2, slotOf(ALICE, owner));
    storage.values.account2 = account(ALICE);

    expect(await settle(worker(2, ALICE))).toBe(true);

    expect(await read(2)).toEqual(slotOf(ALICE));
  });

  test('stay, and are not the slot\'s user\'s, while the user they were kept for is signed in to another slot: on their way there, as a log out moves the slots up', async() => {
    await write(3, slotOf(BOB));
    // * the second account signed out here: Bob's record went up to the second slot, Carol's to the third, and their
    // * stores follow
    storage.values.account2 = account(BOB);
    storage.values.account3 = account(CAROL);

    expect(await settle(worker(3, CAROL))).toBe(false);

    expect(await read(3)).toEqual(slotOf(BOB));
  });

  test.each([
    ['the first slot, and Alice signed in again to the second: the first free one then', 1, 2],
    ['the third slot, and Alice signed in again to the first', 3, 1]
  ] as [string, ActiveAccountNumber, ActiveAccountNumber][])('go to the next user of %s - Web A moves no store, and left this one behind', async(_, slot, alices) => {
    await write(slot, slotOf(ALICE));
    storage.values[`account${slot}`] = account(BOB);
    storage.values[`account${alices}`] = account(ALICE);

    expect(await settle(worker(slot, BOB))).toBe(true);

    expect(await read(slot)).toEqual(emptiedOf(ALICE, BOB));
  });

  test.each([
    ['empty: Alice signed out in Web A, and Bob is not in it yet', undefined as Kept],
    ['empty, but for the DC of a sign-in on its way', account()],
    ['Web A\'s account of the test servers', account(BOB, {isTest: true})]
  ])('stay, and are not read, while the slot is read as %s - and go once the next user is in it', async(_, record) => {
    await write(2, slotOf(ALICE));
    if(record) storage.values.account2 = record;

    const storages = worker(2, BOB);
    expect(await settle(storages)).toBe(false);
    expect(await read(2)).toEqual(slotOf(ALICE));

    storage.values.account2 = account(BOB);
    expect(await settle(storages)).toBe(true);
    expect(await read(2)).toEqual(emptiedOf(ALICE, BOB));
  });

  test('stay, and are not read, by managers that act for another user than the slot\'s: a worker that served Alice while Web A gave the slot to Bob', async() => {
    await write(2, slotOf(ALICE));
    storage.values.account2 = account(BOB);

    expect(await settle(worker(2, ALICE))).toBe(false);

    expect(await read(2)).toEqual(slotOf(ALICE));
  });

  test('stay, and are not read, while the slots cannot be read - and go once they can', async() => {
    await write(2, slotOf(ALICE));
    storage.values.account2 = account(BOB);
    const storages = worker(2, BOB);
    await whileSlotsUnreadable(async() => expect(await settle(storages)).toBe(false));
    expect(await read(2)).toEqual(slotOf(ALICE));

    expect(await settle(storages)).toBe(true);
    expect(await read(2)).toEqual(emptiedOf(ALICE, BOB));
  });

  test('go by the slot as it is stored, only read: nothing of its record is filled in and written back - the passcode\'s change reads it too', async() => {
    await write(2, slotOf(ALICE));
    // * as Web A writes it: none of what this client adds to a record of its own
    storage.values.account2 = account(BOB);
    storage.set.mockClear();

    expect(await settle(worker(2, BOB))).toBe(true);

    expect(storage.set.mock.calls.flatMap(([kept]) => Object.keys(kept))).toEqual([]);
    expect(storage.values.account2).toEqual(account(BOB));
  });

  test('go as the slot is stored, past what the tab that answers keeps of it: Web A writes it in another', async() => {
    await write(2, slotOf(ALICE));
    // * the tab wrote Alice's record itself before Web A gave the slot to Bob
    storage.values.account2 = account(BOB);
    await whileSlotsRead((key, useCache, get) => key === 'account2' && useCache !== false ? Promise.resolve(account(ALICE)) : get(key), async() => {
      expect(await settle(worker(2, BOB))).toBe(true);
    });

    expect(await read(2)).toEqual(emptiedOf(ALICE, BOB));
  });

  test.each([
    ['cannot be opened', () => vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(() => {
      throw new DOMException('the database is closing', 'InvalidStateError');
    })],
    ['fails half way, emptied already', () => vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
      throw new DOMException('the quota is exceeded', 'QuotaExceededError');
    })]
  ])('stay, and are not read, when a store %s: what it keeps and whose it is are as they were', async(_, fail) => {
    await write(2, slotOf(ALICE));
    storage.values.account2 = account(BOB);
    fail();

    expect(await settle(worker(2, BOB))).toBe(false);
    vi.restoreAllMocks();

    expect(await read(2)).toEqual(slotOf(ALICE));
  });

  test('stay while a worker of the site turns the passcode on, and after it: this worker no more knows whether it is on', async() => {
    await write(2, slotOf(ALICE));
    storage.values.account2 = account(BOB);

    const turnedOn = deferredPromise<void>();
    const turning = announcePasscodeChange({emit: () => {}} as any, () => turnedOn);
    const settling = settle(worker(2, BOB));
    await pause(50);
    expect(await read(2)).toEqual(slotOf(ALICE));

    // * the flag that worker writes first, and what it tells the other workers (listenPasscodeChangesElsewhere)
    stored.isUsingPasscode = true;
    DeferredIsUsingPasscode.resetDeferred();
    turnedOn.resolve();
    await turning;

    expect(await settling).toBe(false);
    expect(await read(2)).toEqual(slotOf(ALICE));
  });

  test('what the next user keeps after them stays, when another worker of the site comes to the slot after the first', async() => {
    await write(2, slotOf(ALICE));
    storage.values.account2 = account(BOB);
    const bobs = {webapp: {[`${BOT_ID}:device:token`]: 'token-of-bob'}, widgets: {[WIDGET_KEY]: {values: {visitor: 'bob'}}}};

    await settle(worker(2, BOB));
    await write(2, bobs);
    await settle(worker(2, BOB));

    const slot = await read(2);
    expect(slot.webapp).toEqual({...bobs.webapp, [STORE_OWNER_KEY]: BOB});
    expect(slot.widgets).toEqual({...bobs.widgets, [STORE_OWNER_KEY]: BOB});
  });

  test('go once when two workers of the site come to the slot at once', async() => {
    await write(2, slotOf(ALICE));
    storage.values.account2 = account(BOB);
    const bobs = {webapp: {[`${BOT_ID}:device:token`]: 'token-of-bob'}};

    await Promise.all([
      settle(worker(2, BOB)),
      settle(worker(2, BOB)).then(() => write(2, bobs))
    ]);
    await settle(worker(2, BOB));

    const slot = await read(2);
    expect(slot.webapp).toEqual({...bobs.webapp, [STORE_OWNER_KEY]: BOB});
    expect(slot.widgets).toEqual({[STORE_OWNER_KEY]: BOB});
  });

  test('stay with their users as this client signs out of the slot below one that a worker settles: the slots and their stores move before it reads the slots, or after it is done with the store', async() => {
    await signInThree();

    const waits = async() => (await navigator.locks.query()).pending.some(({name, mode}) => name === SLOTS_SHIFT_LOCK && mode === 'exclusive');

    // * it comes once Bob's worker has read the slots, before it reaches the store: it goes on when the sign-out is
    // * done, or waits for its turn
    let signedOut: Promise<void>;
    const claim = IDBStorage.prototype.claim;
    vi.spyOn(IDBStorage.prototype, 'claim').mockImplementation(async function(this: IDBStorage<any>, ...args: Parameters<typeof claim>) {
      if(!signedOut) {
        let done = false;
        (signedOut = signOutOfFirstSlot()).then(() => done = true);
        while(!done && !await waits()) await pause(0);
      }
      return claim.apply(this, args);
    });

    await worker(2, BOB).settleBotStore('webapp');
    await signedOut;

    expect(await read(1)).toEqual(slotOf(BOB));
    expect(await read(2)).toEqual(slotOf(CAROL));
    expect(await read(3)).toEqual({webapp: {}, widgets: {}, session: {}, users: {}});
  });
});

describe('the bots\' stores of a slot as the passcode goes on or off: Web A sees the slots for the last time before it, and the first after', () => {
  test('of every slot are the user\'s of the slot, and those of an empty slot kept for a user signed in nowhere are emptied', async() => {
    await write(1, slotOf(ALICE));
    await write(2, slotOf(CAROL));
    await write(3, slotOf(DAN));
    await write(4, slotOf(ALICE, null));
    // * Web A gave the first slot to Bob, and signed Dan out of the third
    storage.values.account1 = account(BOB);
    storage.values.account2 = account(CAROL);

    await AppStoragesManager.settleBotStoresOfEverySlot();

    expect(await read(1)).toEqual(emptiedOf(ALICE, BOB));
    expect(await read(2)).toEqual(slotOf(CAROL));
    expect(await read(3)).toEqual({...slotOf(DAN), webapp: {}, widgets: {}});
    // * whose they are is not known: kept as the slot's own are
    expect(await read(4)).toEqual(slotOf(ALICE, null));
  });

  test('of an empty slot stay while on their way up to the user of the slot above, as a log out moves the slots - and go when that user is in another', async() => {
    await write(3, slotOf(BOB));
    await write(4, slotOf(CAROL));
    // * the second account signed out here: Bob's record went up to the second slot, and his stores are to follow it;
    // * Carol, signed out of the fourth in Web A, signed in again to the first
    storage.values.account1 = account(CAROL);
    storage.values.account2 = account(BOB);

    await AppStoragesManager.settleBotStoresOfEverySlot();

    expect(await read(3)).toEqual(slotOf(BOB));
    expect(await read(4)).toEqual({...slotOf(CAROL), webapp: {}, widgets: {}});
  });

  test.each([
    ['of a slot signed in to are its user\'s, what was kept for nobody yet too: kept with the passcode on, it does not go to the user Web A gives the slot next', false],
    ['as the passcode goes off, are the users\' this client kept the slots for, read before Web A sees them again: a user Web A puts in a slot right then does not take them', true]
  ])('%s', async(_, readBefore) => {
    // * kept by Bob with the passcode on, in the clear now that it went off
    await write(3, slotOf(BOB, null));
    storage.values.account3 = account(BOB);
    let slots: Parameters<typeof AppStoragesManager.settleBotStoresOfEverySlot>[0];
    if(readBefore) {
      DeferredIsUsingPasscode.resolveDeferred(true);
      slots = await AppStoragesManager.readSlotsBeforeDecrypting();
      DeferredIsUsingPasscode.resolveDeferred(false);
      // * Web A gave the slot to Dan as soon as it saw it
      storage.values.account3 = account(DAN);
    }

    await AppStoragesManager.settleBotStoresOfEverySlot(slots);
    expect(await read(3)).toEqual(slotOf(BOB));

    // * Web A gave the slot to Dan
    storage.values.account3 = account(DAN);
    expect(await settle(worker(3, DAN))).toBe(true);
    expect(await read(3)).toEqual(emptiedOf(BOB, DAN));
  });

  test('stay while the slots cannot be read, and the passcode goes on all the same', async() => {
    await write(1, slotOf(ALICE));
    storage.values.account1 = account(BOB);
    storage.get.mockRejectedValueOnce(new Error('STORAGE_OFFLINE'));

    await expect(AppStoragesManager.settleBotStoresOfEverySlot()).resolves.toBeUndefined();

    expect(await read(1)).toEqual(slotOf(ALICE));
  });

  test('stay while no slot is read as signed in: the account turning the passcode on is in one', async() => {
    await write(3, slotOf(DAN));

    await AppStoragesManager.settleBotStoresOfEverySlot();

    expect(await read(3)).toEqual(slotOf(DAN));
  });

  test.each([
    ['says the passcode is on: the slots are not in the clear for it', () => DeferredIsUsingPasscode.resolveDeferred(true)],
    ['is gone: another worker changed the passcode under it, and its read would wait for good', () => DeferredIsUsingPasscode.resetDeferred()]
  ])('stay in a worker whose flag %s', async(_, flag) => {
    await write(1, slotOf(ALICE));
    await write(3, slotOf(DAN));
    storage.values.account1 = account(BOB);
    flag();

    try {
      expect(await withTimeout(AppStoragesManager.settleBotStoresOfEverySlot(), 100, 'waits')).toBeUndefined();
    } finally {
      DeferredIsUsingPasscode.resolveDeferred(false);
    }

    expect(await read(1)).toEqual(slotOf(ALICE));
    expect(await read(3)).toEqual(slotOf(DAN));
  });
});

describe('the bots\' stores of a slot with the passcode on: only checked, as nothing but this client changes the slots then', () => {
  test.each([
    ['the slot\'s user\'s', BOB],
    ['nobody\'s yet', null]
  ])('kept for %s: read, and nothing written', async(_, owner) => {
    const bobs = slotOf(BOB, owner);
    await withPasscode({webapp: bobs.webapp, widgets: bobs.widgets}, async() => {
      storage.values.account4 = account(BOB);

      expect(await settle(worker(4, BOB))).toBe(true);

      expect(await readEncrypted()).toEqual([bobs.webapp, bobs.widgets]);
    });
  });

  test('kept for another user - the passcode went on before they could be settled: not read, and nothing goes', async() => {
    const alices = slotOf(ALICE);
    await withPasscode({webapp: alices.webapp, widgets: alices.widgets}, async() => {
      storage.values.account4 = account(BOB);

      expect(await settle(worker(4, BOB))).toBe(false);

      expect(await readEncrypted()).toEqual([alices.webapp, alices.widgets]);
    });
  });

  test('kept for another user, and not read at first: not taken for kept for nobody - what a write would read again later stays closed', async() => {
    const kept = {webapp: slotOf(ALICE).webapp, widgets: slotOf(BOB).widgets};
    await withPasscode(kept, async() => {
      storage.values.account4 = account(BOB);
      // * a worker that starts now, once the Mini Apps' store is on the disk, whose first read of it fails
      const db = getDatabaseState(4);
      const encrypted = new IDBStorage(db, 'webapp__encrypted');
      await vi.waitFor(async() => expect(await encrypted.get(ENCRYPTED_ENTRY)).toBeDefined());
      (EncryptedStorageLayer.getInstance(db, 'webapp__encrypted') as any).data = undefined;
      const failed = failFirstRead('get', 'webapp__encrypted');

      const storages = worker(4, BOB);
      expect(await settle(storages)).toBe(false);
      expect(failed()).toBe(true);
      expect(await settle(storages)).toBe(false);
      expect(await readEncrypted()).toEqual([kept.webapp, kept.widgets]);
    });
  });

  test('not read in a worker waiting for the passcode to be entered - and read once it is', async() => {
    await withBobsPasscode(async() => {
      // * the worker started anew, locked
      EncryptionKeyStore.resetDeferred();

      const storages = worker(4, BOB);
      expect(await withTimeout(settle(storages), 100, 'waits for the passcode')).toBe(false);

      EncryptionKeyStore.save(PASSCODE_KEY);
      expect(await settle(storages)).toBe(true);
    });
  });

  test.each([
    ['turned on: the worker has not heard of it yet', () => DeferredIsUsingPasscode.resolveDeferred(false)],
    ['changed: the worker no more knows whether it is on', () => DeferredIsUsingPasscode.resetDeferred()]
  ])('not read, and nothing written, in a worker that the passcode was %s - what it holds is not where they are', async(_, behind) => {
    await withBobsPasscode(async(bobs) => {
      behind();

      try {
        expect(await withTimeout(settle(worker(4, BOB)), 100, 'waits')).toBe(false);
      } finally {
        DeferredIsUsingPasscode.resolveDeferred(true);
      }

      expect(await read(4)).toEqual({webapp: {}, widgets: {}, session: {}, users: {}});
      expect(await readEncrypted()).toEqual([bobs.webapp, bobs.widgets]);
    });
  });

  test('made the user\'s in the clear once the passcode is turned off in the worker', async() => {
    const bobs = slotOf(BOB, null);
    await withPasscode({webapp: bobs.webapp, widgets: bobs.widgets}, async() => {
      storage.values.account4 = account(BOB);
      const storages = worker(4, BOB);
      expect(await settle(storages)).toBe(true);

      // * turned off here: what was encrypted is in the clear
      DeferredIsUsingPasscode.resolveDeferred(stored.isUsingPasscode = false);
      EncryptionKeyStore.save(null);
      await write(4, {webapp: bobs.webapp, widgets: bobs.widgets});

      expect(await settle(storages)).toBe(true);
      const slot = await read(4);
      expect([slot.webapp, slot.widgets]).toEqual([slotOf(BOB).webapp, slotOf(BOB).widgets]);
    });
  });
});

describe('a worker\'s managers read nothing of what the bots kept for the user of the slot before', () => {
  function managersOf(accountNumber: ActiveAccountNumber, userId: number) {
    const appStoragesManager = worker(accountNumber, userId);
    const bots = Object.assign(new AppBotsManager(), {
      appStoragesManager,
      getAccountNumber: () => accountNumber,
      rootScope: {addEventListener: () => {}}
    });
    const widgets = Object.assign(new AppWidgetsManager(), {
      appStoragesManager,
      getAccountNumber: () => accountNumber,
      rootScope: {dispatchEvent: () => {}, dispatchEventOfAccount: () => {}},
      appPeersManager: {isChannel: () => false},
      appMessagesManager: {
        isMessageIdUnavailableByChannelCutoff: () => false,
        isMessageDeleted: () => false,
        getMessageByPeer: (): undefined => undefined
      }
    });
    (bots as any).after();
    (widgets as any).after();
    return {bots, widgets};
  }

  /** Bob signed in to the second slot, with what his bots keep there, and his managers of it */
  /** `userId` signed in to the slot, with what their bots keep there, and the worker's managers of it */
  async function signedIn(accountNumber: ActiveAccountNumber, userId: number) {
    await write(accountNumber, slotOf(userId));
    storage.values[`account${accountNumber}`] = account(userId);
    return managersOf(accountNumber, userId);
  }

  test('acting for the next user before the slot holds them', async() => {
    await write(2, slotOf(ALICE));
    const {bots, widgets} = managersOf(2, BOB);

    // * while nobody is signed in to it: nothing read, and the widget's area is not answered as one that keeps nothing
    expect(await bots.readBotDeviceStorage(BOT_ID, 'token')).toBeUndefined();
    await expect(widgets.getWidgetStorage(PEER_ID, MID)).rejects.toMatchObject({type: 'STORAGE_OFFLINE'});
    expect(await widgets.getWidgetHeights()).toBeUndefined();

    storage.values.account2 = account(BOB);
    expect(await bots.readBotDeviceStorage(BOT_ID, 'token')).toBeUndefined();
    expect(await bots.readBotInternalStorage(BOT_ID, 'locationPermission')).toBeUndefined();
    expect(await widgets.getWidgetStorage(PEER_ID, MID)).toBeUndefined();
    expect(await widgets.getWidgetHeights()).toBeUndefined();

    // * and what Bob's keep is his
    expect(await bots.writeBotDeviceStorage(BOT_ID, 'token', 'token-of-bob')).toBeNull();
    await widgets.setWidgetStorage(PEER_ID, MID, {visitor: 'bob'});
    expect(await bots.readBotDeviceStorage(BOT_ID, 'token')).toBe('token-of-bob');
    expect(await widgets.getWidgetStorage(PEER_ID, MID)).toEqual({visitor: 'bob'});
  });

  test('nor read or write them while the slot cannot be read', async() => {
    await write(2, slotOf(ALICE));
    storage.values.account2 = account(BOB);
    const {bots, widgets} = managersOf(2, BOB);

    await whileSlotsUnreadable(async() => {
      expect(await bots.readBotDeviceStorage(BOT_ID, 'token')).toBeUndefined();
      await expect(widgets.getWidgetStorage(PEER_ID, MID)).rejects.toMatchObject({type: 'STORAGE_OFFLINE'});
      expect(await bots.writeBotDeviceStorage(BOT_ID, 'token', 'token-of-bob')).toBe('UNKNOWN_ERROR');
      await widgets.setWidgetStorage(PEER_ID, MID, {visitor: 'bob'});
    });

    expect(await read(2)).toEqual(slotOf(ALICE));
  });

  test('a worker still acting for the user before reads nothing of what the next one keeps, nor writes into it, once another worker of the site made the slot\'s stores theirs: Web A gave the slot to Bob while one of Alice\'s went on', async() => {
    await write(2, slotOf(ALICE));
    storage.values.account2 = account(ALICE);
    // * a tab of Alice's with a worker of its own (no SharedWorker, or another build)
    const alices = managersOf(2, ALICE);
    expect(await alices.bots.readBotDeviceStorage(BOT_ID, 'token')).toBe(`token-of-${ALICE}`);
    expect(await alices.widgets.getWidgetStorage(PEER_ID, MID)).toEqual({visitor: `${ALICE}`});

    // * Web A gave the slot to Bob, and a worker of his comes to it
    storage.values.account2 = account(BOB);
    const bobs = managersOf(2, BOB);
    expect(await bobs.bots.writeBotDeviceStorage(BOT_ID, 'theme', 'dark')).toBeNull();
    await bobs.widgets.setWidgetStorage(PEER_ID, MID + 1, {visitor: 'bob'});
    const bobsSlot = await read(2);
    expect(bobsSlot.webapp).toMatchObject({[`${BOT_ID}:device:theme`]: 'dark', [STORE_OWNER_KEY]: BOB});

    expect(await alices.bots.readBotDeviceStorage(BOT_ID, 'theme')).toBeUndefined();
    await expect(alices.widgets.getWidgetStorage(PEER_ID, MID + 1)).rejects.toMatchObject({type: 'STORAGE_OFFLINE'});
    expect(await alices.bots.writeBotDeviceStorage(BOT_ID, 'token', 'token-of-alice-again')).toBe('UNKNOWN_ERROR');
    await alices.widgets.setWidgetStorage(PEER_ID, MID + 2, {visitor: 'alice'});
    await alices.widgets.deletePeerWidgetStorage(PEER_ID);
    expect(await read(2)).toEqual(bobsSlot);
  });

  test('a read of a worker still acting for the user before that waits for its writes reads nothing of what the next one keeps, once another worker of the site made the slot\'s stores theirs meanwhile', async() => {
    await write(2, slotOf(ALICE));
    storage.values.account2 = account(ALICE);
    const alices = managersOf(2, ALICE);
    expect(await alices.widgets.getWidgetStorage(PEER_ID, MID)).toEqual({visitor: `${ALICE}`});

    // * a write of Alice's on its way, held before it reaches the store, and a read behind it
    const storages: AppStoragesManager = (alices.widgets as any).appStoragesManager;
    const settleBotStore = storages.settleBotStore.bind(storages);
    const held = deferredPromise<void>();
    vi.spyOn(storages, 'settleBotStore').mockImplementationOnce(async(storeName) => {
      await held;
      return settleBotStore(storeName);
    });
    const writing = alices.widgets.setWidgetStorage(PEER_ID, MID, {visitor: 'alice-again'});
    await pause(0);
    const reading = alices.widgets.getWidgetStorage(PEER_ID, MID + 1).catch((err: ApiError) => err.type);

    // * Web A gave the slot to Bob, and a worker of his keeps a widget's storage
    storage.values.account2 = account(BOB);
    await managersOf(2, BOB).widgets.setWidgetStorage(PEER_ID, MID + 1, {visitor: 'bob'});
    held.resolve();

    expect(await reading).toBe('STORAGE_OFFLINE');
    await writing;
    expect((await read(2)).widgets[WIDGET_KEY]).toBeUndefined();
  });

  test('the worker that turns the passcode on makes the stores of a slot Web A gave to another user theirs: its own managers of the slot, acting for the user before, read and write nothing of them from then on', async() => {
    await write(2, slotOf(ALICE));
    storage.values.account2 = account(ALICE);
    const alices = managersOf(2, ALICE);
    expect(await alices.bots.readBotDeviceStorage(BOT_ID, 'token')).toBe(`token-of-${ALICE}`);

    storage.values.account2 = account(BOB);
    await AppStoragesManager.settleBotStoresOfEverySlot();
    await write(2, {webapp: {[`${BOT_ID}:device:theme`]: 'dark'}});

    expect(await alices.bots.readBotDeviceStorage(BOT_ID, 'theme')).toBeUndefined();
    expect(await alices.bots.writeBotDeviceStorage(BOT_ID, 'token', 'token-of-alice-again')).toBe('UNKNOWN_ERROR');
    expect((await read(2)).webapp).toEqual({[`${BOT_ID}:device:theme`]: 'dark', [STORE_OWNER_KEY]: BOB});
  });

  test('a worker still acting for the user of a slot reads nothing of what the user below kept, nor writes into it, once a sign-out in a tab it does not serve moved the slots up: one of Bob\'s with no SharedWorker as Alice signs out in another', async() => {
    await signInThree();

    const bobs = managersOf(2, BOB);
    expect(await bobs.bots.readBotDeviceStorage(BOT_ID, 'token')).toBe(`token-of-${BOB}`);
    expect(await bobs.widgets.getWidgetStorage(PEER_ID, MID)).toEqual({visitor: `${BOB}`});

    // * the slots move up, and Carol's stores into the second
    await signOutOfFirstSlot();

    expect(await bobs.bots.readBotDeviceStorage(BOT_ID, 'token')).toBeUndefined();
    await expect(bobs.widgets.getWidgetStorage(PEER_ID, MID)).rejects.toMatchObject({type: 'STORAGE_OFFLINE'});
    expect(await bobs.bots.writeBotDeviceStorage(BOT_ID, 'token', 'token-of-bob-again')).toBe('UNKNOWN_ERROR');
    await bobs.widgets.setWidgetStorage(PEER_ID, MID + 1, {visitor: 'bob'});
    await bobs.widgets.deletePeerWidgetStorage(PEER_ID);
    expect(await read(2)).toEqual(slotOf(CAROL));
  });

  test('a worker still acting for the user of a slot reads nothing of what a sign-out in a tab it does not serve moves into it while the slots are still moving', async() => {
    await signInThree();
    await write(2, {webapp: {[`${BOT_ID}:device:theme`]: 'dark'}});
    const alices = managersOf(1, ALICE);
    expect(await alices.bots.readBotDeviceStorage(BOT_ID, 'token')).toBe(`token-of-${ALICE}`);

    // * Alice signs out in another tab: Bob's stores are in the first slot by now, the others are still to move
    const moveAccountStorages = AppStoragesManager.moveAccountStorages;
    const movedUp = deferredPromise<void>();
    const goOn = deferredPromise<void>();
    vi.spyOn(AppStoragesManager, 'moveAccountStorages').mockImplementation(async(from, to) => {
      await moveAccountStorages.call(AppStoragesManager, from, to);
      if(to === 1) {
        movedUp.resolve();
        await goOn;
      }
    });
    const signedOut = signOutOfFirstSlot();
    await movedUp;
    const theme = alices.bots.readBotDeviceStorage(BOT_ID, 'theme');
    goOn.resolve();
    await signedOut;

    expect(await theme).toBeUndefined();
    expect(await read(1)).toEqual({...slotOf(BOB), webapp: {...slotOf(BOB).webapp, [`${BOT_ID}:device:theme`]: 'dark'}});
  });

  test('a worker still acting for the only user reads nothing of what the next one keeps, nor writes into it, once a sign-out in a tab it does not serve wiped the slot', async() => {
    const alices = await signedIn(1, ALICE);
    expect(await alices.bots.readBotDeviceStorage(BOT_ID, 'token')).toBe(`token-of-${ALICE}`);

    // * Alice signs out in another tab, the last account: everything of the slot goes; then Dan signs in to it
    await signOut(async() => {
      delete storage.values.account1;
      await AppStoragesManager.clearAllStoresForAccount(1);
    });
    storage.values.account1 = account(DAN);
    expect(await managersOf(1, DAN).bots.writeBotDeviceStorage(BOT_ID, 'theme', 'dark')).toBeNull();
    const dansSlot = await read(1);
    expect(dansSlot.webapp).toMatchObject({[`${BOT_ID}:device:theme`]: 'dark', [STORE_OWNER_KEY]: DAN});

    expect(await alices.bots.readBotDeviceStorage(BOT_ID, 'theme')).toBeUndefined();
    expect(await alices.bots.writeBotDeviceStorage(BOT_ID, 'token', 'token-of-alice-again')).toBe('UNKNOWN_ERROR');
    expect(await read(1)).toEqual(dansSlot);
  });

  test('a user signed in to the slot through the managers of the one before reads nothing of what the bots kept for that one', async() => {
    const {bots, widgets} = await signedIn(1, ALICE);
    expect(await bots.readBotDeviceStorage(BOT_ID, 'token')).toBe(`token-of-${ALICE}`);
    expect(await widgets.getWidgetStorage(PEER_ID, MID)).toEqual({visitor: `${ALICE}`});

    // * Web A signs Alice out of the slot, and Dan is added to it here: the worker's managers of the slot are his now
    storage.values.account1 = account(DAN);
    (bots.appStoragesManager as any).rootScope.myId = DAN;

    expect(await bots.readBotDeviceStorage(BOT_ID, 'token')).toBeUndefined();
    expect(await widgets.getWidgetStorage(PEER_ID, MID)).toBeUndefined();
    const {webapp, widgets: widgetsKept} = await read(1);
    expect({webapp, widgets: widgetsKept}).toEqual({webapp: {[STORE_OWNER_KEY]: DAN}, widgets: {[STORE_OWNER_KEY]: DAN}});
  });

  test('a Mini App\'s write for the user before, waiting for its first check as another user is signed in through the managers, does not reach the store', async() => {
    const {bots} = await signedIn(1, ALICE);

    // * a sign-out in another tab holds the slots: Alice's write waits for its first check
    const release = holdWebLock(SLOTS_SHIFT_LOCK, 'exclusive');
    const alicesWrite = bots.writeBotDeviceStorage(BOT_ID, 'theme', 'alices');
    await vi.waitFor(async() => expect((await navigator.locks.query()).pending.some(({name}) => name === SLOTS_SHIFT_LOCK)).toBe(true));

    // * Web A signs Alice out, and Dan is added to the slot through the same managers
    storage.values.account1 = account(DAN);
    (bots.appStoragesManager as any).rootScope.myId = DAN;
    release();

    expect(await alicesWrite).toBe('UNKNOWN_ERROR');
    expect((await read(1)).webapp).toEqual(slotOf(ALICE).webapp);
    expect(await bots.readBotDeviceStorage(BOT_ID, 'theme')).toBeUndefined();
  });

  test('what a read for the user before brings back from the disk as another user is signed in through the managers is not kept for the next one', async() => {
    const {bots} = await signedIn(1, ALICE);
    expect(await bots.readBotDeviceStorage(BOT_ID, 'theme')).toBeUndefined();

    // * Alice's Mini App reads a key, on its way to the disk as Dan is added to the slot through the same managers
    const get = IDBStorage.prototype.get;
    const reading = deferredPromise<void>();
    vi.spyOn(IDBStorage.prototype, 'get').mockImplementation(function(this: IDBStorage<any>, ...args: Parameters<typeof get>) {
      if((this as any).storeName === 'webapp') reading.resolve();
      return get.apply(this, args);
    });
    const alicesRead = bots.readBotDeviceStorage(BOT_ID, 'token');
    await reading;
    storage.values.account1 = account(DAN);
    (bots.appStoragesManager as any).rootScope.myId = DAN;
    const dansRead = bots.readBotDeviceStorage(BOT_ID, 'token');

    expect(await alicesRead).toBe(`token-of-${ALICE}`);
    expect(await dansRead).toBeUndefined();
  });

  test('"Clear cache" the user before asked for while the store could not be made theirs takes nothing of the next one signed in through the managers', async() => {
    // * Web A signed Alice out of the slot: her "Clear cache" waits for the store to be hers
    await write(1, slotOf(ALICE));
    const {widgets} = managersOf(1, ALICE);
    await widgets.clearWidgetStorage();

    // * Dan is added to the slot through the same managers; a tab of his elsewhere has made the store his already
    await write(1, slotOf(DAN));
    storage.values.account1 = account(DAN);
    (widgets.appStoragesManager as any).rootScope.myId = DAN;

    expect(await widgets.getWidgetStorage(PEER_ID, MID)).toEqual({visitor: `${DAN}`});
    expect((await read(1)).widgets).toEqual(slotOf(DAN).widgets);
  });

  test('what a widget of a message the user before was sending keeps goes neither to the next one signed in through the managers nor into their store', async() => {
    const {widgets} = await signedIn(1, ALICE);
    const sending = MID + 0.5;
    await widgets.setWidgetStorage(PEER_ID, sending, {visitor: 'alice-sending'});
    expect(await widgets.getWidgetStorage(PEER_ID, sending)).toEqual({visitor: 'alice-sending'});

    // * Web A signs Alice out, Dan is added to the slot through the same managers, and then the message gets its id
    storage.values.account1 = account(DAN);
    (widgets.appStoragesManager as any).rootScope.myId = DAN;
    expect(await widgets.getWidgetStorage(PEER_ID, sending)).toBeUndefined();
    widgets.onWidgetMessageSent(PEER_ID, sending, MID + 5);

    expect(await widgets.getWidgetStorage(PEER_ID, MID + 5)).toBeUndefined();
    expect((await read(1)).widgets).not.toHaveProperty(makeFullMid(PEER_ID, MID + 5));
  });

  test('a deletion by the next user signed in through the managers takes what their store keeps, not what the one before had', async() => {
    const {widgets} = await signedIn(1, ALICE);
    // * Alice's deletion reads which keys the store has
    await widgets.deletePeerWidgetStorage(PEER_ID + 1);

    // * Web A signs Alice out; a tab of Dan's elsewhere makes the store his and keeps a widget's storage; Dan is added to
    // * the slot through the same managers
    const dans = makeFullMid(PEER_ID, MID + 7);
    await store(1, 'widgets').clear();
    await write(1, {widgets: {[dans]: {values: {visitor: `${DAN}`}}, [STORE_OWNER_KEY]: DAN}});
    storage.values.account1 = account(DAN);
    (widgets.appStoragesManager as any).rootScope.myId = DAN;
    await widgets.deletePeerWidgetStorage(PEER_ID);

    expect((await read(1)).widgets).toEqual({[STORE_OWNER_KEY]: DAN});
  });

  test('what a worker read of a store another user\'s worker took is not read again once the store is its user\'s again', async() => {
    const alices = (await signedIn(1, ALICE)).bots;
    expect(await alices.readBotDeviceStorage(BOT_ID, 'token')).toBe(`token-of-${ALICE}`);

    // * Web A gives the slot to Bob, whose worker makes the store his; then back to Alice
    storage.values.account1 = account(BOB);
    expect(await managersOf(1, BOB).bots.readBotDeviceStorage(BOT_ID, 'token')).toBeUndefined();
    await pause(0);
    storage.values.account1 = account(ALICE);

    expect(await alices.readBotDeviceStorage(BOT_ID, 'token')).toBeUndefined();
    expect((await read(1)).webapp).toEqual({[STORE_OWNER_KEY]: ALICE});
  });

  test('two workers that read the slot apart, as Web A gives it to another user, do not empty what the later one\'s user keeps', async() => {
    await write(1, slotOf(ALICE));
    storage.values.account1 = account(ALICE);

    // * a worker still acting for Alice reads the slot - hers - and is held before it goes on; Web A gives it to Bob
    const get = AccountController.get;
    const slotRead = deferredPromise<void>();
    const goOn = deferredPromise<void>();
    vi.spyOn(AccountController, 'get').mockImplementation(async(...args) => {
      const data = await get.apply(AccountController, args);
      if(args[0] === 1 && !slotRead.isFulfilled) {
        slotRead.resolve();
        await goOn;
      }

      return data;
    });
    const alicesRead = managersOf(1, ALICE).bots.readBotDeviceStorage(BOT_ID, 'token');
    await slotRead;
    storage.values.account1 = account(BOB);

    // * Bob's worker makes the store his and keeps something in it, if it gets there first
    const bobs = managersOf(1, BOB).bots;
    const bobsWrite = bobs.writeBotDeviceStorage(BOT_ID, 'theme', 'dark');
    await withTimeout(bobsWrite, 100);
    goOn.resolve();
    await alicesRead;

    expect(await bobsWrite).toBeNull();
    expect(await bobs.readBotDeviceStorage(BOT_ID, 'theme')).toBe('dark');
    expect((await read(1)).webapp).toMatchObject({[`${BOT_ID}:device:theme`]: 'dark', [STORE_OWNER_KEY]: BOB});
  });

  test('a Mini App\'s key the user\'s store has is not taken for one it has not while it cannot be checked: deleting it fails', async() => {
    const {bots} = await signedIn(2, BOB);

    await whileSlotsUnreadable(async() => {
      expect(await bots.writeBotDeviceStorage(BOT_ID, 'token', null)).toBe('UNKNOWN_ERROR');
    });

    expect(await bots.readBotDeviceStorage(BOT_ID, 'token')).toBe(`token-of-${BOB}`);
  });

  test('a widget\'s storage deleted while the store cannot be checked goes once it can, before anything is read', async() => {
    const {widgets} = await signedIn(2, BOB);

    await whileSlotsUnreadable(() => widgets.deletePeerWidgetStorage(PEER_ID));

    expect(await widgets.getWidgetStorage(PEER_ID, MID)).toBeUndefined();
    expect((await read(2)).widgets[WIDGET_KEY]).toBeUndefined();
  });

  test('a widget\'s write while the store cannot be checked is refused, as a Mini App\'s is: nothing of it lands once it can', async() => {
    const {widgets} = await signedIn(2, BOB);

    await whileSlotsUnreadable(() => widgets.setWidgetStorage(PEER_ID, MID, {visitor: 'later'}));

    expect(await widgets.getWidgetStorage(PEER_ID, MID)).toEqual({visitor: `${BOB}`});
    expect((await read(2)).widgets[WIDGET_KEY]).toEqual({values: {visitor: `${BOB}`}});
  });

  /** `count` deletions of messages other than the one that keeps something, while the store cannot be checked */
  function deleteOthers(widgets: AppWidgetsManager, count: number) {
    return Promise.all(Array.from({length: count}, (_, i) => widgets.deleteWidgetStorage(PEER_ID, [MID + 1 + i])));
  }

  test('a read that comes while the deletions that waited for the store run waits for them: it finds nothing of what they take', async() => {
    const {widgets} = await signedIn(2, BOB);
    await whileSlotsUnreadable(() => widgets.deletePeerWidgetStorage(PEER_ID));

    // * the first read finds the store Bob's and runs the deletion, held on its way; a second read comes meanwhile
    const kept: AppStorage<any, any> = (widgets as any).storage;
    const get = kept.get.bind(kept);
    const deleting = deferredPromise<void>();
    const goOn = deferredPromise<void>();
    vi.spyOn(kept, 'get').mockImplementation(async(...args: Parameters<typeof get>) => {
      if(args[0] === 'heights' && !deleting.isFulfilled) {
        deleting.resolve();
        await goOn;
      }

      return get(...args);
    });
    const first = widgets.getWidgetStorage(PEER_ID, MID);
    await deleting;
    const second = widgets.getWidgetStorage(PEER_ID, MID);
    goOn.resolve();

    expect(await first).toBeUndefined();
    expect(await second).toBeUndefined();
  });

  test('deletions wait for the store to be checked a hundred at most: the oldest goes past them', async() => {
    const {widgets} = await signedIn(2, BOB);

    await whileSlotsUnreadable(async() => {
      await widgets.deleteWidgetStorage(PEER_ID, [MID]);
      await deleteOthers(widgets, 100);
    });

    expect(await widgets.getWidgetStorage(PEER_ID, MID)).toEqual({visitor: `${BOB}`});
  });

  test('"Clear cache" waiting for the store to be checked never goes past the deletions after it: it takes them all', async() => {
    const {widgets} = await signedIn(2, BOB);

    await whileSlotsUnreadable(async() => {
      await widgets.clearWidgetStorage();
      await deleteOthers(widgets, 150);
    });

    expect(await widgets.getWidgetStorage(PEER_ID, MID)).toBeUndefined();
    expect((await read(2)).widgets).toEqual({[STORE_OWNER_KEY]: BOB});
  });

  test('"Clear cache" takes what is on the disk also once a read of the store failed in this worker, and what it never read', async() => {
    const {widgets} = await signedIn(2, BOB);
    expect(await widgets.getWidgetStorage(PEER_ID, MID)).toEqual({visitor: `${BOB}`});
    // * a read of the store fails: this worker's storage writes nothing more from now on
    const failed = failFirstRead('get', 'widgets');
    expect(await widgets.getWidgetStorage(PEER_ID, MID + 1)).toBeUndefined();
    expect(failed()).toBe(true);
    // * and another worker of the site kept a message's meanwhile
    await write(2, {widgets: {[makeFullMid(PEER_ID, MID + 2)]: {values: {visitor: 'another worker'}}}});

    await widgets.clearWidgetStorage();

    expect((await read(2)).widgets).toEqual({[STORE_OWNER_KEY]: BOB});
  });

  test('"Clear cache" with the passcode on takes what a move into the encrypted store left in the clear too', async() => {
    await withBobsPasscode(async(bobs) => {
      await write(4, {widgets: {[makeFullMid(PEER_ID, MID + 1)]: {values: {visitor: 'left'}}}});
      // * the move fails as the managers open the store: what it found stays in the clear
      const failed = failFirstRead('getAllEntries', 'widgets');
      const {widgets} = managersOf(4, BOB);
      expect(await widgets.getWidgetStorage(PEER_ID, MID)).toEqual({visitor: `${BOB}`});
      expect(failed()).toBe(true);

      await widgets.clearWidgetStorage();

      // * on the disk once it is done, as a worker that starts next reads it: this one may end right after. Whose it is goes
      // * too, with the passcode on: it is the slot's user's then, and marked as the passcode goes off
      expect(await store(4, 'widgets__encrypted').get(ENCRYPTED_ENTRY)).toBeUndefined();
      expect((await read(4)).widgets).toEqual({});
      expect(await readEncrypted()).toEqual([bobs.webapp, {}]);
    });
  });

  test('"Clear cache" with the passcode on: a save of the store on its way as it comes writes nothing of what it took', async() => {
    await withBobsPasscode(async() => {
      const {widgets} = managersOf(4, BOB);
      expect(await widgets.getWidgetStorage(PEER_ID, MID)).toEqual({visitor: `${BOB}`});

      // * a widget's write: the store is saved whole, encrypted as it is then, and held on its way
      const another = makeFullMid(PEER_ID, MID + 1);
      const encrypt = (EncryptedStorageLayer as any).encrypt;
      const encrypting = deferredPromise<void>();
      const goOn = deferredPromise<void>();
      let saving: Promise<unknown>;
      vi.spyOn(EncryptedStorageLayer as any, 'encrypt').mockImplementation((data: Kept) => {
        if(!data?.[another] || encrypting.isFulfilled) return encrypt.call(EncryptedStorageLayer, data);
        const asItIs = structuredClone(data);
        encrypting.resolve();
        return saving = goOn.then(() => encrypt.call(EncryptedStorageLayer, asItIs));
      });
      await widgets.setWidgetStorage(PEER_ID, MID + 1, {visitor: 'bob'});
      await encrypting;

      await widgets.clearWidgetStorage();
      const written: Kept[] = [];
      const save = IDBStorage.prototype.save;
      vi.spyOn(IDBStorage.prototype, 'save').mockImplementation(function(this: IDBStorage<any>, ...args: Parameters<typeof save>) {
        if((this as any).storeName === 'widgets__encrypted') written.push(decryptForTest(args[1] as Uint8Array, PASSCODE_KEY));
        return save.apply(this, args);
      });
      goOn.resolve();
      await saving;
      await pause(100);

      expect(written.flatMap((kept) => Object.keys(kept))).toEqual([]);
      expect(await store(4, 'widgets__encrypted').get(ENCRYPTED_ENTRY)).toBeUndefined();
    });
  });

  test('"Clear cache" with the passcode on writes nothing once the store is emptied: what a sign-out in another worker moves into the slot meanwhile stays whole', async() => {
    turnPasscodeOn();
    const bobs = slotOf(BOB);
    // * Alice and Bob in the first two slots, what their bots keep encrypted on the disk
    for(const [accountNumber, slot] of [[1, slotOf(ALICE)], [2, bobs]] as [ActiveAccountNumber, Slot][]) {
      for(const storeName of BOT_STORE_NAMES) {
        await store(accountNumber, `${storeName}__encrypted`).save(ENCRYPTED_ENTRY, encryptForTest(slot[storeName], PASSCODE_KEY));
      }
    }
    storage.values.account1 = account(ALICE);
    storage.values.account2 = account(BOB);

    await forgettingWhatOpens(async() => {
      const {widgets} = managersOf(1, ALICE);
      expect(await widgets.getWidgetStorage(PEER_ID, MID)).toEqual({visitor: `${ALICE}`});

      // * as Alice's "Clear cache" has emptied the store, another worker signs her out, and Bob's slot moves up - that
      // * worker with stores of its own (EncryptedStorageLayer's instances), and done, what it saved on the disk
      const layers: Map<string, EncryptedStorageLayer<any>> = (EncryptedStorageLayer as any).instances;
      const clear = EncryptedStorageLayer.prototype.clear;
      let signingOut: Promise<void>;
      vi.spyOn(EncryptedStorageLayer.prototype, 'clear').mockImplementation(async function(this: EncryptedStorageLayer<any>) {
        await clear.call(this);
        if(signingOut) return;
        signingOut = (async() => {
          const own = new Map(layers);
          layers.clear();
          try {
            await signOutOfFirstSlot();
            await vi.waitFor(async() => expect(await encryptedOnDisk(1, 'widgets')).toEqual(bobs.widgets), {timeout: 3000});
          } finally {
            own.forEach((layer, key) => layers.set(key, layer));
          }
        })();
        await signingOut;
      });

      await widgets.clearWidgetStorage();

      expect(signingOut).toBeDefined();
      await signingOut;
      expect(await encryptedOnDisk(1, 'widgets')).toEqual(bobs.widgets);
      expect(await encryptedOnDisk(1, 'webapp')).toEqual(bobs.webapp);
    }).finally(async() => {
      await Promise.all(ACCOUNT_NUMBERS.flatMap((accountNumber) => {
        return BOT_STORE_NAMES.map((storeName) => store(accountNumber, `${storeName}__encrypted`).clear());
      }));
      EncryptionKeyStore.save(undefined);
    });
  });

  test('"Clear cache" with the passcode off takes what the encrypted store still keeps too', async() => {
    await write(2, slotOf(BOB));
    storage.values.account2 = account(BOB);
    const encrypted = store(2, 'widgets__encrypted');
    await encrypted.save(ENCRYPTED_ENTRY, encryptForTest({[WIDGET_KEY]: {values: {visitor: 'kept'}}}, PASSCODE_KEY));
    const {widgets} = managersOf(2, BOB);

    try {
      await widgets.clearWidgetStorage();

      expect(await encrypted.getAllEntries()).toEqual([]);
      expect((await read(2)).widgets).toEqual({[STORE_OWNER_KEY]: BOB});
    } finally {
      await encrypted.clear();
    }
  });

  test('with the passcode on, the Mini Apps\' store is not opened for the widgets\' one: what another worker keeps there meanwhile stays through this one\'s write', async() => {
    await withBobsPasscode(async(bobs) => {
      const db = getDatabaseState(4);
      const encrypted = BOT_STORE_NAMES.map((storeName) => store(4, `${storeName}__encrypted`));
      await vi.waitFor(async() => expect(await Promise.all(encrypted.map((stored) => stored.get(ENCRYPTED_ENTRY)))).not.toContain(undefined));
      // * a worker that starts now: nothing of them read yet
      BOT_STORE_NAMES.forEach((storeName) => (EncryptedStorageLayer.getInstance(db, `${storeName}__encrypted`) as any).data = undefined);
      const {bots, widgets} = managersOf(4, BOB);

      expect(await widgets.getWidgetStorage(PEER_ID, MID)).toEqual({visitor: `${BOB}`});
      // * another worker of the site, with a copy of its own, keeps a key of the Mini App meanwhile
      const othersKept = {...bobs.webapp, [`${BOT_ID}:device:theme`]: 'dark'};
      await encrypted[0].save(ENCRYPTED_ENTRY, encryptForTest(othersKept, PASSCODE_KEY));

      expect(await bots.writeBotDeviceStorage(BOT_ID, 'token', 'token-of-bob-again')).toBeNull();
      const readWebApp = () => encryptedOnDisk(4, 'webapp');
      await vi.waitFor(async() => expect((await readWebApp())[`${BOT_ID}:device:token`]).toBe('token-of-bob-again'), {timeout: 3000});
      expect((await readWebApp())[`${BOT_ID}:device:theme`]).toBe('dark');
    });
  });

  test('the Mini Apps\' store is the account\'s from the start: changing the passcode takes what it keeps to the new key', async() => {
    turnPasscodeOn();
    const kept = {[`${BOT_ID}:device:token`]: 'token-of-bob', [STORE_OWNER_KEY]: BOB};
    const encrypted = store(3, 'webapp__encrypted');
    await encrypted.save(ENCRYPTED_ENTRY, encryptForTest(kept, PASSCODE_KEY));
    storage.values.account3 = account(BOB);
    managersOf(3, BOB);

    try {
      await changePasscodeKey(ANOTHER_PASSCODE_KEY);

      const bytes = await encrypted.get(ENCRYPTED_ENTRY) as Uint8Array;
      expect(tryDecrypting(bytes, ANOTHER_PASSCODE_KEY)).toEqual(kept);
    } finally {
      await encrypted.clear();
      EncryptionKeyStore.save(undefined);
    }
  });
});

/** What `bytes` hold with `key`, or that they are not readable with it */
function tryDecrypting(bytes: Uint8Array, key: CryptoKey) {
  try {
    return decryptForTest(bytes, key);
  } catch(err) {
    return 'not readable with the key';
  }
}
