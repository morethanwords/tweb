import '@helpers/peerIdPolyfill';
import {AppDocsManager} from '@appManagers/appDocsManager';
import {ReferencesStorage} from '@lib/storages/references';
import getDocumentDownloadOptions from '@appManagers/utils/docs/getDocumentDownloadOptions';
import getDocumentNameToCopy from '@appManagers/utils/docs/getDocumentNameToCopy';
import {setEnvironment} from '@environment/utils';
import type {Document, DocumentAttribute} from '@layer';

// A document shown as what it is - a video, a GIF, a round or voice message, a track, a sticker - prints no name of
// its own, and its sender sets that name apart from what makes it one. So it is saved under a name of its kind: one
// of another kind gets the extension of its MIME type when that is of its kind, and its kind's own otherwise; it is
// still shown as what it is. A document shown as a file is saved under its own name.

function save(mime_type: string, file_name: string, ...attributes: DocumentAttribute[]) {
  const references = new ReferencesStorage();
  const docs = new AppDocsManager();
  const thumbsStorage = {getCacheContext: () => ({}), setCacheContextURL: () => {}};
  docs.setManagersAndAccountNumber({referencesStorage: references, thumbsStorage} as any, 1);
  Object.assign(docs, {docs: {}, altDocsByMainMediaDocument: {}});

  const doc = docs.saveDoc({
    _: 'document',
    id: '1',
    access_hash: '2',
    file_reference: [1],
    date: 1758463717,
    dc_id: 2,
    size: 100,
    mime_type: mime_type as MTMimeType,
    thumbs: [{_: 'photoSize', type: 's', w: 90, h: 90, size: 10}],
    attributes: [...attributes, {_: 'documentAttributeFilename', file_name}],
    pFlags: {}
  } as Document.document);

  return {type: doc.type, savedAs: getDocumentDownloadOptions(doc).fileName, copied: getDocumentNameToCopy(doc)};
}

const video: DocumentAttribute = {_: 'documentAttributeVideo', pFlags: {supports_streaming: true}, duration: 1, w: 320, h: 180};
const round: DocumentAttribute = {_: 'documentAttributeVideo', pFlags: {round_message: true}, duration: 1, w: 240, h: 240};
const voice: DocumentAttribute = {_: 'documentAttributeAudio', pFlags: {voice: true}, duration: 1};
const track: DocumentAttribute = {_: 'documentAttributeAudio', pFlags: {}, duration: 1, title: 'Song', performer: 'Band'};
const animated: DocumentAttribute = {_: 'documentAttributeAnimated'};
const sticker: DocumentAttribute = {_: 'documentAttributeSticker', pFlags: {}, alt: '😀', stickerset: {_: 'inputStickerSetEmpty'}};

describe('the name a document is saved under', () => {
  beforeEach(() => {
    setEnvironment({IMAGE_MIME_TYPES_SUPPORTED: new Set(['image/webp'])} as any);
  });

  afterEach(() => {
    setEnvironment(undefined);
  });

  it.each([
    ['a video', 'video/mp4', 'VID_1.html', [video], 'video', /^VID_1\.html\.mp4$/],
    ['a GIF', 'video/mp4', 'a.hta', [video, animated], 'gif', /^a\.hta\.mp4$/],
    ['a track', 'audio/mpeg', 'a.exe', [track], 'audio', /^a\.exe\.mp3$/],
    ['a voice message', 'audio/ogg', 'audio.hta', [voice], 'voice', /^voice_[^.]*\.ogg$/],
    ['a round message', 'video/mp4', 'round.bat', [round], 'round', /^round_[^.]*\.mp4$/],
    ['a sticker', 'image/webp', 'a.hta', [sticker], 'sticker', /^a\.hta\.webp$/]
  ] as const)('is one of its kind for %s named otherwise', (_, mimeType, fileName, attributes, type, savedAs) => {
    const saved = save(mimeType, fileName, ...attributes);
    expect(saved.type).toBe(type);
    expect(saved.savedAs).toMatch(savedAs);
  });

  it.each([
    ['a video', 'video/quicktime', 'IMG_0001.MOV', [video]],
    ['a GIF', 'video/mp4', 'giphy.mp4', [video, animated]],
    ['a track', 'audio/flac', 'Song.flac', [track]]
  ] as const)('is its own for %s named as one', (_, mimeType, fileName, attributes) => {
    expect(save(mimeType, fileName, ...attributes).savedAs).toBe(fileName);
  });

  it('is its own for what is shown as a file, which prints it', () => {
    expect(save('application/octet-stream', 'setup.exe')).toMatchObject({type: undefined, savedAs: 'setup.exe'});
  });

  it.each([
    ['a track of a type spelled otherwise', 'audio/x-wav', 'song', [track], 'song.wav'],
    ['a video of a type spelled otherwise', 'video/x-quicktime', 'clip', [video], 'clip.mov']
  ] as const)('takes the extension of %s', (_, mimeType, fileName, attributes, savedAs) => {
    expect(save(mimeType, fileName, ...attributes).savedAs).toBe(savedAs);
  });

  it('gives a video of no video type its kind\'s own extension, and shows it as a video still', () => {
    expect(save('application/hta', 'clip.hta', video)).toMatchObject({type: 'video', savedAs: 'clip.hta.mp4'});
  });

  it('is the one Copy Filename copies of a track with no title', () => {
    const untitled: DocumentAttribute = {_: 'documentAttributeAudio', pFlags: {}, duration: 1};
    expect(save('audio/mpeg', 'song.exe', untitled)).toMatchObject({savedAs: 'song.exe.mp3', copied: 'song.exe.mp3'});
  });
});
