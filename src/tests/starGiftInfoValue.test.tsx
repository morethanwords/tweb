/*
 * The unique gift's popup waits for the estimate of its value before it opens. An estimate the server
 * refused must not keep the popup from opening: it only goes without the value.
 */
import {beforeAll, beforeEach, describe, expect, test, vi} from 'vitest';
import '@helpers/peerIdPolyfill';

const mocks = vi.hoisted(() => ({createPopup: vi.fn()}));

vi.mock('@components/animationIntersector', () => ({
  default: {checkAnimations2: vi.fn()}
}));

vi.mock('@environment/webpSupport', () => ({default: true}));

vi.mock('@components/popups/indexTsx', async(importOriginal) => ({
  ...(await importOriginal<typeof import('@components/popups/indexTsx')>()),
  createPopup: mocks.createPopup
}));

import {setAccountSwitchingTo, setCurrentAccount} from '@lib/accounts/getCurrentAccount';
import pause from '@helpers/schedulers/pause';
import rootScope from '@lib/rootScope';
import {IntersectionObserverMock} from '@/tests/mocks/intersectionObserver';
import type {MyStarGift} from '@appManagers/appGiftsManager';

let showStarGiftInfoPopup: typeof import('@components/popups/starGiftInfo').default;

describe('the unique gift popup and its value estimate', () => {
  beforeEach(() => {
    mocks.createPopup.mockClear();
    setCurrentAccount(1);
    setAccountSwitchingTo(undefined);
  });

  beforeAll(async() => {
    // * jsdom has no IntersectionObserver, which the app's lazy queues make at load, and the modules fetch assets by a relative URL
    (globalThis as any).IntersectionObserver ??= IntersectionObserverMock;
    vi.stubGlobal('fetch', () => new Promise(() => {}));
    showStarGiftInfoPopup = (await import('@components/popups/starGiftInfo')).default;
  });

  test('opens when the estimate of the gift value fails', async() => {
    const getGiftValue = vi.fn().mockRejectedValue(new Error('refused'));
    (rootScope as any).managers = {appGiftsManager: {getGiftValue}};

    showStarGiftInfoPopup({
      gift: {type: 'stargift', raw: {_: 'starGiftUnique', slug: 'gift-1'}} as any as MyStarGift
    });
    await vi.waitFor(() => expect(getGiftValue).toHaveBeenCalledWith('gift-1'));
    await pause(10);

    expect(mocks.createPopup).toHaveBeenCalledTimes(1);
  });

  test('does not open for an account the tab is leaving when the estimate is refused by the switch', async() => {
    let reject: (error: Error) => void;
    const getGiftValue = vi.fn(() => new Promise((_, rej) => reject = rej));
    (rootScope as any).managers = {appGiftsManager: {getGiftValue}};

    showStarGiftInfoPopup({
      gift: {type: 'stargift', raw: {_: 'starGiftUnique', slug: 'gift-2'}} as any as MyStarGift
    });
    await vi.waitFor(() => expect(getGiftValue).toHaveBeenCalledWith('gift-2'));
    setAccountSwitchingTo(2);
    try {
      reject(new Error('MIDDLEWARE'));
      await pause(10);
    } finally {
      setAccountSwitchingTo(undefined);
    }

    expect(mocks.createPopup).not.toHaveBeenCalled();
  });

  test('does not open when the switch of the account is done before the estimate is refused', async() => {
    let reject: (error: Error) => void;
    const getGiftValue = vi.fn(() => new Promise((_, rej) => reject = rej));
    (rootScope as any).managers = {appGiftsManager: {getGiftValue}};

    showStarGiftInfoPopup({
      gift: {type: 'stargift', raw: {_: 'starGiftUnique', slug: 'gift-3'}} as any as MyStarGift
    });
    await vi.waitFor(() => expect(getGiftValue).toHaveBeenCalledWith('gift-3'));
    setCurrentAccount(2);
    reject(new Error('MIDDLEWARE'));
    await pause(10);

    expect(mocks.createPopup).not.toHaveBeenCalled();
  });
});
