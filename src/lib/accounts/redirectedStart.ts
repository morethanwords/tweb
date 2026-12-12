// Read before any module too (the boot snapshot's reader), so imports nothing of the app.

import type {ActiveAccountNumber} from '@lib/accounts/types';

const MAIN_DOMAINS = ['web.telegram.org', 'webk.telegram.org'];

export function isMainDomain(hostname = location.hostname) {
  return MAIN_DOMAINS.includes(hostname);
}

export const EXPECTED_ACCOUNT_KEY = 'tweb-expected-account';

export function isOpenedFromTMe() {
  try {
    return isMainDomain() &&
      !!document.referrer &&
      /^(t|telegram)\.me/i.test(new URL(document.referrer).host);
  } catch(err) {
    return false;
  }
}

export function readExpectedAccount(): {accountNumber: ActiveAccountNumber, userId: number} {
  let expected: string;
  try {
    expected = window.sessionStorage.getItem(EXPECTED_ACCOUNT_KEY);
  } catch(err) {}

  const [accountNumber, userId] = (expected || '').split(':').map(Number);
  return userId ? {accountNumber: accountNumber as ActiveAccountNumber, userId} : undefined;
}

export function isExpectedAsAnother(
  expected: ReturnType<typeof readExpectedAccount>,
  accountNumber: ActiveAccountNumber,
  userId: string | number
) {
  return !!expected && expected.accountNumber === accountNumber && String(expected.userId) !== String(userId);
}
