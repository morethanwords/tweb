import type {MyMessage} from '@appManagers/appMessagesManager';
import getMessageThreadId from '@appManagers/utils/messages/getMessageThreadId';

type Options = {
  peerId: PeerId,
  threadId?: number,
  monoforumThreadId?: PeerId,
  isForum?: boolean,
  isBotforum?: boolean
};

/** Whether the message is in the chat, and in its topic, comments or conversation of direct messages when one is given */
export default function isMessageInThread(message: MyMessage, {peerId, threadId, monoforumThreadId, isForum, isBotforum}: Options) {
  return message.peerId === peerId &&
    (!threadId || getMessageThreadId(message, {isForum, isBotforum}) === threadId) &&
    (!monoforumThreadId || getMessageThreadId(message) === monoforumThreadId);
}
