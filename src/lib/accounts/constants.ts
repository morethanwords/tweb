import type {TrueDcId} from '@types';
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

export const DC_IDS: TrueDcId[] = [1, 2, 3, 4, 5];
