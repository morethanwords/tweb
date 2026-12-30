// @vitest-environment ./src/tests/domEnv.ts
import {useOfflineTestClient} from '@/tests/api/harness';
import {makeContactUser} from '@/tests/helpers/contactsManager';
import {makeDialog} from '@/tests/helpers/dialogsStorage';
import flushTimers from '@/tests/helpers/flushTimers';

const getClient = useOfflineTestClient();

test('a contact joining stays unread but only the non-silent signup notifies', async() => {
  const {appUsersManager, appMessagesManager, appNotificationsManager, apiUpdatesManager, dialogsStorage} = getClient().managers;
  const route = vi.spyOn(appNotificationsManager, 'routeNotification').mockResolvedValue(undefined);
  vi.spyOn(appMessagesManager as any, 'getNotifyPeerSettings').mockResolvedValue({muted: false, soundOff: false, showPreview: true});

  for(const [userId, id, silent] of [[777041, 301, false], [777042, 302, true]] as const) {
    const peerId = userId.toPeerId();
    appUsersManager.saveApiUsers([makeContactUser(userId, 'Contact')]);
    dialogsStorage['dialogs'][peerId] = makeDialog(userId, {peerId, unread_poll_votes_count: 0, folder_id: 0});
    apiUpdatesManager.processLocalUpdate({
      _: 'updateNewMessage', pts: 0, pts_count: 0,
      message: {
        _: 'messageService', id, date: Math.floor(Date.now() / 1000),
        peer_id: {_: 'peerUser', user_id: userId}, action: {_: 'messageActionContactSignUp'},
        pFlags: silent ? {silent: true} : {}
      }
    });
    expect(appMessagesManager.getMessageByPeer(peerId, id)?.pFlags.unread).toBe(true);
  }

  await flushTimers();
  expect(route.mock.calls.map(([peerId]) => peerId)).toEqual([777041]);
});
