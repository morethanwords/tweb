import {logger} from '@lib/logger';
import {TimeManager} from '@lib/mtproto/timeManager';

/**
 * An account's ApiManager with a TimeManager of its own, as every account of the worker has, and no transport:
 * `overrides` are the test's server (`authorizer`, `networkerFactory`, ...). The module is imported at the call, so
 * after `vi.resetModules()` it is a new worker's
 */
export default async function makeAccountApiManager(accountNumber: number, overrides: Record<string, any> = {}) {
  const {ApiManager} = await import('@appManagers/apiManager');
  const apiManager = new ApiManager();
  const timeManager = new TimeManager();
  Object.assign(apiManager, {
    timeManager,
    log: logger('API-TEST'),
    getAccountNumber: () => accountNumber,
    chooseServer: () => ({destroy: () => {}}),
    ...overrides
  });

  return {apiManager, timeManager};
}
