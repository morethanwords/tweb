import '@helpers/peerIdPolyfill';
import {expect, it, vi} from 'vitest';
import AppGiftsManager from '@appManagers/appGiftsManager';

const MY_ID = (1 as UserId).toPeerId(false);

// * a paid upgrade must not be offered for its price again, wherever the gift is opened from
it('A gift in the profile says its upgrade is already paid for', async() => {
  const manager = new AppGiftsManager() as any;
  const gift = {_: 'starGift', pFlags: {}, id: 1, stars: 50, upgrade_stars: 250};
  Object.assign(manager, {
    rootScope: {myId: MY_ID},
    afterWrites: vi.fn().mockResolvedValue(undefined),
    apiManager: {
      invokeApiSingleProcess: vi.fn().mockResolvedValue({
        _: 'payments.savedStarGifts',
        count: 2,
        gifts: [
          {_: 'savedStarGift', pFlags: {can_upgrade: true}, date: 1, gift, msg_id: 1, upgrade_stars: 250},
          {_: 'savedStarGift', pFlags: {can_upgrade: true}, date: 1, gift, msg_id: 2}
        ],
        chats: [],
        users: []
      })
    },
    appPeersManager: {saveApiPeers: vi.fn(), getInputPeerById: () => ({_: 'inputPeerSelf'})}
  });
  vi.spyOn(manager, 'wrapGift').mockImplementation((raw: any) => ({type: 'stargift', raw}));

  const {gifts} = await (manager as AppGiftsManager).getProfileGifts({peerId: MY_ID});
  expect(gifts.map((it) => it.isUpgradedBySender)).toEqual([true, false]);
});
