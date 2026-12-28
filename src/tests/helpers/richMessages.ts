import type {Message, PageBlock, PageCaption, RichMessage, RichText} from '@layer';

export const photo = {_: 'photo', id: 1, sizes: []} as any;
export const video = {_: 'document', id: 2, type: 'video', thumbs: []} as any;
export const song = {_: 'document', id: 3, type: 'audio'} as any;
export const imageFile = {_: 'document', id: 4, type: 'photo', mime_type: 'image/png', size: 1} as any;
const inlinePicture = {_: 'document', id: 5, type: 'photo'} as any;
const caption: PageCaption = {_: 'pageCaption', text: {_: 'textEmpty'}, credit: {_: 'textEmpty'}};

let nextId = 0;
function message(fields: Partial<Message.message>): Message.message {
  return {_: 'message', pFlags: {}, id: ++nextId, mid: nextId, date: 0, message: '', peer_id: {_: 'peerUser', user_id: 1}, ...fields} as Message.message;
}

function rich(blocks: PageBlock[]): Message.message {
  const richMessage: RichMessage = {_: 'richMessage', pFlags: {}, blocks, photos: [photo], documents: [video, inlinePicture, song, imageFile]};
  return message({rich_message: richMessage});
}

export const richParagraph = (text: RichText) => rich([{_: 'pageBlockParagraph', text}]);

export const richTextUrl = (text: string, url: string, webpage_id: string | number = 0) =>
  richParagraph({_: 'textUrl', text: {_: 'textPlain', text}, url, webpage_id});

export const richTextEmail = (text: string, email: string) =>
  richParagraph({_: 'textEmail', text: {_: 'textPlain', text}, email});

const songBlock: PageBlock = {_: 'pageBlockAudio', audio_id: 3, caption};
const fileBlock: PageBlock = {_: 'pageBlockDocument', document_id: 4, caption};

export const richPhotoAndFile = () => rich([{_: 'pageBlockPhoto', pFlags: {}, photo_id: 1, caption}, songBlock, fileBlock]);

export const richNestedFile = () => rich([{
  _: 'pageBlockDetails',
  pFlags: {},
  title: {_: 'textEmpty'},
  blocks: [{_: 'pageBlockList', items: [{_: 'pageListItemBlocks', pFlags: {}, blocks: [fileBlock]}]}]
}]);

export const richInlinePicture = () => richParagraph({_: 'textImage', document_id: 5, w: 1, h: 1});

export function makeSharedMediaMessages() {
  return {
    richPhoto: rich([{_: 'pageBlockPhoto', pFlags: {}, photo_id: 1, caption}]),
    richVideoAfterPhoto: rich([
      {_: 'pageBlockPhoto', pFlags: {}, photo_id: 1, caption},
      {_: 'pageBlockVideo', pFlags: {}, video_id: 2, caption}
    ]),
    richText: rich([{_: 'pageBlockParagraph', text: {_: 'textPlain', text: 'a'}}]),
    plainPhoto: message({media: {_: 'messageMediaPhoto', pFlags: {}, photo}})
  };
}
