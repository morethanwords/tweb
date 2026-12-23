import {describe, expect, it, vi} from 'vitest';
import '@helpers/peerIdPolyfill';
import type {UserFull} from '@layer';
import {AppProfileManager} from '@appManagers/appProfileManager';

vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));

const USER_ID = 2 as UserId;

function setup(options: {full?: 'fresh' | 'expired', blockedUpdate?: boolean}) {
  const manager = new AppProfileManager();
  const usersFull: Record<UserId, UserFull.userFull> = {};
  if(options.full) {
    usersFull[USER_ID] = {_: 'userFull', id: USER_ID, pFlags: {blocked: true}} as UserFull.userFull;
  }

  Object.assign(manager as any, {
    usersFull,
    getProfile: (userId: UserId) => options.full === 'fresh' ? usersFull[userId] : new Promise(() => {})
  });

  if(options.blockedUpdate !== undefined) {
    (manager as any).usersBlocked.set(USER_ID, options.blockedUpdate);
  }

  return manager;
}

describe('whether a user is blocked, read without waiting', () => {
  it('is what their profile says', () => {
    expect(setup({full: 'fresh'}).isCachedUserBlocked(USER_ID)).toBe(true);
  });

  it('stays what their profile said while a profile that ran out is asked anew', () => {
    expect(setup({full: 'expired'}).isCachedUserBlocked(USER_ID)).toBe(true);
  });

  it('is what the last block update said when no profile is here', () => {
    expect(setup({blockedUpdate: true}).isCachedUserBlocked(USER_ID)).toBe(true);
    expect(setup({blockedUpdate: false}).isCachedUserBlocked(USER_ID)).toBe(false);
  });

  it('is unknown when nothing is', () => {
    expect(setup({}).isCachedUserBlocked(USER_ID)).toBeUndefined();
  });
});
