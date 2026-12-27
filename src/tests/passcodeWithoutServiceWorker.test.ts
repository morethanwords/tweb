// @vitest-environment ./src/tests/domEnv.ts
const fakes = vi.hoisted(() => ({
  apiManagerProxy: {
    invoke: vi.fn(async(..._args: any[]): Promise<any> => undefined),
    invokeVoid: vi.fn(),
    changePasscodeInWorker: <T>(invoke: () => Promise<T>) => invoke(),
    whilePasscodeChanges: <T>(change: () => Promise<T>) => change(),
    serviceMessagePort: undefined as any,
    isServiceWorkerAttached: false,
    tellServiceWorker: (type: any, payload: any): Promise<unknown> => Promise.resolve()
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
import {getMainWorkerName, takeMainWorkerName} from '@lib/mainWorker/startMainWorker';
import noop from '@helpers/noop';
import pause from '@helpers/schedulers/pause';
import deferred from '@/tests/helpers/deferred';
import withTimeout from '@helpers/schedulers/withTimeout';
import ServiceMessagePort, {tellServiceWorker} from '@lib/serviceWorker/serviceMessagePort';
import {getBootSnapshotEpoch, getBootSnapshotKey} from '@lib/bootSnapshot/common';
import {seedBootSnapshots, storedBootSnapshots} from '@/tests/helpers/bootSnapshots';
import {storeBootSnapshot} from '@lib/bootSnapshot/lock';
import {installWebLocks, removeWebLocks} from '@/tests/helpers/webLocks';
import portTasks from '@/tests/helpers/portTasks';

const asked = () => fakes.apiManagerProxy.invoke.mock.calls.map(([type]) => type);
async function enablePasscodeHeldAtWorker() {
  const encrypted = deferred();
  fakes.apiManagerProxy.invoke.mockImplementation(async(type: string) => type === 'toggleUsingPasscode' ? encrypted.promise : undefined);
  const enabling = usePasscodeActions().enablePasscode('1234');
  enabling.catch(noop);
  await vi.waitFor(() => expect(asked()).toContain('toggleUsingPasscode'), {timeout: 5000});
  return {encrypted, enabling};
}

const allChanges = (actions: ReturnType<typeof usePasscodeActions>) => [
  () => actions.enablePasscode('1234'),
  () => actions.changePasscode('5678'),
  () => actions.disablePasscode()
];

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
    const call = fakes.apiManagerProxy.invoke.mock.calls.find(([type]) => type === 'toggleUsingPasscode');
    expect(call).toBeDefined();
    const [, payload] = call!;
    expect(payload.toStore).toEqual({
      verificationHash: expect.any(Uint8Array),
      verificationSalt: expect.any(Uint8Array),
      encryptionSalt: expect.any(Uint8Array)
    });
  });

  test('a change the worker does not make (made already, from another tab) leaves the caches going', async() => {
    fakes.apiManagerProxy.invoke.mockImplementation(async(type: string) => {
      if(type === 'toggleUsingPasscode' || type === 'changePasscode') throw {type: 'CANCELED'};
    });
    const actions = usePasscodeActions();

    for(const change of allChanges(actions)) {
      fakes.apiManagerProxy.invoke.mockClear();
      await expect(change()).rejects.toMatchObject({type: 'CANCELED'});
      const toggled = fakes.apiManagerProxy.invoke.mock.calls.filter(([type]) => type === 'toggleCacheStorage').map(([, on]) => on);
      expect(toggled).toEqual([false, true]);
    }
  });

  test('is under way to the tab from the caches paused for it till they go again', async() => {
    let underWay = 0;
    const changing = vi.spyOn(fakes.apiManagerProxy, 'whilePasscodeChanges').mockImplementation(async(change) => {
      ++underWay;
      return change().finally(() => --underWay);
    });
    onTestFinished(() => changing.mockRestore());
    const paused: [boolean, boolean][] = [];
    fakes.apiManagerProxy.invoke.mockImplementation(async(type: string, on: boolean) => {
      if(type === 'toggleCacheStorage') paused.push([on, !!underWay]);
    });

    const actions = usePasscodeActions();
    for(const change of allChanges(actions)) {
      paused.length = 0;
      await change();
      expect(paused).toEqual([[false, true], [true, true]]);
      expect(underWay).toBe(0);
    }
  });

  test('locked again by another worker while its key is being made, stays locked', async() => {
    const actions = usePasscodeActions();
    await actions.enablePasscode('1234');
    fakes.apiManagerProxy.invoke.mockClear();
    fakes.apiManagerProxy.invokeVoid.mockClear();
    EncryptionKeyStore.resetDeferred();

    const unlocking = actions.unlockWithPasscode('1234');
    unlocking.catch(noop);
    await pause(0);
    takeMainWorkerName(getMainWorkerName() + '1');
    await expect(unlocking).rejects.toMatchObject({type: 'CANCELED'});
    expect(EncryptionKeyStore.getUndeferred()).toBeNull();
    expect(asked()).toEqual([]);
    expect(fakes.apiManagerProxy.invokeVoid).not.toHaveBeenCalled();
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

  test('tells a service worker that attaches only later what it was told meanwhile, in order, and keeps no key for it', async() => {
    const port = new ServiceMessagePort<true>();
    fakes.apiManagerProxy.serviceMessagePort = port;
    fakes.apiManagerProxy.isServiceWorkerAttached = false;
    await usePasscodeActions().enablePasscode('1234');

    const posted = vi.spyOn(port as any, 'postMessage').mockImplementation(() => {});
    port.attachSendPort({postMessage: () => {}} as any);
    await vi.waitFor(() => expect(posted).toHaveBeenCalled());
    const told = portTasks(posted).map((task: any) => task.payload?.type);
    expect(told).toEqual(TURNING_ON.filter((type) => type !== 'toggleUsingPasscode'));
  });

  test('every account\'s boot snapshot goes before the worker is asked, and none is written until the change ends', async() => {
    installWebLocks();
    try {
      localStorage.setItem('account1', JSON.stringify({userId: '42'}));
      seedBootSnapshots();
      const madeBefore = getBootSnapshotEpoch();

      const {encrypted, enabling} = await enablePasscodeHeldAtWorker();
      expect(storedBootSnapshots()).toEqual([null, null, null, null]);
      expect(getBootSnapshotEpoch()).not.toBe(madeBefore);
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
