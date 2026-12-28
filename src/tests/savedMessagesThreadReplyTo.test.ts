import {makeReplyInputManager} from '@/tests/helpers/replyInput';
import getServerMessageId from '@appManagers/utils/messageId/getServerMessageId';
import type {MessageSendingParams} from '@appManagers/appMessagesManager';

const myId = (5000516844 as UserId).toPeerId(false);
const channelId = (100 as ChatId).toPeerId(true);

function replyToOf(options: Partial<MessageSendingParams>) {
  const manager = makeReplyInputManager(myId) as any;
  manager.appPeersManager.isBotforum = () => false;
  manager.appNotificationsManager = {isSilentPosting: () => false};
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
