/*
 * The service worker streams a video, its HLS qualities and a live stream from the ids in its URLs, and a URL can be
 * named by more than the app: a page, or a playlist someone sent as a video, which the browser plays and follows.
 * So what such a URL names is only a key: the worker answers for a document or a call the app has, by its id, and
 * what goes to Telegram is made from the app's own - never from an object the URL put in its place. Of a document
 * the service worker reads whole, only a video's quality file, which is small, is read.
 */
import '@helpers/peerIdPolyfill';
import {AppDocsManager} from '@appManagers/appDocsManager';
import {AppGroupCallsManager} from '@appManagers/appGroupCallsManager';
import type {MyDocument} from '@appManagers/appDocsManager';

const VIDEO: MyDocument = {
  _: 'document', id: '100', access_hash: '1', file_reference: [1], date: 0, dc_id: 2, size: 1000,
  mime_type: 'video/mp4', attributes: [], pFlags: {}
};
const QUALITY_FILE: MyDocument = {...VIDEO, id: '101', size: 3000, mime_type: 'application/x-mpegurl' as MTMimeType};
const LARGE: MyDocument = {...VIDEO, id: '102', size: 2000 * 1024 * 1024, mime_type: 'application/zip' as MTMimeType};
const LARGE_PLAYLIST: MyDocument = {...LARGE, id: '103', mime_type: 'application/x-mpegurl' as MTMimeType};

// * what a URL put where an id goes: a document of its own making
const FORGED = {_: 'document', id: '987654321', access_hash: '123456789', dc_id: 4, file_reference: {length: 3}};

function makeDocs() {
  const docs = new AppDocsManager();
  const requestFilePart = vi.fn(async() => ({_: 'upload.file', bytes: new Uint8Array(1)}));
  const downloadMedia = vi.fn(async() => new Blob(['#EXTM3U']));
  Object.assign(docs as any, {
    docs: Object.fromEntries([VIDEO, QUALITY_FILE, LARGE, LARGE_PLAYLIST].map((doc) => [doc.id, doc])),
    requestingDocParts: {},
    apiFileManager: {requestFilePart, downloadMedia}
  });
  return {docs, requestFilePart, downloadMedia};
}

const settle = (promise: Promise<unknown>) => promise.then(() => 'answered', () => 'refused');

describe('a document named in a service worker URL', () => {
  test('is streamed when the app has it, from where it is', async() => {
    const {docs, requestFilePart} = makeDocs();
    expect(await settle(docs.requestDocPart(VIDEO.id, 4, 0, 1024))).toBe('answered');
    expect(requestFilePart).toHaveBeenCalledWith(expect.objectContaining({
      dcId: 2,
      location: expect.objectContaining({_: 'inputDocumentFileLocation', id: '100', access_hash: '1'})
    }));
  });

  test.each([
    ['an object in place of its id', FORGED],
    ['an id the app has no document for', '987654321'],
    ['a name every object has', 'constructor']
  ])('is not streamed when it is %s', async(_, docId) => {
    const {docs, requestFilePart} = makeDocs();
    expect(await settle(docs.requestDocPart(docId as any, 4, 0, 1024))).toBe('refused');
    expect(requestFilePart).not.toHaveBeenCalled();
  });

  test('is read whole only when it is a video\'s quality file', async() => {
    const {docs, downloadMedia} = makeDocs();
    expect(await settle(docs.downloadHlsQualityFile(QUALITY_FILE.id))).toBe('answered');
    expect(downloadMedia).toHaveBeenCalledTimes(1);

    for(const docId of [LARGE.id, LARGE_PLAYLIST.id, VIDEO.id, FORGED as any]) {
      expect(await settle(docs.downloadHlsQualityFile(docId))).toBe('refused');
    }

    expect(downloadMedia).toHaveBeenCalledTimes(1);
  });
});

describe('a live stream named in a service worker URL', () => {
  const CALL = {_: 'groupCall', pFlags: {rtmp_stream: true}, id: '42', access_hash: '7', participants_count: 1, unmuted_video_limit: 0, version: 1, stream_dc_id: 2};
  const KNOWN = {_: 'inputGroupCall', id: '42', access_hash: '7'};
  // * the call as a URL can have it: the id of a call the app has, with more besides
  const FORGED_CALL = {_: 'codeSettings', id: '42', access_hash: '7', logout_tokens: [{length: 0.5}]} as any;

  function makeCalls() {
    const calls = new AppGroupCallsManager();
    const invokeApi = vi.fn(async(method: string, params: any) => ({_: 'phone.groupCallStreamChannels', channels: []}));
    const requestFilePart = vi.fn(async(options: any) => ({_: 'upload.file', bytes: new Uint8Array()}));
    Object.assign(calls as any, {
      apiManager: {invokeApi, getBaseDcId: async() => 2},
      apiFileManager: {requestFilePart},
      groupCalls: new Map([[CALL.id, CALL]]),
      cachedStreamChannels: new Map()
    });
    return {calls, invokeApi, requestFilePart};
  }

  test('is asked about with the call the app has', async() => {
    const {calls, invokeApi} = makeCalls();
    await calls.fetchRtmpState(FORGED_CALL);
    expect(invokeApi).toHaveBeenCalledWith('phone.getGroupCallStreamChannels', {call: KNOWN}, expect.anything());
  });

  test('is read with the call the app has', async() => {
    const {calls, requestFilePart} = makeCalls();
    await calls.fetchRtmpPart({_: 'inputGroupCallStream', call: FORGED_CALL, time_ms: '1000', scale: 0}, 2);
    expect(requestFilePart).toHaveBeenCalledWith(expect.objectContaining({
      location: {_: 'inputGroupCallStream', call: KNOWN, time_ms: '1000', scale: 0}
    }));
  });

  test('is not asked about when the app has no such call', async() => {
    const {calls, invokeApi} = makeCalls();
    expect(await settle((async() => calls.fetchRtmpState({...KNOWN, id: '43'} as any))())).toBe('refused');
    expect(invokeApi).not.toHaveBeenCalled();
  });
});
