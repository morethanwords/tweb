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
import LocalTranscriptions, {type LocalTranscriptionsContext, type LocalTranscriptionsRecords, TRANSCRIPTIONS_CLEARED_KEY, TRANSCRIPTIONS_DELETED_KEY} from '@appManagers/utils/messages/localTranscriptions';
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
import {slotRecord} from '@/tests/fixtures/authKey';
import type {ActiveAccountNumber} from '@lib/accounts/types';

vi.mock('@lib/crypto/cryptoMessagePort', async() => (await import('@/tests/helpers/fakeLocalEncryption')).fakeCryptoMessagePort);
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
const SLOT_STORES = [...BOT_STORE_NAMES, 'session', 'users'] as const;
type Slot = Record<typeof SLOT_STORES[number], Kept>;

function slotOf(userId: number, owner: number | null = userId): Slot {
  const mark = owner === null ? {} : {[STORE_OWNER_KEY]: owner};
  return {
    webapp: {[`${BOT_ID}:device:token`]: `token-of-${userId}`, [`${BOT_ID}:internal:locationPermission`]: 'true', ...mark},
    widgets: {[WIDGET_KEY]: {values: {visitor: `${userId}`}}, heights: [[WIDGET_KEY, 120, '904_16']], ...mark},
    transcriptions: {[WIDGET_KEY]: {text: `said to ${userId}`, documentId: '5'}, ...mark},
    session: {userId, drafts: {[PEER_ID]: 'hello'}},
    users: {[userId]: {_: 'user', id: userId}}
  };
}

function emptiedOf(userId: number, owner: number): Slot {
  return {...slotOf(userId), webapp: {[STORE_OWNER_KEY]: owner}, widgets: {[STORE_OWNER_KEY]: owner}, transcriptions: {[STORE_OWNER_KEY]: owner}};
}

const store = (accountNumber: ActiveAccountNumber, name: string) => new IDBStorage(getDatabaseState(accountNumber), name as any);

async function write(accountNumber: ActiveAccountNumber, stores: Partial<Slot>) {
  for(const name in stores) {
    const kept = stores[name as keyof Slot];
    if(!kept) continue;
    const keys = Object.keys(kept);
    await store(accountNumber, name).save(keys, keys.map((key) => kept[key]));
  }
}

async function read(accountNumber: ActiveAccountNumber): Promise<Slot> {
  const stores = await Promise.all(SLOT_STORES.map((name) => store(accountNumber, name).getAllEntries()));
  return Object.fromEntries(SLOT_STORES.map((name, i) => [name, Object.fromEntries(stores[i] as [string, any][])])) as Slot;
}

const account = slotRecord;

async function withPasscode(kept: Pick<Slot, BotStoreName>, test: () => Promise<void>) {
  turnPasscodeOn();
  const stores = BOT_STORE_NAMES.map((storeName) => new AppStorage(getDatabaseState(4), storeName));
  try {
    await Promise.all(BOT_STORE_NAMES.map((storeName, i) => stores[i].set(kept[storeName])));
    expect(await read(4)).toEqual({webapp: {}, widgets: {}, transcriptions: {}, session: {}, users: {}});
    await test();
  } finally {
    await Promise.all(stores.map((stored) => stored.clear()));
    EncryptionKeyStore.save(undefined);
  }
}

function withBobsPasscode(test: (bobs: Slot) => Promise<void>) {
  const bobs = slotOf(BOB);
  return withPasscode({webapp: bobs.webapp, widgets: bobs.widgets, transcriptions: bobs.transcriptions}, async() => {
    storage.values.account4 = account(BOB);
    await test(bobs);
  });
}

async function readEncrypted() {
  return Promise.all(BOT_STORE_NAMES.map(async(storeName) => {
    return Object.fromEntries(await new AppStorage(getDatabaseState(4), storeName).getAllEntries());
  }));
}

const ENCRYPTED_ENTRY: string = (EncryptedStorageLayer as any).STORAGE_KEY;

async function encryptedOnDisk(accountNumber: ActiveAccountNumber, storeName: BotStoreName, key = PASSCODE_KEY) {
  return decryptForTest(await store(accountNumber, `${storeName}__encrypted`).get(ENCRYPTED_ENTRY) as Uint8Array, key);
}

const PASSCODE_KEY = fakeEncryptionKey(0x2b);
const ANOTHER_PASSCODE_KEY = fakeEncryptionKey(0x5d);

function turnPasscodeOn() {
  DeferredIsUsingPasscode.resolveDeferred(stored.isUsingPasscode = true);
  EncryptionKeyStore.save(PASSCODE_KEY);
}

async function settle(storages: AppStoragesManager) {
  const settled = await Promise.all(BOT_STORE_NAMES.map((storeName) => storages.settleBotStore(storeName)));
  return settled.every(Boolean);
}

async function whileSlotsRead(answer: (key: string, useCache: boolean | undefined, get: (key: string) => Promise<unknown>) => Promise<unknown>, test: () => Promise<unknown>) {
  const get = storage.get.getMockImplementation();
  if(!get) throw new Error('missing storage.get mock implementation');
  storage.get.mockImplementation((key: string, useCache?: boolean) => key.startsWith('account') ? answer(key, useCache, get) : get(key));
  try {
    await test();
  } finally {
    storage.get.mockImplementation(get);
  }
}

function whileSlotsUnreadable(test: () => Promise<unknown>) {
  return whileSlotsRead(() => Promise.reject(new Error('STORAGE_OFFLINE')), test);
}

function failFirstRead(method: 'get' | 'getAllEntries', storeName: string, times = 1) {
  const read = IDBStorage.prototype[method] as (...args: unknown[]) => Promise<unknown>;
  let failures = 0;
  vi.spyOn(IDBStorage.prototype, method).mockImplementation(function(this: IDBStorage<any>, ...args: unknown[]) {
    if(failures < times && (this as any).storeName === storeName) {
      ++failures;
      return Promise.reject(new Error('the store cannot be read'));
    }

    return read.apply(this, args);
  } as any);
  return () => failures === times;
}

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

async function signOut(task: () => Promise<void>) {
  try {
    await forgettingWhatOpens(() => whileShiftingSlots(task));
  } finally {
    AccountController.shifting = false;
  }
}

function signOutOfFirstSlot() {
  return signOut(async() => {
    await AccountController.shiftAccounts(1);
    await AppStoragesManager.shiftStorages(1);
  });
}

async function signInThree() {
  for(const [accountNumber, userId] of [[1, ALICE], [2, BOB], [3, CAROL]] as [ActiveAccountNumber, number][]) {
    await write(accountNumber, slotOf(userId));
    storage.values[`account${accountNumber}`] = account(userId);
  }
}

function worker(accountNumber: ActiveAccountNumber, userId: number) {
  const storages = new AppStoragesManager(accountNumber, deferredPromise());
  (storages as any).rootScope = {myId: userId};
  return storages;
}

beforeAll(() => {
  setUpFakeIndexedDB();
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
    ['empty: Alice signed out in Web A, and Bob is not in it yet', undefined as Kept | undefined],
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
    storage.values.account2 = account(BOB);
    storage.set.mockClear();

    expect(await settle(worker(2, BOB))).toBe(true);

    expect(storage.set.mock.calls.flatMap(([kept]) => Object.keys(kept))).toEqual([]);
    expect(storage.values.account2).toEqual(account(BOB));
  });

  test('go as the slot is stored, past what the tab that answers keeps of it: Web A writes it in another', async() => {
    await write(2, slotOf(ALICE));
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

    const waits = async() => !!(await navigator.locks.query()).pending?.some(({name, mode}) => name === SLOTS_SHIFT_LOCK && mode === 'exclusive');

    let signedOut: Promise<void> | undefined;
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
    expect(await read(3)).toEqual({webapp: {}, widgets: {}, transcriptions: {}, session: {}, users: {}});
  });
});

describe('the bots\' stores of a slot as the passcode goes on or off: Web A sees the slots for the last time before it, and the first after', () => {
  test('of every slot are the user\'s of the slot, and those of an empty slot kept for a user signed in nowhere are emptied', async() => {
    await write(1, slotOf(ALICE));
    await write(2, slotOf(CAROL));
    await write(3, slotOf(DAN));
    await write(4, slotOf(ALICE, null));
    storage.values.account1 = account(BOB);
    storage.values.account2 = account(CAROL);

    await AppStoragesManager.settleBotStoresOfEverySlot();

    expect(await read(1)).toEqual(emptiedOf(ALICE, BOB));
    expect(await read(2)).toEqual(slotOf(CAROL));
    expect(await read(3)).toEqual({...slotOf(DAN), webapp: {}, widgets: {}, transcriptions: {}});
    expect(await read(4)).toEqual(slotOf(ALICE, null));
  });

  test('of an empty slot stay while on their way up to the user of the slot above, as a log out moves the slots - and go when that user is in another', async() => {
    await write(3, slotOf(BOB));
    await write(4, slotOf(CAROL));
    storage.values.account1 = account(CAROL);
    storage.values.account2 = account(BOB);

    await AppStoragesManager.settleBotStoresOfEverySlot();

    expect(await read(3)).toEqual(slotOf(BOB));
    expect(await read(4)).toEqual({...slotOf(CAROL), webapp: {}, widgets: {}, transcriptions: {}});
  });

  test.each([
    ['of a slot signed in to are its user\'s, what was kept for nobody yet too: kept with the passcode on, it does not go to the user Web A gives the slot next', false],
    ['as the passcode goes off, are the users\' this client kept the slots for, read before Web A sees them again: a user Web A puts in a slot right then does not take them', true]
  ])('%s', async(_, readBefore) => {
    await write(3, slotOf(BOB, null));
    storage.values.account3 = account(BOB);
    let slots: Parameters<typeof AppStoragesManager.settleBotStoresOfEverySlot>[0];
    if(readBefore) {
      DeferredIsUsingPasscode.resolveDeferred(true);
      slots = await AppStoragesManager.readSlotsBeforeDecrypting();
      DeferredIsUsingPasscode.resolveDeferred(false);
      storage.values.account3 = account(DAN);
    }

    await AppStoragesManager.settleBotStoresOfEverySlot(slots);
    expect(await read(3)).toEqual(slotOf(BOB));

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
    await withPasscode({webapp: bobs.webapp, widgets: bobs.widgets, transcriptions: bobs.transcriptions}, async() => {
      storage.values.account4 = account(BOB);

      expect(await settle(worker(4, BOB))).toBe(true);

      expect(await readEncrypted()).toEqual([bobs.webapp, bobs.widgets, bobs.transcriptions]);
    });
  });

  test('kept for another user - the passcode went on before they could be settled: not read, and nothing goes', async() => {
    const alices = slotOf(ALICE);
    await withPasscode({webapp: alices.webapp, widgets: alices.widgets, transcriptions: alices.transcriptions}, async() => {
      storage.values.account4 = account(BOB);

      expect(await settle(worker(4, BOB))).toBe(false);

      expect(await readEncrypted()).toEqual([alices.webapp, alices.widgets, alices.transcriptions]);
    });
  });

  test('kept for another user, and not read at first: not taken for kept for nobody - what a write would read again later stays closed', async() => {
    const kept = {webapp: slotOf(ALICE).webapp, widgets: slotOf(BOB).widgets, transcriptions: slotOf(BOB).transcriptions};
    await withPasscode(kept, async() => {
      storage.values.account4 = account(BOB);
      const db = getDatabaseState(4);
      const encrypted = new IDBStorage(db, 'webapp__encrypted');
      await vi.waitFor(async() => expect(await encrypted.get(ENCRYPTED_ENTRY)).toBeDefined());
      (EncryptedStorageLayer.getInstance(db, 'webapp__encrypted') as any).data = undefined;
      const failed = failFirstRead('get', 'webapp__encrypted');

      const storages = worker(4, BOB);
      expect(await settle(storages)).toBe(false);
      expect(failed()).toBe(true);
      expect(await settle(storages)).toBe(false);
      expect(await readEncrypted()).toEqual([kept.webapp, kept.widgets, kept.transcriptions]);
    });
  });

  test('not read in a worker waiting for the passcode to be entered - and read once it is', async() => {
    await withBobsPasscode(async() => {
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

      expect(await read(4)).toEqual({webapp: {}, widgets: {}, transcriptions: {}, session: {}, users: {}});
      expect(await readEncrypted()).toEqual([bobs.webapp, bobs.widgets, bobs.transcriptions]);
    });
  });

  test('made the user\'s in the clear once the passcode is turned off in the worker', async() => {
    const bobs = slotOf(BOB, null);
    await withPasscode({webapp: bobs.webapp, widgets: bobs.widgets, transcriptions: bobs.transcriptions}, async() => {
      storage.values.account4 = account(BOB);
      const storages = worker(4, BOB);
      expect(await settle(storages)).toBe(true);

      DeferredIsUsingPasscode.resolveDeferred(stored.isUsingPasscode = false);
      EncryptionKeyStore.save(null);
      await write(4, {webapp: bobs.webapp, widgets: bobs.widgets, transcriptions: bobs.transcriptions});

      expect(await settle(storages)).toBe(true);
      const slot = await read(4);
      expect([slot.webapp, slot.widgets, slot.transcriptions]).toEqual([slotOf(BOB).webapp, slotOf(BOB).widgets, slotOf(BOB).transcriptions]);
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

  async function signedIn(accountNumber: ActiveAccountNumber, userId: number) {
    await write(accountNumber, slotOf(userId));
    storage.values[`account${accountNumber}`] = account(userId);
    return managersOf(accountNumber, userId);
  }

  test('acting for the next user before the slot holds them', async() => {
    await write(2, slotOf(ALICE));
    const {bots, widgets} = managersOf(2, BOB);

    expect(await bots.readBotDeviceStorage(BOT_ID, 'token')).toBeUndefined();
    await expect(widgets.getWidgetStorage(PEER_ID, MID)).rejects.toMatchObject({type: 'STORAGE_OFFLINE'});
    expect(await widgets.getWidgetHeights()).toBeUndefined();

    storage.values.account2 = account(BOB);
    expect(await bots.readBotDeviceStorage(BOT_ID, 'token')).toBeUndefined();
    expect(await bots.readBotInternalStorage(BOT_ID, 'locationPermission')).toBeUndefined();
    expect(await widgets.getWidgetStorage(PEER_ID, MID)).toBeUndefined();
    expect(await widgets.getWidgetHeights()).toBeUndefined();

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
    const alices = managersOf(2, ALICE);
    expect(await alices.bots.readBotDeviceStorage(BOT_ID, 'token')).toBe(`token-of-${ALICE}`);
    expect(await alices.widgets.getWidgetStorage(PEER_ID, MID)).toEqual({visitor: `${ALICE}`});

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

    storage.values.account1 = account(DAN);
    (bots.appStoragesManager as any).rootScope.myId = DAN;

    expect(await bots.readBotDeviceStorage(BOT_ID, 'token')).toBeUndefined();
    expect(await widgets.getWidgetStorage(PEER_ID, MID)).toBeUndefined();
    const {webapp, widgets: widgetsKept} = await read(1);
    expect({webapp, widgets: widgetsKept}).toEqual({webapp: {[STORE_OWNER_KEY]: DAN}, widgets: {[STORE_OWNER_KEY]: DAN}});
  });

  test('a Mini App\'s write for the user before, waiting for its first check as another user is signed in through the managers, does not reach the store', async() => {
    const {bots} = await signedIn(1, ALICE);

    const release = holdWebLock(SLOTS_SHIFT_LOCK, 'exclusive');
    const alicesWrite = bots.writeBotDeviceStorage(BOT_ID, 'theme', 'alices');
    await vi.waitFor(async() => expect(!!(await navigator.locks.query()).pending?.some(({name}) => name === SLOTS_SHIFT_LOCK)).toBe(true));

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
    await write(1, slotOf(ALICE));
    const {widgets} = managersOf(1, ALICE);
    await widgets.clearWidgetStorage();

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

    storage.values.account1 = account(DAN);
    (widgets.appStoragesManager as any).rootScope.myId = DAN;
    expect(await widgets.getWidgetStorage(PEER_ID, sending)).toBeUndefined();
    widgets.onWidgetMessageSent(PEER_ID, sending, MID + 5);

    expect(await widgets.getWidgetStorage(PEER_ID, MID + 5)).toBeUndefined();
    expect((await read(1)).widgets).not.toHaveProperty(makeFullMid(PEER_ID, MID + 5));
  });

  test('a deletion by the next user signed in through the managers takes what their store keeps, not what the one before had', async() => {
    const {widgets} = await signedIn(1, ALICE);
    await widgets.deletePeerWidgetStorage(PEER_ID + 1);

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

  function deleteOthers(widgets: AppWidgetsManager, count: number) {
    return Promise.all(Array.from({length: count}, (_, i) => widgets.deleteWidgetStorage(PEER_ID, [MID + 1 + i])));
  }

  test('a read that comes while the deletions that waited for the store run waits for them: it finds nothing of what they take', async() => {
    const {widgets} = await signedIn(2, BOB);
    await whileSlotsUnreadable(() => widgets.deletePeerWidgetStorage(PEER_ID));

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
      expect(await widgets.clearWidgetStorage()).toBe(false);
      await deleteOthers(widgets, 150);
    });

    expect(await widgets.getWidgetStorage(PEER_ID, MID)).toBeUndefined();
    expect((await read(2)).widgets).toEqual({[STORE_OWNER_KEY]: BOB});
    expect(await widgets.clearWidgetStorage()).toBe(true);
  });

  test('"Clear cache" takes what is on the disk also once a read of the store failed in this worker, and what it never read', async() => {
    const {widgets} = await signedIn(2, BOB);
    expect(await widgets.getWidgetStorage(PEER_ID, MID)).toEqual({visitor: `${BOB}`});
    // * a read is asked once more before the store is turned off
    const failed = failFirstRead('get', 'widgets', 2);
    expect(await widgets.getWidgetStorage(PEER_ID, MID + 1)).toBeUndefined();
    expect(failed()).toBe(true);
    await write(2, {widgets: {[makeFullMid(PEER_ID, MID + 2)]: {values: {visitor: 'another worker'}}}});

    await widgets.clearWidgetStorage();

    expect((await read(2)).widgets).toEqual({[STORE_OWNER_KEY]: BOB});
  });

  test('"Clear cache" with the passcode on takes what a move into the encrypted store left in the clear too', async() => {
    await withBobsPasscode(async(bobs) => {
      await write(4, {widgets: {[makeFullMid(PEER_ID, MID + 1)]: {values: {visitor: 'left'}}}});
      const failed = failFirstRead('getAllEntries', 'widgets');
      const {widgets} = managersOf(4, BOB);
      expect(await widgets.getWidgetStorage(PEER_ID, MID)).toEqual({visitor: `${BOB}`});
      expect(failed()).toBe(true);

      await widgets.clearWidgetStorage();

      expect(await store(4, 'widgets__encrypted').get(ENCRYPTED_ENTRY)).toBeUndefined();
      expect((await read(4)).widgets).toEqual({});
      expect(await readEncrypted()).toEqual([bobs.webapp, {}, bobs.transcriptions]);
    });
  });

  test('"Clear cache" with the passcode on: a save of the store on its way as it comes writes nothing of what it took', async() => {
    await withBobsPasscode(async() => {
      const {widgets} = managersOf(4, BOB);
      expect(await widgets.getWidgetStorage(PEER_ID, MID)).toEqual({visitor: `${BOB}`});

      const another = makeFullMid(PEER_ID, MID + 1);
      const encrypt = (EncryptedStorageLayer as any).encrypt;
      const encrypting = deferredPromise<void>();
      const goOn = deferredPromise<void>();
      let saving: Promise<unknown> | undefined;
      vi.spyOn(EncryptedStorageLayer as any, 'encrypt').mockImplementation((...args: unknown[]) => {
        const data = args[0] as Kept;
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

      const layers: Map<string, EncryptedStorageLayer<any>> = (EncryptedStorageLayer as any).instances;
      const clear = EncryptedStorageLayer.prototype.clear;
      let signingOut: Promise<void> | undefined;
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
      BOT_STORE_NAMES.forEach((storeName) => (EncryptedStorageLayer.getInstance(db, `${storeName}__encrypted`) as any).data = undefined);
      const {bots, widgets} = managersOf(4, BOB);

      expect(await widgets.getWidgetStorage(PEER_ID, MID)).toEqual({visitor: `${BOB}`});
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

describe('the transcriptions made on this device follow the slot\'s user, as the bots\' stores do', () => {
  function transcriptionsOf(accountNumber: ActiveAccountNumber, userId: number) {
    const storages = worker(accountNumber, userId);
    return new LocalTranscriptions(storages.getBotStore<LocalTranscriptionsRecords>('transcriptions'), {
      isChannel: () => false,
      getMessage: (): undefined => undefined,
      getUser: () => storages.getBotStoresUser(),
      settle: (userId) => storages.settleBotStore('transcriptions', userId, true),
      whileStoreStays: (task) => storages.whileBotStoreStays(task),
      lockName: `tweb-transcriptions-${accountNumber}`
    });
  }

  test('Web A gave Alice\'s slot to Bob: he reads none of hers - the same message of a chat both see - and they go from the disk', async() => {
    await write(2, slotOf(ALICE));
    storage.values.account2 = account(BOB);
    const bobs = transcriptionsOf(2, BOB);

    expect(await bobs.get(PEER_ID, MID)).toBeUndefined();
    expect((await read(2)).transcriptions).toEqual({[STORE_OWNER_KEY]: BOB});

    await bobs.set(PEER_ID, MID, {text: 'said to Bob'}, Date.now());
    expect(await bobs.get(PEER_ID, MID)).toEqual({text: 'said to Bob'});
    expect(await transcriptionsOf(2, BOB).get(PEER_ID, MID)).toEqual({text: 'said to Bob'});
  });

  test('nothing read or written while the slot does not hold the user; a deletion asked meanwhile goes once it does', async() => {
    await write(2, slotOf(BOB));
    const bobs = transcriptionsOf(2, BOB);

    expect(await bobs.get(PEER_ID, MID)).toBeUndefined();
    await bobs.set(PEER_ID, MID + 1, {text: 'too early'}, Date.now());
    await bobs.deletePeer(PEER_ID);
    expect(await read(2)).toEqual(slotOf(BOB));

    storage.values.account2 = account(BOB);
    expect(await bobs.get(PEER_ID, MID + 1)).toBeUndefined();
    expect((await read(2)).transcriptions).toEqual({
      [STORE_OWNER_KEY]: BOB,
      [TRANSCRIPTIONS_DELETED_KEY]: {user: BOB, at: {[`peer_${PEER_ID}`]: expect.any(Number)}}
    });
  });

  test('a store kept for the user still is read as it is, and "Clear cache" keeps whose it is', async() => {
    await write(2, slotOf(BOB));
    storage.values.account2 = account(BOB);
    const bobs = transcriptionsOf(2, BOB);
    expect(await bobs.get(PEER_ID, MID)).toEqual({text: `said to ${BOB}`, documentId: '5'});

    await bobs.clear();
    expect((await read(2)).transcriptions).toEqual({[STORE_OWNER_KEY]: BOB, [TRANSCRIPTIONS_CLEARED_KEY]: expect.any(Number)});
  });

  test('a write found the store its user\'s is on the disk before a sign-out moves the slots: it goes up with his store, never into the next one\'s moved under it', async() => {
    await signInThree();
    const bobs = transcriptionsOf(2, BOB);
    expect(await bobs.get(PEER_ID, MID)).toEqual({text: `said to ${BOB}`, documentId: '5'});

    const stored = (bobs as any).storage as AppStorage<any, any>;
    const set = stored.set.bind(stored);
    const reached = deferredPromise<void>();
    const goOn = deferredPromise<void>();
    vi.spyOn(stored, 'set').mockImplementationOnce(async(obj) => {
      reached.resolve();
      await goOn;
      return set(obj);
    });
    const writing = bobs.set(PEER_ID, MID + 1, {text: 'kept by Bob'}, Date.now());
    await reached;
    let done = false;
    const signedOut = signOutOfFirstSlot().then(() => done = true);
    await pause(20);
    expect(done).toBe(false);
    const reading = bobs.get(PEER_ID, MID);
    goOn.resolve();
    await withTimeout(Promise.all([writing, signedOut]), 1000);
    expect(done).toBe(true);

    expect((await read(1)).transcriptions).toEqual({
      ...slotOf(BOB).transcriptions,
      [makeFullMid(PEER_ID, MID + 1)]: {text: 'kept by Bob', startedAt: expect.any(Number)},
      [`index_${MID + 1}`]: makeFullMid(PEER_ID, MID + 1)
    });
    expect((await read(2)).transcriptions).toEqual(slotOf(CAROL).transcriptions);
    expect(await withTimeout(reading, 1000, 'waits')).toBeUndefined();
  });

  test('Web A gave Alice\'s slot to Bob and back before her worker heard of it: she reads none of what Bob\'s worker kept, and writes nothing into his store', async() => {
    await write(2, slotOf(ALICE));
    storage.values.account2 = account(ALICE);
    const alices = transcriptionsOf(2, ALICE);
    expect(await alices.get(PEER_ID, MID)).toEqual({text: `said to ${ALICE}`, documentId: '5'});

    await store(2, 'transcriptions').clear();
    await write(2, {transcriptions: {[STORE_OWNER_KEY]: BOB, [makeFullMid(PEER_ID, MID + 1)]: {text: 'said to Bob'}}});

    expect(await alices.get(PEER_ID, MID + 1)).toBeUndefined();
    await alices.set(PEER_ID, MID + 2, {text: 'kept by Alice'}, Date.now());
    expect((await read(2)).transcriptions).toEqual({
      [STORE_OWNER_KEY]: ALICE,
      [makeFullMid(PEER_ID, MID + 2)]: {text: 'kept by Alice', startedAt: expect.any(Number)},
      [`index_${MID + 2}`]: makeFullMid(PEER_ID, MID + 2)
    });
  });

  test('a write the disk refused once fails no deletion after it: what is written later lands', async() => {
    await write(2, slotOf(BOB));
    storage.values.account2 = account(BOB);
    const bobs = transcriptionsOf(2, BOB);
    expect(await bobs.get(PEER_ID, MID)).toEqual({text: `said to ${BOB}`, documentId: '5'});

    const save = IDBStorage.prototype.save;
    let refused = false;
    vi.spyOn(IDBStorage.prototype, 'save').mockImplementation(function(this: IDBStorage<any>, ...args: unknown[]) {
      if(!refused && (this as any).storeName === 'transcriptions') {
        refused = true;
        return Promise.reject(new Error('the disk refused it'));
      }

      return (save as any).apply(this, args);
    } as any);
    await bobs.set(PEER_ID, MID + 1, {text: 'refused'}, Date.now());
    expect(refused).toBe(true);

    await bobs.cutOffChannel(PEER_ID, 0);
    await bobs.set(PEER_ID, MID + 2, {text: 'kept'}, Date.now());
    expect((await read(2)).transcriptions).toHaveProperty(makeFullMid(PEER_ID, MID + 2), {text: 'kept', startedAt: expect.any(Number)});
  });

  test('a sign-out asked while a read settles the store, the slots held, waits for it: the store is not settled under a second hold of the slots', async() => {
    await signInThree();
    const bobs = transcriptionsOf(2, BOB);
    const context: LocalTranscriptionsContext = (bobs as any).context;
    const settleStore = context.settle;
    const reached = deferredPromise<void>();
    const goOn = deferredPromise<void>();
    context.settle = async(userId) => {
      reached.resolve();
      await goOn;
      return settleStore(userId);
    };
    const reading = bobs.get(PEER_ID, MID);
    await reached;
    const signedOut = signOutOfFirstSlot();
    await pause(20);
    goOn.resolve();
    expect(await withTimeout(reading, 1000, 'waits')).toEqual({text: `said to ${BOB}`, documentId: '5'});
    expect(await withTimeout(signedOut.then(() => 'done'), 1000, 'waits')).toBe('done');
  });

  test('"Clear cache" in one worker of the slot: a transcription another worker started before it is not written back', async() => {
    await write(2, slotOf(BOB));
    storage.values.account2 = account(BOB);
    const transcribing = transcriptionsOf(2, BOB);
    const clearing = transcriptionsOf(2, BOB);
    const startedAt = Date.now() - 1000;
    expect(await transcribing.get(PEER_ID, MID)).toEqual({text: `said to ${BOB}`, documentId: '5'});

    await clearing.clear();
    await transcribing.set(PEER_ID, MID + 1, {text: 'started before'}, startedAt);
    expect((await read(2)).transcriptions).toEqual({[STORE_OWNER_KEY]: BOB, [TRANSCRIPTIONS_CLEARED_KEY]: expect.any(Number)});
  });
});

function tryDecrypting(bytes: Uint8Array, key: CryptoKey) {
  try {
    return decryptForTest(bytes, key);
  } catch(err) {
    return 'not readable with the key';
  }
}
