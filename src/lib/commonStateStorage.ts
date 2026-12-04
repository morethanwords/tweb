import type {BroadcastEvents} from '@lib/rootScope';
import {LangPackDifference} from '@layer';
import {CommonDatabase, getCommonDatabaseState} from '@config/databases/state';
import {MOUNT_CLASS_TO} from '@config/debug';
import {SETTINGS_CHANNEL, SettingsChannelEvents, SettingsWritten, whilePasscodeStays} from '@config/broadcastChannel';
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
import EncryptedStorageLayer, {StorageLayer} from '@lib/encryptedStorageLayer';

export type PasscodeStorageValue = {
  /**
   * Have different random hash salt per user to prevent precomputed attacks
   *
   * Used to randomize the verification hash
   */
  verificationSalt: Uint8Array;
  /**
   * Hash used just to verify whether the passcode is correct, the hash for encryption will not be stored anywhere except in memory
   */
  verificationHash: Uint8Array;
  /**
   * Salt used for getting a cryptographic key derived from passcode that will be used for encryption (instead of passing raw passcode between processes)
   *
   * Used to randomize the encryption per user
   */
  encryptionSalt: Uint8Array;
};

export type NotificationKey = BroadcastEvents['notification_cancel'];
export type PendingNotifications = Partial<Record<ActiveAccountNumber, NotificationKey[]>>;
type PendingNotificationsCount = Partial<Record<ActiveAccountNumber, number>>;

// * whether the passcode is on, as the state's settings key it: its change alone turns it (`turnPasscode`)
export const PASSCODE_ENABLED_KEY = joinDeepPath('settings', 'passcode', 'enabled');

// * all of the settings, as a key in them
export const ALL_SETTINGS = '';

/**
 * What a thread has changed in its copy of the settings, which is written so: those keys alone
 */
export type SettingsChange = {
  // * in the settings (`joinDeepPath`; ALL_SETTINGS for all of them)
  keys: string[],
  // * the settings they were changed from (a start fills in and moves what it read): each is written then only where
  // * what is stored is still what was read - another thread may have written it since
  from?: {settings: StateSettings}
};

// * `key` is in `under` or `under` itself, keys in the settings (`joinDeepPath`)
const isSettingsKeyUnder = (key: string, under: string) => {
  return under === ALL_SETTINGS || key === under || key.startsWith(under + DEEP_PATH_JOINER);
};

/**
 * `value` at `key` among the settings changed in turn (`changes`, by keys in them), after the changes it takes the
 * place of: at `key` and in it
 */
export function setSettingsChange<T>(changes: Map<string, T>, key: string, value: T) {
  for(const older of changes.keys()) {
    if(isSettingsKeyUnder(older, key)) {
      changes.delete(older);
    }
  }

  changes.set(key, value);
}

const getSettingsKey = (settings: StateSettings, key: string) => {
  return key === ALL_SETTINGS ? settings : getDeepProperty(settings, key);
};

/**
 * `value` at `key` in the settings read from the disk, or no `key` there for none (a setting moved out of them). Where
 * what is there on the way is no object (none yet, or of an older build's shape), this thread's own settings (`own`) go
 * from there
 */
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

// * the other threads of the site hear what this one writes of the settings on it, and it hears theirs: those of the
// * same database (the test servers' are apart)
let settingsChannel: BroadcastChannelWrapper<SettingsChannelEvents>;
const getSettingsChannel = () => settingsChannel ??= createBroadcastChannelWrapper<SettingsChannelEvents>(
  `${SETTINGS_CHANNEL}:${getIDBDatabaseName(getCommonDatabaseState())}`
);

type AppStorageValue = {
  langPack: LangPackDifference;
  settings: StateSettings;
  /**
   * Keys of the notifications that haven't been read yet, per account. Shared by every tab, so the
   * badge survives a reload and can be cancelled by whichever tab learns about the read first. They name the chats
   * and the messages, and this store is read before the passcode is entered: with the passcode on they are kept
   * encrypted (`EncryptedStorageLayer.encrypt`)
   */
  pendingNotifications: PendingNotifications | Uint8Array;
  // * how many of them, per account: all the badge needs
  pendingNotificationsCount: PendingNotificationsCount;
  passcode: PasscodeStorageValue;
};

class CommonStateStorage extends AppStorage<AppStorageValue, CommonDatabase> {
  constructor() {
    super(getCommonDatabaseState(), 'session');
  }

  // * whether the passcode is on, as the change of it that writes it now turns it (`turnPasscode`)
  private turningPasscodeTo: boolean;

  // * the settings this thread has changed and not written yet, by their keys (`joinDeepPath`; ALL_SETTINGS for all of
  // * them), each with its value then - a copy, which nothing but the write changes - and what it was changed from
  // * (`SettingsChange`), in the order they changed: these alone are written (`write`), and only as `set` writes - not
  // * while the storage is off or saving is frozen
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

  /**
   * This thread's settings, with what changed in them (`change`; all of them without): only that is written, every
   * other setting is left as it is on the disk - this thread's copy of it may be older
   */
  public setSettings(settings: StateSettings, change: SettingsChange = {keys: [ALL_SETTINGS]}, onlyLocal?: boolean) {
    this.changeSettings(settings, change, onlyLocal);
    return super.set({settings}, onlyLocal || !change.keys.length);
  }

  // * the settings set so are all written (`setSettings` writes what changed in them)
  public set(obj: Partial<AppStorageValue>, onlyLocal?: boolean) {
    if(obj.settings) {
      this.changeSettings(obj.settings, {keys: [ALL_SETTINGS]}, onlyLocal);
    }

    return super.set(obj, onlyLocal);
  }

  /**
   * Whether the passcode is on, turned by its change, under its lock: `set` writes the settings with it so, and is
   * the one write that turns it - see `write`. Done once it is on the disk
   */
  public async turnPasscode(isOn: boolean, set: () => Promise<unknown>) {
    this.turningPasscodeTo = isOn;
    try {
      await set();
      await this.whenSaved();
    } finally {
      this.turningPasscodeTo = undefined;
    }
  }

  /**
   * Every thread of the site keeps a copy of the settings (a tab hands its worker its own too), and a copy may be older
   * than what another thread has written since. So a thread writes only the settings it has changed, into what is on
   * the disk - read and written in one transaction - and the others are told what it wrote, once it is there
   * (`listenSettingsWrittenElsewhere`). With nothing on the disk its whole copy goes.
   *
   * Whether the passcode is on says where the accounts are (`whilePasscodeStays`), and only its change turns it: a write
   * of the settings that has it - all of them, the passcode's - has it as the change turns it, and at any other time as
   * it is on the disk
   */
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
      // * none when another write has taken them already
      changed.size && storage.update<StateSettings>('settings', (stored) => {
        // * a copy: what is stored is what each change is checked against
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

        const enabled = turningTo ?? stored?.passcode?.enabled;
        if(!!enabled !== !!settings.passcode?.enabled) {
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

/** The settings another thread of the site has written, once they are on the disk (see `CommonStateStorage.write`) */
export function listenSettingsWrittenElsewhere(listener: (written: SettingsWritten) => void) {
  return getSettingsChannel().on('written', listener);
}

/**
 * What other threads of the site have written of the settings since a start read them (`read`), as it is on the disk
 * now: a thread that starts may have heard of none of it (`listenSettingsWrittenElsewhere` listens from then on). What
 * the start writes of them it writes where they are still as read, so it gives way there
 */
export async function readSettingsWrittenSince(read: StateSettings): Promise<SettingsWritten> {
  const stored = await commonStateStorage.get('settings', false);
  if(!stored || !commonStateStorage.isAvailable()) {
    return [];
  }

  return changedDeepPaths(read, stored).map((key) => [key, getSettingsKey(stored, key)]);
}

/** Whether the passcode is on, as stored now - not as this thread was told last; `undefined` when it cannot be read */
export async function readIsUsingPasscode() {
  const settings = await commonStateStorage.get('settings', false);
  return commonStateStorage.isAvailable() ? !!settings?.passcode?.enabled : undefined;
}

// * once no MTProto worker of the site is turning it on or off: a worker started half way through might hear that it is
// * done only after it was (listenPasscodeChangesElsewhere), and would go on with what it read before for good
whilePasscodeStays(readIsUsingPasscode).then((isUsingPasscode) => {
  DeferredIsUsingPasscode.resolveDeferred(!!isUsingPasscode);
});

/**
 * The notifications not read yet, by account, shared by every tab through the store the settings are in: the badge
 * survives a reload, and whichever tab learns of a read first cancels it. That store is read before the passcode is
 * entered, and the keys name the chats and the messages (`msg_<account>_<peer>_<mid>`): with the passcode on they are
 * kept encrypted, beside how many there are, which is all the badge needs. The tabs and the MTProto worker change them
 * one at a time (the Web Lock `notificationsCount`)
 */

const MAX_PENDING_NOTIFICATIONS = 1000;

function withNotificationsLock<T>(task: () => Promise<T>) {
  const locks = typeof(navigator) !== 'undefined' ? navigator.locks : undefined;
  return locks ? locks.request('notificationsCount', task) as Promise<T> : task();
}

/**
 * `isReadable`: false for keys sealed under another passcode's key, which are taken for none - and the count beside
 * them is wrong then
 */
async function readPendingNotifications(): Promise<{pending: PendingNotifications, isReadable: boolean}> {
  const stored = await commonStateStorage.get('pendingNotifications', false);
  if(!(stored instanceof Uint8Array)) {
    return {pending: stored || {}, isReadable: true};
  }

  // * a copy: decrypting takes the bytes away, from whoever else was given the same read
  return EncryptedStorageLayer.decrypt(stored.slice()).then(
    (pending: PendingNotifications) => ({pending, isReadable: true}),
    () => ({pending: {}, isReadable: false})
  );
}

export async function getPendingNotificationsCount(): Promise<PendingNotificationsCount> {
  return (await commonStateStorage.get('pendingNotificationsCount', false)) || {};
}

/**
 * Answers whether anything was written
 */
export function modifyPendingNotifications(accountNumber: ActiveAccountNumber, modify: (keys: NotificationKey[]) => NotificationKey[]) {
  return withNotificationsLock(async() => {
    const {pending, isReadable} = await readPendingNotifications();
    const keys = pending[accountNumber] || [];

    let newKeys = modify(keys);
    if(newKeys.length > MAX_PENDING_NOTIFICATIONS) {
      newKeys = newKeys.slice(newKeys.length - MAX_PENDING_NOTIFICATIONS);
    }

    // * keys that could not be read are written anew all the same, with the count that goes with them
    if(isReadable && newKeys.length === keys.length && newKeys.every((key, idx) => key === keys[idx])) {
      return false;
    }

    const updated: PendingNotifications = {...pending, [accountNumber]: newKeys};
    const count: PendingNotificationsCount = {};
    for(const key in updated) {
      count[+key as ActiveAccountNumber] = updated[+key as ActiveAccountNumber].length;
    }

    await commonStateStorage.set({
      pendingNotifications: await DeferredIsUsingPasscode.isUsingPasscode() ? await EncryptedStorageLayer.encrypt(updated) : updated,
      pendingNotificationsCount: count
    });
    return true;
  });
}

/**
 * None: at a start, and when the passcode is turned on, changed or off - the keys of before would be under another key
 */
export function resetPendingNotifications() {
  return withNotificationsLock(() => commonStateStorage.set({
    pendingNotifications: {},
    pendingNotificationsCount: {}
  }));
}

MOUNT_CLASS_TO.commonStateStorage = commonStateStorage;
export default commonStateStorage;
