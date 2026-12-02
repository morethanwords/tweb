// * The server's clock in the tab (@stores/serverTime): the dates the server sends are compared with it, and it is
// * this device's clock moved by the offset the worker found out - asked for once something reads it, and followed
// * through every change the worker reports (`server_time_offset`), every account switch and every replacement of the
// * tab's managers.

import type * as Solid from 'solid-js';
import type * as ServerTimeStore from '@stores/serverTime';
import type {RootScope} from '@lib/rootScope';
import {oneHourInSeconds as HOUR} from '@lib/constants';
import pause from '@helpers/schedulers/pause';
import deferred from '@/tests/helpers/deferred';
import {SERVER_NOW as DEVICE_NOW, setDeviceClock} from '@/tests/helpers/deviceClock';


let rootScope: RootScope, store: typeof ServerTimeStore, solid: typeof Solid;

/** A tab started anew, whose account's worker answers `getServerTimeOffset` with `answer` */
async function startTab(answer?: () => Promise<number>) {
  vi.resetModules();
  // * the store's own instance of Solid: a fresh module graph has a reactive runtime of its own
  solid = await import('solid-js');
  rootScope = (await import('@lib/rootScope')).default;
  rootScope.managers = answer ? {apiManager: {getServerTimeOffset: vi.fn(answer)}} as any : undefined;
  store = await import('@stores/serverTime');
}

/** A tab started anew and read once, whose account's worker answers when the deferred returned is resolved */
async function startTabAsking() {
  const answer = deferred<number>();
  await startTab(() => answer.promise);
  store.getServerTime();
  return answer;
}

/** A tab started anew, read once, whose account's worker has answered with `offset` */
async function startTabAnswered(offset: number) {
  await startTab(async() => offset);
  store.getServerTime();
  await pause(0);
}


beforeEach(() => {
  setDeviceClock(DEVICE_NOW);
});

afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
});

describe('the server\'s clock in the tab', () => {
  test('is the device\'s until the offset is known', async() => {
    await startTab();
    expect(store.getServerTime()).toBe(DEVICE_NOW);
  });

  test('is the offset the device kept until the account\'s worker answers', async() => {
    vi.resetModules();
    await (await import('@lib/sessionStorage')).default.set({server_time_offset: 60});
    const answer = await startTabAsking();
    await pause(0);
    expect(store.getServerTime()).toBe(DEVICE_NOW + 60);

    answer.resolve(HOUR);
    await pause(0);
    expect(store.getServerTime()).toBe(DEVICE_NOW + HOUR);
  });

  test('takes the offset the account\'s worker has, asked for once', async() => {
    await startTabAnswered(HOUR);
    expect(store.getServerTime()).toBe(DEVICE_NOW + HOUR);
    expect(store.getServerTimeOffset()).toBe(HOUR);
    expect(rootScope.managers.apiManager.getServerTimeOffset).toHaveBeenCalledTimes(1);
  });

  test('follows every change the worker reports, in a reactive scope too', async() => {
    await startTab(async() => 0);
    const seen = solid.createRoot((dispose) => {
      const now = solid.createMemo(() => store.getServerTime());
      return {now, dispose};
    });
    await pause(0);
    expect(seen.now()).toBe(DEVICE_NOW);

    rootScope.dispatchEventSingle('server_time_offset', -HOUR);
    expect(seen.now()).toBe(DEVICE_NOW - HOUR);
    expect(store.getServerTime()).toBe(DEVICE_NOW - HOUR);
    seen.dispose();
  });

  test('keeps a report over an answer asked for before it', async() => {
    const answer = await startTabAsking();
    rootScope.dispatchEventSingle('server_time_offset', 60);
    answer.resolve(HOUR);
    await pause(0);
    expect(store.getServerTime()).toBe(DEVICE_NOW + 60);
  });

  test('asks the next account\'s worker after a switch', async() => {
    await startTabAnswered(60);
    expect(store.getServerTime()).toBe(DEVICE_NOW + 60);

    rootScope.managers = {apiManager: {getServerTimeOffset: async() => 2 * HOUR}} as any;
    rootScope.dispatchEventSingle('account_switched', {from: 1, to: 2});
    // * not the previous account's in the meantime
    expect(store.getServerTime()).toBe(DEVICE_NOW);
    await pause(0);
    expect(store.getServerTime()).toBe(DEVICE_NOW + 2 * HOUR);
  });

  // * the popup sandbox puts its own managers in over a signed-in tab, and its fixtures are dated by the device's clock
  test('asks the managers put in instead of the account\'s, and the account\'s again once they are back', async() => {
    await startTabAnswered(HOUR);
    const account = rootScope.managers;

    rootScope.managers = {apiManager: {getServerTimeOffset: async() => 0}} as any;
    rootScope.dispatchEventSingle('managers_replaced');
    expect(store.getServerTime()).toBe(DEVICE_NOW);
    await pause(0);
    expect(store.getServerTime()).toBe(DEVICE_NOW);

    rootScope.managers = account;
    rootScope.dispatchEventSingle('managers_replaced');
    await pause(0);
    expect(store.getServerTime()).toBe(DEVICE_NOW + HOUR);
  });

  test('asks again on the next read when the answer failed', async() => {
    const failing = vi.fn(() => Promise.reject(new Error('the worker is gone')));
    await startTab(failing);
    store.getServerTime();
    await pause(0);

    rootScope.managers = {apiManager: {getServerTimeOffset: async() => HOUR}} as any;
    expect(store.getServerTime()).toBe(DEVICE_NOW);
    await pause(0);
    expect(store.getServerTime()).toBe(DEVICE_NOW + HOUR);
  });
});
