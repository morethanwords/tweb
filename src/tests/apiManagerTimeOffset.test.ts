// * How far the device's clock is from the server's is found out from the server (a bad_msg_notification, a new auth
// * key) and kept on the device, for the next run to start from: with nothing kept a run goes by the device's clock
// * alone - its first requests are refused with a wrong msg_id when the clock is far off, and everything that turns
// * server dates into the device's time (a kept temporary key's lifetime, messages, statuses, polls) is off by the
// * difference. The offset is the device's, so every account of the worker starts from it.

import {storage, clearStorage} from '@/tests/helpers/sessionStorageFake';

vi.mock('@lib/passcode/deferredIsUsingPasscode', () => ({default: {isUsingPasscode: async() => false, resolveDeferred: () => {}}}));

import makeError from '@helpers/makeError';
import makeAccountApiManager from '@/tests/helpers/accountApiManager';

const DC_ID = 2;
const HOUR = 3600;

// * the device's clock now, and the server's an hour ahead of it
const LOCAL_MS = 1_800_000_000_000;
const SERVER_SECONDS = LOCAL_MS / 1000 + HOUR;

/** A worker started anew: nothing of the previous one's modules, only what the device keeps */
function startWorker() {
  vi.resetModules();
}

/** An account's ApiManager with no network, whose events to the tabs go to `dispatchEvent` */
async function startAccount(accountNumber: number, dispatchEvent = vi.fn()) {
  const {apiManager, timeManager} = await makeAccountApiManager(accountNumber, {
    rootScope: {premium: false, dispatchEvent},
    // * no key on this DC and none to be made: getNetworker goes as far as the clock and stops
    authorizer: {auth: () => Promise.reject(makeError('NO_NETWORK' as ErrorType))}
  });

  await apiManager.getNetworker(DC_ID).catch(() => {});
  return timeManager;
}

beforeEach(() => {
  clearStorage();
  startWorker();
});

describe('the offset to the server\'s clock', () => {
  test('found out in one run is where the next run starts', async() => {
    const firstRun = await startAccount(1);
    expect(firstRun.getServerTimeOffset()).toBe(0);

    // * as a bad_msg_notification has the networker do
    firstRun.applyServerTime(SERVER_SECONDS, LOCAL_MS);
    expect(firstRun.getServerTimeOffset()).toBe(HOUR);

    startWorker();
    const nextRun = await startAccount(1);
    expect(nextRun.getServerTimeOffset()).toBe(HOUR);
  });

  test('is where every account of the worker starts, and any of them keeps a new one', async() => {
    storage.values.server_time_offset = HOUR;

    const accounts = [await startAccount(1), await startAccount(2), await startAccount(3)];
    expect(accounts.map((timeManager) => timeManager.getServerTimeOffset())).toEqual([HOUR, HOUR, HOUR]);

    accounts[2].applyServerTime(SERVER_SECONDS + HOUR, LOCAL_MS);
    startWorker();
    const nextRun = await startAccount(1);
    expect(nextRun.getServerTimeOffset()).toBe(2 * HOUR);
  });
});

describe('the offset the tabs keep a copy of (@stores/serverTime)', () => {
  test('is reported as the worker takes the one the device kept, and as the server sets a new one', async() => {
    storage.values.server_time_offset = HOUR;
    const dispatchEvent = vi.fn();
    const timeManager = await startAccount(1, dispatchEvent);
    expect(dispatchEvent).toHaveBeenCalledWith('server_time_offset', HOUR);

    timeManager.applyServerTime(SERVER_SECONDS + HOUR, LOCAL_MS);
    expect(dispatchEvent).toHaveBeenLastCalledWith('server_time_offset', 2 * HOUR);
  });

  test('is told to a tab only once the one the device kept is in, before any connection', async() => {
    storage.values.server_time_offset = HOUR;
    const {apiManager} = await makeAccountApiManager(1, {rootScope: {premium: false, dispatchEvent: vi.fn()}});
    expect(await apiManager.getServerTimeOffset()).toBe(HOUR);
  });

  test('is not reported when nothing was kept and nothing changed', async() => {
    const dispatchEvent = vi.fn();
    await startAccount(1, dispatchEvent);
    expect(dispatchEvent).not.toHaveBeenCalledWith('server_time_offset', expect.anything());
  });
});
