import type {BroadcastEvents} from '@lib/rootScope';
import {LangPackDifference} from '@layer';
import {CommonDatabase, getCommonDatabaseState} from '@config/databases/state';
import {MOUNT_CLASS_TO} from '@config/debug';
import {SETTINGS_CHANNEL, SettingsChannelEvents, SettingsWritten, whilePasscodeStays} from '@config/broadcastChannel';
import underLock from '@helpers/underLock';
import {StateSettings} from '@config/state';
import copy from '@helpers/object/copy';
import deepEqual, {changedDeepPaths} from '@helpers/object/deepEqual';
import getDeepProperty from '@helpers/object/getDeepProperty';
import isObject from '@helpers/object/isObject';
import {DEEP_PATH_JOINER, joinDeepPath, splitDeepPath} from '@helpers/object/setDeepProperty';

import AppStorage from '@lib/storage';
import IDBStorage, {getIDBDatabaseName} from '@lib/files/idb';
import {BroadcastChannelWrapper, createBroadcastChannelWrapper} from '@lib/broadcastChannelWrapper';
import {ActiveAccountNumber} from '@lib/accounts/types';
import DeferredIsUsingPasscode from '@lib/passcode/deferredIsUsingPasscode';
import EncryptionKeyStore from '@lib/passcode/keyStore';
import EncryptedStorageLayer, {StorageLayer} from '@lib/encryptedStorageLayer';

export type PasscodeStorageValue = {
  /** A random salt per user prevents precomputed attacks. */
  verificationSalt: Uint8Array;
  /** Only verifies the passcode; the encryption hash is kept in memory alone. */
  verificationHash: Uint8Array;
  /** Derives the encryption key from the passcode, so the raw passcode is not passed between processes. */
  encryptionSalt: Uint8Array;
};

export type NotificationKey = BroadcastEvents['notification_cancel'];
export type PendingNotifications = Partial<Record<ActiveAccountNumber, NotificationKey[]>>;
type PendingNotificationsCount = Partial<Record<ActiveAccountNumber, number>>;

export const PASSCODE_ENABLED_KEY = joinDeepPath('settings', 'passcode', 'enabled');

export const ALL_SETTINGS = '';

export type SettingsChange = {
  keys: string[],
  // Written only where what is stored is still what was read: another thread may have written it since.
  from?: {settings: StateSettings | undefined}
};

const isSettingsKeyUnder = (key: string, under: string) => {
  return under === ALL_SETTINGS || key === under || key.startsWith(under + DEEP_PATH_JOINER);
};

export function setSettingsChange<T>(changes: Map<string, T>, key: string, value: T) {
  for(const older of changes.keys()) {
    if(isSettingsKeyUnder(older, key)) {
      changes.delete(older);
    }
  }

  changes.set(key, value);
}

const getSettingsKey = (settings: StateSettings | undefined, key: string) => {
  return key === ALL_SETTINGS ? settings : getDeepProperty(settings, key);
};

// Where what is on the way is no object (none yet, or an older build's shape), this thread's own settings go from there.
function setSettingsKey(settings: StateSettings, own: StateSettings, key: string, value: any) {
  const parts = splitDeepPath(key);
  let object: any = settings, i = 0;
  for(; i < parts.length - 1 && isObject(object[parts[i]]); ++i) {
    object = object[parts[i]];
  }

  if(i < parts.length - 1) {
    value = copy(getDeepProperty(own, parts.slice(0, i + 1)));
  }

  if(value === undefined) {
    delete object[parts[i]];
  } else {
    object[parts[i]] = value;
  }
}

// The other threads of the site on the same database (the test servers' are apart) hear what this one writes, and it hears theirs.
let settingsChannel: BroadcastChannelWrapper<SettingsChannelEvents>;
const getSettingsChannel = () => settingsChannel ??= createBroadcastChannelWrapper<SettingsChannelEvents>(
  `${SETTINGS_CHANNEL}:${getIDBDatabaseName(getCommonDatabaseState())}`
);

type AppStorageValue = {
  langPack: LangPackDifference;
  settings: StateSettings;
  /** Shared by every tab. The keys name chats and messages and this store is read before the passcode is entered, so with the passcode on they are kept encrypted. */
  pendingNotifications: PendingNotifications | Uint8Array;
  pendingNotificationsCount: PendingNotificationsCount;
  passcode: PasscodeStorageValue;
};

class CommonStateStorage extends AppStorage<AppStorageValue, CommonDatabase> {
  constructor() {
    super(getCommonDatabaseState(), 'session');
  }

  private turningPasscodeTo: boolean | undefined;

  private changedSettings = new Map<string, {value: any, from?: {value: any}}>();

  private changeSettings(settings: StateSettings, {keys, from}: SettingsChange, onlyLocal?: boolean) {
    if(!this.willWrite(onlyLocal)) {
      return;
    }

    for(const key of keys) {
      setSettingsChange(this.changedSettings, key, {
        value: copy(getSettingsKey(settings, key)),
        from: from && {value: getSettingsKey(from.settings, key)}
      });
    }
  }

  // Only what changed is written, every other setting stays as on the disk: this thread's copy of it may be older.
  public setSettings(settings: StateSettings, change: SettingsChange = {keys: [ALL_SETTINGS]}, onlyLocal?: boolean) {
    this.changeSettings(settings, change, onlyLocal);
    return super.set({settings}, onlyLocal || !change.keys.length);
  }

  public set(obj: Partial<AppStorageValue>, onlyLocal?: boolean) {
    if(obj.settings) {
      this.changeSettings(obj.settings, {keys: [ALL_SETTINGS]}, onlyLocal);
    }

    return super.set(obj, onlyLocal);
  }

  public async turnPasscode(isOn: boolean, set: () => Promise<unknown>) {
    this.turningPasscodeTo = isOn;
    try {
      await set();
      await this.whenSaved();
    } finally {
      this.turningPasscodeTo = undefined;
    }
  }

  // Every thread keeps a copy of the settings and a copy may be older than what another has written, so a thread writes only what it
  // changed, into what is on the disk (read and written in one transaction), and the others are told once it is there
  // (`listenSettingsWrittenElsewhere`). The passcode flag says where the accounts are (`whilePasscodeStays`): only its change turns
  // it, any other write takes it as it is on the disk.
  protected write(storage: StorageLayer, keys: string[], values: any[]) {
    const index = keys.indexOf('settings');
    const own: StateSettings = values[index];
    if(!own || !(storage instanceof IDBStorage)) {
      return super.write(storage, keys, values);
    }

    const changed = this.changedSettings;
    this.changedSettings = new Map();
    const turningTo = this.turningPasscodeTo;
    const others = keys.filter((_, i) => i !== index);
    let written: SettingsWritten;
    return Promise.all([
      others.length && super.write(storage, others, values.filter((_, i) => i !== index)),
      changed.size && storage.update<StateSettings>('settings', (stored) => {
        // Apply changes to a copy so every conflict check still sees the values originally read from disk.
        let settings = copy(stored ?? own);
        const applied: string[] = [];
        changed.forEach(({value, from}, key) => {
          if(from && !deepEqual(getSettingsKey(stored, key), from.value)) {
            return;
          }

          if(key === ALL_SETTINGS) {
            settings = value;
          } else {
            setSettingsKey(settings, own, key, value);
          }

          applied.push(key);
        });

        written = [];
        if(!applied.length) {
          return;
        }

        const enabled = !!(turningTo ?? stored?.passcode?.enabled);
        if(enabled !== !!settings.passcode?.enabled) {
          settings = {...settings, passcode: {...settings.passcode, enabled}};
        }

        written = applied.map((key) => [key, getSettingsKey(settings, key)]);
        return settings;
      }).then(() => {
        if(written.length) {
          getSettingsChannel().emit('written', written);
        }
      })
    ]);
  }
}

const commonStateStorage = new CommonStateStorage();

export function listenSettingsWrittenElsewhere(listener: (written: SettingsWritten) => void) {
  return getSettingsChannel().on('written', listener);
}

/** A starting thread may have heard of none of it: what the start writes of these it writes where they are still as read, so it gives way there. */
export async function readSettingsWrittenSince(read: StateSettings | undefined): Promise<SettingsWritten> {
  const stored = await commonStateStorage.get('settings', false);
  if(!stored || !commonStateStorage.isAvailable()) {
    return [];
  }

  return changedDeepPaths(read, stored).map((key) => [key, getSettingsKey(stored, key)]);
}

export async function readIsUsingPasscode() {
  const settings = await commonStateStorage.get('settings', false);
  return commonStateStorage.isAvailable() ? !!settings?.passcode?.enabled : undefined;
}

// Once no MTProto worker is turning it on or off: a worker started half way through might hear that it is done only after it was.
whilePasscodeStays(readIsUsingPasscode).then((isUsingPasscode) => {
  DeferredIsUsingPasscode.resolveDeferred(!!isUsingPasscode);
});

// The tabs and the MTProto worker change them one at a time (the Web Lock `notificationsCount`); the keys name chats and messages
// (`msg_<account>_<peer>_<mid>`), so with the passcode on they are kept encrypted, beside the count.

const MAX_PENDING_NOTIFICATIONS = 1000;

function withNotificationsLock<T>(task: () => Promise<T>) {
  return underLock('notificationsCount', 'exclusive', task);
}

/** `isReadable`: false for keys sealed under another passcode's key, which are taken for none: the count beside them is wrong then. */
async function readPendingNotifications(key: CryptoKey | undefined): Promise<{pending: PendingNotifications, isReadable: boolean}> {
  const stored = await commonStateStorage.get('pendingNotifications', false);
  if(!(stored instanceof Uint8Array)) {
    return {pending: stored || {}, isReadable: true};
  }

  // * a copy: decrypting takes the bytes away, from whoever else was given the same read
  return EncryptedStorageLayer.decrypt(stored.slice(), key).then(
    (pending: PendingNotifications) => ({pending, isReadable: true}),
    () => ({pending: {}, isReadable: false})
  );
}

export async function getPendingNotificationsCount(): Promise<PendingNotificationsCount> {
  return (await commonStateStorage.get('pendingNotificationsCount', false)) || {};
}

export async function modifyPendingNotifications(accountNumber: ActiveAccountNumber, modify: (keys: NotificationKey[]) => NotificationKey[]) {
  // * waited for here, not under the lock: a tab behind the lock screen would hold up the others till it is unlocked
  if(await DeferredIsUsingPasscode.isUsingPasscode()) await EncryptionKeyStore.get();

  return withNotificationsLock(async() => {
    const isUsingPasscode = await DeferredIsUsingPasscode.isUsingPasscode();
    const encryptionKey = isUsingPasscode ? EncryptionKeyStore.getUndeferred() ?? undefined : undefined;
    // locked by its turn
    if(isUsingPasscode && !encryptionKey) return false;

    const {pending, isReadable} = await readPendingNotifications(encryptionKey);
    // the passcode has been turned on or off meanwhile, and they have been emptied for that
    if(await DeferredIsUsingPasscode.isUsingPasscode() !== isUsingPasscode) return false;

    const keys = pending[accountNumber] || [];

    let newKeys = modify(keys);
    if(newKeys.length > MAX_PENDING_NOTIFICATIONS) {
      newKeys = newKeys.slice(newKeys.length - MAX_PENDING_NOTIFICATIONS);
    }

    if(isReadable && newKeys.length === keys.length && newKeys.every((key, idx) => key === keys[idx])) {
      return false;
    }

    const updated: PendingNotifications = {...pending, [accountNumber]: newKeys};
    const count: PendingNotificationsCount = {};
    for(const key in updated) {
      const account = +key as ActiveAccountNumber;
      const accountKeys = updated[account];
      if(accountKeys) {
        count[account] = accountKeys.length;
      }
    }

    await commonStateStorage.set({
      pendingNotifications: isUsingPasscode ?
        (await EncryptedStorageLayer.encrypt(updated, encryptionKey)) ?? {} :
        updated,
      pendingNotificationsCount: count
    });
    return true;
  });
}

export function resetPendingNotifications() {
  return withNotificationsLock(() => commonStateStorage.set({
    pendingNotifications: {},
    pendingNotificationsCount: {}
  }));
}

MOUNT_CLASS_TO.commonStateStorage = commonStateStorage;
export default commonStateStorage;
