import type {AccountPassword} from '@layer';

/**
 * A step proved by the 2FA password: made with the SRP parameters of `state`, and once more with new ones when the
 * server says it has spent them (`SRP_ID_INVALID`: another check used them up meanwhile, or the state was asked for
 * again since), as tdesktop and Android do. Any other failure is the caller's
 */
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

/**
 * Whether the server turned the password down: a wrong one, or one changed since the state was asked for. The only
 * failure of a check that may be called an incorrect password — one said so after too many tries, or after a failure
 * on the way, sends the person with the right password to reset it
 */
export function isPasswordRejected(err: ApiError) {
  return err?.type === 'PASSWORD_HASH_INVALID' || err?.type === 'SRP_PASSWORD_CHANGED';
}
