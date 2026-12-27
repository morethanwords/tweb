// @vitest-environment ./src/tests/domEnv.ts
import {afterEach, beforeEach, describe, expect, test, vi} from 'vitest';
import pause from '@helpers/schedulers/pause';
import deferred from '@/tests/helpers/deferred';
import {APP_URL, deliverPush} from '@/tests/helpers/servicePush';

const mocks = vi.hoisted(() => ({
  invoke: vi.fn((): Promise<unknown> => Promise.reject(new Error('TIMEOUT'))),
  invokeVoid: vi.fn(),
  getClientAccount: vi.fn(async() => 1),
  isUsingPasscode: vi.fn(async() => false),
  passcodeKnown: undefined as boolean | undefined,
  save: vi.fn(),
  read: (_key: string): Promise<unknown> => new Promise(() => {})
}));

vi.mock('@lib/serviceWorker/index.service', async() => ({
  log: (await import('@/tests/helpers/silentLogger')).default(),
  serviceMessagePort: {invoke: mocks.invoke, invokeVoid: mocks.invokeVoid}
}));
vi.mock('@lib/serviceWorker/clientAccounts', () => ({default: mocks.getClientAccount}));
vi.mock('@lib/passcode/deferredIsUsingPasscode', () => ({default: {
  isUsingPasscode: () => mocks.isUsingPasscode(),
  isUsingPasscodeUndeferred: () => mocks.passcodeKnown
}}));
vi.mock('@lib/passcode/keyStore', () => ({default: {getUndeferred: (): undefined => undefined}}));
vi.mock('@lib/files/idb', () => ({
  default: class {
    get(key: string) {
      return mocks.read(key);
    }

    save(...args: any[]) {
      return mocks.save(...args);
    }
  }
}));

const addedListeners: Array<[string, EventListenerOrEventListenerObject]> = [];

async function loadFreshPushModule() {
  // push.ts registers window listeners and keeps a storage cache at module scope; isolate each import.
  const origAdd = window.addEventListener.bind(window);
  const spy = vi.spyOn(window, 'addEventListener').mockImplementation((type: string, listener: any, options?: any) => {
    addedListeners.push([type, listener]);
    return origAdd(type, listener, options);
  });
  vi.resetModules();
  try {
    return await import('@lib/serviceWorker/push');
  } finally {
    spy.mockRestore();
  }
}

afterEach(() => {
  for(const [type, listener] of addedListeners.splice(0)) {
    window.removeEventListener(type, listener);
  }
  delete (window as any).registration;
  delete (window as any).clients;
  mocks.invoke.mockReset();
  mocks.invoke.mockImplementation((): Promise<unknown> => Promise.reject(new Error('TIMEOUT')));
  mocks.invokeVoid.mockReset();
  mocks.getClientAccount.mockReset();
  mocks.getClientAccount.mockImplementation(async() => 1);
  mocks.isUsingPasscode.mockReset();
  mocks.isUsingPasscode.mockImplementation(async() => false);
  mocks.read = () => new Promise(() => {});
  mocks.save.mockReset();
});

describe('an encrypted push that starts the worker', () => {
  test('is shown once what the worker keeps is read', async() => {
    const storageRead = deferred();
    const stored: Record<string, unknown> = {push_keys_ids_base64: ['AAAA']};
    mocks.isUsingPasscode.mockImplementation(async() => true);
    mocks.read = async(key: string) => {
      await storageRead.promise;
      return stored[key];
    };

    await loadFreshPushModule();

    const {showNotification, handled} = deliverPush({p: 'AAAAencrypted'});
    expect(handled, 'the push was not waited for').toBeDefined();

    storageRead.resolve();
    await handled;

    expect(mocks.invoke).toHaveBeenCalledWith('decryptPush', {p: 'AAAAencrypted', keyIdBase64: 'AAAA'}, undefined, undefined, undefined, 1000);
    expect(showNotification).toHaveBeenCalledTimes(1);
    expect(showNotification).toHaveBeenCalledWith('Telegram', expect.objectContaining({body: 'You have a new message'}));
  });
});

describe('an encrypted push', () => {
  test('is for the account at its key\'s place, past an empty slot', async() => {
    const stored: Record<string, unknown> = {push_keys_ids_base64: ['AAAA', undefined, 'CCCC']};
    mocks.isUsingPasscode.mockImplementation(async() => true);
    mocks.read = async(key: string) => stored[key];

    await loadFreshPushModule();

    const {showNotification, handled} = deliverPush({p: 'CCCCencrypted'});
    await handled;

    expect(mocks.invoke).toHaveBeenCalledWith('decryptPush', {p: 'CCCCencrypted', keyIdBase64: 'CCCC'}, undefined, undefined, undefined, 1000);
    expect(showNotification).toHaveBeenCalledWith('Telegram', expect.objectContaining({data: expect.objectContaining({accountNumber: 3})}));
  });
});

describe('a push with tabs open', () => {
  const push = {loc_key: 'MESSAGE_TEXT', loc_args: [] as string[], title: 'Ann', description: 'Hi', mute: '0', random_id: 1, custom: {from_id: '5', msg_id: '1'}};
  const windows: any[] = ['1', '2'].map((id) => ({id, url: APP_URL}));

  const send = async(answer: (client: any) => Promise<unknown>) => {
    mocks.read = async(): Promise<undefined> => undefined;
    await loadFreshPushModule();
    mocks.invoke.mockImplementation((async(type: string, _payload: unknown, _withAck: unknown, client: any) => {
      expect(type).toBe('showsNotifications');
      return answer(client);
    }) as any);

    const {showNotification, handled} = deliverPush(push, windows);
    await handled;
    return showNotification;
  };

  test('is left to a tab that shows notifications itself', async() => {
    expect(await send(async(client) => client === windows[1])).not.toHaveBeenCalled();
  });

  test('is shown when no tab does: deactivated or not answering', async() => {
    const showNotification = await send((client) => client === windows[0] ? Promise.resolve(false) : Promise.reject(new Error('TIMEOUT')));
    expect(showNotification).toHaveBeenCalledWith('Ann', expect.objectContaining({body: 'Hi'}));
  });

  test('keeps its sender and text when the last tab has gone, and no one tells whether there is a passcode', async() => {
    mocks.isUsingPasscode.mockImplementation(() => new Promise(() => {}));
    const tabs = windows.splice(0);
    const showNotification = await send(async() => false);
    windows.push(...tabs);
    expect(showNotification).toHaveBeenCalledWith('Ann', expect.objectContaining({body: 'Hi'}));
  });

  test('says nothing of its sender or text while the app is locked', async() => {
    mocks.passcodeKnown = true;
    const showNotification = await send(() => Promise.reject(new Error('no listener')));
    mocks.passcodeKnown = undefined;
    expect(showNotification).toHaveBeenCalledWith('Telegram', expect.objectContaining({body: 'You have a new message'}));
  });
});

describe('the service worker\'s storage', () => {
  let push: typeof import('@lib/serviceWorker/push');

  beforeEach(async() => {
    push = await loadFreshPushModule();
  });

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

  describe('after a failed write', () => {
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

  describe('while a write is on its way', () => {
    test('the same value coming again is not written again', async() => {
      mocks.save.mockImplementation(() => new Promise(() => {}));
      const ping = () => push.onPing({localNotifications: true, settings: {volume: 0.5}} as any);

      await ping();
      await ping();
      await ping();

      expect(mocks.save.mock.calls.filter(([key]) => key === 'push_settings')).toHaveLength(1);
    });
  });

  describe('after a failed read', () => {
    test('writes a default value: the fallback of the read is not what is stored', async() => {
      mocks.read = () => Promise.reject(new Error('storage'));
      // * the module reads its storage as it loads
      const fresh = await loadFreshPushModule();
      await pause(0);

      fresh.resetPushAccounts();

      expect(mocks.save).toHaveBeenCalledWith('push_accounts', {});
    });
  });
});
