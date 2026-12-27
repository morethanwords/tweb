// @vitest-environment ./src/tests/domEnv.ts
import {useOfflineTestClient} from '@/tests/api/harness';
import {makeDialog} from '@/tests/helpers/dialogsStorage';
import flushTimers from '@/tests/helpers/flushTimers';

const SELF_ID = 100001;
const FRIEND_ID = 777031;
const MESSAGE_ID = 11;

describe('a message sent at the time picked for it', () => {
  const getClient = useOfflineTestClient({userId: SELF_ID});

  function setup(userId: number, muted = false) {
    const managers: any = getClient().managers;
    const {appMessagesManager, apiUpdatesManager} = managers;
    const routeNotification = managers.appNotificationsManager.routeNotification = vi.fn();
    appMessagesManager.getNotifyPeerSettings = async() => ({muted, soundOff: false, peerTypeNotifySettings: {}});
    apiUpdatesManager.shouldWaitForSync = () => false;
    appMessagesManager.flushStoragesByPeerId(userId);

    managers.appUsersManager.saveApiUsers([{
      _: 'user',
      id: FRIEND_ID,
      access_hash: '0',
      first_name: 'Friend',
      pFlags: {}
    }]);
    const dialog = managers.dialogsStorage.dialogs[userId] = makeDialog(userId, {
      peerId: userId,
      top_message: 10,
      read_inbox_max_id: 10,
      read_outbox_max_id: 10,
      unread_poll_votes_count: 0,
      index_0: 0,
      folder_id: 0
    });

    const makeUpdate = (pFlags: Record<string, true>) => ({
      _: 'updateNewMessage',
      message: {
        _: 'message',
        id: MESSAGE_ID,
        from_id: {_: 'peerUser', user_id: SELF_ID},
        peer_id: {_: 'peerUser', user_id: userId},
        ...(userId === SELF_ID && {saved_peer_id: {_: 'peerUser', user_id: SELF_ID}}),
        date: Math.floor(Date.now() / 1000),
        message: 'text',
        pFlags
      },
      pts: 0,
      pts_count: 0
    });

    return {managers, appMessagesManager, apiUpdatesManager, routeNotification, dialog, makeUpdate};
  }

  test('to someone else is told of, and is not counted as unread', async() => {
    const {apiUpdatesManager, routeNotification, dialog, makeUpdate} = setup(FRIEND_ID);
    apiUpdatesManager.processLocalUpdate(makeUpdate({out: true, unread: true, from_scheduled: true}));
    await flushTimers();

    expect(routeNotification).toHaveBeenCalledTimes(1);
    expect(routeNotification.mock.calls[0][0]).toBe(FRIEND_ID);
    expect(routeNotification.mock.calls[0][1].noSound).toBeFalsy();
    expect(dialog.unread_count).toBe(0);
  });

  test('to oneself is told of, whatever the outgoing flag', async() => {
    const {apiUpdatesManager, routeNotification, makeUpdate} = setup(SELF_ID);
    apiUpdatesManager.processLocalUpdate(makeUpdate({out: true, from_scheduled: true}));
    await flushTimers();
    expect(routeNotification).toHaveBeenCalledTimes(1);
  });

  test('does not take the place of an incoming one', async() => {
    const {apiUpdatesManager, routeNotification, makeUpdate} = setup(FRIEND_ID);
    const incoming = makeUpdate({unread: true});
    incoming.message.from_id.user_id = FRIEND_ID;
    const scheduled = makeUpdate({out: true, from_scheduled: true});
    scheduled.message.id = MESSAGE_ID + 1;
    apiUpdatesManager.processLocalUpdate(incoming);
    apiUpdatesManager.processLocalUpdate(scheduled);
    await flushTimers();
    // the later one stays on the screen
    expect(routeNotification.mock.calls.map(([, {message}]) => message.mid)).toEqual([MESSAGE_ID + 1, MESSAGE_ID]);
  });

  test('in a muted chat is told of without a sound', async() => {
    const {apiUpdatesManager, routeNotification, makeUpdate} = setup(FRIEND_ID, true);
    apiUpdatesManager.processLocalUpdate(makeUpdate({out: true, from_scheduled: true}));
    await flushTimers();
    expect(routeNotification).toHaveBeenCalledTimes(1);
    expect(routeNotification.mock.calls[0][1].noSound).toBe(true);
  });

  test('is not told of when the chat has been read past it', async() => {
    const {appMessagesManager, apiUpdatesManager, routeNotification, makeUpdate} = setup(FRIEND_ID);
    apiUpdatesManager.processLocalUpdate(makeUpdate({out: true, from_scheduled: true}));
    appMessagesManager.getHistoryStorage(FRIEND_ID).readMaxId = MESSAGE_ID;
    await flushTimers();
    expect(routeNotification).not.toHaveBeenCalled();
  });

  test('takes its notification with it when it is deleted', async() => {
    const {appMessagesManager, apiUpdatesManager, makeUpdate} = setup(FRIEND_ID);
    apiUpdatesManager.processLocalUpdate(makeUpdate({out: true, from_scheduled: true}));
    await flushTimers();
    const dispatchEvent = vi.spyOn(appMessagesManager.rootScope, 'dispatchEvent');
    apiUpdatesManager.processLocalUpdate({_: 'updateDeleteMessages', messages: [MESSAGE_ID], pts: 0, pts_count: 0});
    expect(dispatchEvent).toHaveBeenCalledWith('notification_cancel', expect.stringMatching(new RegExp(`_${FRIEND_ID}_${MESSAGE_ID}$`)));
    dispatchEvent.mockRestore();
  });

  test('an ordinary message of one\'s own is not told of', async() => {
    const {apiUpdatesManager, routeNotification, makeUpdate} = setup(FRIEND_ID);
    apiUpdatesManager.processLocalUpdate(makeUpdate({out: true, unread: true}));
    await flushTimers();
    expect(routeNotification).not.toHaveBeenCalled();
  });
});
