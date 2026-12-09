/*
 * What the boot snapshot (./index.ts) promises - no chat list kept in the clear with a passcode on - across every tab of
 * the site, whichever of them closes when: a snapshot is never shown while a passcode is set or being set, and never
 * outlives a completed passcode change past the next start; while the account records are still plain text a snapshot
 * is no more exposed than they are. This is the writing side; the reading side, and what is left, are in ./common.ts.
 * It rests on Web Locks, which the browser lets go of with whoever held them, so nothing is left behind to settle:
 *  - turning the passcode on holds `BOOT_SNAPSHOT_LOCK` alone in the tab that asks for it, from before it marks the
 *    passcode on and deletes every snapshot (`markPasscode`) until its worker has answered (`whileTurningPasscodeOn`);
 *    the MTProto worker that makes the change - the encryption of the accounts' records included - holds
 *    `PASSCODE_CHANGE_LOCK` alone throughout it, however long the tab that asked lives (`announcePasscodeChange`). The
 *    worker asks for its lock as the request reaches it, while the tab still holds its own: the two overlap (but for a
 *    tab closed between sending the request and the worker reading it - the mark it left holds every tab off till a
 *    start finds the setting off);
 *  - a snapshot is written inside both, held beside others, only if they are free at once and the mark is off
 *    (`storeBootSnapshot`);
 *  - every deletion (`deleteBootSnapshots`), whatever it is for, deletes again holding `BOOT_SNAPSHOT_LOCK` alone, a
 *    moment: a write under way in another tab lands before it, and none starts while it waits.
 * Without Web Locks no snapshot is written.
 */

import type {ActiveAccountNumber} from '@lib/accounts/types';
import {underLock} from '@config/broadcastChannel';
import {removeStored, storeChoice} from '@helpers/storedChoice';
import {BOOT_SNAPSHOT_LOCK, deleteBootSnapshots, getBootSnapshotKey, isBootSnapshotEpoch, isBootSnapshotWritable, isPasscodeMarked, markPasscode, whileNoPasscodeChange} from '@lib/bootSnapshot/common';

/**
 * `task` turns the passcode on: every snapshot goes first, and none is written or shown, in any tab, until it is done -
 * nor while the worker it asked still encrypts the accounts, should this tab close before that
 */
export function whileTurningPasscodeOn<T>(task: () => Promise<T>): Promise<T> {
  return underLock(BOOT_SNAPSHOT_LOCK, 'exclusive', () => {
    markPasscode();
    return task();
  });
}

/**
 * The only place a snapshot is written, and whether it was: only while no tab turns the passcode on and no worker
 * changes it (their locks free at once, held beside others until the write is done), and only if, right before the
 * write and with nothing in between,
 *  - no deletion has been made since `epoch` was read as the capture began (the epoch is in localStorage: any tab's),
 *  - no tab has marked the passcode on (`isPasscodeMarked`),
 *  - the slot's record is in the clear (it is encrypted with a passcode on) and is still `userId`'s;
 * and kept only if no deletion has been made by the time it is written either: one that found none kept takes no lock,
 * but writes its epoch before it looks (`deleteLeftBootSnapshots`).
 * `value` is the record as it is kept
 */
export async function storeBootSnapshot(accountNumber: ActiveAccountNumber, userId: string, value: string, epoch: string) {
  if(typeof(navigator) === 'undefined' || !navigator.locks || !userId) return false;

  try {
    return !!await whileNoPasscodeChange(() => {
      if(!isBootSnapshotWritable(accountNumber, userId, epoch) || isPasscodeMarked()) return false;
      const key = getBootSnapshotKey(accountNumber);
      if(!storeChoice(key, value)) {
        // * no room: an old one is worse than none
        deleteBootSnapshots([accountNumber]);
        return false;
      }

      // * a deletion that came between the checks and the write - from a tab that found none kept, so took no lock
      // * (`deleteLeftBootSnapshots`) - wrote its epoch first: what this wrote does not stay
      if(isBootSnapshotEpoch(epoch)) return true;
      removeStored(key);
      return false;
    });
  } catch(err) {
    return false;
  }
}
