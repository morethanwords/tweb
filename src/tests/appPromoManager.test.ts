import {afterEach, describe, expect, it, vi} from 'vitest';
import AppPromoManager from '@appManagers/appPromoManager';
import {HelpPromoData} from '@layer';
import {makeTimeManager} from '@/tests/helpers/deviceClock';
import {oneHourInSeconds} from '@lib/constants';

const HOUR = oneHourInSeconds * 1000;
const NOW = new Date('2026-01-01T00:00:00Z');

type PromoRequest = {processResult: (result: HelpPromoData) => unknown};

function makeManager(deps: Record<string, unknown>, timeOffset = 0) {
  return Object.assign(new AppPromoManager(), {timeManager: makeTimeManager(timeOffset)}, deps) as AppPromoManager;
}

describe('AppPromoManager', () => {
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it('retries a failed promo request and keeps scheduling refetches after recovery', async() => {
    vi.useFakeTimers({now: NOW});

    const promoData: HelpPromoData.helpPromoData = {
      _: 'help.promoData',
      pFlags: {},
      expires: Date.now() / 1000 + HOUR * 2 / 1000,
      pending_suggestions: ['BIRTHDAY_SETUP'],
      dismissed_suggestions: ['SETUP_PASSKEY'],
      chats: [],
      users: []
    };
    let request = 0;
    const invokeApiSingleProcess = vi.fn((options: PromoRequest) => {
      ++request;
      if(request === 1 || request === 3) {
        return Promise.reject(new Error('temporary failure'));
      }

      return Promise.resolve(options.processResult(promoData));
    });
    const dispatchEvent = vi.fn();
    const saveApiPeers = vi.fn();
    const manager = makeManager({
      apiManager: {invokeApiSingleProcess},
      appPeersManager: {saveApiPeers},
      rootScope: {dispatchEvent}
    });

    await expect(manager.getPromoData()).rejects.toThrow('temporary failure');
    expect(invokeApiSingleProcess).toHaveBeenCalledTimes(1);
    expect(dispatchEvent).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(1);

    await vi.advanceTimersByTimeAsync(HOUR);

    expect(invokeApiSingleProcess).toHaveBeenCalledTimes(2);
    expect(saveApiPeers).toHaveBeenCalledWith(promoData);
    expect(dispatchEvent).toHaveBeenLastCalledWith('promo_data_update', {
      pendingSuggestions: ['BIRTHDAY_SETUP'],
      dismissedSuggestions: ['SETUP_PASSKEY']
    });
    expect(vi.getTimerCount()).toBe(1);

    await vi.advanceTimersByTimeAsync(HOUR);

    expect(invokeApiSingleProcess).toHaveBeenCalledTimes(3);
    expect(vi.getTimerCount()).toBe(1);
  });

  it('does not publish stale promo data while retries are still failing', async() => {
    vi.useFakeTimers();

    const invokeApiSingleProcess = vi.fn(() => Promise.reject(new Error('temporary failure')));
    const dispatchEvent = vi.fn();
    const manager = makeManager({
      apiManager: {invokeApiSingleProcess},
      rootScope: {dispatchEvent}
    });

    await expect(manager.getPromoData()).rejects.toThrow('temporary failure');
    await vi.advanceTimersByTimeAsync(HOUR);

    expect(invokeApiSingleProcess).toHaveBeenCalledTimes(2);
    expect(dispatchEvent).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(1);
  });

  it('asks again for a suggestion the server adds without pushing, unless it is pending or dismissed already', async() => {
    vi.useFakeTimers();

    const KEY = 'WALLET_FIRST_INCOMING_TRANSFER';
    const answer = (pending: string[], dismissed: string[] = []): HelpPromoData.helpPromoData => ({
      _: 'help.promoData',
      pFlags: {},
      expires: Date.now() / 1000 + HOUR / 1000,
      pending_suggestions: pending,
      dismissed_suggestions: dismissed,
      chats: [],
      users: []
    });
    let next = answer([]);
    const invokeApiSingleProcess = vi.fn((options: PromoRequest) => Promise.resolve(options.processResult(next)));
    const manager = makeManager({
      apiManager: {invokeApiSingleProcess},
      appPeersManager: {saveApiPeers: vi.fn()},
      rootScope: {dispatchEvent: vi.fn()}
    });

    expect(await manager.hasPendingSuggestion(KEY)).toBe(false);
    expect(await manager.hasPendingSuggestion(KEY)).toBe(false);
    expect(invokeApiSingleProcess).toHaveBeenCalledTimes(1);

    next = answer([KEY]);
    manager.invalidateSuggestion(KEY);
    expect(invokeApiSingleProcess).toHaveBeenCalledTimes(2);
    expect(await manager.hasPendingSuggestion(KEY)).toBe(true);

    manager.invalidateSuggestion(KEY);
    expect(invokeApiSingleProcess).toHaveBeenCalledTimes(2);

    next = answer([], [KEY]);
    await manager.getPromoData(true);
    manager.invalidateSuggestion(KEY);
    expect(invokeApiSingleProcess).toHaveBeenCalledTimes(3);
    expect(await manager.hasPendingSuggestion(KEY)).toBe(false);
  });

  it('asks again when the data expires by the server\'s clock, not at once over and over', async() => {
    vi.useFakeTimers({now: NOW});

    const timeOffset = -2 * oneHourInSeconds;
    let expiresIn = oneHourInSeconds;
    let requests = 0;
    const invokeApiSingleProcess = vi.fn((options: PromoRequest) => {
      if(++requests > 20) return Promise.reject(new Error('FLOOD_WAIT_60'));
      const serverNow = (manager as any).timeManager.getServerTime();
      return Promise.resolve(options.processResult({_: 'help.promoDataEmpty', expires: serverNow + expiresIn}));
    });
    const manager = makeManager({
      apiManager: {invokeApiSingleProcess},
      rootScope: {dispatchEvent: vi.fn()}
    }, timeOffset);

    await manager.getPromoData();
    await vi.advanceTimersByTimeAsync(HOUR - 1000);
    expect(invokeApiSingleProcess).toHaveBeenCalledTimes(1);
    await manager.getPromoData();
    expect(invokeApiSingleProcess).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1000);
    expect(invokeApiSingleProcess).toHaveBeenCalledTimes(2);

    expiresIn = 0;
    await manager.getPromoData(true);
    expect(invokeApiSingleProcess).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(9000);
    expect(invokeApiSingleProcess).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(1000);
    expect(invokeApiSingleProcess).toHaveBeenCalledTimes(4);

    expiresIn = 60 * 24 * oneHourInSeconds;
    await manager.getPromoData(true);
    await vi.advanceTimersByTimeAsync(HOUR - 1000);
    expect(invokeApiSingleProcess).toHaveBeenCalledTimes(5);
    await vi.advanceTimersByTimeAsync(1000);
    expect(invokeApiSingleProcess).toHaveBeenCalledTimes(6);
  });
});
