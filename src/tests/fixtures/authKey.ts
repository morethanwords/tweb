// * an auth key for an account slot that looks signed in: 256 bytes as the slot keeps them, in hex, never sent anywhere
export const AUTH_KEY = 'ab'.repeat(256);
// * another session's, of the same shape
export const OTHER_AUTH_KEY = 'cd'.repeat(256);

/** A permanent auth key of the shape the slot keeps, each of its bytes `byte` */
export const authKeyOf = (byte: number) => byte.toString(16).padStart(2, '0').repeat(256);

/** An account's record in its slot, as Web A writes it: its user, its DC, and its keys by DC, each with a salt */
export function accountRecord(userId: number, dcId: number, keys: Record<number, string>) {
  const data: Record<string, any> = {userId: '' + userId, dcId};
  for(const dc in keys) {
    data[`dc${dc}_auth_key`] = keys[dc];
    data[`dc${dc}_server_salt`] = '00'.repeat(8);
  }

  return data;
}

/** An account slot's record as Web A writes it: `userId` (none: nobody) signed in over `AUTH_KEY` on the second DC */
export const slotRecord = (userId?: number, extra: Record<string, any> = {}) => {
  return {dcId: 2, dc2_auth_key: AUTH_KEY, ...(userId ? {userId: '' + userId} : {}), ...extra};
};
