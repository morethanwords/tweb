import type {Chat} from '@layer';

/** `chatId` - the channel or the chat of its direct messages, whose rights are the channel's */
export default function canManageDirectMessages(chatId: ChatId, getChat: (chatId: ChatId) => Chat | undefined) {
  let chat = getChat(chatId);
  if(chat?._ === 'channel' && chat.pFlags?.monoforum && chat.linked_monoforum_id) chat = getChat(chat.linked_monoforum_id);
  return chat?._ === 'channel' && !!chat.admin_rights?.pFlags?.manage_direct_messages;
}
