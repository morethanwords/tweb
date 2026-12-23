import pause from '@helpers/schedulers/pause';
import readBlobAsUint8Array from '@helpers/blob/readBlobAsUint8Array';
import {MyUploadFile} from '@appManagers/apiFileManager';
import getDownloadMediaDetails from '@appManagers/utils/download/getDownloadMediaDetails';
import makeDownloadingFileManager from '@/tests/helpers/downloadingFileManager';

const location = {
  _: 'inputDocumentFileLocation',
  id: '1',
  access_hash: '2',
  file_reference: new Uint8Array([1, 2, 3]) as any,
  thumb_size: ''
} as const;

async function download(noCache: boolean) {
  const bytes = new Uint8Array([1, 2, 3, 4]);
  const kept: Blob[] = [];
  const requestFilePart = vi.fn(async(): Promise<MyUploadFile> => ({_: 'upload.file', type: {_: 'storage.fileUnknown'}, mtime: 0, bytes}));
  const manager = makeDownloadingFileManager({cached: new Blob([new Uint8Array([9])]), kept, requestFilePart});
  const blob = await manager.download({dcId: 2, location, size: bytes.length, mimeType: 'application/octet-stream' as MTMimeType, noCache});
  await pause(0);
  return {bytes: await readBlobAsUint8Array(blob), kept, requested: requestFilePart.mock.calls.length};
}

test('a file kept elsewhere is downloaded, never taken from the media cache nor written to it', async() => {
  const {bytes, kept, requested} = await download(true);
  expect(bytes).toEqual(new Uint8Array([1, 2, 3, 4]));
  expect(requested).toBe(1);
  expect(kept).toEqual([]);
});

test('any other file comes from the media cache where it is there', async() => {
  const {bytes, requested} = await download(false);
  expect(bytes).toEqual(new Uint8Array([9]));
  expect(requested).toBe(0);
});

test('a document asked for so is downloaded so', () => {
  const media = {_: 'document', id: '1', access_hash: '2', file_reference: [], dc_id: 2, size: 4, mime_type: 'application/gzip'} as any;
  expect(getDownloadMediaDetails({media, noCache: true}).downloadOptions.noCache).toBe(true);
  expect(getDownloadMediaDetails({media}).downloadOptions.noCache).toBeUndefined();
});

describe('the document events tell of the file as the app plays it', () => {
  async function downloadMedia(original: boolean) {
    const events: [string, DocId][] = [];
    const doc = {_: 'document', id: '7', access_hash: '2', file_reference: [], dc_id: 2, size: 4, mime_type: 'audio/mpeg'} as any;
    const manager = makeDownloadingFileManager({
      requestFilePart: async(): Promise<MyUploadFile> => ({_: 'upload.file', type: {_: 'storage.fileUnknown'}, mtime: 0, bytes: new Uint8Array([1, 2, 3, 4])}),
      appDocsManager: {getDoc: () => doc},
      rootScope: {dispatchEvent: (name: string, docId: DocId) => name.startsWith('document_') && events.push([name, docId]), premium: false}
    });
    (manager as any).keptDownloads = new WeakSet();
    await manager.downloadMedia({media: doc, ...(original && {original})});
    await pause(0);
    return events;
  }

  test('a voice message downloaded to be played is announced', async() => {
    expect(await downloadMedia(false)).toEqual([['document_downloading', '7'], ['document_downloaded', '7']]);
  });

  test('its bytes as sent, downloaded to be transcribed, are not: a player waiting for its converted file stays waiting', async() => {
    expect(await downloadMedia(true)).toEqual([]);
  });
});
