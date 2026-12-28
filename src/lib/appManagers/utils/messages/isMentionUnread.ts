import type {MyDocument} from '@appManagers/appDocsManager';
import type {MyMessage} from '@appManagers/appMessagesManager';
import {Message, MessageMedia} from '@layer';

export default function isMentionUnread(message: MyMessage) {
  return !!(message?.pFlags.media_unread && message.pFlags.mentioned);
}

/** Seeing the message reads its mention; a voice or video message has to be played for that */
export function isMentionReadOnSight(message: MyMessage) {
  if(!isMentionUnread(message)) {
    return false;
  }

  const doc = ((message as Message.message).media as MessageMedia.messageMediaDocument)?.document as MyDocument;
  return !doc || !(['voice', 'round'] as MyDocument['type'][]).includes(doc.type);
}
