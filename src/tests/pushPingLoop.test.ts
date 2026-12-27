// @vitest-environment ./src/tests/domEnv.ts
const mocks = vi.hoisted(() => ({
  getKeysIdsBase64: vi.fn((): Promise<string[]> => Promise.resolve([])),
  getAccounts: vi.fn((): Promise<any[]> => Promise.resolve([])),
  reload: vi.fn(),
  deactivatedReason: undefined as string | undefined,
  isLocked: false
}));

vi.mock('@lib/apiManagerProxy', () => ({
  default: {pushSingleManager: {getKeysIdsBase64: mocks.getKeysIdsBase64}, isLocked: () => mocks.isLocked}
}));
vi.mock('@lib/accounts/accountController', () => ({
  default: {getAccounts: mocks.getAccounts}
}));
vi.mock('@components/appNavigationController', () => ({default: {reload: mocks.reload}}));
vi.mock('@lib/singleInstance', () => ({default: {get deactivatedReason() { return mocks.deactivatedReason; }}}));

import {WebPushApiManager} from '@lib/webPushApiManager';
import dispatchedEvents from '@/tests/helpers/dispatchedEvents';

function setup() {
  const manager = new WebPushApiManager();
  manager.isAvailable = true;
  const invokeVoid = vi.fn();
  manager.serviceMessagePort = {invokeVoid} as any;
  const pings = () => dispatchedEvents(invokeVoid, 'pushPing').length;
  return {manager, pings};
}

async function expectOnePingEvery10s(pings: () => number) {
  await vi.advanceTimersByTimeAsync(0);
  const first = pings();
  await vi.advanceTimersByTimeAsync(30e3);
  expect(pings() - first).toBe(3);
  return first;
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  mocks.getKeysIdsBase64.mockReset();
  mocks.getAccounts.mockReset().mockImplementation(() => Promise.resolve([]));
  vi.useRealTimers();
});

describe('the push ping', () => {
  test('started twice at once runs once', async() => {
    const {manager, pings} = setup();

    manager.setSettings({} as any);
    manager.isAliveNotify();

    expect(await expectOnePingEvery10s(pings)).toBeGreaterThanOrEqual(1);
  });

  test('a burst of settings changes leaves one ping every 10 s', async() => {
    const {manager, pings} = setup();

    for(let i = 0; i < 5; ++i) {
      manager.setSettings({volume: i / 10} as any);
    }

    await expectOnePingEvery10s(pings);
  });

  test('a failed read of the accounts does not stop the pings', async() => {
    const {manager, pings} = setup();
    mocks.getKeysIdsBase64.mockImplementationOnce(() => Promise.reject(new Error('storage')));

    manager.isAliveNotify();
    await vi.advanceTimersByTimeAsync(0);
    expect(pings()).toBe(0);

    await vi.advanceTimersByTimeAsync(30e3);
    expect(pings()).toBeGreaterThanOrEqual(2);
  });

  test('a read that is still out is not asked again while the other one fails', async() => {
    mocks.getAccounts.mockImplementation(() => Promise.reject(new Error('storage')));
    mocks.getKeysIdsBase64.mockImplementation(() => new Promise(() => {}));
    const {manager} = setup();

    manager.isAliveNotify();
    await vi.advanceTimersByTimeAsync(30e3);
    expect(mocks.getKeysIdsBase64).toHaveBeenCalledTimes(1);
  });
});

test('a locked or deactivated tab tells the service worker that it shows nothing, and the deactivated one leaves it the click it reloads by', () => {
  const {manager} = setup(), listeners: Record<string, (payload?: any) => unknown> = {}, opened = vi.fn();
  manager.isAvailable = false;
  manager.serviceMessagePort.addEventListener = ((type: string, listener: () => unknown) => listeners[type] = listener) as any;
  manager.addEventListener('push_notification_click', opened);
  manager.start();

  expect(listeners.showsNotifications()).toBe(true);
  listeners.pushClick({});
  expect(opened).toHaveBeenCalledOnce();

  // * locked in its page
  mocks.isLocked = true;
  expect(listeners.showsNotifications()).toBe(false);
  mocks.isLocked = false;

  mocks.deactivatedReason = 'version';
  expect(listeners.showsNotifications()).toBe(false);
  expect(() => listeners.pushClick({})).toThrow();
  expect(mocks.reload).toHaveBeenCalledOnce();
  expect(opened).toHaveBeenCalledOnce();
  mocks.deactivatedReason = undefined;
});
