import {getCurrentAccountFromURL} from '@lib/accounts/getCurrentAccountFromURL';
import bindManagersToAccount, {getSessionOf} from '@lib/accounts/bindManagersToAccount';
import {ActiveAccountNumber} from '@lib/accounts/types';
import type {AppManagers, TabManagers} from '@lib/managers';

export type AccountSession = {
  readonly accountNumber: ActiveAccountNumber,
  readonly ended: boolean
};

let current: ActiveAccountNumber | undefined;
let session: {accountNumber: ActiveAccountNumber, ended: boolean} | undefined;

// Read the URL only at startup. An in-place account switch updates the current account before it updates the URL.
export const getCurrentAccount = () => current ??= getCurrentAccountFromURL(window.location.href);

export function getAccountSession(): AccountSession {
  return session ??= {accountNumber: getCurrentAccount(), ended: false};
}

/** The account session `managers` are of, when they are a session's own (bindManagersToSession), or else the tab's now. */
export function getManagersSession(managers: object): AccountSession {
  return getSessionOf(managers) ?? getAccountSession();
}

/** For what must be finished in the account it was begun in, even if the tab switches to another one meanwhile: an upload, a save. */
export function bindManagersToOwnAccount(managers: TabManagers | AppManagers): AppManagers;
export function bindManagersToOwnAccount<T extends object>(managers: T): T;
export function bindManagersToOwnAccount(managers: object) {
  return bindManagersToAccount(managers, getManagersSession(managers).accountNumber);
}

export function setCurrentAccount(accountNumber: ActiveAccountNumber) {
  if(session) {
    session.ended = true;
    session = undefined;
  }

  current = accountNumber;
}

/** The client is locked: the session is over and no other begins till the tab has its account back (`setCurrentAccount`). Whatever asks in between is refused */
export function endAccountSession() {
  getAccountSession();
  session!.ended = true;
}

let switchingTo: ActiveAccountNumber | undefined;
let locking = false;

/** What a session that is over or being switched away from would open would stand over the next account, so it is not opened. */
export function isSessionLeaving(session: AccountSession) {
  return session.ended || locking || (switchingTo !== undefined && switchingTo !== session.accountNumber);
}

/** The app is being closed behind the lock screen: its session still saves what the screens held, and opens nothing */
export function setAccountLocking(value: boolean) {
  locking = value;
}

/** Until the switch is done the tab still shows the current account, and whatever opens on it now is gone with the switch. */
export function getAccountSwitchingTo() {
  return switchingTo;
}

export function setAccountSwitchingTo(accountNumber?: ActiveAccountNumber) {
  switchingTo = accountNumber;
}
