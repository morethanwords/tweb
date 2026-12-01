/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import type {Database} from '@config/databases';
import IDBStorage from '@lib/files/idb';
import subtle from '@lib/crypto/subtle';
import EncryptionKeyStore from '@lib/passcode/keyStore';
import DeferredIsUsingPasscode from '@lib/passcode/deferredIsUsingPasscode';

/**
 * Where the wallet's recovery phrase lives on this device.
 *
 * Every secret is sealed with AES-256-GCM under its own random key K, and K is sealed under the device key D,
 * the way the desktop keyring does it. D never touches the disk in the clear:
 * - `passcode`: D is wrapped by a key derived from the wallet passcode (PBKDF2-SHA256), so reading a secret
 *   needs the passcode; an unwrapped D stays in memory for a while and is dropped on lock;
 * - `device`: D is a non-extractable CryptoKey kept in IndexedDB. Script on this origin can use it but never read
 *   its bytes; the browser still keeps the key material in the profile on disk, so this is no protection against
 *   anyone with the profile or the page — the user is warned when choosing it.
 *
 * Everything is keyed by the Telegram user, so accounts on one device never share a vault.
 *
 * Over that, the client's passcode (Settings → Passcode Lock), which encrypts what Telegram keeps on the device: once it
 * has been on, the records (`custody`, `secrets`) and the engine's journal are sealed under a storage key W, kept beside
 * them under the passcode's key while it is on and in the clear once it is off. Turning it on, off or changing it rewrites
 * that one entry and nothing else, so nothing sealed is ever left without a key that opens it.
 */

export type WalletVaultKind = 'passcode' | 'device';

type VaultHeader = {
  version: 1,
  kind: WalletVaultKind,
  /** passcode: PBKDF2 salt */
  salt?: Uint8Array,
  iterations?: number,
  /** passcode: iv || GCM_wrap(D) */
  wrapped?: Uint8Array,
  /** device: D itself, non-extractable */
  key?: CryptoKey,
  /** which D: it changes only when D is replaced (a passcode added later); a tab that holds another one is locked */
  keyId?: string
};

type SealedSecret = {
  version: 1,
  /** iv || GCM_D(K) */
  key: Uint8Array,
  /** iv || GCM_K(secret) */
  data: Uint8Array,
  /** while D is replaced: iv || GCM_D'(K), the key under the next D (`addPasscode`) */
  keyNext?: Uint8Array
};

export type WalletCustodyRecord = {
  recordId: string,
  /** the address the phrase derives, as the server serves it */
  address: string,
  /** words 1-12: fixes the address */
  anchorKey: string,
  /** words 13-24 (or the anchor for a 12-word phrase): the key the server knows as current */
  signingKey: string,
  secretRef: string,
  network: 'mainnet' | 'testnet',
  date: number,
  /** a key update this device sent and the chain has not settled yet */
  pendingRotation?: WalletPendingRotation,
  /** the key was updated and the backup not switched since: a second update waits for that */
  rotatedSinceBackup?: boolean,
  /** the key an update replaced, while the server still serves it after the chain confirmed the update */
  awaitingServerKey?: string
};

/**
 * The new phrase of a key update, kept as its own secret beside the record's until the chain settles the update:
 * then it becomes the record's secret, or it is dropped.
 */
export type WalletPendingRotation = {
  /** the engine record the new phrase is imported under */
  recordId: string,
  secretRef: string,
  /** the engine's journal operation the signed update went out as */
  operationId: string,
  /** the signing key the update installs */
  newSigningKey: string,
  /** unix seconds: the chain refuses the message after it */
  validUntil: number
};

type WalletStoreName = 'vault' | 'secrets' | 'custody';

export const WALLET_DATABASE: Database<WalletStoreName> = {
  name: 'tweb-wallet',
  version: 1,
  stores: [{name: 'vault'}, {name: 'secrets'}, {name: 'custody'}]
};

/** the engine's own journal database (`IndexedDbJournalStore`), the same one */
export const WALLET_JOURNAL_DATABASE: Database<'journal'> = {
  name: 'tweb-wallet-journal',
  version: 1,
  stores: [{name: 'journal'}]
};

/** W, in the `vault` store beside the headers: `wrappedNext` while the passcode is being changed */
type StorageKeyEntry = {raw: Uint8Array} | {wrapped: Uint8Array, wrappedNext?: Uint8Array};
type SealedRecord = {sealed: Uint8Array};
const STORAGE_KEY_ENTRY = 'storage';
const SEALED_STORES: WalletStoreName[] = ['custody', 'secrets'];

type JournalKey = {recordId: string, slot: string};
type JournalRecord = {version: number, payload: number[]};
type SealedJournalRecord = SealedRecord & {version: number};

const PBKDF2_ITERATIONS = 600_000;
const RETENTION = 15 * 60e3;
const AAD_PREFIX = 'tweb-wallet/v1/';

const textEncoder = new TextEncoder();

/**
 * Runs `task` holding the Web Lock `name`, which every tab of the origin shares; a tab that closes lets it go.
 * `ifAvailable`: when another holder has it, `task` does not run and nothing comes back. Without the Locks API the task
 * runs as it is.
 */
export function withTabsLock<T>(name: string, ifAvailable: boolean, task: () => Promise<T>): Promise<T | undefined> {
  const locks = typeof(navigator) !== 'undefined' ? navigator.locks : undefined;
  if(!locks) {
    return task();
  }

  return locks.request(name, {ifAvailable}, (lock) => lock ? task() : undefined);
}

function randomBytes(length: number) {
  return crypto.getRandomValues(new Uint8Array(length));
}

function concat(a: Uint8Array, b: Uint8Array) {
  const result = new Uint8Array(a.length + b.length);
  result.set(a, 0);
  result.set(b, a.length);
  return result;
}

async function seal(key: CryptoKey, data: Uint8Array, aad: string) {
  const iv = randomBytes(12);
  const encrypted = await subtle.encrypt({name: 'AES-GCM', iv, additionalData: textEncoder.encode(AAD_PREFIX + aad)}, key, data as BufferSource);
  return concat(iv, new Uint8Array(encrypted));
}

async function open(key: CryptoKey, sealed: Uint8Array, aad: string) {
  const decrypted = await subtle.decrypt({
    name: 'AES-GCM',
    iv: sealed.subarray(0, 12) as BufferSource,
    additionalData: textEncoder.encode(AAD_PREFIX + aad)
  }, key, sealed.subarray(12) as BufferSource);
  return new Uint8Array(decrypted);
}

/** opened with `key` from `sealed`, or from `next`, its sealing under the next key while one is being replaced */
async function openEither(key: CryptoKey, sealed: Uint8Array, next: Uint8Array, aad: string) {
  try {
    return await open(key, sealed, aad);
  } catch(err) {
    if(!next) throw err;
    return await open(key, next, aad).catch(() => {
      throw err;
    });
  }
}

/**
 * A secret's own key, under D: from its sealing, or from the one under the next D when an earlier `addPasscode`
 * switched to that D and stopped before it tidied this secret
 */
function openSecretKey(deviceKey: CryptoKey, sealed: SealedSecret, aad: string) {
  return openEither(deviceKey, sealed.key, sealed.keyNext, 'key/' + aad);
}

// * a record holds bytes (a secret's sealing): JSON keeps them as numbers. Read off the holder, not as handed to the
// * replacer: the app gives typed arrays a toJSON of its own (@lib/polyfill)
function serializeRecord(value: any) {
  return textEncoder.encode(JSON.stringify(value, function(this: any, key, v) {
    return this[key] instanceof Uint8Array ? {$bytes: Array.from(this[key] as Uint8Array)} : v;
  }));
}

function deserializeRecord(bytes: Uint8Array) {
  return JSON.parse(new TextDecoder().decode(bytes), (key, v) => Array.isArray(v?.$bytes) ? new Uint8Array(v.$bytes) : v);
}

function isSealedRecord(value: any): value is SealedRecord {
  return value?.sealed instanceof Uint8Array;
}

async function sealWith(key: CryptoKey, value: any, aad: string): Promise<SealedRecord> {
  return {sealed: await seal(key, serializeRecord(value), 'record/' + aad)};
}

/**
 * Every change to W's entry - the passcode turned on, off or changed, as a whole - and every write or deletion of a
 * record, one at a time across the tabs and the worker: no record is written in the clear past the sealing, none is
 * brought back by it, and W is put under one key at a time. Without Web Locks nothing keeps them apart, and no W is
 * made there: the records stay as the wallet stored them before the passcode reached them (`canSeal`)
 */
function withStorageLock<T>(task: () => Promise<T>) {
  return withTabsLock('tweb-wallet-storage', false, task) as Promise<T>;
}

const canSeal = () => typeof(navigator) !== 'undefined' && !!navigator.locks;

function openStorageKey(entry: StorageKeyEntry, passcodeKey: CryptoKey) {
  if('raw' in entry) {
    return entry.raw;
  }

  if(!passcodeKey) {
    throw new Error('WALLET_STORAGE_LOCKED');
  }

  return openEither(passcodeKey, entry.wrapped, entry.wrappedNext, STORAGE_KEY_ENTRY);
}

/**
 * W, made when there is none - in one transaction with the check that there is none, so it is made once also where Web
 * Locks are not there to keep two writers apart: the one that lost takes the winner's
 */
async function makeStorageKey(storage: IDBStorage<typeof WALLET_DATABASE>, passcodeKey: CryptoKey) {
  const made: StorageKeyEntry = {wrapped: await seal(passcodeKey, randomBytes(32), STORAGE_KEY_ENTRY)};
  return await storage.update<StorageKeyEntry>(STORAGE_KEY_ENTRY, (current) => current ? undefined : made, 'vault') ?? made;
}

/** W, made the first time something is stored with the passcode on */
async function getStorageKey(storage: IDBStorage<typeof WALLET_DATABASE>, canMake?: boolean) {
  const passcodeKey = EncryptionKeyStore.getUndeferred();
  let entry = await storage.get<StorageKeyEntry>(STORAGE_KEY_ENTRY, 'vault');
  if(!entry) {
    if(!canMake || !passcodeKey || !DeferredIsUsingPasscode.isUsingPasscodeUndeferred() || !canSeal()) {
      return;
    }

    entry = await makeStorageKey(storage, passcodeKey);
  }

  return importAesKey(await openStorageKey(entry, passcodeKey));
}

/**
 * `value`, read from the entry `name` a moment ago, sealed in its place - only while it is still that in the same
 * transaction: what was written there meanwhile (a newer journal version) or deleted (a key forgotten, a logout) stays
 */
function sealInPlace(target: IDBStorage<any>, storeName: string, name: string, value: any, sealed: any) {
  const read = new TextDecoder().decode(serializeRecord(value));
  return target.update(name, (current) => {
    return current !== undefined && new TextDecoder().decode(serializeRecord(current)) === read ? sealed : undefined;
  }, storeName);
}

async function sealRecord<T>(storage: IDBStorage<typeof WALLET_DATABASE>, value: T, aad: string) {
  const key = await getStorageKey(storage, true);
  return key ? sealWith(key, value, aad) : value;
}

/** an older one may be in the clear */
async function openRecord<T>(storage: IDBStorage<typeof WALLET_DATABASE>, value: T | SealedRecord, aad: string): Promise<T> {
  if(!isSealedRecord(value)) {
    return value;
  }

  const key = await getStorageKey(storage);
  if(!key) {
    throw new Error('WALLET_STORAGE_KEY_MISSING');
  }

  return deserializeRecord(await open(key, value.sealed, 'record/' + aad));
}

const journalEntryName = ({recordId, slot}: JournalKey) => recordId + '\0' + slot;

/**
 * The engine's journal (`JournalStoreHost`) over its own database and entries, the payload sealed as the records are,
 * the version in the clear beside it: a compare and the exchange it allows are one transaction, as the engine's own
 * store makes them
 */
export function createWalletJournalStore() {
  const storage = new IDBStorage(WALLET_DATABASE, 'vault');
  const journal = new IDBStorage(WALLET_JOURNAL_DATABASE, 'journal');
  const open = (name: string, value: JournalRecord | SealedJournalRecord) => {
    return value && openRecord<JournalRecord>(storage, value, 'journal/' + name);
  };

  return {
    load: async(key: JournalKey) => {
      const name = journalEntryName(key);
      return open(name, await journal.get<JournalRecord | SealedJournalRecord>(name));
    },
    compareExchange: async({key, expectedVersion, replacement}: {key: JournalKey, expectedVersion?: number, replacement: JournalRecord}) => {
      const name = journalEntryName(key);
      const record: JournalRecord = {version: replacement.version, payload: [...replacement.payload]};
      const current = await withStorageLock(async() => {
        const stored = {version: record.version, ...await sealRecord(storage, record, 'journal/' + name)};
        return journal.update<JournalRecord | SealedJournalRecord>(name, (current) => {
          return current?.version === expectedVersion ? stored : undefined;
        });
      });

      return current?.version === expectedVersion ?
        {applied: true, current: record} :
        {applied: false, current: await open(name, current)};
    }
  };
}

/**
 * The passcode turned on with `passcodeKey`, or the client unlocked with it: W goes under it (made, if there is none),
 * and whatever is still in the clear - stored before, or while it was being turned on - is sealed. Only while it is on
 * (`isPasscodeOn`, asked once the flows before have finished): an unlock that resumes after another tab turned the
 * passcode off must not put W under a key nothing makes again
 */
export function sealWalletStorage(passcodeKey: CryptoKey, isPasscodeOn: () => Promise<boolean>) {
  const storage = new IDBStorage(WALLET_DATABASE, 'vault');
  const journal = new IDBStorage(WALLET_JOURNAL_DATABASE, 'journal');
  return withStorageLock(async() => {
    if(!canSeal() || !(await isPasscodeOn())) {
      return;
    }

    const entry = await storage.get<StorageKeyEntry>(STORAGE_KEY_ENTRY, 'vault') ?? await makeStorageKey(storage, passcodeKey);
    const raw = await openStorageKey(entry, passcodeKey);
    if('raw' in entry) {
      // * the same W, under the passcode now: whatever else writes it meanwhile writes this W too
      await storage.save(STORAGE_KEY_ENTRY, {wrapped: await seal(passcodeKey, raw, STORAGE_KEY_ENTRY)}, 'vault');
    }

    const key = await importAesKey(raw);
    for(const storeName of SEALED_STORES) {
      for(const [name, value] of await storage.getAllEntries(storeName)) {
        if(typeof(name) !== 'string' || isSealedRecord(value)) continue;
        await sealInPlace(storage, storeName, name, value, await sealWith(key, value, storeName + '/' + name));
      }
    }

    for(const [name, value] of await journal.getAllEntries()) {
      if(typeof(name) !== 'string' || isSealedRecord(value)) continue;
      const record = value as JournalRecord;
      await sealInPlace(journal, 'journal', name, record, {version: record.version, ...await sealWith(key, record, 'journal/' + name)});
    }
  });
}

/**
 * Turning the passcode off (`turnOff`): first W goes into the clear, in one write, and nothing goes on if it fails.
 * The records stay sealed under it, readable without a passcode - none of them is left behind under a key that is about
 * to go. The rest of turning it off runs under the same lock, so that no sealing puts W under that key meanwhile
 */
export function unsealWalletStorageKey<T>(passcodeKey: CryptoKey, turnOff: () => Promise<T>) {
  const storage = new IDBStorage(WALLET_DATABASE, 'vault');
  return withStorageLock(async() => {
    const entry = await storage.get<StorageKeyEntry>(STORAGE_KEY_ENTRY, 'vault');
    if(entry && !('raw' in entry)) {
      await storage.save(STORAGE_KEY_ENTRY, {raw: await openStorageKey(entry, passcodeKey)}, 'vault');
    }

    return turnOff();
  });
}

/**
 * Changing the passcode (`change`) from the key `getCurrentKey` gives, read once the changes before are through: W goes
 * under both keys first - made, if there is none yet - so that either opens it whichever way the change ends, then under
 * the next one only. The change runs between the two under the same lock, so another tab's change cannot come in between
 */
export function rewrapWalletStorageKey<T>(getCurrentKey: () => Promise<CryptoKey>, nextKey: CryptoKey, change: () => Promise<T>) {
  const storage = new IDBStorage(WALLET_DATABASE, 'vault');
  return withStorageLock(async() => {
    const currentKey = await getCurrentKey();
    const entry = await storage.get<StorageKeyEntry>(STORAGE_KEY_ENTRY, 'vault');
    let raw: Uint8Array;
    if(entry) {
      raw = await openStorageKey(entry, currentKey);
    } else if(canSeal()) {
      raw = randomBytes(32);
    }

    if(raw) {
      const wrapped = await seal(currentKey, raw, STORAGE_KEY_ENTRY);
      await storage.save(STORAGE_KEY_ENTRY, {wrapped, wrappedNext: await seal(nextKey, raw, STORAGE_KEY_ENTRY)}, 'vault');
    }

    const result = await change();
    if(raw) {
      // * failing, it stays under both: the next key opens it all the same
      await storage.save(STORAGE_KEY_ENTRY, {wrapped: await seal(nextKey, raw, STORAGE_KEY_ENTRY)}, 'vault').catch(() => {});
    }

    return result;
  });
}

function importAesKey(raw: Uint8Array, extractable = false) {
  return subtle.importKey('raw', raw as BufferSource, {name: 'AES-GCM'}, extractable, ['encrypt', 'decrypt']);
}

async function derivePasscodeKey(passcode: string, salt: Uint8Array, iterations: number) {
  const material = await subtle.importKey('raw', textEncoder.encode(passcode), 'PBKDF2', false, ['deriveKey']);
  return subtle.deriveKey(
    {name: 'PBKDF2', salt: salt as BufferSource, iterations, hash: 'SHA-256'},
    material,
    {name: 'AES-GCM', length: 256},
    false,
    ['encrypt', 'decrypt']
  );
}

function makeKeyId() {
  return Array.from(randomBytes(8), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Asks the browser to keep the wallet's storage: without it a key that only this device holds may be cleared when
 * the disk runs short. The browser decides; nothing to do when it says no.
 */
export function requestPersistentStorage() {
  if(typeof(navigator) !== 'undefined' && navigator.storage?.persist) {
    navigator.storage.persist().catch(() => {});
  }
}

export class WalletVaultLockedError extends Error {
  constructor() {
    super('WALLET_VAULT_LOCKED');
  }
}

/** `create` found a vault another tab made meanwhile: it is unlocked, never made again */
export class WalletVaultExistsError extends Error {
  constructor() {
    super('WALLET_VAULT_EXISTS');
  }
}

export default class WalletVault {
  private storage: IDBStorage<typeof WALLET_DATABASE>;
  private deviceKey: CryptoKey;
  /** the header's `keyId` of the D held */
  private deviceKeyId: string;
  private retentionTimeout: number;
  /** bumped on every lock: work that started before it must not store what it unwrapped */
  private epoch = 0;

  constructor(private userId: UserId) {
    this.storage = new IDBStorage(WALLET_DATABASE, 'vault');
  }

  private get vaultKey() {
    return '' + this.userId;
  }

  public get ownerId() {
    return this.userId;
  }

  private secretKey(secretRef: string) {
    return this.userId + ':' + secretRef;
  }

  /** every write of the header, in this tab and across the tabs, one at a time */
  private withHeaderLock<T>(task: () => Promise<T>) {
    return withTabsLock('tweb-wallet-vault:' + this.userId, false, task) as Promise<T>;
  }

  // * a missing entry reads as undefined; a failing database is an error, never "no vault" — that would
  // * overwrite the header or call a right passcode wrong
  private getHeader() {
    return this.storage.get<VaultHeader>(this.vaultKey, 'vault');
  }

  public async getKind(): Promise<WalletVaultKind | undefined> {
    return (await this.getHeader())?.kind;
  }

  public isUnlocked() {
    return !!this.deviceKey;
  }

  /**
   * Makes the device key and protects it, once: a vault that is there already (another tab made it) is refused
   * with `WalletVaultExistsError` and unlocked instead — replaced, the secrets sealed under its key would be lost.
   */
  public create(protection: {kind: 'passcode', passcode: string} | {kind: 'device'}) {
    // * two tabs that both found no vault would each make a device key, and the secrets the first stored under its
    // * key would be unreadable once the second replaced it: the header is checked again under the tabs' lock
    return this.withHeaderLock(async() => {
      if(await this.getHeader()) {
        throw new WalletVaultExistsError();
      }

      await this.createLocked(protection);
    });
  }

  private async createLocked(protection: {kind: 'passcode', passcode: string} | {kind: 'device'}) {
    let header: VaultHeader, deviceKey: CryptoKey;
    if(protection.kind === 'device') {
      deviceKey = await subtle.generateKey({name: 'AES-GCM', length: 256}, false, ['encrypt', 'decrypt']);
      header = {version: 1, kind: 'device', key: deviceKey, keyId: makeKeyId()};
    } else {
      const raw = randomBytes(32);
      const salt = randomBytes(16);
      const wrapKey = await derivePasscodeKey(protection.passcode, salt, PBKDF2_ITERATIONS);
      const wrapped = await seal(wrapKey, raw, 'wrap/' + this.vaultKey);
      deviceKey = await importAesKey(raw);
      raw.fill(0);
      header = {version: 1, kind: 'passcode', salt, iterations: PBKDF2_ITERATIONS, wrapped, keyId: makeKeyId()};
    }

    await this.storage.save(this.vaultKey, header, 'vault');
    this.setDeviceKey(deviceKey, header.keyId);
    requestPersistentStorage();
  }

  /**
   * `device` vaults open by themselves; a `passcode` vault needs the passcode and answers whether it was right.
   */
  public async unlock(passcode?: string): Promise<boolean> {
    const header = await this.getHeader();
    if(!header) {
      return false;
    }

    const epoch = this.epoch;
    let deviceKey: CryptoKey;
    if(header.kind === 'device') {
      deviceKey = header.key;
    } else {
      if(passcode === undefined) {
        return false;
      }

      const wrapKey = await derivePasscodeKey(passcode, header.salt, header.iterations);
      try {
        const raw = await open(wrapKey, header.wrapped, 'wrap/' + this.vaultKey);
        deviceKey = await importAesKey(raw);
        raw.fill(0);
      } catch(err) {
        return false;
      }
    }

    if(epoch !== this.epoch) {
      return false;
    }

    this.setDeviceKey(deviceKey, header.keyId);
    return true;
  }

  /**
   * Another passcode for a `passcode` vault, or none (`next` left out: the vault becomes a `device` one). Only the
   * device key's wrapping changes, in one write of the header: the secrets sealed under that key stay as they are.
   * Answers whether `current` was right.
   */
  public changePasscode(current: string, next?: string): Promise<boolean> {
    return this.withHeaderLock(() => this.changePasscodeLocked(current, next));
  }

  private async changePasscodeLocked(current: string, next?: string): Promise<boolean> {
    const header = await this.getHeader();
    if(header?.kind !== 'passcode') {
      return false;
    }

    const wrapKey = await derivePasscodeKey(current, header.salt, header.iterations);
    let raw: Uint8Array;
    try {
      raw = await open(wrapKey, header.wrapped, 'wrap/' + this.vaultKey);
    } catch(err) {
      return false;
    }

    try {
      let updated: VaultHeader;
      // * the same D, only wrapped another way: its id stays
      if(next === undefined) {
        updated = {version: 1, kind: 'device', key: await importAesKey(raw), keyId: header.keyId};
      } else {
        const salt = randomBytes(16);
        const nextWrapKey = await derivePasscodeKey(next, salt, PBKDF2_ITERATIONS);
        updated = {version: 1, kind: 'passcode', salt, iterations: PBKDF2_ITERATIONS, wrapped: await seal(nextWrapKey, raw, 'wrap/' + this.vaultKey), keyId: header.keyId};
      }

      const deviceKey = updated.key || await importAesKey(raw);
      await this.storage.save(this.vaultKey, updated, 'vault');
      this.setDeviceKey(deviceKey, updated.keyId);
      return true;
    } finally {
      raw.fill(0);
    }
  }

  /**
   * A passcode for a `device` vault, whose D cannot be wrapped (it is non-extractable): D is replaced by a new one.
   * Each step leaves every secret readable if the next fails: first each secret's key is sealed under the new D too,
   * then the header switches in one write, then the new sealing becomes the only one. Answers whether it was done.
   */
  public addPasscode(passcode: string): Promise<boolean> {
    return this.withHeaderLock(async() => {
      const header = await this.getHeader();
      if(header?.kind !== 'device') {
        return false;
      }

      const prefix = this.userId + ':';
      const own = async() => {
        const entries = (await this.storage.getAllEntries('secrets')).filter(([key]) => typeof(key) === 'string' && key.startsWith(prefix));
        return Promise.all(entries.map(async([key, value]) => {
          return [key, await openRecord<SealedSecret>(this.storage, value, 'secrets/' + key)] as [string, SealedSecret];
        }));
      };
      const raw = randomBytes(32);
      try {
        const nextKey = await importAesKey(raw);
        for(const [aad, sealed] of await own()) {
          const secretKey = await openSecretKey(header.key, sealed, aad);
          try {
            // * sealed under the current D as well: one an earlier move left readable through keyNext alone keeps a
            // * sealing the header still opens if this move stops too
            await this.saveRecord('secrets', aad, {
              ...sealed,
              key: await seal(header.key, secretKey, 'key/' + aad),
              keyNext: await seal(nextKey, secretKey, 'key/' + aad)
            });
          } finally {
            secretKey.fill(0);
          }
        }

        const salt = randomBytes(16);
        const wrapKey = await derivePasscodeKey(passcode, salt, PBKDF2_ITERATIONS);
        const updated: VaultHeader = {
          version: 1,
          kind: 'passcode',
          salt,
          iterations: PBKDF2_ITERATIONS,
          wrapped: await seal(wrapKey, raw, 'wrap/' + this.vaultKey),
          keyId: makeKeyId()
        };
        await this.storage.save(this.vaultKey, updated, 'vault');
        this.setDeviceKey(nextKey, updated.keyId);

        for(const [aad, sealed] of await own()) {
          if(!sealed.keyNext) continue;
          const {keyNext, ...rest} = sealed;
          await this.saveRecord('secrets', aad, {...rest, key: keyNext}).catch(() => {});
        }

        return true;
      } finally {
        raw.fill(0);
      }
    });
  }

  public async checkPasscode(passcode: string) {
    const header = await this.getHeader();
    if(header?.kind !== 'passcode') {
      return false;
    }

    const wrapKey = await derivePasscodeKey(passcode, header.salt, header.iterations);
    return open(wrapKey, header.wrapped, 'wrap/' + this.vaultKey).then((raw) => {
      raw.fill(0);
      return true;
    }, () => false);
  }

  /**
   * Opens a `device` vault without asking. A `passcode` vault stays locked until `unlock`.
   */
  public async unlockSilently() {
    if(this.deviceKey) {
      return true;
    }

    const kind = await this.getKind();
    return kind === 'device' ? this.unlock() : false;
  }

  private setDeviceKey(key: CryptoKey, keyId: string) {
    this.deviceKey = key;
    this.deviceKeyId = keyId;
    clearTimeout(this.retentionTimeout);
    this.retentionTimeout = self.setTimeout(() => this.lock(), RETENTION);
  }

  public lock() {
    clearTimeout(this.retentionTimeout);
    this.deviceKey = undefined;
    this.deviceKeyId = undefined;
    ++this.epoch;
  }

  // MARK: Secrets

  /**
   * Seals a secret under D and checks it reads back as it was before anything relies on it. Under the header's lock:
   * D replaced by another tab meanwhile (`addPasscode`) locks this one, a secret sealed under the old D would be lost.
   */
  public async storeSecret(secretRef: string, bytes: Uint8Array) {
    this.requireKey();
    return this.withHeaderLock(async() => {
      const deviceKey = await this.requireCurrentKey();
      const raw = randomBytes(32);
      const key = await importAesKey(raw);
      const aad = this.secretKey(secretRef);
      const sealed: SealedSecret = {
        version: 1,
        key: await seal(deviceKey, raw, 'key/' + aad),
        data: await seal(key, bytes, 'secret/' + aad)
      };
      raw.fill(0);
      await this.saveRecord('secrets', aad, sealed);

      const stored = await this.readSecret(secretRef);
      const same = stored.length === bytes.length && stored.every((byte, index) => byte === bytes[index]);
      stored.fill(0);
      if(!same) {
        throw new Error('WALLET_SECRET_WRITE_FAILED');
      }
    });
  }

  public async readSecret(secretRef: string): Promise<Uint8Array> {
    const deviceKey = this.requireKey();
    const aad = this.secretKey(secretRef);
    const sealed = await openRecord<SealedSecret>(this.storage, await this.storage.get<SealedSecret>(aad, 'secrets'), 'secrets/' + aad);
    if(!sealed) {
      throw new Error('WALLET_SECRET_MISSING');
    }

    let raw: Uint8Array;
    try {
      raw = await openSecretKey(deviceKey, sealed, aad);
    } catch(err) {
      // * another tab replaced D: the one held here is no longer the vault's
      if((await this.getHeader())?.keyId !== this.deviceKeyId) {
        this.lock();
        throw new WalletVaultLockedError();
      }

      throw err;
    }

    const key = await importAesKey(raw);
    raw.fill(0);
    return open(key, sealed.data, 'secret/' + aad);
  }

  /** sealed once the passcode has been on (see sealWalletStorage) */
  private saveRecord(storeName: 'secrets' | 'custody', name: string, value: SealedSecret | WalletCustodyRecord) {
    return withStorageLock(async() => {
      await this.storage.save(name, await sealRecord(this.storage, value, storeName + '/' + name), storeName);
    });
  }

  public deleteSecret(secretRef: string) {
    return withStorageLock(() => this.storage.delete(this.secretKey(secretRef), 'secrets'));
  }

  public async hasSecret(secretRef: string) {
    const sealed = await this.storage.get<SealedSecret>(this.secretKey(secretRef), 'secrets');
    return !!sealed;
  }

  private requireKey() {
    if(!this.deviceKey) {
      throw new WalletVaultLockedError();
    }

    return this.deviceKey;
  }

  /** the D held, once the header says it is still the vault's; otherwise this tab locks */
  private async requireCurrentKey() {
    const deviceKey = this.requireKey();
    if((await this.getHeader())?.keyId !== this.deviceKeyId) {
      this.lock();
      throw new WalletVaultLockedError();
    }

    return deviceKey;
  }

  // MARK: Custody

  public async getCustody() {
    return openRecord<WalletCustodyRecord>(this.storage, await this.storage.get<WalletCustodyRecord>(this.vaultKey, 'custody'), 'custody/' + this.vaultKey);
  }

  public saveCustody(record: WalletCustodyRecord) {
    return this.saveRecord('custody', this.vaultKey, record);
  }

  public deleteCustody() {
    return withStorageLock(() => this.storage.delete(this.vaultKey, 'custody'));
  }

  /**
   * A key of a wallet this account no longer uses: kept, since its phrase still opens whatever that wallet holds
   */
  public parkCustody(record: WalletCustodyRecord) {
    return this.saveRecord('custody', this.vaultKey + ':parked:' + record.recordId, record);
  }

  public deleteParkedCustody(recordId: string) {
    return withStorageLock(() => this.storage.delete(this.vaultKey + ':parked:' + recordId, 'custody'));
  }

  public async getParkedCustody(): Promise<WalletCustodyRecord[]> {
    const prefix = this.vaultKey + ':parked:';
    const entries = await this.storage.getAllEntries('custody');
    return Promise.all(entries.filter(([key]) => typeof(key) === 'string' && key.startsWith(prefix)).map(([key, value]) => {
      return openRecord<WalletCustodyRecord>(this.storage, value, 'custody/' + key);
    }));
  }

  /**
   * Forgets everything this user's wallet kept on the device
   */
  /** every account's keys on this device: the logout of all of them at once (the passcode lock's "forgot") */
  public static wipeAll() {
    const storage = new IDBStorage(WALLET_DATABASE, 'vault');
    return withStorageLock(() => Promise.all([
      ...(['vault', 'secrets', 'custody'] as WalletStoreName[]).map((name) => storage.clear(name)),
      // * the last transfer of every wallet, which the engine keeps after it is settled
      new IDBStorage(WALLET_JOURNAL_DATABASE, 'journal').clear()
    ]));
  }

  public wipe() {
    this.lock();
    return withStorageLock(() => this.wipeLocked());
  }

  private async wipeLocked() {
    const prefix = this.userId + ':';
    const keys = await this.storage.getAllKeys('secrets').catch((): IDBValidKey[] => []);
    const own = keys.filter((key) => typeof(key) === 'string' && key.startsWith(prefix)) as string[];
    if(own.length) {
      await this.storage.delete(own, 'secrets');
    }

    const custodyKeys = await this.storage.getAllKeys('custody').catch((): IDBValidKey[] => []);
    const ownCustody = custodyKeys.filter((key) => key === this.vaultKey || (typeof(key) === 'string' && key.startsWith(this.vaultKey + ':parked:'))) as string[];
    // * the journal of this account's wallets: by their records, which go next
    const records = [await this.getCustody().catch((): WalletCustodyRecord => undefined), ...await this.getParkedCustody().catch((): WalletCustodyRecord[] => [])];
    const recordIds = records.flatMap((record) => record ? [record.recordId, record.pendingRotation?.recordId].filter(Boolean) : []);
    const journal = new IDBStorage(WALLET_JOURNAL_DATABASE, 'journal');
    const journalNames = (await journal.getAllKeys().catch((): IDBValidKey[] => [])).filter((name) => {
      return typeof(name) === 'string' && recordIds.some((recordId) => name.startsWith(journalEntryName({recordId, slot: ''})));
    }) as string[];

    await Promise.all([
      ownCustody.length ? this.storage.delete(ownCustody, 'custody') : undefined,
      journalNames.length ? journal.delete(journalNames) : undefined,
      this.storage.delete(this.vaultKey, 'vault')
    ]);
  }
}
