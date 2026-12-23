// * an auth key for an account slot that looks signed in: 256 bytes as the slot keeps them, in hex, never sent anywhere
export const AUTH_KEY = 'ab'.repeat(256);
export const OTHER_AUTH_KEY = 'cd'.repeat(256);

export const authKeyOf = (byte: number) => byte.toString(16).padStart(2, '0').repeat(256);

export function accountRecord(userId: number, dcId: number, keys: Record<number, string>) {
  const data: Record<string, any> = {userId: '' + userId, dcId};
  for(const dc in keys) {
    data[`dc${dc}_auth_key`] = keys[dc];
    data[`dc${dc}_server_salt`] = '00'.repeat(8);
  }

  return data;
}

export const slotRecord = (userId?: number, extra: Record<string, any> = {}) => {
  return {dcId: 2, dc2_auth_key: AUTH_KEY, ...(userId ? {userId: '' + userId} : {}), ...extra};
};
