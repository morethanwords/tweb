import AppGiftsManager from '@appManagers/appGiftsManager';

/** An AppGiftsManager of the account `myId` that wraps gifts without a worker: documents are kept as they come. */
export function makeGiftsManager(myId: PeerId, managers: Record<string, unknown> = {}) {
  const manager = new AppGiftsManager() as any;
  Object.assign(manager, {
    rootScope: {myId},
    appDocsManager: {saveDoc: (doc: any) => doc},
    wearingGiftSlug: undefined,
    ...managers
  });
  return manager;
}
