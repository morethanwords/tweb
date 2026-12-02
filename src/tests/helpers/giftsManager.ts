import AppGiftsManager from '@appManagers/appGiftsManager';
import {makeTimeManager} from '@/tests/helpers/deviceClock';

/**
 * An AppGiftsManager of the account `myId` that wraps gifts without a worker: documents are kept as they come, and the
 * device's clock is the server's.
 */
export function makeGiftsManager(myId: PeerId, managers: Record<string, unknown> = {}) {
  const manager = new AppGiftsManager() as any;
  Object.assign(manager, {
    rootScope: {myId},
    appDocsManager: {saveDoc: (doc: any) => doc},
    wearingGiftSlug: undefined,
    ...managers
  });
  manager.timeManager ??= makeTimeManager(0);
  return manager;
}
