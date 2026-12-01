import {makeReplyInputManager} from '@/tests/helpers/replyInput';
import getServerMessageId from '@appManagers/utils/messageId/getServerMessageId';
import type {MessageSendingParams} from '@appManagers/appMessagesManager';

/**
 * A thread of Saved Messages is the peer its messages came from - My Notes, where one can write, is one's own - not a
 * message. Sent from My Notes, a note went with that peer's id taken for a message's: as the message it replies to and
 * the topic it is in. The server let it pass while no message of Saved Messages had that id; one that had would have
 * been replied to.
 */

const myId = (5000516844 as UserId).toPeerId(false);
const channelId = (100 as ChatId).toPeerId(true);

function replyToOf(options: Partial<MessageSendingParams>) {
  const manager = makeReplyInputManager(myId) as any;
  manager.appPeersManager.isBotforum = () => false;
  manager.getCommonThingsForSending = () => Promise.resolve({});

  const sending = options as MessageSendingParams;
  manager.checkSendOptions(sending);
  return sending.replyTo;
}

test('a note written in My Notes replies to nothing', () => {
  expect(replyToOf({peerId: myId, threadId: myId})).toBeUndefined();
});

test('a reply in My Notes is to the message chosen, in no topic', () => {
  expect(replyToOf({peerId: myId, threadId: myId, replyToMsgId: 5})).toEqual(expect.objectContaining({
    _: 'inputReplyToMessage',
    reply_to_msg_id: 5,
    top_msg_id: undefined
  }));
});

test('a message written in a topic still goes to it', () => {
  expect(replyToOf({peerId: channelId, threadId: 3})).toEqual(expect.objectContaining({
    _: 'inputReplyToMessage',
    reply_to_msg_id: getServerMessageId(3),
    top_msg_id: getServerMessageId(3)
  }));
});
