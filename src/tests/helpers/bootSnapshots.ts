import {ACCOUNT_NUMBERS} from '@lib/accounts/constants';
import {getBootSnapshotKey} from '@lib/bootSnapshot/common';

export function seedBootSnapshots(value = '{}') {
  for(const accountNumber of ACCOUNT_NUMBERS) localStorage.setItem(getBootSnapshotKey(accountNumber), value);
}

export function storedBootSnapshots() {
  return ACCOUNT_NUMBERS.map((accountNumber) => localStorage.getItem(getBootSnapshotKey(accountNumber)));
}
