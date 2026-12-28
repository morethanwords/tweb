import type {Message} from '@layer';

/** Tells an edit of the text from the one reactions come as: its date is hidden then, or the one before */
export default function getMessageTextVersion(message: Message.message) {
  return message.pFlags.edit_hide ? 0 : message.edit_date ?? 0;
}
