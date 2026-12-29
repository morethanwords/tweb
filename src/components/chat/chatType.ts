import type {Message} from '@layer';
import isEphemeralMessage from '@appManagers/utils/messages/isEphemeralMessage';
import isAnchoredEphemeralMessage from '@appManagers/utils/messages/isAnchoredEphemeralMessage';
import {hasRichMessageChecklist} from '@appManagers/utils/richMessage/toggleChecklist';

export enum ChatType {
  Chat = 'chat',
  Pinned = 'pinned',
  Discussion = 'discussion',
  Scheduled = 'scheduled',
  Stories = 'stories',
  Saved = 'saved',
  Search = 'search',
  Static = 'static',
  Logs = 'logs',
  Welcome = 'welcome',
  News = 'news'
}

/**
 * Whether a message a chat of this type shows is of the chat's history as the server keeps it (tdesktop's
 * `isRegular`): not an admin log's entry, a static preview, a scheduled, welcome or ephemeral message — one standing in
 * for a message of the history too, which shows what is not that message's — which nothing can be asked through or
 * kept for
 */
export function isHistoryMessage(type: ChatType, message: Message.message) {
  return !getNonHistoryStore(type, message);
}

export function isNonHistoryChatType(type: ChatType) {
  return type === ChatType.Scheduled || type === ChatType.Logs || type === ChatType.Static || type === ChatType.Welcome;
}

/** The pinned messages show each of an album's items as a message of its own: some of them may not be pinned */
export function showsWholeAlbums(type: ChatType) {
  return type !== ChatType.Pinned;
}

/** Where messages are read and written, not a list of some of them */
export function isConversationChatType(type: ChatType) {
  return type === ChatType.Chat || type === ChatType.Discussion || type === ChatType.Saved;
}

export function getNonHistoryStore(type: ChatType, message: Message.message) {
  if(type === ChatType.Scheduled || message.pFlags.is_scheduled) return ChatType.Scheduled;
  if(isNonHistoryChatType(type)) return type;
  if(message.pFlags.welcome_template) return ChatType.Welcome;
  if(isEphemeralMessage(message) || isAnchoredEphemeralMessage(message)) return 'ephemeral';
}

/**
 * Whether one's own message a chat of this type shows is translated while its peer's translation is on, as the others'
 * are: a search shows messages as they are, and the server translates by the message's id, under which it has another
 * message or none outside the history (a scheduled message, an admin log's revision, an ephemeral stand-in). A checklist
 * of one's own stays as written: a translated one cannot be ticked
 */
export function translatesOwnMessage(type: ChatType, message: Message.message) {
  return type !== ChatType.Search &&
    isHistoryMessage(type, message) &&
    !(message.rich_message && hasRichMessageChecklist(message.rich_message));
}

/** Another's message, by the same rule; an ephemeral one is translated by its text, not by its id */
export function translatesOthersMessage(type: ChatType, message: Message.message) {
  return isHistoryMessage(type, message) || (!isNonHistoryChatType(type) && isEphemeralMessage(message));
}

export function translatesMessage(type: ChatType, message: Message.message) {
  return message.pFlags.out ? translatesOwnMessage(type, message) : translatesOthersMessage(type, message);
}

/**
 * The chat to act on a message through when only the message is at hand (the media viewer): a scheduled message's and
 * a welcome template's ids are their store's own, so deleting or opening one as the history's would take another message
 */
export function getMessageChatType(message: Message.message, isScheduled?: boolean) {
  const store = getNonHistoryStore(isScheduled ? ChatType.Scheduled : ChatType.Chat, message);
  return store === ChatType.Scheduled || store === ChatType.Welcome ? store : ChatType.Chat;
}
