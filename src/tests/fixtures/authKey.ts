// * an auth key for an account slot that looks signed in: 256 bytes as the slot keeps them, in hex, never sent anywhere
export const AUTH_KEY = 'ab'.repeat(256);
// * another session's, of the same shape
export const OTHER_AUTH_KEY = 'cd'.repeat(256);

/** An account slot's record as Web A writes it: `userId` (none: nobody) signed in over `AUTH_KEY` on the second DC */
export const slotRecord = (userId?: number, extra: Record<string, any> = {}) => {
  return {dcId: 2, dc2_auth_key: AUTH_KEY, ...(userId ? {userId: '' + userId} : {}), ...extra};
};
