import '@helpers/peerIdPolyfill';
import {describe, expect, it, vi} from 'vitest';
import AppGiftsManager from '@appManagers/appGiftsManager';

/**
 * A gift opened by its link, whose owner is hidden: it is the user's own only when the server has it among the
 * user's saved gifts. An answer with no gifts in it says it is not.
 */

const SLUG = 'a-1';
const MY_ID = (1 as UserId).toPeerId(false);

function setup(savedGifts: any[]) {
  const manager = new AppGiftsManager() as any;
  const gift = {_: 'starGiftUnique', slug: SLUG};
  Object.assign(manager, {
    rootScope: {myId: MY_ID},
    apiManager: {
      invokeApiSingle: vi.fn(async(method: string) => method === 'payments.getUniqueStarGift' ?
        {gift, chats: [], users: []} :
        {_: 'payments.savedStarGifts', count: savedGifts.length, gifts: savedGifts, chats: [], users: []})
    },
    appPeersManager: {saveApiPeers: vi.fn()}
  });
  vi.spyOn(manager, 'wrapGift').mockImplementation((g: any) => ({type: 'stargift', raw: {...g}}));
  return manager as AppGiftsManager;
}

describe('getGiftBySlug', () => {
  it.each([
    ['does not make the user the owner when the saved gifts come empty', [], undefined],
    ['makes the user the owner of a gift among the saved ones', [{_: 'savedStarGift', pFlags: {}, date: 1}], {_: 'peerUser', user_id: MY_ID}]
  ])('%s', async(_name, savedGifts, owner) => {
    const result = await setup(savedGifts).getGiftBySlug(SLUG);
    expect((result.raw as any).owner_id).toEqual(owner);
  });
});
