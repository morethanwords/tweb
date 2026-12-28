import '@helpers/peerIdPolyfill';
import {AppProfileManager} from '@appManagers/appProfileManager';
import {AppUsersManager} from '@appManagers/appUsersManager';
import {SERVICE_PEER_ID} from '@appManagers/constants';

describe('Gift Premium', () => {
  const USER_ID = 5 as UserId;

  function canGiftPremium(pFlags: object, disallowed = false, id = USER_ID) {
    const user = {_: 'user', id, pFlags};
    const appUsersManager = Object.assign(Object.create(AppUsersManager.prototype), {
      users: {[id]: user},
      getUser: () => user
    });
    const manager: any = Object.assign(Object.create(AppProfileManager.prototype), {
      appUsersManager,
      rootScope: {myId: (1 as UserId).toPeerId(false)},
      appPaymentsManager: {getPremiumGiftCodeOptions: () => [{users: 1}]},
      getCachedFullUser: () => ({disallowed_gifts: {pFlags: disallowed ? {disallow_premium_gifts: true} : {}}})
    });
    return manager.canGiftPremium(id);
  }

  test('is offered to a person without Premium', () => {
    expect(canGiftPremium({})).toBe(true);
  });

  test.each<[string, object, boolean?, UserId?]>([
    ['one who has it', {premium: true}],
    ['oneself', {self: true}],
    ['a bot', {bot: true}],
    ['a deleted account', {deleted: true}],
    ['a service account', {support: true}],
    ['the account of the service notifications', {}, false, SERVICE_PEER_ID.toUserId()],
    ['one who does not accept it', {}, true]
  ])('is not offered to %s', (_name, pFlags, disallowed, id) => {
    expect(canGiftPremium(pFlags, disallowed, id)).toBe(false);
  });
});
