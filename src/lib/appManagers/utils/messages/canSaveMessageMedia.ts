import type {MyMessage} from '@appManagers/appMessagesManager';
import {getDocumentFromMessage} from '@appManagers/utils/messages/getMediaFromMessage';
import isMessageRestricted from '@appManagers/utils/messages/isMessageRestricted';
import {Document, Message, MessageMedia} from '@layer';

/** Whether the message has a file (its own or its link preview's): a document that is not shown as a video, GIF or sticker */
export function hasMessageFile(message: MyMessage) {
  const document = getDocumentFromMessage(message);
  return !!document && !(['video', 'gif', 'round', 'sticker'] as Document.document['type'][]).includes(document.type);
}

export default function canSaveMessageMedia(
  message: MyMessage,
  noForwards?: boolean
) {
  return message &&
    !message.pFlags.is_outgoing &&
    !isMessageRestricted(message as Message.message) &&
    !((message as Message.message).media as MessageMedia.messageMediaInvoice)?.extended_media &&
    !((message as Message.message).media as MessageMedia.messageMediaDocument)?.ttl_seconds &&
    (!((message as Message.message).pFlags.noforwards || noForwards) || hasMessageFile(message));
}
