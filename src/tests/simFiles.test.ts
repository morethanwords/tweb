import {describe, expect, test} from 'vitest';
import type {InputMedia, Message, MessageMedia} from '@layer';
import {pngBytes} from '@/tests/fixtures/png';
import {SimServer} from './sim/index.ts';
import {fillWorld} from './sim/scenario.ts';
import {addDocument, addPhoto, addWebPage, expireFileReferences, readImage, toMessageMedia} from './sim/media.ts';
import {call, inputPeerOf} from './sim/testing.ts';

const KB = 1024;
const ALICE = 1001, BOB = 1002;

function setup() {
  let randomId = 0;
  const server = new SimServer({
    now: () => 1_700_000_000_000,
    scenario: {users: {alice: {contacts: ['bob']}, bob: {contacts: ['alice'], phone: '+1 555 000'}}}
  });
  const alice = server.connect(ALICE), bob = server.connect(BOB);
  const peerOf = (me: number, id: number) => inputPeerOf(server, me, `u${id}`);
  const toBob = peerOf(ALICE, BOB);
  return {
    server, alice, bob, toBob,
    send: (media: any, message = '') => call(alice, 'messages.sendMedia', {peer: toBob, media, message, random_id: ++randomId}),
    sendAlbum: (items: {media: any, message?: string}[]) => call(alice, 'messages.sendMultiMedia', {
      peer: toBob, multi_media: items.map(({media, message = ''}) => ({_: 'inputSingleMedia', media, message, random_id: ++randomId}))
    }),
    /** newest first */
    received: (): Message.message[] => call(bob, 'messages.getHistory', {peer: peerOf(BOB, ALICE), limit: 100}).messages,
    upload: (bytes: Uint8Array, partSize: number, options: {id?: number, skip?: number, big?: boolean} = {}) => {
      const {id = 77, skip, big} = options;
      const parts = Math.ceil(bytes.length / partSize);
      for(let part = parts - 1; part >= 0; --part) { // the order they come in means nothing
        if(part === skip) continue;
        expect(call(alice, big ? 'upload.saveBigFilePart' : 'upload.saveFilePart', {
          file_id: id, file_part: part, file_total_parts: parts, bytes: bytes.slice(part * partSize, (part + 1) * partSize)
        })).toBe(true);
      }
      return {_: big ? 'inputFileBig' : 'inputFile', id, parts, name: 'file', md5_checksum: ''};
    },
    download: (location: any, limit: number) => {
      const chunks: Uint8Array[] = [];
      for(let offset = 0;; offset += limit) {
        const {bytes} = call(bob, 'upload.getFile', {location, offset, limit});
        chunks.push(bytes);
        if(bytes.length < limit) return Uint8Array.from(chunks.flatMap((chunk) => [...chunk]));
      }
    }
  };
}

const pattern = (length: number) => Uint8Array.from({length}, (_, idx) => (idx * 31 + (idx >> 8)) & 0xff);
const png = (width: number, height: number) => Uint8Array.from(pngBytes(width, height));
const ascii = (text: string) => [...text].map((char) => char.charCodeAt(0));
const photoOf = (media?: MessageMedia) => (media as any).photo;
const documentOf = (media?: MessageMedia) => (media as any).document;
const nameFile = (type: 'Photo' | 'Document', {id, access_hash, file_reference}: any) => ({_: `input${type}`, id, access_hash, file_reference});
const locate = (type: 'Photo' | 'Document', file: any, thumbSize = '') => ({...nameFile(type, file), _: `input${type}FileLocation`, thumb_size: thumbSize});
const uploadedDocument = (file: any, extra = {}) => ({
  _: 'inputMediaUploadedDocument', pFlags: {}, file, mime_type: 'application/pdf',
  attributes: [{_: 'documentAttributeFilename', file_name: 'a.pdf'}], ...extra
});

describe('files of the simulated server', () => {
  test('a document uploaded in parts reaches the other one byte for byte', () => {
    const {upload, send, received, download} = setup();
    const bytes = pattern(3 * 32 * KB + 123);
    const updates = send(uploadedDocument(upload(bytes, 32 * KB)), 'read it');
    expect(updates.updates.map(({_}: any) => _)).toEqual(['updateMessageID', 'updateNewMessage']);

    const [message] = received();
    expect(message.message).toBe('read it');
    expect(message.media).toMatchObject({
      _: 'messageMediaDocument',
      document: {mime_type: 'application/pdf', size: bytes.length, dc_id: 2, attributes: [{_: 'documentAttributeFilename', file_name: 'a.pdf'}]}
    });
    expect(download(locate('Document', documentOf(message.media)), 4 * KB)).toEqual(bytes);
    expect(download(locate('Document', documentOf(message.media)), 1024 * KB)).toEqual(bytes);
  });

  test('a big upload', () => {
    const {upload, send, received, download} = setup();
    const bytes = pattern(512 * KB + 1);
    send(uploadedDocument(upload(bytes, 512 * KB, {big: true})));
    expect(download(locate('Document', documentOf(received()[0].media)), 256 * KB)).toEqual(bytes);
  });

  test('a photo has the sizes its header calls for, and each of them downloads', () => {
    const {upload, send, received, download} = setup();
    const bytes = png(1000, 500);
    send({_: 'inputMediaUploadedPhoto', pFlags: {spoiler: true}, file: upload(bytes, KB)});
    const {media} = received()[0];
    expect((media as any).pFlags).toEqual({spoiler: true});
    expect(photoOf(media).sizes.map(({type, w, h, size}: any) => [type, w, h, size])).toEqual([
      ['m', 320, 160, bytes.length], ['x', 800, 400, bytes.length], ['y', 1000, 500, bytes.length]
    ]);
    for(const type of ['m', 'x', 'y']) expect(download(locate('Photo', photoOf(media), type), 4 * KB)).toEqual(bytes);
    expect(() => download(locate('Photo', photoOf(media), 'w'), 4 * KB)).toThrow('LOCATION_INVALID');
  });

  test('a missing part is named, and once it has come the same file goes', () => {
    const {upload, send, received} = setup();
    const bytes = pattern(5 * KB);
    const file = upload(bytes, KB, {skip: 3});
    expect(() => send(uploadedDocument(file))).toThrow('FILE_PART_3_MISSING');
    expect(received()).toHaveLength(0);
    upload(bytes, KB);
    send(uploadedDocument(file));
    expect(received()).toHaveLength(1);
    expect(() => send(uploadedDocument({...file, id: 78}))).toThrow('FILE_PART_0_MISSING');
  });

  test('parts the server does not take', () => {
    const {alice} = setup();
    const save = (part: number, length: number) => () => alice.invoke('upload.saveFilePart', {file_id: 5, file_part: part, bytes: new Uint8Array(length)});
    expect(save(0, 0)).toThrow('FILE_PART_EMPTY');
    expect(save(0, 512 * KB + 1)).toThrow('FILE_PART_TOO_BIG');
    expect(save(4000, KB)).toThrow('FILE_PART_INVALID');
    const big = {file_id: 6, file_part: 0, file_total_parts: 2, bytes: new Uint8Array(3 * KB)};
    expect(() => alice.invoke('upload.saveBigFilePart', big)).toThrow('FILE_PART_SIZE_INVALID');
  });

  test('an album: uploaded one by one, one group, captions of their own', () => {
    const {upload, sendAlbum, received, alice, toBob} = setup();
    const first = {_: 'inputMediaUploadedPhoto', pFlags: {}, file: upload(png(100, 100), KB, {id: 1})};
    const second = {_: 'inputMediaUploadedPhoto', pFlags: {}, file: upload(png(200, 100), KB, {id: 2})};
    expect(() => sendAlbum([{media: first}, {media: second}])).toThrow('MEDIA_INVALID');

    const items = [first, second].map((media, idx) => {
      const uploaded = call(alice, 'messages.uploadMedia', {peer: toBob, media});
      return {media: {_: 'inputMediaPhoto', pFlags: {}, id: nameFile('Photo', uploaded.photo)}, message: `caption ${idx}`};
    });
    expect(received()).toHaveLength(0);
    const {updates} = sendAlbum(items);
    expect(updates.map(({_}: any) => _)).toEqual(['updateMessageID', 'updateMessageID', 'updateNewMessage', 'updateNewMessage']);

    const [b, a] = received();
    expect([a.message, b.message]).toEqual(['caption 0', 'caption 1']);
    expect([a, b].map(({media}) => photoOf(media).id)).toEqual(items.map(({media}) => media.id.id));
    expect(a.grouped_id).toBeTruthy();
    expect(b.grouped_id).toBe(a.grouped_id);

    sendAlbum(items);
    expect(received()[0].grouped_id).not.toBe(a.grouped_id);
  });

  test('an album refuses a mix of kinds, and says which reference is old', () => {
    const {server, sendAlbum} = setup();
    const photo = addPhoto(server, {bytes: pattern(10), width: 10, height: 10});
    const document = addDocument(server, {bytes: pattern(10), mimeType: 'text/plain', name: 'a.txt'});
    const media = {_: 'inputMediaPhoto', pFlags: {}, id: nameFile('Photo', photo.photo)};
    expect(() => sendAlbum([{media}, {media: {_: 'inputMediaDocument', pFlags: {}, id: nameFile('Document', document.document)}}])).toThrow('MEDIA_GROUPED_INVALID');
    expect(() => sendAlbum(Array.from({length: 11}, () => ({media})))).toThrow('MULTI_MEDIA_TOO_LONG');
    expireFileReferences(server);
    expect(() => sendAlbum([{media: {...media, id: nameFile('Photo', photo.photo)}}, {media}])).toThrow('FILE_REFERENCE_1_EXPIRED');
  });

  test('getFile checks the window and the name of the file', () => {
    const {server, bob} = setup();
    const bytes = pattern(10 * KB);
    const location = locate('Document', addDocument(server, {bytes, mimeType: 'video/mp4'}).document);
    const get = (params: any) => bob.invoke('upload.getFile', {location, offset: 0, limit: 4 * KB, ...params});
    expect(get({offset: 8 * KB})).toEqual({_: 'upload.file', type: {_: 'storage.fileMp4'}, mtime: 1_700_000_000, bytes: bytes.slice(8 * KB)});
    expect(get({offset: 12 * KB}).bytes).toHaveLength(0);
    expect(() => get({limit: 12 * KB})).toThrow('LIMIT_INVALID');
    expect(() => get({limit: 1000})).toThrow('LIMIT_INVALID');
    expect(() => get({offset: KB})).toThrow('OFFSET_INVALID');
    expect(get({offset: KB, limit: 3 * KB, precise: true}).bytes).toEqual(bytes.slice(KB, 4 * KB));
    expect(() => get({offset: 1020 * KB, limit: 8 * KB})).toThrow('LIMIT_INVALID');
    expect(() => get({location: {...location, access_hash: '1'}})).toThrow('LOCATION_INVALID');
    expect(() => get({location: {...location, _: 'inputPhotoFileLocation'}})).toThrow('LOCATION_INVALID');
    expect(() => get({location: {...location, file_reference: new Uint8Array()}})).toThrow('FILE_REFERENCE_EMPTY');
    expect(() => get({location: {...location, file_reference: new Uint8Array(25)}})).toThrow('FILE_REFERENCE_INVALID');
  });

  test('an expired reference is renewed by asking for the message again', () => {
    const {server, upload, send, received, download} = setup();
    const bytes = pattern(100);
    send(uploadedDocument(upload(bytes, KB)));
    const before = locate('Document', documentOf(received()[0].media));
    expireFileReferences(server);
    expect(() => download(before, 4 * KB)).toThrow('FILE_REFERENCE_EXPIRED');
    expect(download(locate('Document', documentOf(received()[0].media)), 4 * KB)).toEqual(bytes);
  });

  test('the other kinds of media', () => {
    const {send, received} = setup();
    const point = {_: 'inputGeoPoint', lat: 25.2, long: 55.3};
    const sent = (media: any, message?: string) => {
      send(media, message);
      return received()[0].media as any;
    };
    expect(sent({_: 'inputMediaContact', phone_number: '1555000', first_name: 'B', last_name: '', vcard: ''})).toMatchObject({first_name: 'B', user_id: BOB});
    expect(sent({_: 'inputMediaContact', phone_number: '999', first_name: 'C', last_name: '', vcard: ''}).user_id).toBe(0);
    expect(sent({_: 'inputMediaGeoPoint', geo_point: point}).geo).toMatchObject({_: 'geoPoint', lat: 25.2, long: 55.3});
    expect(sent({_: 'inputMediaVenue', geo_point: point, title: 'T', address: 'A', provider: 'p', venue_id: '1', venue_type: ''})).toMatchObject({title: 'T', address: 'A'});
    for(let i = 0; i < 20; ++i) {
      const {value, emoticon} = sent({_: 'inputMediaDice', emoticon: '🏀'});
      expect(emoticon).toBe('🏀');
      expect([1, 2, 3, 4, 5]).toContain(value);
    }
    expect(sent({_: 'inputMediaWebPage', pFlags: {}, url: 'https://example.com/a'}, 'look').webpage).toMatchObject({
      _: 'webPage', url: 'https://example.com/a', display_url: 'example.com/a'
    });
    expect(sent({_: 'inputMediaWebPage', pFlags: {optional: true}, url: 'nowhere'}, 'plain')).toBeUndefined();
    expect(() => send({_: 'inputMediaDice', emoticon: '🙂'})).toThrow('EMOTICON_INVALID');
    expect(() => send({_: 'inputMediaGeoPoint', geo_point: {...point, lat: 91}})).toThrow('GEO_POINT_INVALID');
    expect(() => send({_: 'inputMediaEmpty'})).toThrow('MEDIA_EMPTY');
    expect(() => send({_: 'inputMediaGame'})).toThrow('MEDIA_INVALID');
    expect(() => send({_: 'inputMediaDice', emoticon: '🎲'}, 'x'.repeat(1025))).toThrow('MEDIA_CAPTION_TOO_LONG');
  });

  test('a poll, and the same poll closed', () => {
    const {server, alice, send, received} = setup();
    const text = (text: string) => ({_: 'textWithEntities', text, entities: [] as any[]});
    const answers = [{_: 'pollAnswer', text: text('yes'), option: new Uint8Array([48])}, {_: 'inputPollAnswer', text: text('no')}];
    const input = {_: 'inputMediaPoll', pFlags: {}, poll: {_: 'poll', id: 0, pFlags: {quiz: true}, question: text('really?'), answers, hash: 0}, correct_answers: [1]};
    expect(() => send({...input, correct_answers: undefined})).toThrow('QUIZ_CORRECT_ANSWERS_EMPTY');
    send(input);
    const media = received()[0].media as MessageMedia.messageMediaPoll;
    expect(media.poll.id).not.toBe(0);
    expect(media.poll.answers.map((answer: any) => [answer._, answer.text.text, [...answer.option]])).toEqual([['pollAnswer', 'yes', [48]], ['pollAnswer', 'no', [49]]]);
    expect(media.results).toEqual({_: 'pollResults', pFlags: {}, total_voters: 0});

    const closing = {_: 'inputMediaPoll', poll: {...media.poll, pFlags: {quiz: true, closed: true}}} as InputMedia;
    const context = {server, world: server.world, session: alice, userId: ALICE, own: [] as any[]};
    const closed = toMessageMedia(context, closing, media) as MessageMedia.messageMediaPoll;
    expect(closed.poll.id).toBe(media.poll.id);
    expect(closed.poll.pFlags.closed).toBe(true);
  });

  test('files put into a scenario', () => {
    const server = new SimServer({now: () => 1_700_000_000_000});
    const photo = addPhoto(server, {bytes: pattern(50), width: 90, height: 60});
    fillWorld(server.world, {users: {a: {id: 1}, b: {id: 2}}, messages: [{from: 'a', to: 'b', text: 'hi', media: photo}]});
    expect(photo.photo).toMatchObject({sizes: [{type: 's', w: 90, h: 60, size: 50}]});
    const page = addWebPage(server, {url: 'https://a.b/c', title: 'Title'});
    expect(page).toMatchObject({title: 'Title', display_url: 'a.b/c'});
    const {messages} = server.connect(2).invoke('messages.getHistory', {
      peer: {_: 'inputPeerUser', user_id: 1, access_hash: server.world.accessHash(2, 'u1')}, limit: 1
    });
    const got = server.connect(2).invoke('upload.getFile', {location: locate('Photo', photoOf(messages[0].media), 's'), offset: 0, limit: 4 * KB});
    expect(got.bytes).toEqual(pattern(50));
  });

  test('headers of pictures', () => {
    const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, 2, 0xff, 0xc4, 0, 3, 9, 0xff, 0xc2, 0, 11, 8, 0x01, 0x02, 0x03, 0x04, 1, 1, 0x11, 0]);
    expect(readImage(jpeg)).toEqual({mimeType: 'image/jpeg', width: 0x304, height: 0x102});
    const webp = (chunk: string, body: number[]) => Uint8Array.from([...ascii('RIFF'), 0, 0, 0, 0, ...ascii(`WEBP${chunk}`), 0, 0, 0, 0, ...body]);
    expect(readImage(webp('VP8X', [0, 0, 0, 0, 0x2b, 1, 0, 0xc7, 0, 0]))).toEqual({mimeType: 'image/webp', width: 300, height: 200});
    expect(readImage(webp('VP8 ', [0, 0, 0, 0x9d, 1, 0x2a, 0x2c, 1, 0xc8, 0]))).toEqual({mimeType: 'image/webp', width: 300, height: 200});
    // 14 bits of width - 1 = 299, then 14 of height - 1 = 199
    expect(readImage(webp('VP8L', [0x2f, 0x2b, 0xc1, 0x31, 0, 0, 0, 0, 0, 0]))).toEqual({mimeType: 'image/webp', width: 300, height: 200});
    expect(readImage(pattern(40))).toBeUndefined();
  });
});
