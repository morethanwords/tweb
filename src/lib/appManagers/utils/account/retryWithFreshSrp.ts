import type {AccountPassword} from '@layer';

/** Retries once with new SRP parameters when the server says it has spent them (`SRP_ID_INVALID`), as tdesktop and Android do; any other failure is the caller's */
export default async function retryWithFreshSrp<T>(
  state: AccountPassword,
  attempt: (state: AccountPassword) => Promise<T>,
  getFreshState: () => Promise<AccountPassword>
): Promise<T> {
  try {
    return await attempt(state);
  } catch(err) {
    if((err as ApiError)?.type !== 'SRP_ID_INVALID') {
      throw err;
    }

    return attempt(await getFreshState());
  }
}

/** The only failure of a check that may be called an incorrect password: one said after too many tries, or after a failure on the way, would send the person with the right password to reset it */
export function isPasswordRejected(err: ApiError) {
  return err?.type === 'PASSWORD_HASH_INVALID' || err?.type === 'SRP_PASSWORD_CHANGED';
}
