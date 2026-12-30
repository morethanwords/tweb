// @vitest-environment ./src/tests/domEnv.ts
import {describe, expect, test, vi} from 'vitest';
import deferred from '@/tests/helpers/deferred';
import pause from '@helpers/schedulers/pause';
import {APP_URL, deliverPush} from '@/tests/helpers/servicePush';

const mocks = vi.hoisted(() => ({
  invokeVoid: vi.fn(),
  invokeTimeout: 0,
  getClientAccount: vi.fn(),
  save: vi.fn(),
  passcode: false,
  unlocked: false,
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
  serviceMessagePort: {
    invokeVoid: mocks.invokeVoid,
    invoke: async(type: string, payload: any, _withAck: boolean, port: any, _transfer: any, timeout: number) => {
      mocks.invokeTimeout = timeout;
      return mocks.invokeVoid(type, payload, port);
    }
  }
}));
vi.mock('@lib/serviceWorker/clientAccounts', () => ({default: mocks.getClientAccount}));
vi.mock('@lib/passcode/deferredIsUsingPasscode', () => ({default: {isUsingPasscode: async() => mocks.passcode, isUsingPasscodeUndeferred: () => mocks.passcode}}));
vi.mock('@lib/passcode/keyStore', () => ({default: {getUndeferred: () => mocks.unlocked ? {} : null}}));
vi.mock('@lib/files/idb', () => ({
  default: class {
    get() {
      return Promise.reject();
    }

    async save(...args: any[]) {
      return mocks.save(...args);
    }

    async delete() {}
  }
}));

import {closeAllNotifications, onPing, onShownNotification} from '@lib/serviceWorker/push';

const tab = (pdf?: boolean) => ({focus: vi.fn(), url: APP_URL + (pdf ? '?pdf=1#token' : '')});

const click = (data: any) => {
  let handled!: Promise<any>;
  window.dispatchEvent(Object.assign(new Event('notificationclick'), {
    notification: {close: () => {}, data},
    action: '',
    waitUntil: (promise: Promise<any>) => handled = promise
  }));
  return handled;
};

async function onlyTab() {
  mocks.getClientAccount.mockImplementation(async() => 2);
  const client = tab();
  (window as any).clients = {matchAll: async() => [client], openWindow: vi.fn()};
  await ping();
  mocks.invokeVoid.mockClear();
  return client;
}

const ping = (source?: any) => onPing({
  localNotifications: true,
  accounts: {1: 100, 2: 200}
} as any, source);

describe('a notification click', () => {
  test('the tab takes the click before focus can mark its previous chat read', async() => {
    const client = await onlyTab();
    const delivered = deferred();
    mocks.invokeVoid.mockReturnValueOnce(delivered.promise);
    const handled = click({accountNumber: 2, custom: {peerId: '5', msg_id: '9'}});
    try {
      await vi.waitFor(() => expect(mocks.invokeVoid).toHaveBeenCalledOnce());
      expect(client.focus).not.toHaveBeenCalled();
    } finally {
      delivered.resolve();
      await handled;
    }
    expect(client.focus).toHaveBeenCalledOnce();
  });

  test('a locked tab gets focus but only takes the click once it has unlocked', async() => {
    const client = tab();
    (window as any).clients = {matchAll: async() => [client]};
    mocks.getClientAccount.mockResolvedValue(1);
    mocks.invokeVoid.mockClear();
    mocks.passcode = true;
    try {
      await click({accountNumber: 1, custom: {msg_id: '9'}});
      expect(client.focus).toHaveBeenCalledOnce();
      await ping(client);
      expect(mocks.invokeVoid).not.toHaveBeenCalled();
      mocks.unlocked = true;
      await ping(client);
      await ping(client);
      expect(mocks.invokeVoid).toHaveBeenCalledOnce();
      expect(mocks.invokeVoid).toHaveBeenCalledWith('pushClick', expect.objectContaining({custom: {msg_id: '9'}}), client);
    } finally {
      mocks.passcode = mocks.unlocked = false;
      mocks.invokeVoid.mockClear();
    }
  });

  test('clearing an account closes its notifications and those of no account, and leaves another account\'s', async() => {
    const shown = ['1_peer5', '2_peer5', 'unknown_peer'].map((tag) => ({tag, close: vi.fn()}));
    (window as any).registration = {getNotifications: async() => shown};
    const closed = () => shown.map(({close}) => close.mock.calls.length);

    await closeAllNotifications(undefined, 1);
    expect(closed()).toEqual([1, 0, 1]);
    await closeAllNotifications();
    expect(closed()).toEqual([2, 1, 2]);
  });

  test('an encrypted push no key opens is of no account, and its click goes to any tab', async() => {
    await ping();
    const {showNotification, handled} = deliverPush({p: 'unknown'});
    await handled;
    const [, {tag, data}] = showNotification.mock.calls[0];
    expect(tag).toBe('unknown_peer');

    const client = await onlyTab();
    await click(data);
    expect(client.focus).toHaveBeenCalledOnce();
    expect(mocks.invokeVoid).toHaveBeenCalledWith('pushClick', expect.objectContaining({accountNumber: undefined}), client);
  });

  test('a channel post shown locally suppresses only the push for that account', async() => {
    const showNotification = vi.fn(async(_title: string, _options: NotificationOptions) => {});
    (window as any).registration = {showNotification};
    (window as any).clients = {matchAll: async(): Promise<any[]> => []};
    await ping();
    const push = (user_id: number, msg_id: string) => {
      let handled!: Promise<void>;
      window.dispatchEvent(Object.assign(new Event('push'), {
        data: {json: () => ({user_id, loc_key: 'MESSAGE_TEXT', custom: {channel_id: '51', msg_id}})},
        waitUntil: (promise: Promise<void>) => handled = promise
      }));
      return handled;
    };
    onShownNotification('1_-51_12');
    await push(200, '12');
    await push(100, '12');
    await push(100, '13');
    const shown = showNotification.mock.calls.map(([, options]) => options);
    expect(shown.map(({data}) => [data.user_id, data.custom.msg_id])).toEqual([[200, '12'], [100, '13']]);
    expect(shown[0].tag).not.toBe(shown[1].tag);
  });

  test('while its window starts up a push stays pending through another account’s ping', async() => {
    const first = tab(), second = tab();
    const openWindow = vi.fn();
    (window as any).clients = {matchAll: async() => [first], openWindow};
    mocks.getClientAccount.mockImplementation(async(client) => client === first ? 1 : 2);
    await ping();
    mocks.invokeVoid.mockClear();

    await click({user_id: '200', custom: {channel_id: '51', msg_id: '12', topic_id: '7'}});
    expect(new URL(openWindow.mock.lastCall![0]).searchParams.get('account')).toBe('2');
    await ping(first);
    expect(mocks.invokeVoid).not.toHaveBeenCalled();
    await Promise.all([ping(second), ping(second)]);
    expect(mocks.invokeVoid).toHaveBeenCalledOnce();
    expect(mocks.invokeVoid).toHaveBeenCalledWith('pushClick', expect.objectContaining({
      accountNumber: 2, custom: {channel_id: '51', msg_id: '12', topic_id: '7'}
    }), second);
    mocks.invokeVoid.mockClear();
    mocks.getClientAccount.mockClear();
  });

  test('waits for the tabs\' accounts without handing the click to a tab that pings meanwhile', async() => {
    const tabOfAccount1 = tab();
    const tabOfAccount2 = tab();
    (window as any).clients = {
      matchAll: async() => [tabOfAccount1, tabOfAccount2],
      openWindow: vi.fn()
    };
    await ping();

    let tellAccounts!: () => void;
    const accountsTold = new Promise<void>((resolve) => tellAccounts = resolve);
    mocks.getClientAccount.mockImplementation(async(client: any) => {
      await accountsTold;
      return client === tabOfAccount1 ? 1 : 2;
    });

    const handled = click({user_id: 200, custom: {msg_id: '1'}});
    await vi.waitFor(() => expect(mocks.getClientAccount).toHaveBeenCalled());

    await ping(tabOfAccount1);
    expect(mocks.invokeVoid).not.toHaveBeenCalledWith('pushClick', expect.anything(), tabOfAccount1);

    tellAccounts();
    await handled;
    expect(tabOfAccount2.focus).toHaveBeenCalled();
    expect(mocks.invokeVoid).toHaveBeenCalledWith('pushClick', expect.objectContaining({user_id: 200, accountNumber: 2}), tabOfAccount2);

    await ping(tabOfAccount1);
    expect(mocks.invokeVoid).toHaveBeenCalledTimes(1);
  });

  test('delivered at once, it supersedes an earlier click still pending', async() => {
    mocks.getClientAccount.mockImplementation(async() => 2);
    const tabOfAccount2 = tab();
    (window as any).clients = {matchAll: async(): Promise<any[]> => [], openWindow: vi.fn()};
    await ping();
    mocks.invokeVoid.mockClear();

    (window as any).clients = {matchAll: async(): Promise<any[]> => [], openWindow: vi.fn()};
    await click({user_id: 200, custom: {msg_id: '1'}});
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

    const slowTab = tab();
    let tellAccount!: () => void;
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

  test('a tab still loading, not listening for clicks yet, takes the click with its first ping', async() => {
    const loadingTab = await onlyTab();

    mocks.invokeVoid.mockRejectedValueOnce(new Error('no listener'));
    await click({user_id: 200, custom: {msg_id: '1'}});
    expect(loadingTab.focus).toHaveBeenCalled();
    await ping(loadingTab);
    expect(mocks.invokeVoid).toHaveBeenCalledTimes(2);
    expect(mocks.invokeVoid).toHaveBeenLastCalledWith('pushClick', expect.objectContaining({custom: {msg_id: '1'}}), loadingTab);
  });

  test('a tab that never answers does not hold the event open, nor gets the click again', async() => {
    const silentTab = await onlyTab();

    mocks.invokeVoid.mockRejectedValueOnce({type: 'TIMEOUT'});
    await click({user_id: 200, custom: {msg_id: '1'}});
    expect(mocks.invokeTimeout).toBeGreaterThan(0);
    await ping(silentTab);
    expect(mocks.invokeVoid).toHaveBeenCalledOnce();
  });

  test('goes to the app\'s tab, never to a standalone PDF', async() => {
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
    await onPing({
      localNotifications: true,
      accounts: {1: 100, 2: 200},
      settings: {baseUrl: 'https://web.telegram.org/k/?account=2'}
    } as any);
    const openedOn = () => new URL(openWindow.mock.lastCall![0]).searchParams.get('account');

    await click({user_id: 100, custom: {msg_id: '1'}});
    expect(openedOn(), 'a click for the first account').toBeNull();

    await click({accountNumber: 3, custom: {msg_id: '2'}});
    expect(openedOn()).toBe('3');

    await click({accountNumber: 3, user_id: 200, custom: {msg_id: '3'}});
    expect(openedOn(), 'the account established by decryption').toBe('3');
  });

  test('the mute button keeps the worker alive until the mute is stored', async() => {
    mocks.isFirefox = true;
    let stored!: () => void;
    mocks.save.mockReturnValue(new Promise<void>((resolve) => stored = resolve));
    let handled!: Promise<any>;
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
