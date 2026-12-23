import type {ActiveAccountNumber} from '@lib/accounts/types';

type ChatPlace = {accountNumber: ActiveAccountNumber, peerId: PeerId, threadId?: number};

/** Whether a notification is of the chat the tab has open and in sight; that chat is of the account the tab shows, so another account's chat with the same id is not it */
export default function isNotificationOfOpenChat(message: ChatPlace, open: ChatPlace & {idle: boolean}) {
  return message.accountNumber === open.accountNumber &&
    message.peerId === open.peerId &&
    message.threadId === open.threadId &&
    !open.idle;
}
