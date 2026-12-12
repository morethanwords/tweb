/*
 * The passcode promise of ./common.ts rests on Web Locks, which the browser releases with whoever held them:
 *  - turning the passcode on holds `BOOT_SNAPSHOT_LOCK` alone in the asking tab from before it marks the passcode until
 *    its worker has answered; the MTProto worker holds `PASSCODE_CHANGE_LOCK` alone throughout the change
 *    (`announcePasscodeChange`), asking for it while the tab still holds its own, so the two overlap;
 *  - a snapshot is written inside both, held beside others (`storeBootSnapshot`);
 *  - every deletion deletes again holding `BOOT_SNAPSHOT_LOCK` alone, so a write under way lands before it and none
 *    starts while it waits.
 * Without Web Locks no snapshot is written.
 */

import type {ActiveAccountNumber} from '@lib/accounts/types';
import {underLock} from '@config/broadcastChannel';
import {removeStored, storeChoice} from '@helpers/storedChoice';
import {BOOT_SNAPSHOT_LOCK, deleteBootSnapshots, getBootSnapshotKey, isBootSnapshotEpoch, isBootSnapshotWritable, isPasscodeMarked, markPasscode, whileNoPasscodeChange} from '@lib/bootSnapshot/common';

export function whileTurningPasscodeOn<T>(task: () => Promise<T>): Promise<T> {
  return underLock(BOOT_SNAPSHOT_LOCK, 'exclusive', () => {
    markPasscode();
    return task();
  });
}

/** The only place a snapshot is written; whether it was. The epoch is checked again after the write: a deletion that found none kept takes no lock, but writes its epoch first (`deleteLeftBootSnapshots`) */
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

      if(isBootSnapshotEpoch(epoch)) return true;
      removeStored(key);
      return false;
    });
  } catch(err) {
    return false;
  }
}
