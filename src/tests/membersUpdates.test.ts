// @vitest-environment ./src/tests/domEnv.ts
import {useOfflineTestClient} from '@/tests/api/harness';
import {makeDialog} from '@/tests/helpers/dialogsStorage';
import {makeSupergroup} from '@/tests/helpers/supergroup';
import {makeForumTopicsFixture} from '@/tests/helpers/forumTopicsFixture';
import {GENERAL_TOPIC_ID} from '@appManagers/constants';
import {getChannelMembersListChange} from '@components/membersListChanges';
import type {ChatFull, Message, MessageAction, Update, Updates} from '@layer';

const getClient = useOfflineTestClient();
const memberId = 7;

function setup(id: ChatId, forum?: true) {
  const {managers, apiManager} = getClient();
  const {appChatsManager, appUsersManager, rootScope, dialogsStorage} = managers;
  const peer = {_: 'peerChannel', channel_id: id} as const;
  const group = makeSupergroup({creator: true});
  if(forum) group.pFlags.forum = true;
  appChatsManager.saveApiChats([{...group, id, access_hash: '1'}]);
  appUsersManager.saveApiUsers([{_: 'user', id: memberId, first_name: 'Alice', access_hash: '1', pFlags: {}}]);
  dialogsStorage.saveDialog({dialog: makeDialog(0, {peer, pts: 10, top_message: 10, read_inbox_max_id: 10})});
  const updates: Update.updateChannelParticipant[] = [];
  const onParticipant = (update: Update.updateChannelParticipant) => {
    if(update.channel_id === id) updates.push(update);
  };
  rootScope.addEventListener('chat_participant', onParticipant);
  onTestFinished(() => rootScope.removeEventListener('chat_participant', onParticipant));

  const message = (action: MessageAction, from = appUsersManager.getSelf().id, mid = 11): Message.messageService => ({
    _: 'messageService', id: mid, peer_id: peer, from_id: {_: 'peerUser', user_id: from},
    date: 1700000000, pFlags: from === appUsersManager.getSelf().id ? {out: true} : {}, action
  });
  const replyWith = (method: string, action: MessageAction) => {
    const updates: Updates.updates = {
      _: 'updates', users: [], chats: [], seq: 0, date: 1700000000,
      updates: [{_: 'updateNewChannelMessage', pts: 11, pts_count: 1, message: message(action)}]
    };
    const invoke = vi.spyOn(apiManager, 'invokeApi').mockResolvedValueOnce(
      method === 'channels.inviteToChannel' ? {_: 'messages.invitedUsers', updates, missing_invitees: []} : updates
    );
    onTestFinished(() => invoke.mockRestore());
  };
  return {appChatsManager, updates, replyWith, managers, message};
}

test('removing a member leaves them in Removed Users', async() => {
  const {appChatsManager, updates, replyWith} = setup(501);
  replyWith('channels.editBanned', {_: 'messageActionChatDeleteUser', user_id: memberId});
  await appChatsManager.kickFromChannel(501, memberId);
  expect(updates.map((update) => update.new_participant?._)).toEqual(['channelParticipantBanned']);
});

test('promoting a non-member keeps them in Administrators', async() => {
  const {appChatsManager, updates, replyWith} = setup(502);
  replyWith('channels.editAdmin', {_: 'messageActionChatAddUser', users: [memberId]});
  await appChatsManager.editAdmin(502, {_: 'channelParticipant', user_id: memberId, date: 1}, {_: 'chatAdminRights', pFlags: {delete_messages: true}}, 'Admin');
  expect(updates.map((update) => update.new_participant?._)).toEqual(['channelParticipantAdmin']);
  expect(getChannelMembersListChange(updates[0], () => false).draw?._).toBe('channelParticipantAdmin');
});

test('an invitation adds one member', async() => {
  const {appChatsManager, updates, replyWith} = setup(503);
  replyWith('channels.inviteToChannel', {_: 'messageActionChatAddUser', users: [memberId]});
  await appChatsManager.inviteToChannel(503, [memberId]);
  expect(updates.map((update) => update.new_participant?._)).toEqual(['channelParticipant']);
});

test('joining the group myself adds the account once', () => {
  const {managers, message, updates} = setup(507);
  const self = managers.appUsersManager.getSelf().id;
  const join = message({_: 'messageActionChatAddUser', users: [self]});
  managers.apiUpdatesManager.saveUpdate({_: 'updateNewChannelMessage', pts: 11, pts_count: 1, message: join});
  expect(updates.map((update) => update.user_id)).toEqual([self]);
});

test('the total sent with a large group update reaches the cached profile without reloading it', async() => {
  const {managers, message, updates} = setup(504);
  const {appProfileManager, apiUpdatesManager, apiManager} = managers;
  const invoke = vi.spyOn(apiManager, 'invokeApi').mockResolvedValueOnce({
    _: 'messages.chatFull', users: [], chats: [],
    full_chat: {_: 'channelFull', id: 504, participants_count: 5000, pFlags: {can_view_participants: true}} as ChatFull.channelFull
  });
  onTestFinished(() => invoke.mockRestore());
  await appProfileManager.getChatFull(504);
  apiUpdatesManager.processUpdateMessage({
    _: 'updates', users: [], chats: [{...makeSupergroup({creator: true}), id: 504, access_hash: '1', participants_count: 5001}],
    seq: 0, date: 1700000000,
    updates: [{_: 'updateNewChannelMessage', pts: 11, pts_count: 1, message: message({_: 'messageActionChatJoinedByLink', inviter_id: 1}, memberId)}]
  });
  expect(updates).toHaveLength(1);
  expect(appProfileManager.getChatFull(504)).toMatchObject({participants_count: 5001});
  expect(invoke.mock.calls.filter(([method]) => method === 'channels.getFullChannel')).toHaveLength(1);
});

test('one full chat refresh for a burst of service messages', () => {
  const {managers, message, updates} = setup(505);
  const {appProfileManager, apiUpdatesManager, apiManager} = managers;
  appProfileManager.getCachedFullChats()[505] = {_: 'channelFull', id: 505, participants_count: 25, pFlags: {}} as ChatFull.channelFull;
  const invoke = vi.spyOn(apiManager, 'invokeApi');
  onTestFinished(() => invoke.mockRestore());
  for(let id = 11; id < 111; ++id) {
    const action: MessageAction = id % 2 ? {_: 'messageActionChatAddUser', users: [memberId]} : {_: 'messageActionChatDeleteUser', user_id: memberId};
    apiUpdatesManager.saveUpdate({_: 'updateNewChannelMessage', pts: 110, pts_count: 0, message: message(action, memberId, id)});
  }
  expect(updates).toHaveLength(100);
  expect(invoke.mock.calls.filter(([method]) => method === 'channels.getFullChannel')).toHaveLength(1);
});

test('my invitation from another device reaches both forum histories and adds one member', () => {
  const id = 506;
  const {managers, message, updates} = setup(id, true);
  const {appMessagesManager, dialogsStorage, apiUpdatesManager} = managers;
  const {makeTopic} = makeForumTopicsFixture({channelId: id, totalTopics: 1, serverPage: 1, firstDate: 1700000000});
  dialogsStorage.applyLocalForumTopics(-id, [{...makeTopic(0), id: 1, top_message: 10}]);
  const general = appMessagesManager.getHistoryStorage(-id, GENERAL_TOPIC_ID);
  const invitation = message({_: 'messageActionChatAddUser', users: [memberId]});
  apiUpdatesManager.saveUpdate({_: 'updateNewChannelMessage', pts: 11, pts_count: 1, message: invitation});
  expect(general.history.first).toContain(invitation.mid);
  expect(appMessagesManager.getHistoryStorage(-id).history.first).toContain(invitation.mid);
  expect(updates.map((update) => update.user_id)).toEqual([memberId]);
});
