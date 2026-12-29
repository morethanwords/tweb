import toArray from '@helpers/array/toArray';
import {Document, Game, Message, MessageAction, MessageExtendedMedia, MessageMedia, Photo, StoryItem, WebPage} from '@layer';
import generatePhotoForExtendedMediaPreview from '@appManagers/utils/photos/generatePhotoForExtendedMediaPreview';
import getRichMessageMedia from '@appManagers/utils/richMessage/getRichMessageMedia';

export default function getMediaFromMessage(message: Message | StoryItem.storyItem | undefined, onlyInner: true, index?: number): Photo.photo | Document.document | undefined;
export default function getMediaFromMessage(message: Message | StoryItem.storyItem | undefined, onlyInner?: false, index?: number): Photo.photo | Document.document | Game.game | WebPage.webPage | undefined;
export default function getMediaFromMessage(message: Message | StoryItem.storyItem | undefined, onlyInner = false, index?: number): Photo.photo | Document.document | Game.game | WebPage.webPage | undefined {
  if(!message) return;

  let media: any;
  if((message as Message.messageService).action) {
    media = ((message as Message.messageService).action as MessageAction.messageActionChannelEditPhoto).photo;
  } else if('media' in message && message.media) {
    let messageMedia: MessageMedia = message.media;
    const extendedMedia = (messageMedia as MessageMedia.messageMediaInvoice | MessageMedia.messageMediaPaidMedia).extended_media;
    if((messageMedia as MessageMedia.messageMediaWebPage).webpage) {
      messageMedia = (messageMedia as MessageMedia.messageMediaWebPage).webpage as any as MessageMedia;
    } else if(extendedMedia) {
      const media = toArray(extendedMedia)[index ?? 0];
      messageMedia = (media as MessageExtendedMedia.messageExtendedMedia).media;
      if(!messageMedia) {
        return generatePhotoForExtendedMediaPreview(media as MessageExtendedMedia.messageExtendedMediaPreview);
      }
    }

    media =
      getPhotoOrDocument(messageMedia) ||
      (onlyInner ? undefined : (messageMedia as MessageMedia.messageMediaGame).game || messageMedia);
  }

  return media as any;
}

/** The message's own document or its link preview's */
export function getDocumentFromMessage(message: Message | undefined) {
  const media = getMediaFromMessage(message, true);
  return media?._ === 'document' ? media : undefined;
}

export function getMediaFromMessageOrRich(message: Message | StoryItem.storyItem | undefined, index?: number): Photo.photo | Document.document | undefined {
  const media = getMediaFromMessage(message, true, index);
  const richMessage = !media && (message as Message.message)?.rich_message;
  if(!richMessage) {
    return media;
  }

  const richMedia = getRichMessageMedia(richMessage);
  return richMedia && getPhotoOrDocument(richMedia);
}

function getPhotoOrDocument(messageMedia: MessageMedia) {
  return (messageMedia as MessageMedia.messageMediaDocument).document as Document.document ||
    (messageMedia as MessageMedia.messageMediaPhoto).photo as Photo.photo;
}
