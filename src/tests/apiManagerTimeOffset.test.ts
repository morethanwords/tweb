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

/** An account's ApiManager with no network */
async function startAccount(accountNumber: number) {
  const {apiManager, timeManager} = await makeAccountApiManager(accountNumber, {
    rootScope: {premium: false, dispatchEvent: vi.fn()},
    // * no key on this DC and none to be made: getNetworker goes as far as the clock and stops
    authorizer: {auth: () => Promise.reject(makeError('NO_NETWORK' as ErrorType))}
  });

  await apiManager.getNetworker(DC_ID).catch(() => {});
  return timeManager;
}

describe('the offset to the server\'s clock', () => {
  beforeEach(() => {
    clearStorage();
    startWorker();
  });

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
