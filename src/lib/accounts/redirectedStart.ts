/*
 * A start that goes on as another account's slot before it shows anything: the page is opened from t.me, which takes
 * the slot last used there (index.ts's `checkLastActiveAccountFromTMe`), or it is the start a tab made to come back as
 * its account, which a sign-out elsewhere has moved to another slot meanwhile (apiManagerProxy's
 * `takeExpectedAccount`). Read before any module too (the boot snapshot's reader), so imports nothing of the app.
 */

import type {ActiveAccountNumber} from '@lib/accounts/types';

// * the main domains, where t.me sends a page
const MAIN_DOMAINS = ['web.telegram.org', 'webk.telegram.org'];

export function isMainDomain(hostname = location.hostname) {
  return MAIN_DOMAINS.includes(hostname);
}

// * the account a tab is of as it starts again on its own, in the tab's storage (`expectAccount`)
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

/** The slot and the account the tab is to start as, as it was told before starting again, if it was */
export function readExpectedAccount(): {accountNumber: ActiveAccountNumber, userId: number} {
  let expected: string;
  try {
    expected = window.sessionStorage.getItem(EXPECTED_ACCOUNT_KEY);
  } catch(err) {}

  const [accountNumber, userId] = (expected || '').split(':').map(Number);
  return userId ? {accountNumber: accountNumber as ActiveAccountNumber, userId} : undefined;
}

/** The start was to be `expected`'s, in `accountNumber`'s slot, which has another account (`userId`'s) now */
export function isExpectedAsAnother(
  expected: ReturnType<typeof readExpectedAccount>,
  accountNumber: ActiveAccountNumber,
  userId: string | number
) {
  return !!expected && expected.accountNumber === accountNumber && String(expected.userId) !== String(userId);
}
