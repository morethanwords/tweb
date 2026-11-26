import {AppCallsManager} from '@appManagers/appCallsManager';
import {TimeManager} from '@lib/mtproto/timeManager';

/**
 * An AppCallsManager of account `accountNumber` holding no call, with what it is handed in the worker stubbed: events
 * go to `dispatchEvent`. Mock `@appManagers/appTabsManager` and `@lib/mainWorker/mainMessagePort` before importing it.
 */
export function makeCallsManager({accountNumber = 1, timeManager = new TimeManager()}: {
  accountNumber?: number,
  timeManager?: TimeManager
} = {}) {
  const dispatchEvent = vi.fn();
  const manager = new AppCallsManager();
  Object.assign(manager as any, {
    calls: new Map(),
    timeManager,
    rootScope: {dispatchEvent},
    getAccountNumber: () => accountNumber,
    log: Object.assign(vi.fn(), {warn: vi.fn(), error: vi.fn()})
  });
  return {dispatchEvent, manager};
}
