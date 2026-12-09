import type {DcAuthKey, DcId, DcServerSalt, TrueDcId} from '@types';
import type {ActiveAccountNumber} from '@lib/accounts/types';

export const CURRENT_ACCOUNT_QUERY_PARAM = 'account';

// * the app's address for an account: the first one has none in it
export function setURLAccount(url: URL, accountNumber: ActiveAccountNumber) {
  if(accountNumber === 1) url.searchParams.delete(CURRENT_ACCOUNT_QUERY_PARAM);
  else url.searchParams.set(CURRENT_ACCOUNT_QUERY_PARAM, accountNumber + '');
}

export const MAX_ACCOUNTS_FREE = 3;
export const MAX_ACCOUNTS_PREMIUM = 4;
export const MAX_ACCOUNTS = MAX_ACCOUNTS_PREMIUM;
export const ACCOUNT_NUMBERS: ActiveAccountNumber[] = [1, 2, 3, 4];

/** Where the session's storage keeps the slot's record (Web A's too) */
export function getAccountKey<N extends ActiveAccountNumber>(accountNumber: N) {
  return `account${accountNumber}` as const;
}

export const DC_IDS: TrueDcId[] = [1, 2, 3, 4, 5];

/**
 * An account Web A has on the test servers, in a slot of production ones (`isTest`), when the client runs on the
 * production servers (`testMode` off): this client can't use it, and leaves it as it is (`AccountController.isForeign`,
 * and the boot snapshot's reader, which runs it before any module)
 */
export function isForeignAccount(account: {isTest?: boolean}, testMode: boolean) {
  return !!account.isTest && !testMode;
}

/** Where an account's data keeps a DC's permanent auth key and its server salt */
export function getPermAuthKeyFields(dcId: DcId) {
  const ak: DcAuthKey = `dc${dcId}_auth_key` as any;
  const ss: DcServerSalt = `dc${dcId}_server_salt` as any;
  return {ak, ss};
}

// * what the session's storage keeps of the accounts' sign-ins: encrypted with the passcode on, in the clear with it off
export const SIGN_IN_KEYS = [...ACCOUNT_NUMBERS.map(getAccountKey), 'auth_key_fingerprint', 'user_auth', 'dc'] as const;
