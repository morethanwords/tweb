import type {BroadcastEvents} from '@lib/rootScope';
import {LangPackDifference} from '@layer';
import {CommonDatabase, getCommonDatabaseState} from '@config/databases/state';
import {MOUNT_CLASS_TO} from '@config/debug';
import {whilePasscodeStays} from '@config/broadcastChannel';
import {StateSettings} from '@config/state';
import {joinDeepPath} from '@helpers/object/setDeepProperty';

import AppStorage from '@lib/storage';
import IDBStorage from '@lib/files/idb';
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
   * Whether the passcode is on says where the accounts are (`whilePasscodeStays`), and only its change turns it. The
   * settings are written whole, each thread from its own copy (a tab hands its worker its own too), and a copy read
   * before a change would turn it back - with the next change of any setting, what a thread writes as it starts, a
   * write already on its way when the change began. So the settings are written with it as the change turns it, and
   * at any other time as it is on the disk, read and written in one transaction
   */
  protected write(storage: StorageLayer, keys: string[], values: any[]) {
    const index = keys.indexOf('settings');
    const settings: StateSettings = values[index];
    if(!settings || !(storage instanceof IDBStorage)) {
      return super.write(storage, keys, values);
    }

    const turningTo = this.turningPasscodeTo;
    const others = keys.filter((_, i) => i !== index);
    return Promise.all([
      others.length && super.write(storage, others, values.filter((_, i) => i !== index)),
      storage.update<StateSettings>('settings', (stored) => {
        const enabled = turningTo ?? stored?.passcode?.enabled;
        return !!enabled === !!settings.passcode?.enabled ? settings : {...settings, passcode: {...settings.passcode, enabled}};
      })
    ]);
  }
}

const commonStateStorage = new CommonStateStorage();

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
