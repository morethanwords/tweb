import '@helpers/peerIdPolyfill';
import deferredPromise from '@helpers/cancellablePromise';
import pause from '@helpers/schedulers/pause';
import {AppMessagesManager} from '@appManagers/appMessagesManager';
import canSendToUser from '@appManagers/utils/users/canSendToUser';

const USER_ID = 42 as UserId;

function makeManager() {
  const manager = new AppMessagesManager() as any;
  const users: Record<UserId, any> = {};
  const usersLoaded = deferredPromise<void>();
  Object.assign(manager, {
    appUsersManager: {
      loaded: usersLoaded,
      canSendToUser: (peerId: PeerId) => canSendToUser(users[peerId.toUserId()])
    },
    appChatsManager: {loaded: Promise.resolve()},
    appPeersManager: {isPeerRestricted: async() => false},
    apiManager: {getAppConfig: async() => ({})}
  });

  return {manager: manager as AppMessagesManager, users, usersLoaded};
}

test('a user asked about before the users kept on disk are in is answered once they are', async() => {
  const {manager, users, usersLoaded} = makeManager();
  const answer = manager.canSendToPeer(USER_ID.toPeerId(false));
  await pause(0);
  users[USER_ID] = {_: 'user', id: USER_ID, pFlags: {}};
  usersLoaded.resolve();
  expect(await answer).toBe(true);
});

test('a failed read of the disk does not leave the answer hanging', async() => {
  const {manager, usersLoaded} = makeManager();
  usersLoaded.reject(new Error('IDB'));
  expect(await manager.canSendToPeer(USER_ID.toPeerId(false))).toBe(false);
});
