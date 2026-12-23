
import {storage, clearStorage} from '@/tests/helpers/sessionStorageFake';

vi.mock('@lib/passcode/deferredIsUsingPasscode', () => ({default: {isUsingPasscode: async() => false, resolveDeferred: () => {}}}));

import makeError from '@helpers/makeError';
import makeAccountApiManager from '@/tests/helpers/accountApiManager';

const DC_ID = 2;
const HOUR = 3600;

const LOCAL_MS = 1_800_000_000_000;
const SERVER_SECONDS = LOCAL_MS / 1000 + HOUR;

function startWorker() {
  vi.resetModules();
}

async function startAccount(accountNumber: number, dispatchEvent = vi.fn()) {
  const {apiManager, timeManager} = await makeAccountApiManager(accountNumber, {
    rootScope: {premium: false, dispatchEvent},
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
