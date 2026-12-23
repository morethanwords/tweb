import type {StarGift, StarGiftAttribute} from '@layer';
import AppGiftsManager from '@appManagers/appGiftsManager';
import {makeTimeManager} from '@/tests/helpers/deviceClock';

export function makeGiftsManager(myId: PeerId, managers: Record<string, unknown> = {}) {
  const manager = new AppGiftsManager() as any;
  Object.assign(manager, {
    rootScope: {myId},
    appDocsManager: {saveDoc: (doc: any) => doc},
    appUsersManager: {getSelf: (): undefined => undefined},
    ...managers
  });
  manager.timeManager ??= makeTimeManager(0);
  return manager;
}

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
