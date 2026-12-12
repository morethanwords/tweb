import {AUTH_KEY, SIGNED_IN, storage, states, harness, load, resetLoadState, resetOf, tabTakesPasscode} from '@/tests/helpers/loadStateHarness';
import {keptAsJSON} from '@/tests/helpers/sessionStorageFake';
import {installWebLocks, removeWebLocks} from '@/tests/helpers/webLocks';
import {announcePasscodeChange} from '@config/broadcastChannel';
import deferredPromise from '@helpers/cancellablePromise';
import pause from '@helpers/schedulers/pause';
import {SIGN_IN_KEYS} from '@lib/accounts/constants';

const LOAD_BUDGET = 1000;

const ACCOUNT = {dcId: 2, dc2_auth_key: AUTH_KEY, userId: '1'};
const keepState = () => states[1] = {userId: 1, authState: SIGNED_IN, updates: {pts: 100}};

function expectKept(loaded: Awaited<ReturnType<typeof load>>) {
  expect(loaded[1].state.authState, 'the account is not taken for signed out').toEqual(SIGNED_IN);
  expect(loaded[1].userId).toBe(1);
  expect(resetOf(loaded[1]), 'nothing kept of it is reset').toEqual([]);
  expect(loaded[1].state.updates).toEqual({pts: 100});
}

beforeAll(async() => {
  await load();
});

beforeEach(resetLoadState);

afterEach(removeWebLocks);

test('the accounts are loaded once a passcode change elsewhere is done', async() => {
  keepState();
  installWebLocks();
  const done = deferredPromise<void>();
  const changing = announcePasscodeChange({emit: () => {}} as any, () => done);

  const loading = load();
  await Promise.race([loading, pause(LOAD_BUDGET)]);
  storage.values.account1 = ACCOUNT;
  done.resolve();
  await changing;

  expectKept(await loading);
});

describe('a tab that took the passcode for on or off before it was turned the other way', () => {
  const ENCRYPTABLE: readonly string[] = SIGN_IN_KEYS;
  const encrypted: Record<string, any> = {};
  const routed = keptAsJSON((key) => ENCRYPTABLE.includes(key) && tabTakesPasscode() ? encrypted : storage.values);
  const original = {get: storage.get.getMockImplementation(), set: storage.set.getMockImplementation(), delete: storage.delete.getMockImplementation()};

  beforeEach(() => {
    for(const key in encrypted) delete encrypted[key];
    storage.get.mockImplementation(routed.get);
    storage.set.mockImplementation(routed.set);
    storage.delete.mockImplementation(routed.delete);
  });

  afterEach(() => {
    storage.get.mockImplementation(original.get);
    storage.set.mockImplementation(original.set);
    storage.delete.mockImplementation(original.delete);
  });

  test.each([
    ['on', false],
    ['off', true]
  ])('turned %s, its accounts are read where they went', async(_, wasOn) => {
    keepState();
    harness.passcode = harness.tabPasscode = wasOn;
    const [before, after] = wasOn ? [encrypted, storage.values] : [storage.values, encrypted];
    before.account1 = ACCOUNT;
    before.user_auth = {dcID: 2, id: '1'};
    before.dc = 2;

    installWebLocks();
    const request = vi.spyOn(navigator.locks, 'request');
    const done = deferredPromise<void>();
    const changing = announcePasscodeChange({emit: () => {}} as any, async() => {
      await done;
      for(const key of ENCRYPTABLE) {
        if(key in before) {
          after[key] = before[key];
          delete before[key];
        }
      }
      harness.passcode = !wasOn;
    });

    const loading = load();
    await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2));
    done.resolve();
    await changing;

    expectKept(await loading);
    expect(after.account1, 'its slot stays as it was moved').toMatchObject(ACCOUNT);
    expect(before.account1, 'the old keys are not taken for a first account in the store it left').toBeUndefined();
  });
});
