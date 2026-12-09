// Without a service worker (none in the browser, ?noServiceWorker=1) the app runs on, only `apiManagerProxy` has no
// `serviceMessagePort` - there is nothing there to tell. Turning the passcode on, changing it, off, or unlocking with
// it tells the service worker too when there is one, and goes on without it when there is none: stopped half way,
// turning it on left it on, with nothing encrypted and the plain copy of the auth keys left in localStorage - and
// every unlock after it failed, the passcode taken for a wrong one. Nor is it waited for when its registration failed (the
// script not loaded): the port is there, with nothing behind it to answer.

const fakes = vi.hoisted(() => ({
  apiManagerProxy: {
    invoke: vi.fn(async(..._args: any[]): Promise<any> => undefined),
    invokeVoid: vi.fn(),
    changePasscodeInWorker: <T>(invoke: () => Promise<T>) => invoke(),
    serviceMessagePort: undefined as any,
    // * whether a service worker is behind the port
    isServiceWorkerAttached: false,
    tellServiceWorker: (type: any, payload: any): Promise<unknown> => undefined
  },
  rootScope: {dispatchEvent: vi.fn()},
  stored: {} as Record<string, any>,
  updateStorageForLegacy: vi.fn(async() => {})
}));

vi.mock('@lib/solidjs/hotReloadGuard', () => ({
  useLockScreenHotReloadGuard: () => ({rootScope: fakes.rootScope, apiManagerProxy: fakes.apiManagerProxy})
}));
vi.mock('@lib/commonStateStorage', () => ({
  default: {
    set: async(values: Record<string, any>) => Object.assign(fakes.stored, values),
    get: async(key: string) => fakes.stored[key],
    delete: async(key: string) => delete fakes.stored[key]
  }
}));
vi.mock('@lib/files/cacheStorage', () => ({
  default: {temporarilyToggle: vi.fn(), clearEncryptableStorages: vi.fn(async() => {}), resetOpenEncryptableCacheStorages: vi.fn()}
}));
vi.mock('@lib/wallet/vault', () => ({
  sealWalletStorage: async() => {},
  unsealWalletStorageKey: (_key: CryptoKey, turnOff: () => Promise<unknown>) => turnOff(),
  rewrapWalletStorageKey: (_getCurrentKey: unknown, _nextKey: CryptoKey, change: () => Promise<unknown>) => change()
}));
vi.mock('@lib/accounts/accountController', () => ({
  default: {updateStorageForLegacy: fakes.updateStorageForLegacy, get: vi.fn(async() => ({}))}
}));

import {usePasscodeActions} from '@lib/passcode/actions';
import EncryptionKeyStore from '@lib/passcode/keyStore';
import noop from '@helpers/noop';
import deferred from '@/tests/helpers/deferred';
import withTimeout from '@helpers/schedulers/withTimeout';
import ServiceMessagePort, {tellServiceWorker} from '@lib/serviceWorker/serviceMessagePort';
import {getBootSnapshotEpoch, getBootSnapshotKey} from '@lib/bootSnapshot/common';
import {seedBootSnapshots, storedBootSnapshots} from '@/tests/helpers/bootSnapshots';
import {storeBootSnapshot} from '@lib/bootSnapshot/lock';
import {installWebLocks, removeWebLocks} from '@/tests/helpers/webLocks';

const asked = () => fakes.apiManagerProxy.invoke.mock.calls.map(([type]) => type);
/** Turning the passcode on, held at the worker's encryption of the accounts until `encrypted` is resolved. */
async function enablePasscodeHeldAtWorker() {
  const encrypted = deferred();
  fakes.apiManagerProxy.invoke.mockImplementation(async(type: string) => type === 'toggleUsingPasscode' ? encrypted.promise : undefined);
  const enabling = usePasscodeActions().enablePasscode('1234');
  enabling.catch(noop);
  await vi.waitFor(() => expect(asked()).toContain('toggleUsingPasscode'), {timeout: 5000});
  return {encrypted, enabling};
}

// * what turning the passcode on tells the worker, and the service worker when there is one
const TURNING_ON = ['toggleCacheStorage', 'resetEncryptableCacheStorages', 'toggleUsingPasscode', 'toggleCacheStorage'];

describe('the passcode without a service worker', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fakes.apiManagerProxy.invoke.mockReset();
    fakes.apiManagerProxy.serviceMessagePort = undefined;
    fakes.apiManagerProxy.isServiceWorkerAttached = true;
    fakes.apiManagerProxy.tellServiceWorker = (type, payload) => {
      return tellServiceWorker(fakes.apiManagerProxy.serviceMessagePort, fakes.apiManagerProxy.isServiceWorkerAttached, type, payload);
    };
    for(const key in fakes.stored) delete fakes.stored[key];
  });

  test('is turned on whole: the storages are encrypted and the plain copy of the auth keys goes', async() => {
    await usePasscodeActions().enablePasscode('1234');

    expect(asked()).toEqual(TURNING_ON);
    expect(EncryptionKeyStore.getUndeferred()).toBeTruthy();
    expect(fakes.updateStorageForLegacy).toHaveBeenCalledWith(null);
  });

  test('what checks it is the worker\'s to write, with the change: a change it does not take leaves none', async() => {
    fakes.apiManagerProxy.invoke.mockImplementation(async(type: string) => {
      if(type === 'toggleUsingPasscode') throw {type: 'CANCELED'};
    });

    await expect(usePasscodeActions().enablePasscode('1234')).rejects.toMatchObject({type: 'CANCELED'});

    expect(fakes.stored.passcode).toBeUndefined();
    const [, payload] = fakes.apiManagerProxy.invoke.mock.calls.find(([type]) => type === 'toggleUsingPasscode');
    expect(payload.toStore).toEqual({
      verificationHash: expect.any(Uint8Array),
      verificationSalt: expect.any(Uint8Array),
      encryptionSalt: expect.any(Uint8Array)
    });
  });

  test('a change the worker does not make (made already, from another tab) leaves the caches going', async() => {
    fakes.apiManagerProxy.invoke.mockImplementation(async(type: string) => {
      if(type === 'toggleUsingPasscode') throw {type: 'CANCELED'};
    });
    const actions = usePasscodeActions();

    for(const change of [() => actions.enablePasscode('1234'), () => actions.disablePasscode()]) {
      fakes.apiManagerProxy.invoke.mockClear();
      await expect(change()).rejects.toMatchObject({type: 'CANCELED'});
      const toggled = fakes.apiManagerProxy.invoke.mock.calls.filter(([type]) => type === 'toggleCacheStorage').map(([, on]) => on);
      expect(toggled).toEqual([false, true]);
    }
  });

  test('unlocks with it', async() => {
    const actions = usePasscodeActions();
    await actions.enablePasscode('1234');

    expect(await actions.isMyPasscode('1234')).toBe(true);
    await actions.unlockWithPasscode('1234');
    expect(fakes.apiManagerProxy.invokeVoid).toHaveBeenCalledWith('toggleLockOthers', false);
  });

  test('is changed and turned off', async() => {
    const actions = usePasscodeActions();
    await actions.enablePasscode('1234');

    await actions.changePasscode('5678');
    expect(await actions.isMyPasscode('5678')).toBe(true);

    await actions.disablePasscode();
    expect(fakes.stored.passcode).toBeUndefined();
  });

  test('tells the service worker as well when there is one', async() => {
    const serviceMessagePort = {invoke: vi.fn(async(..._args: any[]): Promise<any> => undefined)};
    fakes.apiManagerProxy.serviceMessagePort = serviceMessagePort;

    await usePasscodeActions().enablePasscode('1234');
    expect(serviceMessagePort.invoke.mock.calls.map(([type]) => type)).toEqual(TURNING_ON);
  });

  // * removed as the last step before, it stayed in localStorage when a step after the encryption did not finish (the
  // * service worker failing, the tab closed), and nothing removed it with the passcode on
  test('the plain copy of the auth keys goes once the worker has the accounts encrypted, never before', async() => {
    fakes.apiManagerProxy.serviceMessagePort = {
      invoke: vi.fn(async(type: string) => {
        if(type === 'toggleUsingPasscode') throw new Error('the service worker is gone');
      })
    };

    const {encrypted, enabling} = await enablePasscodeHeldAtWorker();
    expect(fakes.updateStorageForLegacy).not.toHaveBeenCalled();

    encrypted.resolve();
    await expect(enabling).rejects.toThrow('the service worker is gone');
    expect(fakes.updateStorageForLegacy).toHaveBeenCalledWith(null);
  });

  test('the plain copy stays when the worker could not encrypt the accounts', async() => {
    fakes.apiManagerProxy.invoke.mockImplementation(async(type: string) => {
      if(type === 'toggleUsingPasscode') throw new Error('the worker failed');
    });

    await expect(usePasscodeActions().enablePasscode('1234')).rejects.toThrow('the worker failed');
    expect(fakes.updateStorageForLegacy).not.toHaveBeenCalled();
  });

  test('goes through when the service worker could not be registered: nothing waits for its answer', async() => {
    // * the port as the registration leaves it then: made, with no service worker attached to it
    fakes.apiManagerProxy.serviceMessagePort = new ServiceMessagePort<true>();
    fakes.apiManagerProxy.isServiceWorkerAttached = false;

    const actions = usePasscodeActions();
    const within = (promise: Promise<unknown>) => withTimeout(promise.then(() => 'done'), 2000, 'still waiting');
    expect(await within(actions.enablePasscode('1234'))).toBe('done');
    expect(asked()).toEqual(TURNING_ON);
    expect(fakes.updateStorageForLegacy).toHaveBeenCalledWith(null);

    expect(await within(actions.unlockWithPasscode('1234'))).toBe('done');
    expect(await within(actions.changePasscode('5678'))).toBe('done');
    expect(await within(actions.disablePasscode())).toBe('done');
  });

  test('tells a service worker that attaches only later what it was told meanwhile, in order', async() => {
    const port = new ServiceMessagePort<true>();
    fakes.apiManagerProxy.serviceMessagePort = port;
    fakes.apiManagerProxy.isServiceWorkerAttached = false;
    await usePasscodeActions().enablePasscode('1234');

    const posted = vi.spyOn(port as any, 'postMessage').mockImplementation(() => {});
    port.attachSendPort({postMessage: () => {}} as any);
    await vi.waitFor(() => expect(posted).toHaveBeenCalled());
    const told = posted.mock.calls.flatMap(([, task]: any[]) => task.type === 'batch' ? task.payload : [task]).map((task: any) => task.payload?.type);
    expect(told).toEqual(TURNING_ON);
  });

  // * the chat lists kept in the clear for a quick start: deleted once the change was told to the tab, they stayed when
  // * it never was (the tab closed, the service worker stalled), and one written meanwhile came back
  test('every account\'s boot snapshot goes before the worker is asked, and none is written until the change ends', async() => {
    installWebLocks();
    try {
      localStorage.setItem('account1', JSON.stringify({userId: '42'}));
      seedBootSnapshots();
      const madeBefore = getBootSnapshotEpoch();

      const {encrypted, enabling} = await enablePasscodeHeldAtWorker();
      expect(storedBootSnapshots()).toEqual([null, null, null, null]);
      expect(getBootSnapshotEpoch()).not.toBe(madeBefore);
      // * a tab writing one now, its record still in the clear
      expect(await storeBootSnapshot(1, '42', '{}', getBootSnapshotEpoch())).toBe(false);

      encrypted.resolve();
      await enabling;
      expect(localStorage.getItem(getBootSnapshotKey(1))).toBeNull();
    } finally {
      removeWebLocks();
      localStorage.clear();
    }
  });
});
