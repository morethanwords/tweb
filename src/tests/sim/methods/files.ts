import type {InputMedia, InputSingleMedia, MessageMedia} from '@layer';
import {SimError, raise} from '../world.ts';
import {defineMethods, type MethodContext} from '../server.ts';
import {findFile, readImage, savePart, toMessageMedia} from '../media.ts';
import {limitOf} from './boot.ts';
import {MAX_TEXT_LENGTH, readOptions, readReply, sendAll} from './messages.ts';

const KB = 1024;
const MB = KB * KB;
const MAX_ALBUM_LENGTH = 10;

const FILE_TYPES: {[mimeType: string]: string} = {
  'image/jpeg': 'storage.fileJpeg',
  'image/png': 'storage.filePng',
  'image/gif': 'storage.fileGif',
  'image/webp': 'storage.fileWebp',
  'application/pdf': 'storage.filePdf',
  'audio/mpeg': 'storage.fileMp3',
  'video/quicktime': 'storage.fileMov',
  'video/mp4': 'storage.fileMp4'
};

function assertCaption({world, userId}: MethodContext, text: string, media?: MessageMedia) {
  if(!media || media._ === 'messageMediaWebPage') {
    if(!text.trim() && !media) raise(400, 'MESSAGE_EMPTY');
    if(text.length > MAX_TEXT_LENGTH) raise(400, 'MESSAGE_TOO_LONG');
  } else if(text.length > limitOf(world.account(userId), 'caption_length_limit')) raise(400, 'MEDIA_CAPTION_TOO_LONG');
}

/** What an album may mix: photos with videos, and nothing else with anything */
function albumKind(media: MessageMedia | undefined) {
  if(media?._ === 'messageMediaPhoto') return 'visual';
  if(media?._ !== 'messageMediaDocument' || media.document?._ !== 'document') return raise(400, 'MEDIA_INVALID');
  const names = media.document.attributes.map(({_}) => _);
  return names.includes('documentAttributeVideo') ? 'visual' : names.includes('documentAttributeAudio') ? 'audio' : 'document';
}

function albumMedia(context: MethodContext, media: InputMedia, idx: number) {
  // an album takes only what messages.uploadMedia has made of the files
  if(media._ !== 'inputMediaPhoto' && media._ !== 'inputMediaDocument') return raise(400, 'MEDIA_INVALID');
  try {
    return toMessageMedia(context, media);
  } catch(err) {
    const match = err instanceof SimError && /^FILE_REFERENCE_(\w+)$/.exec(err.type);
    // which of the items it was is told in the error's name
    if(match) return raise(400, `FILE_REFERENCE_${idx}_${match[1]}`);
    throw err;
  }
}

defineMethods({
  'upload.saveFilePart': (context, params) => savePart(context, params as any, false),
  'upload.saveBigFilePart': (context, params) => savePart(context, params as any, true),

  'upload.getFile': ({server}, params) => {
    const {location} = params;
    const offset = +params.offset, limit = +params.limit;
    const step = params.precise ? KB : 4 * KB;
    if(!(offset >= 0) || offset % step) raise(400, 'OFFSET_INVALID');
    if(!(limit > 0 && limit <= MB) || limit % step || !params.precise && MB % limit) raise(400, 'LIMIT_INVALID');
    // one answer never spans two of the file's megabytes
    if(Math.floor(offset / MB) !== Math.floor((offset + limit - 1) / MB)) raise(400, 'LIMIT_INVALID');

    const kind = location?._ === 'inputPhotoFileLocation' ? 'photo' : location?._ === 'inputDocumentFileLocation' ? 'document' : raise(400, 'LOCATION_INVALID');
    const file = findFile(server, kind, location, 'LOCATION_INVALID');
    const isWhole = kind === 'document' && !location.thumb_size;
    const bytes = isWhole ? file.bytes : file.thumbs.get(location.thumb_size) ?? raise(400, 'LOCATION_INVALID');
    const mimeType = isWhole ? file.mimeType : readImage(bytes)?.mimeType ?? file.mimeType;
    return {_: 'upload.file', type: {_: FILE_TYPES[mimeType] ?? 'storage.fileUnknown'}, mtime: file.object.date, bytes: bytes.subarray(offset, offset + limit)};
  },

  'messages.uploadMedia': (context, params) => {
    const {world, userId} = context;
    world.assertMember(userId, world.resolve(userId, params.peer));
    return toMessageMedia(context, params.media) ?? raise(400, 'MEDIA_EMPTY');
  },

  'messages.sendMedia': (context, params) => {
    const peer = context.world.resolve(context.userId, params.peer);
    const media = toMessageMedia(context, params.media);
    if(!media && params.media._ === 'inputMediaEmpty') raise(400, 'MEDIA_EMPTY');
    const text = params.message ?? '';
    assertCaption(context, text, media);
    return sendAll(context, params, [{...readReply(context, peer, params), ...readOptions(params), randomId: params.random_id, text, media}]);
  },

  'messages.sendMultiMedia': (context, params) => {
    const peer = context.world.resolve(context.userId, params.peer);
    const items = params.multi_media as InputSingleMedia[];
    if(!items.length) raise(400, 'MEDIA_EMPTY');
    if(items.length > MAX_ALBUM_LENGTH) raise(400, 'MULTI_MEDIA_TOO_LONG');
    const medias = items.map(({media}, idx) => albumMedia(context, media, idx));
    if(new Set(medias.map(albumKind)).size > 1) raise(400, 'MEDIA_GROUPED_INVALID');
    items.forEach(({message}, idx) => assertCaption(context, message, medias[idx]));

    const groupedId = context.server.randomLong();
    const common = {...readReply(context, peer, params), ...readOptions(params), groupedId};
    return sendAll(context, params, items.map((item, idx) => ({
      ...common, randomId: item.random_id, text: item.message, entities: item.entities, media: medias[idx]
    })));
  }
});
