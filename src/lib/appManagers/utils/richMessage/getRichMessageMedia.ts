import type {MyDocument} from '@appManagers/appDocsManager';
import type {MyInputMessagesFilter} from '@appManagers/appMessagesManager';
import type {Message, MessageMedia, PageBlock, RichMessage} from '@layer';
import {getDocumentRowBlockId, isDocumentRowBlock} from '@lib/richMessage';

/** What the Files tab holds, by the document's type */
export const FILE_TYPES: MyDocument['type'][] = [undefined, 'photo', 'pdf'];

export default function getRichMessageMedia(richMessage?: RichMessage): MessageMedia.messageMediaPhoto | MessageMedia.messageMediaDocument | undefined {
  if(!richMessage) return;

  const video = findRichMedia(richMessage.blocks, 'pageBlockVideo');
  if(video) {
    const document = findRichMessageDocument(richMessage, video.video_id);
    return document && {_: 'messageMediaDocument', pFlags: {spoiler: video.pFlags.spoiler}, document};
  }

  const photo = findRichMedia(richMessage.blocks, 'pageBlockPhoto');
  if(!photo) return;
  const found = richMessage.photos?.find((item) => item.id === photo.photo_id);
  return found && {_: 'messageMediaPhoto', pFlags: {spoiler: photo.pFlags.spoiler}, photo: found};
}

function findRichMedia<T extends 'pageBlockPhoto' | 'pageBlockVideo'>(blocks: PageBlock[] | undefined, type: T): Extract<PageBlock, {_: T}> | undefined {
  for(const block of blocks || []) {
    if(block._ === type) {
      return block as Extract<PageBlock, {_: T}>;
    } else if(block._ === 'pageBlockCollage' || block._ === 'pageBlockSlideshow') {
      // Match Android's preview lookup, which stops at the first collage or slideshow even when it lacks the requested media type.
      return findRichMedia(block.items, type);
    }
  }
}

export function findRichMessageDocument(richMessage: RichMessage, id: string | number) {
  return richMessage.documents?.find((document) => document.id === id) as MyDocument;
}

function findRichFile(richMessage: RichMessage, blocks: PageBlock[]): MyDocument | undefined {
  for(const block of blocks) {
    let document: MyDocument | undefined;
    if(isDocumentRowBlock(block)) {
      document = findRichMessageDocument(richMessage, getDocumentRowBlockId(block));
      if(!document || !FILE_TYPES.includes(document.type)) continue;
    } else if(block._ === 'pageBlockDetails' || block._ === 'pageBlockBlockquoteBlocks') {
      document = findRichFile(richMessage, block.blocks);
    } else if(block._ === 'pageBlockCollage' || block._ === 'pageBlockSlideshow') {
      document = findRichFile(richMessage, block.items);
    } else if(block._ === 'pageBlockList' || block._ === 'pageBlockOrderedList') {
      document = findRichFile(richMessage, block.items.flatMap((item) => 'blocks' in item ? item.blocks : []));
    }

    if(document) return document;
  }
}

/**
 * The first file a rich message has among its blocks, for the Files tab: the pictures inside its text are in the same `documents`
 * and are no files. Songs and voice messages are left out, as the player cannot tell the tracks of one message apart
 */
export function getRichMessageFile(message: Message | undefined, inputFilter: MyInputMessagesFilter | undefined): MessageMedia.messageMediaDocument | undefined {
  const {rich_message: richMessage, media} = (message as Message.message) ?? {};
  if(inputFilter !== 'inputMessagesFilterDocument' || !richMessage || media) return;
  const document = findRichFile(richMessage, richMessage.blocks || []);
  return document && {_: 'messageMediaDocument', pFlags: {}, document};
}

export function getMessageMediaOrRich(message?: Message): MessageMedia | undefined {
  return (message as Message.message)?.media || getRichMessageMedia((message as Message.message)?.rich_message);
}

export function getMessageWithRichMedia<T extends Message>(message: T, media?: MessageMedia): T {
  const {rich_message: richMessage, media: ownMedia} = (message as Message.message) ?? {};
  if(!richMessage || ownMedia) {
    return message;
  }

  media ??= getRichMessageMedia(richMessage);
  return media ? {...message, media} : message;
}
