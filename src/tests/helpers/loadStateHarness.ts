// * Loading the accounts' state (loadStateForAllAccountsOnce) with what it reads mocked: the session's storage (the
// * account slots, `storage.values`), each account's kept state (`states`, by account number), whether that state
// * could be read (`harness.readable`, or not by the accounts in `harness.unreadable`), what the accounts share
// * (`common`: the settings) and whether it could be read (`harness.commonReadable`), and whether the passcode is on,
// * as stored (`harness.passcode`) and as the tab took it when it started, if that differs (`harness.tabPasscode`).
// * Import it before the code under test; `load()` loads every account afresh, `resetLoadState()` empties what a test
// * kept.
import {clearStorage, storage} from '@/tests/helpers/sessionStorageFake';
import {slotRecord} from '@/tests/fixtures/authKey';
import {ACCOUNT_STORAGE_NAMES} from '@appManagers/utils/storages/createStorages';

export {storage} from '@/tests/helpers/sessionStorageFake';

export {AUTH_KEY} from '@/tests/fixtures/authKey';
export const SIGNED_IN = {_: 'authStateSignedIn'};

export const resetOf = (loaded: {resetStorages: Map<string, unknown>}) => [...loaded.resetStorages.keys()].sort();
export const ALL_RESET = [...ACCOUNT_STORAGE_NAMES].sort();

export const states: Record<string, Record<string, any>> = {};
export const common: Record<string, any> = {};
export const harness = {readable: true, unreadable: [] as number[], passcode: false, tabPasscode: undefined as boolean | undefined, commonReadable: true};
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

    isAvailable() {
      return isReadable(this.accountNumber);
    }
  }
}));
// Return the same object to every account, as the common storage cache does.
const readCommon = (key: string): any => harness.commonReadable ? common[key] : undefined;
vi.mock('@lib/commonStateStorage', () => ({
  default: {
    get: async(key: string) => readCommon(key),
    getFromCache: readCommon,
    set: async() => {},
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

/** The first and the second slot, of users 1 and 20 */
export function signInTwoAccounts() {
  [1, 20].forEach((userId, i) => {
    storage.values['account' + (i + 1)] = slotRecord(userId);
    states[i + 1] = {userId, authState: SIGNED_IN};
  });
}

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
