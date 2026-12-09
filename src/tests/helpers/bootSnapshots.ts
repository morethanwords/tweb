import {ACCOUNT_NUMBERS} from '@lib/accounts/constants';
import {getBootSnapshotKey} from '@lib/bootSnapshot/common';

/** A snapshot, `value`, kept for every account */
export function seedBootSnapshots(value = '{}') {
  for(const accountNumber of ACCOUNT_NUMBERS) localStorage.setItem(getBootSnapshotKey(accountNumber), value);
}

/** Every account's snapshot as kept, in the slots' order */
export function storedBootSnapshots() {
  return ACCOUNT_NUMBERS.map((accountNumber) => localStorage.getItem(getBootSnapshotKey(accountNumber)));
}
