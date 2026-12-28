import type {
  Document, DocumentAttribute, GeoPoint, InputDocument, InputFile, InputGeoPoint, InputMedia, InputPhoto, MessageMedia, Photo, PhotoSize, Poll, WebPage
} from '@layer';
import type {MethodContext, SimServer} from './server.ts';
import bufferConcats from '../../helpers/bytes/bufferConcats.ts';
import {findByPhone, raise, type World} from './world.ts';
import {quizzesOf} from './methods/polls.ts';

type PhotoObject = Photo.photo;
type DocumentObject = Document.document;

export type StoredFile = {
  /** The very object the messages hold, so what is changed here (a new reference) is in every one of them */
  object: PhotoObject | DocumentObject,
  bytes: Uint8Array,
  mimeType: string,
  /** by the type of the size; a photo's sizes are all its own bytes */
  thumbs: Map<string, Uint8Array>,
  expiredReferences: Set<string>
};

type Upload = {isBig: boolean, total?: number, parts: Map<number, Uint8Array>};


const DC_ID = 2;
const PART_SIZE_STEP = 1024;
const MAX_PART_SIZE = 512 * 1024;
const MAX_PARTS = 4000;
const MAX_PARTS_PREMIUM = 8000;
const PHOTO_BOXES: [type: string, side: number][] = [['s', 100], ['m', 320], ['x', 800], ['y', 1280], ['w', 2560]];
const DICE_VALUES: {[emoticon: string]: number} = {'🎲': 6, '🎯': 6, '🎳': 6, '🏀': 5, '⚽': 5, '🎰': 64};

export const filesOf = (server: SimServer) => server.feature('files', () => new Map<string, StoredFile>());
const uploadsOf = (server: SimServer) => server.feature('uploads', () => new Map<string, Upload>());
const webPagesOf = (server: SimServer) => server.feature('webPages', () => new Map<string, WebPage.webPage>());

// * reading a picture's header

export type ImageInfo = {mimeType: string, width: number, height: number};

export function readImage(bytes: Uint8Array): ImageInfo | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const isText = (offset: number, text: string) => [...text].every((char, idx) => bytes[offset + idx] === char.charCodeAt(0));
  if(bytes.length >= 24 && bytes[0] === 0x89 && isText(1, 'PNG\r\n\x1a\n') && isText(12, 'IHDR')) {
    return {mimeType: 'image/png', width: view.getUint32(16), height: view.getUint32(20)};
  }

  if(bytes.length >= 30 && isText(0, 'RIFF') && isText(8, 'WEBP')) {
    const mimeType = 'image/webp';
    if(isText(12, 'VP8X')) {
      return {mimeType, width: 1 + (view.getUint32(24, true) & 0xffffff), height: 1 + (view.getUint32(26, true) >>> 8)};
    }
    if(isText(12, 'VP8L') && bytes[20] === 0x2f) {
      const bits = view.getUint32(21, true);
      return {mimeType, width: 1 + (bits & 0x3fff), height: 1 + (bits >>> 14 & 0x3fff)};
    }
    if(isText(12, 'VP8 ')) {
      return {mimeType, width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff};
    }
    return;
  }

  return bytes[0] === 0xff && bytes[1] === 0xd8 ? readJpeg(bytes, view) : undefined;
}

function readJpeg(bytes: Uint8Array, view: DataView): ImageInfo | undefined {
  let offset = 2;
  while(offset + 9 <= bytes.length && bytes[offset] === 0xff) {
    const marker = bytes[offset + 1];
    if(marker === 0xff) { // padding before a marker
      ++offset;
      continue;
    }

    // C4, C8 and CC lie among the frame headers and are not ones
    if(marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return {mimeType: 'image/jpeg', width: view.getUint16(offset + 7), height: view.getUint16(offset + 5)};
    }
    offset += 2 + view.getUint16(offset + 2);
  }
}

// * uploading

const uploadKey = (userId: number, fileId: string | number) => `${userId}/${fileId}`;
const isPartSize = (size: number) => size > 0 && size % PART_SIZE_STEP === 0 && MAX_PART_SIZE % size === 0;

export function savePart({server, world, userId}: MethodContext, params: {
  file_id: string | number, file_part: number, file_total_parts?: number, bytes: Uint8Array | ArrayBuffer
}, isBig: boolean) {
  const {file_part: part} = params;
  // the client hands over an ArrayBuffer when no TL is between it and the model
  const bytes = new Uint8Array(params.bytes as Uint8Array).slice();
  const total = isBig ? params.file_total_parts! : undefined;
  const maxParts = world.account(userId).premium ? MAX_PARTS_PREMIUM : MAX_PARTS;
  if(!bytes.length) raise(400, 'FILE_PART_EMPTY');
  if(bytes.length > MAX_PART_SIZE) raise(400, 'FILE_PART_TOO_BIG');
  // -1 is a file whose length is not known yet
  if(total !== undefined && total !== -1 && !(total > 0 && total <= maxParts)) raise(400, 'FILE_PARTS_INVALID');
  if(!(part >= 0 && part < (total !== undefined && total !== -1 ? total : maxParts))) raise(400, 'FILE_PART_INVALID');
  if(total !== undefined && total !== -1 && part < total - 1 && !isPartSize(bytes.length)) raise(400, 'FILE_PART_SIZE_INVALID');

  const uploads = uploadsOf(server), key = uploadKey(userId, params.file_id);
  let upload = uploads.get(key);
  if(!upload || upload.isBig !== isBig) uploads.set(key, upload = {isBig, parts: new Map()});
  if(total !== undefined && total !== -1) upload.total = total;
  upload.parts.set(part, bytes);
  return true;
}

function assemble({server, world, userId}: MethodContext, file: InputFile): Uint8Array {
  if(file._ !== 'inputFile' && file._ !== 'inputFileBig') return raise(400, 'MEDIA_INVALID');
  const upload = uploadsOf(server).get(uploadKey(userId, file.id));
  if(!(file.parts > 0 && file.parts <= (world.account(userId).premium ? MAX_PARTS_PREMIUM : MAX_PARTS))) raise(400, 'FILE_PARTS_INVALID');
  if(!upload || upload.isBig !== (file._ === 'inputFileBig')) return raise(400, 'FILE_PART_0_MISSING');
  if(upload.total !== undefined && upload.total !== file.parts) raise(400, 'FILE_PARTS_INVALID');

  // the parts stay: a request sent again after a lost answer names the same file
  const parts = Array.from({length: file.parts}, (_, idx) => upload.parts.get(idx) ?? raise(400, `FILE_PART_${idx}_MISSING`));
  if(parts.length > 1) {
    const whole = parts.slice(0, -1), [{length: size}] = parts;
    if(!isPartSize(size)) raise(400, 'FILE_PART_SIZE_INVALID');
    if(whole.some(({length}) => length !== size) || parts[parts.length - 1].length > size) raise(400, 'FILE_PART_SIZE_CHANGED');
  }

  return bufferConcats(...parts);
}

// * the stored files

export const toHex = (bytes: Uint8Array) => [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');

function store(server: SimServer, file: Omit<StoredFile, 'expiredReferences'>) {
  filesOf(server).set(String(file.object.id), {...file, expiredReferences: new Set()});
}

const makeIds = (server: SimServer) => ({
  id: server.randomLong(), access_hash: server.randomLong(), file_reference: server.randomBytes(25), date: server.world.date, dc_id: DC_ID
});

/** The boxes up to the first one the picture fits whole; `size` is what a download of it gives, that is all the bytes */
function makeSizes({width, height}: {width: number, height: number}, size: number, boxes = PHOTO_BOXES): PhotoSize.photoSize[] {
  const longest = Math.max(width, height);
  const fitting = boxes.findIndex(([, side]) => side >= longest);
  return boxes.slice(0, fitting === -1 ? boxes.length : fitting + 1)
  .filter(([type], _, {length}) => type !== 's' || length === 1)
  .map(([type, side]) => {
    const scale = Math.min(1, side / longest);
    return {_: 'photoSize', type, w: Math.max(1, Math.round(width * scale)), h: Math.max(1, Math.round(height * scale)), size};
  });
}

function storePhoto(server: SimServer, bytes: Uint8Array, {width, height}: {width: number, height: number}): PhotoObject {
  if(!(width > 0 && height > 0) || width + height > 10000 || Math.max(width, height) > 20 * Math.min(width, height)) {
    raise(400, 'PHOTO_INVALID_DIMENSIONS');
  }

  const photo: PhotoObject = {_: 'photo', pFlags: {}, ...makeIds(server), sizes: makeSizes({width, height}, bytes.length)};
  store(server, {
    object: photo, bytes, mimeType: readImage(bytes)?.mimeType ?? 'image/jpeg', thumbs: new Map(photo.sizes.map((size) => [(size as PhotoSize.photoSize).type, bytes]))
  });
  return photo;
}

function storeDocument(server: SimServer, options: {bytes: Uint8Array, mimeType: string, attributes: DocumentAttribute[], thumb?: Uint8Array}): DocumentObject {
  const {bytes, mimeType} = options;
  const attributes = structuredClone(options.attributes);
  const image = mimeType.startsWith('image/') ? readImage(bytes) : undefined;
  if(image && !attributes.some(({_}) => _ === 'documentAttributeImageSize')) {
    attributes.unshift({_: 'documentAttributeImageSize', w: image.width, h: image.height});
  }

  // a preview that is not a picture is dropped, and a picture sent as a file gets one from itself
  const thumb = options.thumb ?? (image && bytes);
  const thumbImage = thumb && readImage(thumb);
  const thumbs = thumb && thumbImage ? makeSizes(thumbImage, thumb.length, [['m', 320]]) : undefined;
  const document = {
    _: 'document', pFlags: {}, ...makeIds(server), mime_type: mimeType, size: bytes.length, thumbs, attributes
  } as DocumentObject;
  store(server, {object: document, bytes, mimeType, thumbs: new Map<string, Uint8Array>(thumbs ? [['m', thumb!]] : [])});
  return document;
}

/** A file named by its id, hash and reference. A wrong name of it is `error`, a wrong reference has errors of its own */
export function findFile(server: SimServer, kind: 'photo' | 'document', input: {
  id?: string | number, access_hash?: string | number, file_reference?: Uint8Array | number[]
}, error: string): StoredFile {
  const file = filesOf(server).get(String(input.id));
  if(!file || file.object._ !== kind || String(file.object.access_hash) !== String(input.access_hash)) return raise(400, error);
  const reference = toHex(new Uint8Array(input.file_reference ?? []));
  if(!reference) raise(400, 'FILE_REFERENCE_EMPTY');
  if(file.expiredReferences.has(reference)) raise(400, 'FILE_REFERENCE_EXPIRED');
  if(reference !== toHex(file.object.file_reference as Uint8Array)) raise(400, 'FILE_REFERENCE_INVALID');
  return file;
}

const findPhoto = (server: SimServer, input: InputPhoto) => findFile(server, 'photo', input as InputPhoto.inputPhoto, 'PHOTO_INVALID').object as PhotoObject;
const findDocument = (server: SimServer, input: InputDocument) =>
  findFile(server, 'document', input as InputDocument.inputDocument, 'DOCUMENT_INVALID').object as DocumentObject;

/** For a scenario or a test: the references given out so far stop working, and the messages asked for again carry new ones */
export function expireFileReferences(server: SimServer) {
  for(const file of filesOf(server).values()) {
    file.expiredReferences.add(toHex(file.object.file_reference as Uint8Array));
    file.object.file_reference = server.randomBytes(25);
  }
}

export function addPhoto(server: SimServer, options: {bytes: Uint8Array, width: number, height: number}): MessageMedia.messageMediaPhoto {
  return {_: 'messageMediaPhoto', pFlags: {}, photo: storePhoto(server, options.bytes.slice(), options)};
}

export function addDocument(server: SimServer, options: {
  bytes: Uint8Array, mimeType: string, attributes?: DocumentAttribute[], name?: string, thumb?: Uint8Array
}): MessageMedia.messageMediaDocument {
  const {bytes, mimeType, attributes = [], name, thumb} = options;
  return documentMedia(storeDocument(server, {
    bytes: bytes.slice(), mimeType, thumb: thumb?.slice(),
    attributes: name === undefined ? attributes : [...attributes, {_: 'documentAttributeFilename', file_name: name}]
  }));
}

function documentMedia(document: DocumentObject, input?: InputMedia.inputMediaUploadedDocument | InputMedia.inputMediaDocument, videoCover?: PhotoObject): MessageMedia.messageMediaDocument {
  const pFlags: MessageMedia.messageMediaDocument['pFlags'] = {};
  if(input?.pFlags?.spoiler) pFlags.spoiler = true;
  for(const attribute of document.attributes) {
    if(attribute._ === 'documentAttributeVideo') {
      pFlags.video = true;
      if(attribute.pFlags?.round_message) pFlags.round = true;
    } else if(attribute._ === 'documentAttributeAudio' && attribute.pFlags?.voice) pFlags.voice = true;
  }
  return {
    _: 'messageMediaDocument', pFlags, document, video_cover: videoCover, video_timestamp: input?.video_timestamp, ttl_seconds: input?.ttl_seconds
  };
}

// * what a request asks to send

function makeGeo(server: SimServer, point: InputGeoPoint): GeoPoint {
  if(point?._ !== 'inputGeoPoint' || !(Math.abs(point.lat) <= 90 && Math.abs(point.long) <= 180)) return raise(400, 'GEO_POINT_INVALID');
  return {_: 'geoPoint', long: point.long, lat: point.lat, access_hash: server.randomLong(), accuracy_radius: point.accuracy_radius};
}

function makePoll(context: MethodContext, input: InputMedia.inputMediaPoll): MessageMedia.messageMediaPoll {
  const {server, world} = context;
  const {poll} = input;
  const isQuiz = !!poll.pFlags?.quiz;
  if(!poll.question.text.trim()) raise(400, 'POLL_QUESTION_INVALID');
  if(!poll.answers.length) raise(400, 'POLL_ANSWERS_INVALID');
  const answers = poll.answers.map((answer, idx): Poll['answers'][number] => {
    if(!answer.text.text.trim()) raise(400, 'POLL_ANSWER_INVALID');
    // an inputPollAnswer brings no option: it is the server that gives one
    const option = answer._ === 'pollAnswer' ? new Uint8Array(answer.option).slice() : Uint8Array.from(String(idx), (char) => char.charCodeAt(0));
    const media = answer._ === 'inputPollAnswer' && answer.media ? toMessageMedia(context, answer.media) : undefined;
    return {_: 'pollAnswer', text: structuredClone(answer.text), option, media};
  });
  if(new Set(answers.map((answer) => toHex((answer as any).option))).size !== answers.length) raise(400, 'POLL_OPTION_DUPLICATE');

  const correctAnswers = input.correct_answers?.map(Number);
  if(isQuiz && !correctAnswers?.length) raise(400, 'QUIZ_CORRECT_ANSWERS_EMPTY');
  if(correctAnswers?.some((idx) => !answers[idx])) raise(400, 'QUIZ_CORRECT_ANSWER_INVALID');

  const id = server.randomLong();
  if(isQuiz) {
    quizzesOf(server).set(id, {
      correct: correctAnswers!, solution: input.solution, solutionEntities: input.solution_entities,
      solutionMedia: input.solution_media && toMessageMedia(context, input.solution_media)
    });
  }

  return {
    _: 'messageMediaPoll',
    poll: {
      _: 'poll', id, pFlags: {...poll.pFlags}, question: structuredClone(poll.question), answers, close_period: poll.close_period,
      close_date: poll.close_period ? world.date + poll.close_period : poll.close_date,
      countries_iso2: poll.countries_iso2 && [...poll.countries_iso2], hash: server.randomLong()
    },
    results: {_: 'pollResults', pFlags: {}, total_voters: 0},
    attached_media: input.attached_media && toMessageMedia(context, input.attached_media)
  };
}

/** A poll sent on without its author's name is a new one, with votes and an author of its own */
export function copyPoll({server, world}: MethodContext, media: MessageMedia | undefined): MessageMedia | undefined {
  if(media?._ !== 'messageMediaPoll') return media;
  const id = server.randomLong(), quizzes = quizzesOf(server), quiz = quizzes.get(String(media.poll.id));
  if(quiz) quizzes.set(id, quiz);
  const {closed, ...pFlags} = media.poll.pFlags;
  return startPoll(world, {...media, poll: {...media.poll, id, pFlags, hash: server.randomLong(), close_date: undefined}});
}

/** The time a poll is open for runs from when it is sent, not from when it was scheduled or first made */
export function startPoll<T extends MessageMedia | undefined>(world: World, media: T): T {
  if(media?._ !== 'messageMediaPoll' || !media.poll.close_period) return media;
  return {...media, poll: {...media.poll, close_date: world.date + media.poll.close_period}};
}

function makeWebPage(server: SimServer, input: InputMedia.inputMediaWebPage): MessageMedia.messageMediaWebPage | undefined {
  const match = /^https?:\/\/([^\s/?#]+\.[^\s/?#]+)\S*$/i.exec(input.url);
  if(!match) return input.pFlags?.optional ? undefined : raise(400, 'WEBPAGE_URL_INVALID');
  const pages = webPagesOf(server);
  if(!pages.has(input.url)) addWebPage(server, {url: input.url, title: match[1], site_name: match[1]});
  const pFlags: MessageMedia.messageMediaWebPage['pFlags'] = {manual: true};
  if(input.pFlags?.force_large_media) pFlags.force_large_media = true;
  if(input.pFlags?.force_small_media) pFlags.force_small_media = true;
  return {_: 'messageMediaWebPage', pFlags, webpage: pages.get(input.url)!};
}

/** What the server knows of a link. One it was not told about gets a page named after its host */
export function addWebPage(server: SimServer, page: Partial<WebPage.webPage> & {url: string}): WebPage.webPage {
  const webPage: WebPage.webPage = {
    _: 'webPage', pFlags: {}, id: server.randomLong(), display_url: page.url.replace(/^https?:\/\//i, ''), hash: 0, type: 'article' as WebPage.webPage['type'], ...page
  };
  webPagesOf(server).set(page.url, webPage);
  return webPage;
}

/**
 * The media of a message from the one of a request. Nothing for `inputMediaEmpty` and for an optional link with no page.
 * `edited` is what the message has now: a poll sent again under its own id is that poll closed.
 */
export function toMessageMedia(context: MethodContext, input: InputMedia, edited?: MessageMedia): MessageMedia | undefined {
  const {server, world} = context;
  switch(input?._) {
    case 'inputMediaEmpty': return;

    case 'inputMediaUploadedPhoto':
    case 'inputMediaPhoto': {
      let photo: PhotoObject;
      if(input._ === 'inputMediaPhoto') photo = findPhoto(server, input.id);
      else {
        const bytes = assemble(context, input.file);
        photo = storePhoto(server, bytes, readImage(bytes) ?? raise(400, 'IMAGE_PROCESS_FAILED'));
        if(input.stickers?.length) photo.pFlags.has_stickers = true;
      }

      const pFlags: MessageMedia.messageMediaPhoto['pFlags'] = {};
      if(input.pFlags?.spoiler) pFlags.spoiler = true;
      if(input.pFlags?.live_photo) pFlags.live_photo = true;
      return {_: 'messageMediaPhoto', pFlags, photo, ttl_seconds: input.ttl_seconds, video: input.video && findDocument(server, input.video)};
    }

    case 'inputMediaUploadedDocument':
    case 'inputMediaDocument': {
      const cover = input.video_cover && findPhoto(server, input.video_cover);
      const document = input._ === 'inputMediaDocument' ? findDocument(server, input.id) : storeDocument(server, {
        bytes: assemble(context, input.file), mimeType: input.mime_type || 'application/octet-stream', attributes: input.attributes,
        thumb: input.thumb && assemble(context, input.thumb)
      });
      return documentMedia(document, input, cover);
    }

    case 'inputMediaContact': {
      const account = findByPhone(world, input.phone_number);
      return {
        _: 'messageMediaContact', phone_number: input.phone_number, first_name: input.first_name, last_name: input.last_name, vcard: input.vcard,
        user_id: account ? account.id : 0
      };
    }

    case 'inputMediaGeoPoint': return {_: 'messageMediaGeo', geo: makeGeo(server, input.geo_point)};
    case 'inputMediaVenue': return {
      _: 'messageMediaVenue', geo: makeGeo(server, input.geo_point), title: input.title, address: input.address, provider: input.provider,
      venue_id: input.venue_id, venue_type: input.venue_type
    };

    case 'inputMediaPoll': {
      if(edited?._ !== 'messageMediaPoll') return makePoll(context, input);
      if(String(edited.poll.id) !== String(input.poll.id) || !input.poll.pFlags?.closed) return raise(400, 'MEDIA_INVALID');
      return {...edited, poll: {...edited.poll, pFlags: {...edited.poll.pFlags, closed: true}}};
    }

    case 'inputMediaDice': {
      const values = DICE_VALUES[input.emoticon.replace(/\ufe0f/g, '')] ?? raise(400, 'EMOTICON_INVALID');
      return {_: 'messageMediaDice', value: 1 + Math.floor(server.random() * values), emoticon: input.emoticon};
    }

    case 'inputMediaWebPage': return makeWebPage(server, input);
    default: return raise(400, 'MEDIA_INVALID');
  }
}
