// * Loading the accounts' state (loadStateForAllAccountsOnce) with what it reads mocked: the session's storage (the
// * account slots, `storage.values`), each account's kept state (`states`, by account number), whether that state
// * could be read (`harness.readable`, or not by the accounts in `harness.unreadable`), what the accounts share
// * (`common`: the settings) and whether the passcode is on (`harness.passcode`). Import it before the code under test;
// * `load()` loads every account afresh, `resetLoadState()` empties what a test kept.
import {clearStorage} from '@/tests/helpers/sessionStorageFake';

export {storage} from '@/tests/helpers/sessionStorageFake';

// * what a sign-in leaves: an account's made-up permanent key, and its state
export {AUTH_KEY} from '@/tests/fixtures/authKey';
export const SIGNED_IN = {_: 'authStateSignedIn'};

export const states: Record<string, Record<string, any>> = {};
export const common: Record<string, any> = {};
export const harness = {readable: true, unreadable: [] as number[], passcode: false};
const isReadable = (accountNumber: number | 'old') => harness.readable && !harness.unreadable.includes(accountNumber as number);

vi.mock('@lib/passcode/deferredIsUsingPasscode', () => ({default: {isUsingPasscode: async() => harness.passcode}}));
vi.mock('@lib/stateStorage', () => ({
  default: class {
    constructor(private accountNumber: number | 'old') {}
    async get(key: string) {
      return isReadable(this.accountNumber) ? states[this.accountNumber]?.[key] : undefined;
    }

    // * a storage that failed to read turns itself off (AppStorage)
    isAvailable() {
      return isReadable(this.accountNumber);
    }
  }
}));
// * every account is given the same object, as by the storage's cache
vi.mock('@lib/commonStateStorage', () => ({default: {get: async(key: string): Promise<any> => common[key], set: async() => {}}}));
vi.mock('@lib/storage', () => ({
  default: class {
    async getAll(): Promise<any[]> {
      return [];
    }
    async set() {}
    async clear() {}
  }
}));
vi.mock('@lib/files/idb', () => ({IDB: {deleteDatabaseByName: async() => {}}}));

export async function load() {
  vi.resetModules();
  const {default: loadStateForAllAccountsOnce} = await import('@appManagers/utils/state/loadState');
  return loadStateForAllAccountsOnce();
}

export function resetLoadState() {
  clearStorage();
  for(const key in states) delete states[key];
  for(const key in common) delete common[key];
  harness.readable = true;
  harness.unreadable = [];
  harness.passcode = false;
}
