// * a tab that starts while a worker of the site turns the passcode on or off - the accounts on their way between the
// * encrypted store and the session's storage - loads the accounts once that worker is done: a slot read half way
// * through looks signed out, and would be signed out for that start, what is kept of it reset
import {AUTH_KEY, SIGNED_IN, storage, states, load, resetLoadState} from '@/tests/helpers/loadStateHarness';
import {installWebLocks, removeWebLocks} from '@/tests/helpers/webLocks';
import {announcePasscodeChange} from '@config/broadcastChannel';
import deferredPromise from '@helpers/cancellablePromise';
import pause from '@helpers/schedulers/pause';

// * long past what loading takes here once its modules are in
const LOAD_BUDGET = 1000;

beforeAll(async() => {
  await load();
});

beforeEach(resetLoadState);

afterEach(removeWebLocks);

test('the accounts are loaded once a passcode change elsewhere is done', async() => {
  states[1] = {userId: 1, authState: SIGNED_IN, updates: {pts: 100}};
  installWebLocks();
  // * the worker that changes the passcode, with the account out of the session's storage till it is done
  const done = deferredPromise<void>();
  const changing = announcePasscodeChange({emit: () => {}} as any, () => done);

  const loading = load();
  await Promise.race([loading, pause(LOAD_BUDGET)]);
  storage.values.account1 = {dcId: 2, dc2_auth_key: AUTH_KEY, userId: '1'};
  done.resolve();
  await changing;

  const loaded = await loading;
  expect(loaded[1].state.authState, 'the account is not taken for signed out').toEqual(SIGNED_IN);
  expect(loaded[1].userId).toBe(1);
  expect(loaded[1].resetStorages.size, 'nothing kept of it is reset').toBe(0);
  expect(loaded[1].state.updates).toEqual({pts: 100});
});
