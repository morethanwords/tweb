// @vitest-environment ./src/tests/domEnv.ts
/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import '@/tests/mocks/noPasscode';
import {afterEach, beforeEach, describe, expect, it, test, vi} from 'vitest';
import {resetDocumentVisibility, setDocumentVisibility} from '@/tests/helpers/documentVisibility';
import createTimerWindow from '@/tests/helpers/timerWindow';

const engine = vi.hoisted(() => ({initializeWalletEngine: vi.fn(async() => {})}));
const logoutFake = vi.hoisted(() => ({
  slots: {} as Record<number, {userId?: number}>,
  wiped: [] as number[]
}));

vi.mock('@ton/wallet-engine', () => engine);
vi.mock('@lib/accounts/accountController', async(importOriginal) => {
  const {default: real} = await importOriginal<typeof import('@lib/accounts/accountController')>();
  return {
    default: {
      shifting: false,
      get: async(accountNumber: number) => logoutFake.slots[accountNumber] || {},
      getAccounts: async() => Object.entries(logoutFake.slots).map(([accountNumber, data]) => [+accountNumber, data]),
      getTotalAccounts: async() => Object.keys(logoutFake.slots).length,
      findOtherSlotOf: real.findOtherSlotOf,
      removeIf: async(accountNumber: number, isIt: (data: {userId?: number}) => boolean) => {
        const data = logoutFake.slots[accountNumber];
        if(!data || !isIt(data)) return false;
        delete logoutFake.slots[accountNumber];
        return true;
      },
      whenUpdated: async() => {},
      shiftAccounts: async() => {},
      update: async() => {}
    }
  };
});
vi.mock('@appManagers/appStoragesManager', () => ({
  AppStoragesManager: {
    shiftStorages: async() => {},
    clearAllStoresForAccount: async() => {},
    clearSessionStores: async() => {}
  }
}));
vi.mock('@lib/files/idb', async(importOriginal) => ({
  ...await importOriginal<typeof import('@lib/files/idb')>(),
  IDB: {closeDatabases: () => {}}
}));
vi.mock('@lib/wallet/vault', async(importOriginal) => ({
  ...await importOriginal<typeof import('@lib/wallet/vault')>(),
  default: class {
    constructor(private userId: number) {}
    public async wipe() {
      logoutFake.wiped.push(this.userId);
    }
  }
}));

import makeAccountApiManager from '@/tests/helpers/accountApiManager';

const DELAY = 600;

type WalletSessionModule = typeof import('@lib/wallet/walletSession');
type AppWindowModule = typeof import('@helpers/appWindow');

const setVisibility = (state: DocumentVisibilityState) => setDocumentVisibility(state);

describe('warmWalletEngine', () => {
  let warmWalletEngine: WalletSessionModule['warmWalletEngine'], appWindow: AppWindowModule;
  beforeEach(async() => {
    vi.resetModules();
    engine.initializeWalletEngine.mockClear();
    ({warmWalletEngine} = await import('@lib/wallet/walletSession'));
    appWindow = await import('@helpers/appWindow');
    vi.useFakeTimers();
    setVisibility('visible');
  });

  afterEach(() => {
    appWindow.setAppWindow(window);
    vi.useRealTimers();
    resetDocumentVisibility();
  });

  test('what is made of the engine waits for the delay, then is made', () => {
    const load = vi.fn(() => Promise.resolve());
    warmWalletEngine(load);
    vi.advanceTimersByTime(DELAY - 1);
    expect(load).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(load).toHaveBeenCalledTimes(1);
  });

  test('called off before it starts, nothing is made', () => {
    const load = vi.fn(() => Promise.resolve());
    warmWalletEngine(load)();
    vi.advanceTimersByTime(DELAY * 10);
    expect(load).not.toHaveBeenCalled();
  });

  test('a hidden page makes nothing till it is seen, and then makes it', () => {
    setVisibility('hidden');
    const load = vi.fn(() => Promise.resolve());
    warmWalletEngine(load);
    vi.advanceTimersByTime(DELAY * 10);
    expect(load).not.toHaveBeenCalled();

    setVisibility('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(load).toHaveBeenCalledTimes(1);
  });

  test('called off while the page is hidden, nothing is made when it is seen', () => {
    setVisibility('hidden');
    const load = vi.fn(() => Promise.resolve());
    const cancel = warmWalletEngine(load);
    vi.advanceTimersByTime(DELAY * 10);
    cancel();

    setVisibility('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(DELAY * 10);
    expect(load).not.toHaveBeenCalled();
  });

  test('the app moved to a window that is seen (Document PiP): it is made without a word from the hidden one', () => {
    setVisibility('hidden');
    const load = vi.fn(() => Promise.resolve());
    warmWalletEngine(load);
    vi.advanceTimersByTime(DELAY * 10);
    expect(load).not.toHaveBeenCalled();

    appWindow.setAppWindow({document: {visibilityState: 'visible'}} as Window);
    expect(load).toHaveBeenCalledTimes(1);
  });

  test('a move from a hidden window to another hidden one leaves the move and the wait as they were', () => {
    setVisibility('hidden');
    const idle = globalThis.requestIdleCallback;
    delete (globalThis as any).requestIdleCallback;
    try {
      const load = vi.fn(() => Promise.resolve());
      warmWalletEngine(load);
      vi.advanceTimersByTime(DELAY * 10);
      const hidden = document.implementation.createHTMLDocument('');
      Object.defineProperty(hidden, 'visibilityState', {get: () => 'hidden'});
      appWindow.setAppWindow({document: hidden} as Window);
      expect(load).not.toHaveBeenCalled();

      appWindow.setAppWindow({document: {visibilityState: 'visible'}} as Window);
      expect(load).toHaveBeenCalledTimes(1);
    } finally {
      if(idle) globalThis.requestIdleCallback = idle;
    }
  });

  test('seen again and moved to another window before the page is idle, one load is waited for and called off', () => {
    setVisibility('hidden');
    const idle = globalThis.requestIdleCallback, cancelIdle = globalThis.cancelIdleCallback;
    const pending: Map<number, () => void> = new Map();
    let id = 0;
    globalThis.requestIdleCallback = ((callback: () => void) => (pending.set(++id, callback), id)) as any;
    globalThis.cancelIdleCallback = ((which: number) => pending.delete(which)) as any;
    try {
      const load = vi.fn(() => Promise.resolve());
      const cancel = warmWalletEngine(load);
      vi.advanceTimersByTime(DELAY);
      pending.forEach((callback) => callback());
      pending.clear();
      expect(load).not.toHaveBeenCalled();

      setVisibility('visible');
      document.dispatchEvent(new Event('visibilitychange'));
      appWindow.setAppWindow({
        document: {visibilityState: 'visible'},
        requestIdleCallback: globalThis.requestIdleCallback,
        cancelIdleCallback: globalThis.cancelIdleCallback
      } as any as Window);
      expect(pending.size).toBe(1);
      cancel();
      expect(pending.size).toBe(0);
      expect(load).not.toHaveBeenCalled();
    } finally {
      globalThis.requestIdleCallback = idle;
      globalThis.cancelIdleCallback = cancelIdle;
    }
  });

  test('it waits on the window the app is in: Document PiP has timers of its own, the tab under it may be slowed', () => {
    const {win, timers} = createTimerWindow({visibilityState: 'visible'});
    appWindow.setAppWindow(win);
    const load = vi.fn(() => Promise.resolve());
    warmWalletEngine(load);
    vi.advanceTimersByTime(DELAY * 10);
    expect(load).not.toHaveBeenCalled();

    timers[0]();
    expect(load).toHaveBeenCalledTimes(1);
  });

  test('a move to another window within the delay waits out the rest of it there', () => {
    const load = vi.fn(() => Promise.resolve());
    warmWalletEngine(load);
    vi.advanceTimersByTime(DELAY / 4);
    const {win, timers, delays} = createTimerWindow({visibilityState: 'visible'});
    appWindow.setAppWindow(win);
    expect(load).not.toHaveBeenCalled();
    expect(delays).toEqual([DELAY * 3 / 4]);

    timers[0]();
    expect(load).toHaveBeenCalledTimes(1);
  });

  test('the engine is not loaded when all of what asked for it let go first', async() => {
    const first = warmWalletEngine(), second = warmWalletEngine();
    first();
    second();
    vi.advanceTimersByTime(DELAY * 10);
    await vi.dynamicImportSettled();
    expect(engine.initializeWalletEngine).not.toHaveBeenCalled();
  });

  test('the engine is loaded while one of what asked for it still holds it', async() => {
    const first = warmWalletEngine();
    warmWalletEngine();
    first();
    vi.advanceTimersByTime(DELAY);
    await vi.dynamicImportSettled();
    expect(engine.initializeWalletEngine).toHaveBeenCalledTimes(1);
  });
});

describe('signing a slot out', () => {
  async function signOut(accountNumber: number) {
    const {apiManager} = await makeAccountApiManager(accountNumber, {
      rootScope: {myId: logoutFake.slots[accountNumber]?.userId, dispatchEvent: () => {}},
      invokeApi: async() => true
    });
    await apiManager.logOut(1);
  }

  beforeEach(() => {
    logoutFake.wiped.length = 0;
  });

  it('wipes the wallet keys of the account leaving the device', async() => {
    logoutFake.slots = {1: {userId: 1001}, 2: {userId: 2002}};
    await signOut(2);
    expect(logoutFake.wiped).toEqual([2002]);
  });

  it('keeps them when another slot still holds the same account', async() => {
    logoutFake.slots = {1: {userId: 1001}, 2: {userId: 1001}};
    await signOut(2);
    expect(logoutFake.wiped).toEqual([]);
  });
});
