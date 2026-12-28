import type {ActiveAccountNumber} from '@lib/accounts/types';
import {ChatType} from '@components/chat/chatType';

type ChatPlace = {accountNumber: ActiveAccountNumber, peerId: PeerId, threadId?: number};
type OpenChat = ChatPlace & {type: ChatType, monoforumThreadId?: PeerId, idle: boolean};

/** Whether a notification is of the chat the tab has open and in sight; that chat is of the account the tab shows, so another account's chat with the same id is not it */
export default function isNotificationOfOpenChat(message: ChatPlace & {hasTopics?: boolean}, open: OpenChat) {
  // * the pinned messages of a direct conversation keep its id, but new ones do not come there
  const isChat = open.type === ChatType.Chat;
  const openThreadId = open.threadId || (isChat && open.monoforumThreadId) || undefined;
  return message.accountNumber === open.accountNumber &&
    message.peerId === open.peerId &&
    // * a chat with no topics, open whole, has every message in it: also a reply, whose thread is no thread of the chat
    (message.threadId === openThreadId || (isChat && !openThreadId && !message.hasTopics)) &&
    !open.idle;
}
