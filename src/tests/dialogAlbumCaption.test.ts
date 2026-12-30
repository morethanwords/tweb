// @vitest-environment ./src/tests/domEnv.ts
import {useOfflineTestClient} from '@/tests/api/harness';
import {makeDialog} from '@/tests/helpers/dialogsStorage';
import referencePhoto from '@/tests/helpers/referencePhoto';
import {newMessageUpdate} from '@/tests/helpers/updatesManager';

const getClient = useOfflineTestClient();

test.each([
  ['edit', 777162, 15],
  ['delete', 777163, 25]
] as const)('the chat list restores an earlier photo caption before a subsequent %s', async(action, peerId, topId) => {
  const {appUsersManager, appMessagesManager: messages, dialogsStorage: dialogs, appStoragesManager, apiUpdatesManager} = getClient().managers;
  const {storage} = await appStoragesManager.loadStorage('dialogs');
  const groupedId = String(peerId);
  const captionId = topId - 1;
  const photo = (id: number, message: string) => newMessageUpdate(peerId, id, 1, {
    message, grouped_id: groupedId,
    media: {_: 'messageMediaPhoto', pFlags: {}, photo: referencePhoto(String(id), [1])}
  }).message;
  const caption = () => messages.getGroupedText(groupedId)?.message;
  const reload = async() => {
    await storage.whenSaved(true);
    messages.clear(true);
    storage.forgetCache();
    dialogs['setDialogsFromState'](await storage.getAll(true));
    expect(dialogs.getDialogOnly(peerId)).toMatchObject({top_message: topId, unread_count: 2});
  };

  appUsersManager.saveApiUsers([{_: 'user', id: peerId, first_name: 'Bob', access_hash: '0', pFlags: {}}]);
  messages.saveMessages([photo(captionId, 'Beach trip'), photo(topId, '')]);
  dialogs.saveDialog({dialog: makeDialog(peerId, {top_message: topId, read_inbox_max_id: captionId - 1, unread_count: 2}), ignoreOffsetDate: true});
  expect(dialogs.getDialogOnly(peerId)?.topMessage.id).toBe(topId);
  expect(caption()).toBe('Beach trip');
  await reload();
  expect(caption()).toBe('Beach trip');

  if(action === 'delete') {
    apiUpdatesManager.processLocalUpdate({_: 'updateDeleteMessages', messages: [captionId], pts: 0, pts_count: 0});
    expect(dialogs.getDialogOnly(peerId)).toMatchObject({top_message: topId, unread_count: 1});
    expect(caption()).toBeUndefined();
    return;
  }

  for(const [id, text, expected] of [[captionId, 'Sunday', 'Sunday'], [topId, 'Second', undefined], [captionId, '', 'Second']] as const) {
    apiUpdatesManager.processLocalUpdate({_: 'updateEditMessage', message: photo(id, text), pts: 0, pts_count: 0});
    expect(caption()).toBe(expected);
    await reload();
    expect(caption()).toBe(expected);
  }
});
