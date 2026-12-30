import type {Message, MessageMedia} from '@layer';
import type {MyDocument} from '@appManagers/appDocsManager';
import getMediaFromMessage from '@appManagers/utils/messages/getMediaFromMessage';

/** The message's own document, not a web page's, if it is of one of the `types` */
export default function getOwnDocumentFromMessage(message: Message.message, types: MyDocument['type'][]): MyDocument | undefined {
  const media = message.media as MessageMedia.messageMediaDocument | undefined;
  if(media?._ !== 'messageMediaDocument') {
    return;
  }

  const doc = getMediaFromMessage(message, true) as MyDocument;
  return doc?._ === 'document' && types.includes(doc.type) ? doc : undefined;
}
