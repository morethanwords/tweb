import '@helpers/peerIdPolyfill';
import {afterEach, expect, test, vi} from 'vitest';
import AppWalletManager from '@appManagers/appWalletManager';

afterEach(() => {
  vi.useRealTimers();
});

test('a refused request takes no currency away, and is made again soon', async() => {
  vi.useFakeTimers({toFake: ['Date'], now: 1e12});
  const invokeApi = vi.fn(async(): Promise<any> => ({rates: [{currency: 'EUR', rate: 0.5}]}));
  let appConfig: {ton_usd_rate?: number} = {ton_usd_rate: 2};
  const manager = Object.assign(Object.create(AppWalletManager.prototype), {
    apiManager: {getAppConfig: async() => appConfig, invokeApi}
  }) as AppWalletManager;
  expect((await manager.getRates()).rates).toEqual({USD: 2, EUR: 1});

  vi.setSystemTime(1e12 + 5 * 60e3);
  invokeApi.mockRejectedValueOnce(new Error('no network'));
  expect((await manager.getRates()).rates).toEqual({USD: 2, EUR: 1});
  expect(invokeApi).toHaveBeenCalledTimes(2);

  vi.setSystemTime(1e12 + 5 * 60e3 + 29e3);
  await manager.getRates();
  expect(invokeApi).toHaveBeenCalledTimes(2);

  vi.setSystemTime(1e12 + 5 * 60e3 + 30e3);
  invokeApi.mockResolvedValueOnce({rates: [{currency: 'EUR', rate: 0.6}]});
  expect((await manager.getRates()).rates).toEqual({USD: 2, EUR: 1.2});
  expect(invokeApi).toHaveBeenCalledTimes(3);

  vi.setSystemTime(1e12 + 15 * 60e3);
  appConfig = {};
  invokeApi.mockResolvedValueOnce({rates: []});
  expect((await manager.getRates()).rates).toEqual({USD: 2, EUR: 1.2});

  vi.setSystemTime(1e12 + 25 * 60e3);
  appConfig = {ton_usd_rate: 4};
  invokeApi.mockRejectedValueOnce(new Error('no network'));
  expect((await manager.getRates()).rates).toEqual({USD: 4, EUR: 2.4});
});

test('the price of a Gram is asked for again once the app config is an hour old', async() => {
  vi.useFakeTimers({toFake: ['Date'], now: 1e12});
  let appConfig = {ton_usd_rate: 2, cachedTime: 1e12};
  const getAppConfig = vi.fn(async(_overwrite?: boolean) => appConfig);
  const manager = Object.assign(Object.create(AppWalletManager.prototype), {
    apiManager: {getAppConfig, invokeApi: async() => ({rates: [{currency: 'EUR', rate: 0.5}]})}
  }) as AppWalletManager;
  await manager.getRates();
  expect(getAppConfig).not.toHaveBeenCalledWith(true);

  vi.setSystemTime(1e12 + 3600e3);
  getAppConfig.mockImplementation(async(overwrite) => {
    if(overwrite) throw new Error('no network');
    return appConfig;
  });
  expect((await manager.getRates()).rates).toEqual({USD: 2, EUR: 1});
  expect(getAppConfig).toHaveBeenLastCalledWith(true);

  vi.setSystemTime(1e12 + 3600e3 + 5 * 60e3);
  getAppConfig.mockImplementation(async(overwrite) => overwrite ? appConfig = {ton_usd_rate: 3, cachedTime: Date.now()} : appConfig);
  expect((await manager.getRates()).rates).toEqual({USD: 3, EUR: 1.5});
});
