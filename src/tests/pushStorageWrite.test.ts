/*
 * The service worker keeps what the tabs tell it (accounts, settings…) in its own storage. A value equal to
 * the default must still be written while the storage has not answered yet — the stored one may be another —
 * and a write that fails must not leave a rejected promise nobody holds.
 */
import {afterEach, beforeEach, describe, expect, test, vi} from 'vitest';
import pause from '@helpers/schedulers/pause';

const mocks = vi.hoisted(() => ({
  save: vi.fn(),
  read: (): Promise<unknown> => new Promise(() => {})
}));

vi.mock('@lib/serviceWorker/index.service', async() => ({
  log: (await import('@/tests/helpers/silentLogger')).default(),
  serviceMessagePort: {invokeVoid: vi.fn()}
}));
vi.mock('@lib/serviceWorker/clientAccounts', () => ({default: vi.fn()}));
vi.mock('@lib/passcode/deferredIsUsingPasscode', () => ({default: {isUsingPasscode: async() => false}}));
vi.mock('@lib/passcode/keyStore', () => ({default: {get: async(): Promise<undefined> => undefined}}));
vi.mock('@lib/files/idb', () => ({
  default: class {
    // * by default the storage never answers
    get() {
      return mocks.read();
    }

    save(...args: any[]) {
      return mocks.save(...args);
    }
  }
}));

let push: typeof import('@lib/serviceWorker/push');

// * the storage keeps a cache of its own: a fresh one for each test
beforeEach(async() => {
  vi.resetModules();
  push = await import('@lib/serviceWorker/push');
});

afterEach(() => {
  mocks.read = () => new Promise(() => {});
  mocks.save.mockReset();
});

describe('the service worker\'s storage', () => {
  test('writes a default value while the storage has not answered', () => {
    push.resetPushAccounts();

    expect(mocks.save).toHaveBeenCalledWith('push_accounts', {});
  });

  test('a failed write is caught', async() => {
    // * a thenable: the mock itself would take a promise's rejection as handled
    const handled = vi.fn((_resolve: any, reject: (error: Error) => void) => reject(new Error('quota')));
    mocks.save.mockImplementation(() => ({then: handled}));

    await push.onPing({localNotifications: true, settings: {volume: 0.5}} as any);
    await pause(0);

    expect(handled).toHaveBeenCalled();
  });
});

describe('the service worker\'s storage after a failed write', () => {
  test('writes the same value again', async() => {
    mocks.save.mockImplementationOnce(() => Promise.reject(new Error('quota')));
    push.resetPushAccounts();
    await pause(0);
    push.resetPushAccounts();

    expect(mocks.save).toHaveBeenCalledTimes(2);
  });

  test('a reset whose write fails writes again after an earlier reset\'s write came through', async() => {
    const writes: ((fail?: boolean) => void)[] = [];
    const accountWrites = () => mocks.save.mock.calls.filter(([key]) => key === 'push_accounts').length;
    mocks.save.mockImplementation((key: string) => new Promise<void>((resolve, reject) => {
      key === 'push_accounts' && writes.push((fail) => fail ? reject(new Error('quota')) : resolve());
      key !== 'push_accounts' && resolve();
    }));
    push.resetPushAccounts();
    await push.onPing({localNotifications: true, accounts: {1: 100}} as any);
    push.resetPushAccounts();
    expect(accountWrites()).toBe(3);

    writes[0]();
    writes[1]();
    writes[2](true);
    await pause(0);
    push.resetPushAccounts();

    expect(accountWrites()).toBe(4);
  });
});

describe('the service worker\'s storage while a write is on its way', () => {
  test('the same value coming again is not written again', async() => {
    mocks.save.mockImplementation(() => new Promise(() => {}));
    const ping = () => push.onPing({localNotifications: true, settings: {volume: 0.5}} as any);

    await ping();
    await ping();
    await ping();

    expect(mocks.save.mock.calls.filter(([key]) => key === 'push_settings')).toHaveLength(1);
  });
});

describe('the service worker\'s storage after a failed read', () => {
  test('writes a default value: the fallback of the read is not what is stored', async() => {
    mocks.read = () => Promise.reject(new Error('storage'));
    vi.resetModules();
    // * the module reads its storage as it loads
    const fresh = await import('@lib/serviceWorker/push');
    await pause(0);

    fresh.resetPushAccounts();

    expect(mocks.save).toHaveBeenCalledWith('push_accounts', {});
  });
});
