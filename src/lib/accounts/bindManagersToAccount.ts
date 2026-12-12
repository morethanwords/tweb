import type {ActiveAccountNumber} from '@lib/accounts/types';
import type {AccountSession} from '@lib/accounts/getCurrentAccount';
import type {AppManagers, TabManagers} from '@lib/managers';

// kept free of imports but types: the calls stack and the screens' base classes read it and must not pull the worker bridge in
type Binder = {
  bind: (accountNumber: ActiveAccountNumber) => object,
  session: () => object,
  of?: AccountSession
};

const binders: WeakMap<object, Binder> = new WeakMap();

/** `bind` gives managers tied to a single account, `session` the ones of the account session the tab is in. */
export function registerAccountBinder(managers: object, binder: Binder) {
  binders.set(managers, binder);
}

/** The tab's own managers (following whichever account it shows) and a session's are replaced; any others, already tied or a test's, are kept. */
export default function bindManagersToAccount(managers: TabManagers | AppManagers, accountNumber: ActiveAccountNumber): AppManagers;
export default function bindManagersToAccount<T extends object>(managers: T, accountNumber: ActiveAccountNumber): T;
export default function bindManagersToAccount(managers: object, accountNumber: ActiveAccountNumber) {
  return (managers && binders.get(managers)?.bind(accountNumber)) || managers;
}

/**
 * `managers` of the account session the tab is in now: once the tab has switched to another account a call through
 * them is not sent and a result on its way is dropped, both rejected as MIDDLEWARE. Whatever lives in one account
 * session takes these; a function that awaits reads its managers once, before the first await
 * (`tweb/managers-before-await`). Managers tied to an account for good (a call's) and a test's are kept.
 */
export function bindManagersToSession(managers: TabManagers | AppManagers): AppManagers;
export function bindManagersToSession<T extends object>(managers: T): T;
export function bindManagersToSession(managers: object) {
  return (managers && binders.get(managers)?.session()) || managers;
}

export function getSessionOf(managers: object): AccountSession {
  return managers && binders.get(managers)?.of;
}
