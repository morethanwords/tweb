import {getCurrentAccountFromURL} from '@lib/accounts/getCurrentAccountFromURL';
import {getSessionOf} from '@lib/accounts/bindManagersToAccount';
import {ActiveAccountNumber} from '@lib/accounts/types';

export type AccountSession = {
  readonly accountNumber: ActiveAccountNumber,
  readonly ended: boolean
};

let current: ActiveAccountNumber;
let session: {accountNumber: ActiveAccountNumber, ended: boolean};

// Read the URL only at startup. An in-place account switch updates the current account before it updates the URL.
export const getCurrentAccount = () => current ??= getCurrentAccountFromURL(window.location.href);

export function getAccountSession(): AccountSession {
  return session ??= {accountNumber: getCurrentAccount(), ended: false};
}

/** The account session `managers` are of, when they are a session's own (bindManagersToSession), or else the tab's now. */
export function getManagersSession(managers: object): AccountSession {
  return getSessionOf(managers) ?? getAccountSession();
}

export function setCurrentAccount(accountNumber: ActiveAccountNumber) {
  if(session) {
    session.ended = true;
    session = undefined;
  }

  current = accountNumber;
}

let switchingTo: ActiveAccountNumber;

/** What a session that is over or being switched away from would open would stand over the next account, so it is not opened. */
export function isSessionLeaving(session: AccountSession) {
  return session.ended || (switchingTo !== undefined && switchingTo !== session.accountNumber);
}

/** Until the switch is done the tab still shows the current account, and whatever opens on it now is gone with the switch. */
export function getAccountSwitchingTo() {
  return switchingTo;
}

export function setAccountSwitchingTo(accountNumber: ActiveAccountNumber) {
  switchingTo = accountNumber;
}
