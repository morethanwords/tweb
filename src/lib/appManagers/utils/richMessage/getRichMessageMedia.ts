import type {MyDocument} from '@appManagers/appDocsManager';
import type {Message, MessageMedia, PageBlock, RichMessage} from '@layer';

export default function getRichMessageMedia(richMessage: RichMessage): MessageMedia.messageMediaPhoto | MessageMedia.messageMediaDocument {
  const video = findRichMedia(richMessage?.blocks, 'pageBlockVideo');
  if(video) {
    const document = findRichMessageDocument(richMessage, video.video_id);
    return document && {_: 'messageMediaDocument', pFlags: {spoiler: video.pFlags.spoiler}, document};
  }

  const photo = findRichMedia(richMessage?.blocks, 'pageBlockPhoto');
  const found = photo && richMessage.photos?.find((item) => item.id === photo.photo_id);
  return found && {_: 'messageMediaPhoto', pFlags: {spoiler: photo.pFlags.spoiler}, photo: found};
}

function findRichMedia<T extends 'pageBlockPhoto' | 'pageBlockVideo'>(blocks: PageBlock[], type: T): Extract<PageBlock, {_: T}> {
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

export function getMessageMediaOrRich(message: Message): MessageMedia {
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
