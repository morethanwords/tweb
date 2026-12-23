
import {beforeEach, describe, expect, it, vi} from 'vitest';

const fake = vi.hoisted(() => ({
  slots: {} as Record<number, {userId?: number}>,
  wiped: [] as number[]
}));

vi.mock('@lib/accounts/accountController', async(importOriginal) => {
  const {default: real} = await importOriginal<typeof import('@lib/accounts/accountController')>();
  return {
    default: {
      shifting: false,
      get: async(accountNumber: number) => fake.slots[accountNumber] || {},
      getAccounts: async() => Object.entries(fake.slots).map(([accountNumber, data]) => [+accountNumber, data]),
      getTotalAccounts: async() => Object.keys(fake.slots).length,
      findOtherSlotOf: real.findOtherSlotOf,
      removeIf: async(accountNumber: number, isIt: (data: {userId?: number}) => boolean) => {
        const data = fake.slots[accountNumber];
        if(!data || !isIt(data)) return false;
        delete fake.slots[accountNumber];
        return true;
      },
      whenUpdated: async() => {},
      shiftAccounts: async() => {},
      update: async() => {}
    }
  };
});
vi.mock('@appManagers/appStoragesManager', () => ({
  AppStoragesManager: {
    shiftStorages: async() => {},
    clearAllStoresForAccount: async() => {},
    clearSessionStores: async() => {}
  }
}));
vi.mock('@lib/files/idb', async(importOriginal) => ({
  ...await importOriginal<typeof import('@lib/files/idb')>(),
  IDB: {closeDatabases: () => {}}
}));
vi.mock('@lib/passcode/deferredIsUsingPasscode', () => ({default: {isUsingPasscode: async() => false, resolveDeferred: () => {}}}));
vi.mock('@lib/wallet/vault', () => ({
  default: class {
    constructor(private userId: number) {}
    public async wipe() {
      fake.wiped.push(this.userId);
    }
  }
}));

import makeAccountApiManager from '@/tests/helpers/accountApiManager';

async function signOut(accountNumber: number) {
  const {apiManager} = await makeAccountApiManager(accountNumber, {
    rootScope: {myId: fake.slots[accountNumber]?.userId, dispatchEvent: () => {}},
    invokeApi: async() => true
  });
  await apiManager.logOut(1);
}

describe('signing a slot out', () => {
  beforeEach(() => {
    fake.wiped.length = 0;
  });

  it('wipes the wallet keys of the account leaving the device', async() => {
    fake.slots = {1: {userId: 1001}, 2: {userId: 2002}};
    await signOut(2);
    expect(fake.wiped).toEqual([2002]);
  });

  it('keeps them when another slot still holds the same account', async() => {
    fake.slots = {1: {userId: 1001}, 2: {userId: 1001}};
    await signOut(2);
    expect(fake.wiped).toEqual([]);
  });
});
