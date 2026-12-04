// * Loading the accounts' state (loadStateForAllAccountsOnce) with what it reads mocked: the session's storage (the
// * account slots, `storage.values`), each account's kept state (`states`, by account number), whether that state
// * could be read (`harness.readable`, or not by the accounts in `harness.unreadable`), what the accounts share
// * (`common`: the settings) and whether it could be read (`harness.commonReadable`), and whether the passcode is on,
// * as stored (`harness.passcode`) and as the tab took it when it started, if that differs (`harness.tabPasscode`).
// * Import it before the code under test; `load()` loads every account afresh, `resetLoadState()` empties what a test
// * kept.
import {clearStorage} from '@/tests/helpers/sessionStorageFake';
import {ACCOUNT_STORAGE_NAMES} from '@appManagers/utils/storages/createStorages';

export {storage} from '@/tests/helpers/sessionStorageFake';

// * what a sign-in leaves: an account's made-up permanent key, and its state
export {AUTH_KEY} from '@/tests/fixtures/authKey';
export const SIGNED_IN = {_: 'authStateSignedIn'};

// * what a load drops of an account kept here (`resetStorages`): nothing, or all of its users, chats and dialogs
export const resetOf = (loaded: {resetStorages: Map<string, unknown>}) => [...loaded.resetStorages.keys()].sort();
export const ALL_RESET = [...ACCOUNT_STORAGE_NAMES].sort();

export const states: Record<string, Record<string, any>> = {};
export const common: Record<string, any> = {};
export const harness = {readable: true, unreadable: [] as number[], passcode: false, tabPasscode: undefined as boolean, commonReadable: true};
// * whether the passcode is on as the tab takes it
export const tabTakesPasscode = () => harness.tabPasscode ?? harness.passcode;
const isReadable = (accountNumber: number | 'old') => harness.readable && !harness.unreadable.includes(accountNumber as number);

vi.mock('@lib/passcode/deferredIsUsingPasscode', () => ({
  default: {
    isUsingPasscode: async() => tabTakesPasscode(),
    resolveDeferred: (isUsingPasscode: boolean): void => {
      harness.tabPasscode = isUsingPasscode;
    }
  }
}));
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
const readCommon = (key: string): any => harness.commonReadable ? common[key] : undefined;
vi.mock('@lib/commonStateStorage', () => ({
  default: {
    get: async(key: string) => readCommon(key),
    getFromCache: readCommon,
    set: async() => {},
    // * a storage that failed to read turns itself off (AppStorage)
    isAvailable: () => harness.commonReadable
  },
  readIsUsingPasscode: async() => harness.passcode
}));
vi.mock('@lib/storage', () => ({
  default: class {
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
  harness.tabPasscode = undefined;
  harness.commonReadable = true;
}
