import type {AuthState} from '@types';
import isValidDcId from '@lib/mtproto/isValidDcId';

export type WebAuthImport = Omit<AuthState.signImport['data'], 'tgAddr'>;

/** Nothing when a part is missing or malformed: the address is anyone's to write, and it is read before the app has a screen to show. */
export default function getWebAuthImport(params: Record<string, string>): WebAuthImport {
  const {
    tgWebAuthToken: token,
    tgWebAuthUserId: userId,
    tgWebAuthDcId: dcId,
    tgWebAuthTest: test
  } = params;
  const isTest = test !== undefined && !!+test;
  // the DC becomes the base of the account's slot: one the client does not connect to (or the test servers lack) is no sign-in either
  if(!token || !/^[1-9]\d*$/.test(userId ?? '') || !isValidDcId(+dcId, isTest)) {
    return;
  }

  return {
    token,
    userId: userId.toUserId(),
    dcId: +dcId,
    isTest
  };
}
