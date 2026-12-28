import type {Document, Message, MessageMedia, Photo, WebPage} from '@layer';
import toArray from '@helpers/array/toArray';

/** The picture a message shows for its video `docId` in place of the video's own thumbnail. */
export default function getVideoCover(message: Message | undefined, docId: Document.document['id'] | undefined): Photo.photo | undefined {
  const messageMedia = (message as Message.message)?.media;
  if(!messageMedia || docId === undefined) return;

  const medias = messageMedia._ === 'messageMediaPaidMedia' ?
    toArray(messageMedia.extended_media).flatMap((item) => item._ === 'messageExtendedMedia' ? item.media : []) :
    [messageMedia];
  for(const media of medias) {
    const [document, cover] = getMediaAndCover(media);
    if(document?._ === 'document' && document.id === docId) {
      return document.type === 'video' && cover?._ === 'photo' ? cover : undefined;
    }
  }
}

function getMediaAndCover(media: MessageMedia): [Document?, Photo?] {
  if(media._ === 'messageMediaDocument') return [media.document, media.video_cover];
  if(media._ !== 'messageMediaWebPage') return [];
  const webPage = media.webpage as WebPage.webPage;
  return [webPage.document, webPage.pFlags?.video_cover_photo ? webPage.photo : undefined];
}
