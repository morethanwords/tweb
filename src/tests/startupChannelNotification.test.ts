// @vitest-environment ./src/tests/domEnv.ts
import {useOfflineTestClient} from '@/tests/api/harness';
import {makeDialog} from '@/tests/helpers/dialogsStorage';
import flushTimers from '@/tests/helpers/flushTimers';
import {makeSupergroup} from '@/tests/helpers/supergroup';
import {newChannelMessageUpdate, push} from '@/tests/helpers/updatesManager';
import deferredPromise from '@helpers/cancellablePromise';
import MTProtoMessagePort from '@lib/mainWorker/mainMessagePort';

const getClient = useOfflineTestClient();

test('an active tab only notifies of live messages when channel differences finish after startup', async() => {
  const {managers, apiManager} = getClient();
  const {apiUpdatesManager, appNotificationsManager, appStateManager, dialogsStorage} = managers;
  const channels = [50, 51];
  const now = Math.floor(Date.now() / 1000);
  managers.appUsersManager.saveApiUsers([{_: 'user', id: 7, first_name: 'Alice', access_hash: '1', pFlags: {}}]);
  const dialogs = channels.map((id) => {
    managers.appChatsManager.saveApiChats([{...makeSupergroup(), id, access_hash: '1'}]);
    const dialog = makeDialog(0, {
      peer: {_: 'peerChannel', channel_id: id}, pts: 10, top_message: 10, read_inbox_max_id: 10
    });
    dialogsStorage.saveDialog({dialog});
    return dialog;
  });
  (await appStateManager.getState()).updates = {pts: 100, seq: 10, date: now - 7200};

  const resume = deferredPromise<void>();
  (apiManager as any).invokeApi = async(method: string, params: any) => {
    if(method === 'updates.getDifference') return {
      _: 'updates.difference', new_messages: [], new_encrypted_messages: [], users: [], chats: [],
      other_updates: channels.map((id) => ({_: 'updateChannelTooLong', channel_id: id, pts: 11})),
      state: {_: 'updates.state', pts: 101, seq: 11, qts: 0, date: now, unread_count: 2}
    };
    if(method === 'updates.getChannelDifference') {
      await resume;
      return {
        _: 'updates.channelDifference', pts: 11, pFlags: {final: true},
        new_messages: [newChannelMessageUpdate(params.channel.channel_id, 11, 11, {date: now - 3600}).message],
        other_updates: [], chats: [], users: []
      };
    }
    if(method === 'account.getNotifySettings') return {_: 'peerNotifySettings'};
    return new Promise<never>(() => {});
  };
  vi.spyOn(appNotificationsManager, 'getNotificationTab').mockResolvedValue({state: {idleStartTime: 0}} as any);
  const post = vi.spyOn(MTProtoMessagePort.getInstance<false>(), 'invokeVoid');
  const notifications = () => post.mock.calls.filter(([name]) => name === 'notificationBuild');

  apiUpdatesManager.attach();
  await apiUpdatesManager.whenInitialSynced();
  push(apiUpdatesManager, newChannelMessageUpdate(51, 12, 12, {date: now}));
  resume.resolve();
  await flushTimers();

  expect(dialogs.map((dialog) => dialog.unread_count)).toEqual([1, 2]);
  expect(notifications()).toHaveLength(1);
  expect(notifications()[0][1]).toMatchObject({message: {peerId: -51, id: 12}});

  push(apiUpdatesManager, newChannelMessageUpdate(50, 12, 12, {date: now}));
  await flushTimers();
  expect(notifications()).toHaveLength(2);
});
