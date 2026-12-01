import '@helpers/peerIdPolyfill';
import MTProtoMessagePort from '@lib/mainWorker/mainMessagePort';
import makeChannelHistoryManager from '@/tests/helpers/channelHistoryManager';
import {makeChannelIds} from '@/tests/helpers/channelIds';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import noop from '@helpers/noop';
import {Message, MessageReplyHeader, Peer} from '@layer';

// A reply names the message it answers by its id in the chat it is in: the reply's own chat, or the one
// `reply_to_peer_id` names (a reply in another chat). A message of a private chat or a basic group is known by its id as
// it is; a channel's (a supergroup's) by the mid made of its id and that channel - never the replying chat's.

const {channelId, peerId, idsManager, mid} = makeChannelIds(5 as ChatId);
// * a private chat's: the user's
const userPeer: Peer = {_: 'peerUser', user_id: 42};
const userPeerId = getPeerId(userPeer);
const otherChannelId = 9 as ChatId;
const basicGroupId = 77 as ChatId;

function setup() {
  vi.spyOn(MTProtoMessagePort, 'getInstance').mockReturnValue({invokeVoid: vi.fn()} as any);

  const manager = makeChannelHistoryManager(idsManager);
  // * a manager nothing here depends on: its methods do nothing
  const inert = <T extends object>(methods: T = {} as T) => new Proxy(methods, {
    get: (target, key) => key in target ? target[key as keyof T] : noop
  });
  Object.assign(manager as any, {
    appPeersManager: inert({
      isChannel: (peerId: PeerId) => peerId.isAnyChat() && !!peerId,
      getPeerId
    }),
    appChatsManager: inert(),
    appUsersManager: inert(),
    appTranslationsManager: inert(),
    timeManager: inert({getServerTimeOffset: () => 0}),
    dialogsStorage: inert(),
    rootScope: {dispatchEvent: vi.fn(), myId: (1 as UserId).toPeerId(false)}
  });

  const reply = (replyToPeer?: Peer, topId?: number) => {
    const [message] = manager.saveMessages([{
      _: 'message',
      id: 100,
      peer_id: {_: 'peerChannel', channel_id: channelId},
      date: 1,
      message: 'answer',
      pFlags: {},
      reply_to: {_: 'messageReplyHeader', pFlags: {}, reply_to_msg_id: 10, reply_to_peer_id: replyToPeer, reply_to_top_id: topId}
    }], {storage: manager.getHistoryMessagesStorage(peerId)});
    return (message as Message.message).reply_to as MessageReplyHeader.messageReplyHeader;
  };

  return {manager, reply};
}

describe('a reply in a supergroup', () => {
  test('to its own message names the supergroup\'s', () => {
    const {reply} = setup();
    expect(reply().reply_to_msg_id).toBe(mid(10));
  });

  test('to a message of a private chat names that chat\'s', () => {
    const {reply} = setup();
    expect(reply(userPeer).reply_to_msg_id).toBe(10);
  });

  test('to a message of another channel names that channel\'s', () => {
    const {reply} = setup();
    expect(reply({_: 'peerChannel', channel_id: otherChannelId}).reply_to_msg_id).toBe(idsManager.generateMessageId(10, otherChannelId));
  });

  test('in a topic of its forum, to a message of a private chat, stays in its own topic', () => {
    const {reply} = setup();
    expect(reply(userPeer, 50).reply_to_top_id).toBe(mid(50));
  });

  test('to a message of a private chat deleted here shows it deleted', () => {
    const {manager, reply} = setup();
    (manager as any).deletedMessages.add(`${userPeerId}_10`);
    expect(reply(userPeer).reply_to_msg_deleted).toBe(true);
  });

  test('to a message of a basic group deleted here shows it deleted', () => {
    const {manager, reply} = setup();
    // * as the group's deletion of it came here
    const groupPeerId = basicGroupId.toPeerId(true);
    (manager as any).handleDeletedMessages(groupPeerId, manager.getHistoryMessagesStorage(groupPeerId), [10]);
    expect(reply({_: 'peerChat', chat_id: basicGroupId}).reply_to_msg_deleted).toBe(true);
  });
});
