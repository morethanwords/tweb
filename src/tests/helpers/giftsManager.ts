import type {StarGift, StarGiftAttribute} from '@layer';
import AppGiftsManager from '@appManagers/appGiftsManager';
import {makeTimeManager} from '@/tests/helpers/deviceClock';

/**
 * An AppGiftsManager of the account `myId` that wraps gifts without a worker: documents are kept as they come, the
 * user wears no gift, and the device's clock is the server's.
 */
export function makeGiftsManager(myId: PeerId, managers: Record<string, unknown> = {}) {
  const manager = new AppGiftsManager() as any;
  Object.assign(manager, {
    rootScope: {myId},
    appDocsManager: {saveDoc: (doc: any) => doc},
    // * signed in, the user not loaded yet: no gift is worn
    appUsersManager: {getSelf: (): undefined => undefined},
    ...managers
  });
  manager.timeManager ??= makeTimeManager(0);
  return manager;
}

/** A collectible gift by its slug: the model attribute `wrapGift` reads for its sticker, then the `attributes` given */
export function makeUniqueGift(slug = 'gift-1', attributes: StarGiftAttribute[] = []): StarGift.starGiftUnique {
  return {
    _: 'starGiftUnique',
    pFlags: {},
    id: '1',
    title: 'Gift',
    slug,
    num: 1,
    attributes: [
      {_: 'starGiftAttributeModel', name: 'model', document: {_: 'document', id: '1'}, rarity_permille: 1},
      ...attributes
    ] as any,
    availability_issued: 1,
    availability_total: 1
  } as StarGift.starGiftUnique;
}
