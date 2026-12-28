// @vitest-environment ./src/tests/domEnv.ts
import {beforeAll, describe, expect, it} from 'vitest';
import {IDBKeyRange, indexedDB} from 'fake-indexeddb';
import WalletVault, {
  createWalletJournalStore,
  rewrapWalletStorageKey,
  sealWalletStorage,
  unsealWalletStorageKey,
  WALLET_DATABASE,
  WALLET_JOURNAL_DATABASE,
  WalletCustodyRecord,
  WalletVaultExistsError,
  WalletVaultLockedError
} from '@lib/wallet/vault';
import IDBStorage from '@lib/files/idb';
import DeferredIsUsingPasscode from '@lib/passcode/deferredIsUsingPasscode';
import EncryptionKeyStore from '@lib/passcode/keyStore';
import {installWebLocks} from '@/tests/helpers/webLocks';

beforeAll(async() => {
  (globalThis as any).indexedDB = indexedDB;
  (globalThis as any).IDBKeyRange = IDBKeyRange;
  // * fake-indexeddb returns typed arrays from node's realm, which jsdom's own `Uint8Array` disowns
  (globalThis as any).Uint8Array = new TextEncoder().encode('').constructor;
  await import('@lib/polyfill');
  installWebLocks();
});

describe('WalletVault', () => {
  it('makes one vault when two tabs make it at once, and the secrets of the first stay readable', async() => {
    const userId = 777001;
    const first = new WalletVault(userId);
    const second = new WalletVault(userId);

    const results = await Promise.allSettled([
      first.create({kind: 'passcode', passcode: '1111'}),
      second.create({kind: 'passcode', passcode: '2222'})
    ]);

    expect(results[0].status).toBe('fulfilled');
    expect(results[1].status).toBe('rejected');
    expect((results[1] as PromiseRejectedResult).reason).toBeInstanceOf(WalletVaultExistsError);

    await first.storeSecret('secret', new Uint8Array([1, 2, 3]));
    expect(await second.unlock('2222')).toBe(false);
    expect(await second.unlock('1111')).toBe(true);
    expect(Array.from(await second.readSecret('secret'))).toEqual([1, 2, 3]);
  }, 30e3);

  it('adds a passcode to a vault that had none, every secret still readable', async() => {
    const userId = 777003;
    const vault = new WalletVault(userId);
    await vault.create({kind: 'device'});
    await vault.storeSecret('a', new Uint8Array([1, 2]));
    await vault.storeSecret('b', new Uint8Array([3, 4, 5]));

    expect(await vault.addPasscode('4321')).toBe(true);
    expect(Array.from(await vault.readSecret('a'))).toEqual([1, 2]);

    const other = new WalletVault(userId);
    expect(await other.getKind()).toBe('passcode');
    expect(await other.unlockSilently()).toBe(false);
    expect(await other.unlock('0000')).toBe(false);
    expect(await other.unlock('4321')).toBe(true);
    expect(Array.from(await other.readSecret('b'))).toEqual([3, 4, 5]);
    expect(await other.addPasscode('1111')).toBe(false);
  }, 30e3);

  it('finishes what was under way as it was locked, and keeps no key of it', async() => {
    const vault = new WalletVault(777011);
    const lockedDuring = async(work: Promise<unknown>) => {
      vault.lock();
      await work;
      return vault.isUnlocked();
    };

    expect(await lockedDuring(vault.create({kind: 'device'}))).toBe(false);
    expect(await lockedDuring(vault.addPasscode('1111'))).toBe(false);
    expect(await lockedDuring(vault.changePasscode('1111', '2222'))).toBe(false);
    expect(await lockedDuring(vault.unlock('2222'))).toBe(false);
    expect(await vault.unlock('2222')).toBe(true);
  }, 30e3);

  it('locks a tab that still holds the key another tab replaced, instead of sealing under it', async() => {
    const userId = 777004;
    const first = new WalletVault(userId);
    const second = new WalletVault(userId);
    await first.create({kind: 'device'});
    expect(await second.unlockSilently()).toBe(true);
    await first.storeSecret('a', new Uint8Array([7]));

    expect(await first.addPasscode('2468')).toBe(true);
    await expect(second.storeSecret('b', new Uint8Array([8]))).rejects.toBeInstanceOf(WalletVaultLockedError);
    expect(second.isUnlocked()).toBe(false);
    expect(await second.unlock('2468')).toBe(true);
    expect(Array.from(await second.readSecret('a'))).toEqual([7]);
  }, 30e3);

  it('takes a passcode again after one whose move to the new key stopped half-way', async() => {
    const userId = 777005;
    const vault = new WalletVault(userId);
    await vault.create({kind: 'device'});
    await vault.storeSecret('a', new Uint8Array([1]));
    await vault.storeSecret('b', new Uint8Array([2]));

    const storage = (vault as any).storage;
    const save = storage.save.bind(storage);
    let switched = false;
    storage.save = (key: any, value: any, store: string) => {
      if(store === 'vault') switched = true;
      else if(switched && store === 'secrets') return Promise.reject(new Error('gone'));
      return save(key, value, store);
    };
    expect(await vault.addPasscode('1111')).toBe(true);
    storage.save = save;

    expect(await vault.changePasscode('1111')).toBe(true);

    storage.save = (key: any, value: any, store: string) => store === 'vault' ? Promise.reject(new Error('gone')) : save(key, value, store);
    await expect(vault.addPasscode('3333')).rejects.toThrow('gone');
    storage.save = save;
    const device = new WalletVault(userId);
    expect(await device.unlockSilently()).toBe(true);
    expect(Array.from(await device.readSecret('a'))).toEqual([1]);
    expect(Array.from(await device.readSecret('b'))).toEqual([2]);

    expect(await vault.addPasscode('2222')).toBe(true);
    const other = new WalletVault(userId);
    expect(await other.unlock('2222')).toBe(true);
    expect(Array.from(await other.readSecret('a'))).toEqual([1]);
    expect(Array.from(await other.readSecret('b'))).toEqual([2]);
  }, 30e3);

  describe('fifteen minutes on by the clock, the timer held up by the device\'s sleep', () => {
    const MINUTE = 60e3;
    const sleep = (ms: number) => {
      const wokenAt = Date.now() + ms;
      vi.spyOn(Date, 'now').mockReturnValue(wokenAt);
    };
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('asks for the passcode again', async() => {
      const vault = new WalletVault(777008);
      await vault.create({kind: 'passcode', passcode: '1111'});
      await vault.storeSecret('a', new Uint8Array([1]));

      sleep(14 * MINUTE);
      expect(Array.from(await vault.readSecret('a'))).toEqual([1]);

      sleep(MINUTE);
      await expect(vault.readSecret('a')).rejects.toBeInstanceOf(WalletVaultLockedError);
      expect(vault.isUnlocked()).toBe(false);
      expect(await vault.unlockSilently()).toBe(false);
      expect(await vault.unlock('1111')).toBe(true);
      expect(Array.from(await vault.readSecret('a'))).toEqual([1]);
    }, 30e3);

    it('lets a read begun before finish', async() => {
      const vault = new WalletVault(777009);
      await vault.create({kind: 'passcode', passcode: '1111'});
      await vault.storeSecret('a', new Uint8Array([1]));

      const reading = vault.readSecret('a');
      sleep(15 * MINUTE);
      expect(vault.isUnlocked()).toBe(false);
      expect(Array.from(await reading)).toEqual([1]);
    }, 30e3);

    it('opens a vault without a passcode with nothing asked', async() => {
      const vault = new WalletVault(777010);
      await vault.create({kind: 'device'});
      await vault.storeSecret('a', new Uint8Array([1]));

      sleep(15 * MINUTE);
      expect(await vault.unlockSilently()).toBe(true);
      expect(Array.from(await vault.readSecret('a'))).toEqual([1]);
    }, 30e3);
  });

  it('leaves no account\'s key behind when every account is logged out at once', async() => {
    const vaults = [new WalletVault(777006), new WalletVault(777007)];
    for(const vault of vaults) {
      await vault.create({kind: 'device'});
      await vault.storeSecret('a', new Uint8Array([3]));
    }

    await WalletVault.wipeAll();
    for(const vault of vaults) {
      const fresh = new WalletVault(vault.ownerId);
      expect(await fresh.getKind()).toBeUndefined();
      expect(await fresh.hasSecret('a')).toBe(false);
    }
  }, 30e3);

  it('never makes a vault over one that is there', async() => {
    const userId = 777002;
    const vault = new WalletVault(userId);
    await vault.create({kind: 'passcode', passcode: '1111'});
    await expect(vault.create({kind: 'passcode', passcode: '3333'})).rejects.toBeInstanceOf(WalletVaultExistsError);
    expect(await new WalletVault(userId).unlock('1111')).toBe(true);
  }, 30e3);
});

describe('WalletVault under the client\'s passcode', () => {
  const ADDRESS = 'UQ-the-wallet-address-of-the-user';
  const RECIPIENT = 'UQ-the-recipient-of-the-last-transfer';
  const wallet = new IDBStorage(WALLET_DATABASE, 'custody');
  const journal = new IDBStorage(WALLET_JOURNAL_DATABASE, 'journal');
  const readable = async() => {
    const values = [
      ...(await wallet.getAll('custody')),
      ...(await wallet.getAll('secrets')),
      ...(await journal.getAll())
    ];
    return JSON.stringify(values, (key, value) => value instanceof Uint8Array ? new TextDecoder().decode(value) : value);
  };

  const isOn = async() => true;
  const makePasscodeKey = () => crypto.subtle.generateKey({name: 'AES-GCM', length: 256}, true, ['encrypt', 'decrypt']);
  const setPasscode = (key: CryptoKey | null) => {
    DeferredIsUsingPasscode.resolveDeferred(!!key);
    EncryptionKeyStore.save(key);
  };

  const record = (userId: number, recordId: string): WalletCustodyRecord => ({
    recordId,
    address: ADDRESS + userId,
    anchorKey: 'anchor',
    signingKey: 'signing',
    secretRef: 'phrase',
    network: 'mainnet',
    date: 1
  });

  const payload = () => Array.from(new TextEncoder().encode(RECIPIENT + ' 5 GRAM'));
  const transfer = (recordId: string) => createWalletJournalStore().compareExchange({
    key: {recordId, slot: 'send'},
    replacement: {version: 1, payload: payload()}
  });
  const transferKeptByEngine = (recordId: string) => journal.save(recordId + '\0send', {version: 1, payload: payload()});

  afterEach(async() => {
    vi.restoreAllMocks();
    setPasscode(null);
    DeferredIsUsingPasscode.resolveDeferred(false);
    await WalletVault.wipeAll();
  });

  it('keeps nothing in the clear while it is on, and reads everything back', async() => {
    setPasscode(await makePasscodeKey());
    const vault = new WalletVault(777101);
    await vault.create({kind: 'device'});
    await vault.storeSecret('phrase', new TextEncoder().encode('the recovery phrase'));
    await vault.saveCustody(record(777101, 'r1'));
    expect(await readable()).not.toContain(ADDRESS);

    await transfer('r1');
    expect(await readable()).not.toContain(RECIPIENT);

    expect((await vault.getCustody()).address).toBe(ADDRESS + 777101);
    expect(new TextDecoder().decode(await vault.readSecret('phrase'))).toBe('the recovery phrase');
    expect((await createWalletJournalStore().load({recordId: 'r1', slot: 'send'})).version).toBe(1);
  }, 30e3);

  it('seals what was stored before it was turned on', async() => {
    const vault = new WalletVault(777102);
    await vault.create({kind: 'device'});
    await vault.storeSecret('phrase', new Uint8Array([1, 2, 3]));
    await vault.saveCustody(record(777102, 'r2'));
    await transferKeptByEngine('r2');
    expect(await readable()).toContain(ADDRESS);

    const passcodeKey = await makePasscodeKey();
    setPasscode(passcodeKey);
    await sealWalletStorage(passcodeKey, isOn);

    const stored = await readable();
    expect(stored).not.toContain(ADDRESS);
    expect(stored).not.toContain(RECIPIENT);
    expect((await vault.getCustody()).address).toBe(ADDRESS + 777102);
    expect(Array.from(await vault.readSecret('phrase'))).toEqual([1, 2, 3]);
  }, 30e3);

  it('turned off, leaves every record readable without it', async() => {
    const passcodeKey = await makePasscodeKey();
    setPasscode(passcodeKey);
    const vault = new WalletVault(777103);
    await vault.create({kind: 'device'});
    await vault.storeSecret('phrase', new Uint8Array([4, 5]));
    await vault.saveCustody(record(777103, 'r3'));

    await unsealWalletStorageKey(passcodeKey, async() => setPasscode(null));

    const other = new WalletVault(777103);
    expect(await other.unlockSilently()).toBe(true);
    expect(Array.from(await other.readSecret('phrase'))).toEqual([4, 5]);
    expect((await other.getCustody()).address).toBe(ADDRESS + 777103);
  }, 30e3);

  it('turned off, stays off for an unlock of another tab that resumes meanwhile', async() => {
    const passcodeKey = await makePasscodeKey();
    setPasscode(passcodeKey);
    const vault = new WalletVault(777114);
    await vault.saveCustody(record(777114, 'r14'));

    let isPasscodeOn = true;
    const turningOff = unsealWalletStorageKey(passcodeKey, async() => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      setPasscode(null);
      isPasscodeOn = false;
    });
    const sealing = sealWalletStorage(passcodeKey, async() => isPasscodeOn);
    await Promise.all([turningOff, sealing]);

    expect(await new WalletVault(777114).getCustody().then((custody) => custody.address, (err: Error) => err.message)).toBe(ADDRESS + 777114);
  }, 30e3);

  it('changed, opens with either passcode until the change is through, then with the new one', async() => {
    const [currentKey, nextKey] = [await makePasscodeKey(), await makePasscodeKey()];
    setPasscode(currentKey);
    const vault = new WalletVault(777104);
    await vault.create({kind: 'device'});
    await vault.saveCustody(record(777104, 'r4'));

    await rewrapWalletStorageKey(async() => currentKey, nextKey, async() => {
      for(const key of [currentKey, nextKey]) {
        setPasscode(key);
        expect((await new WalletVault(777104).getCustody()).address).toBe(ADDRESS + 777104);
      }
    });

    setPasscode(currentKey);
    await expect(new WalletVault(777104).getCustody()).rejects.toThrow();
    setPasscode(nextKey);
    expect((await new WalletVault(777104).getCustody()).address).toBe(ADDRESS + 777104);
  }, 30e3);

  it('takes one of two journal writes made at once from the same version, also without Web Locks', async() => {
    const locks = (navigator as any).locks;
    delete (navigator as any).locks;
    try {
      const store = createWalletJournalStore();
      const write = (text: string) => store.compareExchange({
        key: {recordId: 'r8', slot: 'send'},
        replacement: {version: 1, payload: Array.from(new TextEncoder().encode(text))}
      });

      const results = await Promise.all([write('first'), write('second')]);
      expect(results.map(({applied}) => applied).sort()).toEqual([false, true]);
    } finally {
      (navigator as any).locks = locks;
    }
  }, 30e3);

  const meanwhile = (method: 'get' | 'getAllEntries', action: () => Promise<unknown>) => {
    const original = IDBStorage.prototype[method] as (...args: any[]) => Promise<any>;
    let done: Promise<unknown>;
    const spy = vi.spyOn(IDBStorage.prototype, method).mockImplementationOnce(async function(this: IDBStorage<any>, ...args: any[]) {
      const read = await original.apply(this, args);
      done = action();
      return read;
    } as any);
    return {restore: () => spy.mockRestore(), done: () => done};
  };

  it('when turned on, keeps the storage key another tab has just made, and what it sealed with it', async() => {
    const passcodeKey = await makePasscodeKey();
    setPasscode(passcodeKey);
    const vault = new WalletVault(777109);
    const other = meanwhile('get', () => vault.saveCustody(record(777109, 'r9')));
    await sealWalletStorage(passcodeKey, isOn);
    other.restore();
    await other.done();

    expect((await new WalletVault(777109).getCustody()).address).toBe(ADDRESS + 777109);
  }, 30e3);

  it('when turned on, seals no transfer over a newer one written meanwhile', async() => {
    await transferKeptByEngine('r10');
    const passcodeKey = await makePasscodeKey();
    setPasscode(passcodeKey);
    const store = createWalletJournalStore();
    vi.spyOn(IDBStorage.prototype, 'getAllEntries').mockImplementationOnce(async() => []).mockImplementationOnce(async() => []);
    const other = meanwhile('getAllEntries', async() => {
      const exchanged = await store.compareExchange({key: {recordId: 'r10', slot: 'send'}, expectedVersion: 1, replacement: {version: 2, payload: [2]}});
      expect(exchanged.applied).toBe(true);
    });
    await sealWalletStorage(passcodeKey, isOn);
    other.restore();
    await other.done();

    expect((await store.load({recordId: 'r10', slot: 'send'})).version).toBe(2);
  }, 30e3);

  it('when turned on, brings back no secret deleted meanwhile', async() => {
    const vault = new WalletVault(777111);
    await vault.create({kind: 'device'});
    await vault.storeSecret('phrase', new Uint8Array([1]));
    const passcodeKey = await makePasscodeKey();
    setPasscode(passcodeKey);
    vi.spyOn(IDBStorage.prototype, 'getAllEntries').mockImplementationOnce(async() => []);
    const other = meanwhile('getAllEntries', () => vault.deleteSecret('phrase'));
    await sealWalletStorage(passcodeKey, isOn);
    other.restore();
    await other.done();

    expect(await vault.hasSecret('phrase')).toBe(false);
  }, 30e3);

  it('logging the last account out lets whoever signs in next store a wallet, with the passcode gone too', async() => {
    setPasscode(await makePasscodeKey());
    const vault = new WalletVault(777112);
    await vault.create({kind: 'device'});
    await vault.storeSecret('phrase', new Uint8Array([1]));
    await WalletVault.wipeAll();
    setPasscode(null);

    const next = new WalletVault(777113);
    await next.create({kind: 'device'});
    await next.storeSecret('phrase', new Uint8Array([2]));
    expect(Array.from(await next.readSecret('phrase'))).toEqual([2]);
  }, 30e3);

  it('changed in two tabs at once, opens with the passcode the last change left', async() => {
    const keys = [await makePasscodeKey(), await makePasscodeKey(), await makePasscodeKey()];
    let current = keys[0];
    setPasscode(current);
    await new WalletVault(777115).saveCustody(record(777115, 'r15'));

    const change = (next: CryptoKey) => rewrapWalletStorageKey(async() => current, next, async() => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      current = next;
    });
    await Promise.all([change(keys[1]), change(keys[2])]);

    setPasscode(current);
    expect((await new WalletVault(777115).getCustody()).address).toBe(ADDRESS + 777115);
  }, 30e3);

  it('changed before the wallet stored anything, opens what is stored during the change with the new passcode', async() => {
    const [currentKey, nextKey] = [await makePasscodeKey(), await makePasscodeKey()];
    setPasscode(currentKey);
    await rewrapWalletStorageKey(async() => currentKey, nextKey, async() => {
      void new WalletVault(777116).saveCustody(record(777116, 'r16'));
    });

    setPasscode(nextKey);
    await vi.waitFor(async() => expect((await new WalletVault(777116).getCustody())?.address).toBe(ADDRESS + 777116));
  }, 30e3);

  it('tells whether any account has a key here while it is locked', async() => {
    await WalletVault.wipeAll();
    expect(await WalletVault.holdsKeys()).toBe(false);

    const vault = new WalletVault(777120);
    await vault.create({kind: 'passcode', passcode: '1111'});
    expect(await WalletVault.holdsKeys()).toBe(false);
    await new IDBStorage(WALLET_DATABASE, 'secrets').save('777120_key', {version: 1});
    expect(await WalletVault.holdsKeys()).toBe(true);

    await WalletVault.wipeAll();
    expect(await WalletVault.holdsKeys()).toBe(false);
  }, 30e3);

  it('logging every account out leaves no transfer behind', async() => {
    await transferKeptByEngine('r5');
    expect(await journal.getAllKeys()).toHaveLength(1);

    await WalletVault.wipeAll();
    expect(await journal.getAllKeys()).toEqual([]);
  }, 30e3);

  it('logging one account out takes its wallet\'s transfers, and leaves another account\'s', async() => {
    await new WalletVault(777106).saveCustody(record(777106, 'r6'));
    await new WalletVault(777107).saveCustody(record(777107, 'r7'));
    await transferKeptByEngine('r6');
    await transferKeptByEngine('r7');

    await new WalletVault(777106).wipe();
    expect(await journal.getAllKeys()).toEqual(['r7\0send']);
  }, 30e3);
});
