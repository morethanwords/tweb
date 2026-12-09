/*
 * A click on a notification goes to a tab of the notification's account, and finding out which tab
 * that is waits for the tabs to say their accounts. A tab of another account pinging meanwhile must
 * not take the click as a pending one, nor leave the right tab with nothing.
 */
import {describe, expect, test, vi} from 'vitest';
import pause from '@helpers/schedulers/pause';

const mocks = vi.hoisted(() => ({
  invokeVoid: vi.fn(),
  getClientAccount: vi.fn(),
  save: vi.fn(),
  isFirefox: false
}));

vi.mock('@environment/userAgent', async(importOriginal) => ({
  ...(await importOriginal<typeof import('@environment/userAgent')>()),
  get IS_FIREFOX() {
    return mocks.isFirefox;
  }
}));

vi.mock('@lib/serviceWorker/index.service', async() => ({
  log: (await import('@/tests/helpers/silentLogger')).default(),
  serviceMessagePort: {invokeVoid: mocks.invokeVoid}
}));
vi.mock('@lib/serviceWorker/clientAccounts', () => ({default: mocks.getClientAccount}));
vi.mock('@lib/passcode/deferredIsUsingPasscode', () => ({default: {isUsingPasscode: async() => false}}));
vi.mock('@lib/passcode/keyStore', () => ({default: {get: async(): Promise<undefined> => undefined}}));
vi.mock('@lib/files/idb', () => ({
  default: class {
    get() {
      return Promise.reject();
    }

    save(...args: any[]) {
      return mocks.save(...args);
    }
  }
}));

import {onPing} from '@lib/serviceWorker/push';

// * a window of the app at its address (and, `pdf`, a PDF in a tab of its own, opened from it)
const APP_URL = 'https://web.telegram.org/k/';
const tab = (pdf?: boolean) => ({focus: vi.fn(), url: APP_URL + (pdf ? '?pdf=1#token' : '')});

// * a click on a notification, and what the worker waits for it to do
const click = (data: any) => {
  let handled: Promise<any>;
  window.dispatchEvent(Object.assign(new Event('notificationclick'), {
    notification: {close: () => {}, data},
    action: '',
    waitUntil: (promise: Promise<any>) => handled = promise
  }));
  return handled;
};

const ping = (source?: any) => onPing({
  localNotifications: true,
  accounts: {1: 100, 2: 200}
} as any, source);

describe('a notification click', () => {
  test('waits for the tabs\' accounts without handing the click to a tab that pings meanwhile', async() => {
    const tabOfAccount1 = tab();
    const tabOfAccount2 = tab();
    (window as any).clients = {
      matchAll: async() => [tabOfAccount1, tabOfAccount2],
      openWindow: vi.fn()
    };
    await ping();

    let tellAccounts: () => void;
    const accountsTold = new Promise<void>((resolve) => tellAccounts = resolve);
    mocks.getClientAccount.mockImplementation(async(client: any) => {
      await accountsTold;
      return client === tabOfAccount1 ? 1 : 2;
    });

    const handled = click({user_id: 200, custom: {msg_id: '1'}});
    await vi.waitFor(() => expect(mocks.getClientAccount).toHaveBeenCalled());

    // * account 1's tab pings while the accounts are asked
    await ping(tabOfAccount1);
    expect(mocks.invokeVoid).not.toHaveBeenCalledWith('pushClick', expect.anything(), tabOfAccount1);

    tellAccounts();
    await handled;
    expect(tabOfAccount2.focus).toHaveBeenCalled();
    expect(mocks.invokeVoid).toHaveBeenCalledWith('pushClick', expect.objectContaining({user_id: 200, accountNumber: 2}), tabOfAccount2);

    // * delivered: nothing is left pending for the next tab to ping
    await ping(tabOfAccount1);
    expect(mocks.invokeVoid).toHaveBeenCalledTimes(1);
  });

  test('delivered at once, it supersedes an earlier click still pending', async() => {
    mocks.getClientAccount.mockImplementation(async() => 2);
    const tabOfAccount2 = tab();
    (window as any).clients = {matchAll: async(): Promise<any[]> => [], openWindow: vi.fn()};
    await ping();
    mocks.invokeVoid.mockClear();

    // * no tab of the account yet: the first click waits for one, in a window opened for it
    (window as any).clients = {matchAll: async(): Promise<any[]> => [], openWindow: vi.fn()};
    await click({user_id: 200, custom: {msg_id: '1'}});
    // * the account's tab is there by the second click, which goes to it at once
    (window as any).clients = {matchAll: async() => [tabOfAccount2], openWindow: vi.fn()};
    await click({user_id: 200, custom: {msg_id: '2'}});
    expect(mocks.invokeVoid).toHaveBeenLastCalledWith('pushClick', expect.objectContaining({custom: {msg_id: '2'}}), tabOfAccount2);

    await ping(tabOfAccount2);
    expect(mocks.invokeVoid, 'the earlier click came again').toHaveBeenCalledTimes(1);
  });

  test('an older click delivered late leaves a newer one pending for the window opened for it', async() => {
    (window as any).clients = {matchAll: async(): Promise<any[]> => [], openWindow: vi.fn()};
    await ping();
    mocks.invokeVoid.mockClear();

    // * the first click's tab is slow to say its account; the second click finds no tab and opens one
    const slowTab = tab();
    let tellAccount: () => void;
    const accountTold = new Promise<void>((resolve) => tellAccount = resolve);
    mocks.getClientAccount.mockImplementation(async() => {
      await accountTold;
      return 2;
    });
    const lists = [[slowTab], []];
    (window as any).clients = {matchAll: async() => lists.shift(), openWindow: vi.fn()};

    const older = click({user_id: 200, custom: {msg_id: '1'}});
    await vi.waitFor(() => expect(mocks.getClientAccount).toHaveBeenCalled());
    await click({user_id: 200, custom: {msg_id: '2'}});
    tellAccount();
    await older;

    const newWindow = {};
    await ping(newWindow);
    expect(mocks.invokeVoid, 'the newer click was lost').toHaveBeenLastCalledWith('pushClick', expect.objectContaining({custom: {msg_id: '2'}}), newWindow);
  });

  // * a PDF's tab, the last one looked at, has the app's address and no app to take the click
  test('goes to the app\'s tab, never to a PDF in a tab of its own', async() => {
    mocks.getClientAccount.mockImplementation(async() => 2);
    const appTab = tab(), pdfTab = tab(true);
    (window as any).clients = {matchAll: async() => [pdfTab, appTab], openWindow: vi.fn()};
    await ping();
    mocks.invokeVoid.mockClear();

    await click({user_id: 200, custom: {msg_id: '1'}});
    expect(pdfTab.focus).not.toHaveBeenCalled();
    expect(appTab.focus).toHaveBeenCalled();
    expect(mocks.invokeVoid).toHaveBeenLastCalledWith('pushClick', expect.objectContaining({custom: {msg_id: '1'}}), appTab);
  });

  test('with no tab of its account, opens the window on that account rather than on the last tab\'s', async() => {
    const openWindow = vi.fn();
    (window as any).clients = {matchAll: async(): Promise<any[]> => [], openWindow};
    // * the last tab to ping showed the second account
    await onPing({
      localNotifications: true,
      accounts: {1: 100, 2: 200},
      settings: {baseUrl: 'https://web.telegram.org/k/?account=2'}
    } as any);
    const openedOn = () => new URL(openWindow.mock.lastCall[0]).searchParams.get('account');

    await click({user_id: 100, custom: {msg_id: '1'}});
    expect(openedOn(), 'a click for the first account').toBeNull();

    // * decrypted, a push says its account by its key
    await click({accountNumber: 3, custom: {msg_id: '2'}});
    expect(openedOn()).toBe('3');
  });

  test('the mute button keeps the worker alive until the mute is stored', async() => {
    mocks.isFirefox = true;
    let stored: () => void;
    mocks.save.mockReturnValue(new Promise<void>((resolve) => stored = resolve));
    let handled: Promise<any>;
    window.dispatchEvent(Object.assign(new Event('notificationclick'), {
      notification: {close: () => {}, data: {user_id: 200}},
      action: 'mute1d',
      waitUntil: (promise: Promise<any>) => handled = promise
    }));
    mocks.isFirefox = false;

    expect(handled, 'the event does not wait').toBeInstanceOf(Promise);
    const settled = vi.fn();
    handled.then(settled);
    await pause(0);
    expect(settled, 'the event ends before the write does').not.toHaveBeenCalled();

    stored();
    await handled;
    expect(mocks.save).toHaveBeenCalledWith('push_mute_until', expect.any(Number));
  });
});
