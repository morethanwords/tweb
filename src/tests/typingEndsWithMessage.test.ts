// @vitest-environment ./src/tests/domEnv.ts
import {makeUser} from '@/tests/helpers/contactsManager';
import {makeDialog} from '@/tests/helpers/dialogsStorage';
import {useOfflineTestClient} from '@/tests/api/harness';

describe('a message ends the typing of the one who sent it', () => {
  const getClient = useOfflineTestClient();

  const typing = {_: 'sendMessageTypingAction'};
  const now = () => Math.floor(Date.now() / 1000);
  const update = (update: any) => getClient().managers.apiUpdatesManager.processLocalUpdate(update);
  const receive = (peer: any, fields: object = {}, overrides: object = {}) => update({
    _: 'updateNewMessage',
    message: {_: 'message', id: 11, peer_id: peer, date: now(), message: 'hello', pFlags: {}, ...fields},
    pts: 0,
    pts_count: 0,
    ...overrides
  });
  const whoTypes = (peerId: number) => {
    const typings = getClient().managers.appProfileManager.getPeerTypings(peerId as PeerId);
    return (typings || []).map(({userId}) => userId);
  };

  function saveUsers(...ids: number[]) {
    getClient().managers.appUsersManager.saveApiUsers(ids.map((id) => makeUser(id, `User ${id}`)));
  }

  // * without a dialog a new message waits for it to be loaded
  function injectDialog(peerId: number, peer: any, topMessage: number) {
    (getClient().managers.dialogsStorage as any).dialogs[peerId] = makeDialog(peerId, {
      peer,
      peerId: peerId as PeerId,
      top_message: topMessage,
      read_inbox_max_id: topMessage,
      read_outbox_max_id: topMessage,
      unread_poll_votes_count: 0,
      pts: 1,
      index_0: 0,
      folder_id: 0
    });
  }

  test('in a private chat, where the message names no sender', () => {
    const userId = 777171;
    const peer = {_: 'peerUser', user_id: userId};
    saveUsers(userId);
    injectDialog(userId, peer, 10);

    update({_: 'updateUserTyping', user_id: userId, action: typing});
    expect(whoTypes(userId)).toEqual([userId]);

    receive(peer);
    expect(whoTypes(userId)).toEqual([]);
  });

  test('but not the typing of the author of a message forwarded to Saved Messages', () => {
    const authorId = 777175;
    const selfId = +getClient().managers.appPeersManager.peerId;
    const peer = {_: 'peerUser', user_id: selfId};
    saveUsers(authorId);
    injectDialog(selfId, peer, 10);

    update({_: 'updateUserTyping', user_id: authorId, action: typing});
    receive(peer, {fwd_from: {_: 'messageFwdHeader', pFlags: {}, from_id: {_: 'peerUser', user_id: authorId}, date: now()}});
    expect(whoTypes(authorId)).toEqual([authorId]);
  });

  test('while the server\'s word that the typing in a thread ended leaves the typing in the chat', () => {
    const userId = 777176;
    saveUsers(userId);
    update({_: 'updateUserTyping', user_id: userId, action: typing});
    update({_: 'updateUserTyping', user_id: userId, top_msg_id: 5, action: {_: 'sendMessageCancelAction'}});
    expect(whoTypes(userId)).toEqual([userId]);
  });

  test('in a topic of a bot', () => {
    const userId = 777174;
    const peer = {_: 'peerUser', user_id: userId};
    getClient().managers.appUsersManager.saveApiUsers([{...makeUser(userId, 'Bot'), pFlags: {bot: true, bot_forum_view: true}}]);
    injectDialog(userId, peer, 10);
    const whoTypesInTopic = () => getClient().managers.appProfileManager.getPeerTypings(userId as any, 5)?.length || 0;

    update({_: 'updateUserTyping', user_id: userId, top_msg_id: 5, action: typing});
    expect(whoTypesInTopic()).toBe(1);

    receive(peer, {reply_to: {_: 'messageReplyHeader', pFlags: {forum_topic: true}, reply_to_msg_id: 5, reply_to_top_id: 5}});
    expect(whoTypesInTopic()).toBe(0);
  });

  test('in an ordinary group, a reply too, and nobody else\'s', () => {
    const channelId = 990001701;
    const peerId = -channelId;
    const [replierId, otherId] = [777172, 777173];
    const peer = {_: 'peerChannel', channel_id: channelId};
    const managers: any = getClient().managers;
    saveUsers(replierId, otherId);
    managers.appChatsManager.saveApiChats([{
      _: 'channel',
      id: channelId,
      access_hash: '0',
      title: 'Group',
      date: 0,
      version: 0,
      photo: {_: 'chatPhotoEmpty'},
      pFlags: {megagroup: true}
    }]);
    managers.apiUpdatesManager.addChannelState(channelId, 1);
    injectDialog(peerId, peer, managers.appMessagesIdsManager.generateMessageId(10, channelId));

    for(const userId of [replierId, otherId]) {
      update({_: 'updateChannelUserTyping', channel_id: channelId, from_id: {_: 'peerUser', user_id: userId}, action: typing});
    }
    expect(whoTypes(peerId)).toEqual([replierId, otherId]);

    receive(peer, {
      from_id: {_: 'peerUser', user_id: replierId},
      reply_to: {_: 'messageReplyHeader', pFlags: {}, reply_to_msg_id: 5}
    }, {_: 'updateNewChannelMessage', pts: 1});
    expect(whoTypes(peerId)).toEqual([otherId]);
  });
});
