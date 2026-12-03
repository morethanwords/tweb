/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

// * the wallet engine's warm-up (warmWalletEngine): after the delay, once the page is idle and seen; called off by
// * what asked for it closing first, unless something else still wants it

import {afterEach, beforeEach, describe, expect, test, vi} from 'vitest';
import {resetDocumentVisibility, setDocumentVisibility} from '@/tests/helpers/documentVisibility';
import createTimerWindow from '@/tests/helpers/timerWindow';

const engine = vi.hoisted(() => ({initializeWalletEngine: vi.fn(async() => {})}));
vi.mock('@ton/wallet-engine', () => engine);

const DELAY = 600;

type WalletSessionModule = typeof import('@lib/wallet/walletSession');
type AppWindowModule = typeof import('@helpers/appWindow');

const setVisibility = (state: DocumentVisibilityState) => setDocumentVisibility(state);

describe('warmWalletEngine', () => {
  // * each case of a cold page: the engine not loaded yet, the module's warm-up state fresh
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
    // * as a browser without requestIdleCallback (Safari): the look again is made within the move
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
    // * idle callbacks that come only when the test says so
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
      // * a window of its own idle callbacks (Document PiP): what waited on the one before is called off there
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
    // * the tab's own timers run, and nothing comes of them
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
