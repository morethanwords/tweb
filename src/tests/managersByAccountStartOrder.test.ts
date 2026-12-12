import {beforeEach, expect, test, vi} from 'vitest';
import {clearStorage, storage} from '@/tests/helpers/sessionStorageFake';
import makeAccountApiManager from '@/tests/helpers/accountApiManager';
import {slotRecord as record} from '@/tests/fixtures/authKey';
import type {ActiveAccountNumber} from '@lib/accounts/types';
import type AppStateManager from '@appManagers/appStateManager';
import type {ResetStoragesPromise} from '@appManagers/appStateManager';

type Reset = Awaited<ResetStoragesPromise>;

const made: number[] = [];
const storagesRead: number[] = [];
const started: number[] = [];
const deviceModelAtStart: Record<number, string> = {};
const resets: Record<number, Reset> = {};
const userAtStart: Record<number, UserId> = {};

vi.mock('@appManagers/createManagers', () => ({
  constructManagers: (_storages: unknown, stateManager: AppStateManager, accountNumber: number) => {
    made.push(accountNumber);
    const calls: string[] = [];
    return {
      accountNumber,
      stateManager,
      calls,
      networkerFactory: {
        setLanguage: (lang: string) => calls.push('setLanguage ' + lang),
        stopAll: () => calls.push('stopAll'),
        startAll: () => calls.push('startAll')
      }
    };
  },
  startManagers: async(managers: {accountNumber: number, stateManager: AppStateManager}, userId: UserId) => {
    started.push(managers.accountNumber);
    userAtStart[managers.accountNumber] = userId;
    deviceModelAtStart[managers.accountNumber] = (await managers.stateManager.getState()).settings?.customDeviceModel;
    return managers;
  }
}));

vi.mock('@appManagers/appStoragesManager', () => ({
  AppStoragesManager: class {
    constructor(private accountNumber: number, private resetStoragesPromise: Promise<Reset>) {}
    private loaded: Promise<void>;
    loadStorages() {
      return this.loaded ??= this.load();
    }
    private async load() {
      storagesRead.push(this.accountNumber);
      const reset = await this.resetStoragesPromise;
      resets[this.accountNumber] = reset;
      await reset.callback();
    }
  }
}));

vi.mock('@lib/mainWorker/mainMessagePort', () => ({
  default: {getInstance: () => ({invokeVoid: () => {}, addEventListener: () => {}})}
}));

type Manager = typeof import('@appManagers/appManagersManager').default;
let appManagersManager: Manager;

function giveState(accountNumber: ActiveAccountNumber, userId?: UserId, reset: Partial<Reset> = {}) {
  appManagersManager.setAccountState(accountNumber, userId, {storages: new Map(), callback: async() => {}, ...reset});
}

function giveFirstState(userId?: UserId, customDeviceModel = '') {
  appManagersManager.setSharedSettings({settings: {customDeviceModel} as any}, undefined);
  giveState(1, userId);
}

function callForAll(method: string, ...args: any[]) {
  return (appManagersManager as any).callForAll({name: 'networkerFactory', method, args});
}

beforeEach(async() => {
  vi.resetModules();
  clearStorage();
  made.length = storagesRead.length = started.length = 0;
  for(const key in deviceModelAtStart) delete deviceModelAtStart[key];
  for(const key in resets) delete resets[key];
  for(const key in userAtStart) delete userAtStart[key];
  const {default: commonStateStorage} = await import('@lib/commonStateStorage');
  vi.spyOn(commonStateStorage, 'setSettings').mockResolvedValue(undefined);
  appManagersManager = (await import('@appManagers/appManagersManager')).default;
  (appManagersManager as any).threadedSharedWorkers.crypto.promise.resolve();
});

test('the account a tab shows is made first, the other signed-in ones after it, an empty slot never', async() => {
  appManagersManager.wantAccount(2);
  expect(made, 'made as the tab says which account it shows').toEqual([2]);

  giveFirstState(100);
  giveState(2, 200);
  giveState(3);
  giveState(4);
  expect(made, 'the other signed-in account waits for the one shown').toEqual([2]);

  await appManagersManager.getManagersForAccount(2);
  await appManagersManager.getManagersForAccount(1);
  expect(made).toEqual([2, 1]);
  expect(storagesRead.sort(), 'an empty slot\'s storages take its state as it comes').toEqual([1, 2, 3, 4]);

  const all = await appManagersManager.getManagersByAccount();
  expect(Object.keys(all).map(Number).sort()).toEqual([1, 2]);
  expect(made, 'still none for the empty slots').toEqual([2, 1]);
});

test('an empty slot is made once asked for: a sign-in in it', async() => {
  giveFirstState(100);
  giveState(3);
  await appManagersManager.getManagersForAccount(1);
  expect(made).toEqual([1]);

  const managers = await appManagersManager.getManagersForAccount(3) as any;
  expect(managers.accountNumber).toBe(3);
  expect(made).toEqual([1, 3]);
});

test('a signed-in account is made at once when nothing else is being made', async() => {
  giveFirstState();
  giveState(2, 200);
  expect(made).toEqual([2]);
  await appManagersManager.getManagersForAccount(2);
  expect(started).toEqual([2]);
});

test('what is asked of every account reaches those made later, the last of each call in its order', async() => {
  appManagersManager.wantAccount(1);
  giveFirstState(100);
  await appManagersManager.getManagersForAccount(1);

  callForAll('setLanguage', 'de');
  callForAll('stopAll');
  callForAll('startAll');
  callForAll('setLanguage', 'fr');
  callForAll('stopAll');

  const first = await appManagersManager.getManagersForAccount(1) as any;
  expect(first.calls).toEqual(['setLanguage de', 'stopAll', 'startAll', 'setLanguage fr', 'stopAll']);

  giveState(3);
  const later = await appManagersManager.getManagersForAccount(3) as any;
  expect(later.calls, 'once each, as the last of them left things').toEqual(['startAll', 'setLanguage fr', 'stopAll']);
});

test('a call for every account reaches one being made once, as it is ready', async() => {
  appManagersManager.wantAccount(1);
  const result = callForAll('setLanguage', 'de');
  giveFirstState(100);
  await result;

  const managers = await appManagersManager.getManagersForAccount(1) as any;
  expect(managers.calls).toEqual(['setLanguage de']);
});

test('the shown account starts with the shared settings, whether the first slot starts later or has nobody in it', async() => {
  appManagersManager.wantAccount(2);
  giveState(2, 200);
  await Promise.resolve();
  expect(started, 'it waits for the settings every account shares').toEqual([]);

  giveFirstState(undefined, 'My device');
  await appManagersManager.getManagersForAccount(2);
  expect(started).toEqual([2]);
  expect(deviceModelAtStart[2]).toBe('My device');
  expect(made, 'the first slot is not made for it').toEqual([2]);

  appManagersManager.setSharedSettings({settings: {customDeviceModel: 'Other'} as any}, undefined);
  giveState(3, 300);
  await appManagersManager.getManagersForAccount(3);
  expect(deviceModelAtStart[3]).toBe('My device');
});

test('an empty slot takes what the first tab found of it as its state comes, not when it is made', async() => {
  giveFirstState(100);
  const found = {storages: new Map([['users', []]]) as Reset['storages'], callback: vi.fn(async() => {})};
  giveState(2, undefined, found);
  await vi.waitFor(() => expect(found.callback).toHaveBeenCalled());
  expect(made, 'no managers for it').not.toContain(2);

  giveState(2, undefined, {callback: vi.fn(async() => {})});
  await appManagersManager.getManagersForAccount(2);
  expect(resets[2].callback).toBe(found.callback);
  expect(storagesRead.filter((accountNumber) => accountNumber === 2), 'read once').toEqual([2]);
});

test('a slot\'s managers start as the user of the state their storages were read with, not of a later tab\'s', async() => {
  giveFirstState(100);
  const found = {storages: new Map([['users', []]]) as Reset['storages'], callback: vi.fn(async() => {})};
  giveState(2);
  giveState(3, undefined, found);
  giveState(4);
  await vi.waitFor(() => expect(found.callback).toHaveBeenCalled());

  giveState(3, 300, {storages: new Map(), callback: vi.fn(async() => {})});
  expect(made, 'still nobody\'s slot to this worker: nothing made for it').not.toContain(3);
  expect(Object.keys(await appManagersManager.getManagersByAccount()).map(Number)).toEqual([1]);

  await appManagersManager.getManagersForAccount(3);
  expect(userAtStart[3]).toBeUndefined();
  expect(resets[3].callback).toBe(found.callback);
  expect(appManagersManager.stateManagersByAccount[3].userId).toBeUndefined();

  storage.values['account3'] = record(300);
  const {apiManager} = await makeAccountApiManager(3, {
    rootScope: {myId: userAtStart[3] ?? 0},
    baseDcId: 2,
    permAuthKeysInUse: new Map()
  });
  expect(await apiManager.servesSlot()).toBe(false);
});
