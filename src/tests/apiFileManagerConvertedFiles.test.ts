import {gzipSync} from 'zlib';
import gzipUncompress from '@helpers/gzipUncompress';
import pause from '@helpers/schedulers/pause';
import readBlobAsUint8Array from '@helpers/blob/readBlobAsUint8Array';
import {DownloadMediaOptions} from '@appManagers/apiFileManager';
import getDownloadMediaDetails from '@appManagers/utils/download/getDownloadMediaDetails';
import {setEnvironment} from '@environment/utils';
import type {MyDocument} from '@appManagers/appDocsManager';
import {MAX_FILE_SAVE_SIZE} from '@appManagers/constants';
import makeDownloadingFileManager from '@/tests/helpers/downloadingFileManager';
import {pngBytes} from '@/tests/fixtures/png';
import {webpBytes} from '@/tests/fixtures/webp';
import appManagersManager from '@appManagers/appManagersManager';
import deferredPromise from '@helpers/cancellablePromise';
import makeError from '@helpers/makeError';

// What a downloaded file is handed out and kept as.
// An SVG opened in a tab of its own is a page of the app's origin, its script included. So a file someone sent is
// never handed out as one, and a pattern (.tgv, a gzipped SVG) is unpacked into a picture only as a wallpaper's.
// A file turned into another (a voice message into WAV where Ogg does not play) is kept in the cache by the size of
// what it was turned into. A WebP picture is turned into PNG only where the browser does not show WebP, which the page
// finds by decoding one and tells the worker in the set of pictures it shows.

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2 2"><script>alert(1)</script><path d="M0 0h1v1z"/></svg>';

function makeDocument(mime_type: MTMimeType, file_name: string): MyDocument {
  return {
    _: 'document',
    id: '1',
    access_hash: '2',
    file_reference: [1, 2, 3],
    date: 0,
    dc_id: 2,
    size: 0,
    mime_type,
    file_name,
    attributes: [{_: 'documentAttributeFilename', file_name}],
    pFlags: {}
  };
}

function makeManager(file: Uint8Array, cached?: Blob, kept: Blob[] = []) {
  return makeDownloadingFileManager({
    cached,
    kept,
    cryptoWorker: {
      invokeCrypto: (method: string, bytes: ArrayBuffer, toString: boolean, maxSize: number) => {
        return Promise.resolve(gzipUncompress(bytes, toString, maxSize));
      }
    },
    requestFilePart: ({offset, limit}: {offset: number, limit: number}) => {
      return Promise.resolve({
        _: 'upload.file',
        type: {_: 'storage.fileUnknown'},
        mtime: 0,
        bytes: file.slice(offset, offset + limit)
      });
    }
  });
}

async function download(doc: MyDocument, file: Uint8Array, options: Partial<DownloadMediaOptions> = {}, cached?: Blob, manager = makeManager(file, cached)) {
  doc.size = file.byteLength;
  const {downloadOptions} = getDownloadMediaDetails({media: doc, ...options});
  const blob = await manager.download(downloadOptions);
  await pause(0);
  return {type: blob.type, bytes: await readBlobAsUint8Array(blob)};
}

afterEach(() => {
  setEnvironment(undefined);
});

describe('ApiFileManager.download: SVG pictures', () => {
  beforeEach(() => {
    setEnvironment({IS_FIREFOX: false, IMAGE_MIME_TYPES_SUPPORTED: new Set(['image/webp']), IS_OPUS_SUPPORTED: true} as any);
  });

  it('does not hand out a file someone sent as an SVG picture', async() => {
    const file = new TextEncoder().encode(SVG);
    const {type, bytes} = await download(makeDocument('image/svg+xml', 'picture.svg'), file);
    expect(type).not.toBe('image/svg+xml');
    expect(Array.from(bytes)).toEqual(Array.from(file));
  });

  it('gives a pattern file sent in a message as the file it is', async() => {
    const file = new Uint8Array(gzipSync(SVG));
    const {type, bytes} = await download(makeDocument('application/x-tgwallpattern', 'pattern.tgv'), file);
    expect(type).not.toBe('image/svg+xml');
    expect(Array.from(bytes)).toEqual(Array.from(file));
  });

  it('unpacks a wallpaper\'s pattern into its picture', async() => {
    const file = new Uint8Array(gzipSync(SVG));
    const {type, bytes} = await download(makeDocument('application/x-tgwallpattern', 'pattern.tgv'), file, {wallPaper: true});
    expect(type).toBe('image/svg+xml');
    expect(new TextDecoder().decode(bytes)).toBe(SVG);
  });

  it('does not hand out an SVG kept from before as one', async() => {
    const file = new TextEncoder().encode(SVG);
    const cached = new Blob([file], {type: 'image/svg+xml'});
    const {type, bytes} = await download(makeDocument('image/svg+xml', 'picture.svg'), file, {}, cached);
    expect(type).not.toBe('image/svg+xml');
    expect(Array.from(bytes)).toEqual(Array.from(file));
  });
});

describe('ApiFileManager.download: a converted file in the cache', () => {
  // * a voice message of 10 KB that decodes to `wavSize` bytes of WAV, where the browser cannot play Ogg
  async function convertVoice(wavSize: number) {
    setEnvironment({IS_FIREFOX: false, IMAGE_MIME_TYPES_SUPPORTED: new Set(['image/webp']), IS_OPUS_SUPPORTED: false} as any);
    const file = new Uint8Array(10000);
    const kept: Blob[] = [];
    const manager = makeManager(file, undefined, kept);
    (manager as any).convertOpus = async() => new Uint8Array(wavSize);
    const {type, bytes} = await download(makeDocument('audio/ogg', 'voice.ogg'), file, {}, undefined, manager);
    return {type, size: bytes.byteLength, kept: kept.map((blob) => blob.size)};
  }

  it('keeps one that is small enough', async() => {
    expect(await convertVoice(1024 * 1024)).toEqual({type: 'audio/wav', size: 1024 * 1024, kept: [1024 * 1024]});
  });

  it('does not keep one that became larger than a file is kept at', async() => {
    expect(await convertVoice(MAX_FILE_SAVE_SIZE + 1)).toEqual({type: 'audio/wav', size: MAX_FILE_SAVE_SIZE + 1, kept: []});
  });
});

describe('ApiFileManager.download: a WebP picture', () => {
  const PNG = Uint8Array.from(pngBytes(1, 1));

  // * `save`: to the disk, as a person saves a file, instead of to be shown
  async function downloadWebp(shown: string[], {cached, save}: {cached?: Blob, save?: boolean} = {}) {
    setEnvironment({IS_FIREFOX: false, IMAGE_MIME_TYPES_SUPPORTED: new Set(shown), IS_OPUS_SUPPORTED: true} as any);
    const file = webpBytes();
    const manager = makeManager(file, cached);
    const converted: Uint8Array[] = [];
    const parts: number[] = [];
    const requestFilePart = (manager as any).requestFilePart;
    Object.assign(manager as any, {
      convertWebp: async(bytes: Uint8Array) => {
        converted.push(bytes);
        return PNG;
      },
      requestFilePart: (options: {offset: number}) => {
        parts.push(options.offset);
        return requestFilePart(options);
      },
      // * the disk is written to as a stream, part after part, whatever their length
      downloadStorage: {
        getFile: () => Promise.reject(makeError('NO_ENTRY_FOUND')),
        prepareWriting: ({mimeType}: {mimeType: string}) => {
          const written: Uint8Array[] = [];
          return {
            deferred: deferredPromise<Blob>(),
            getWriter: () => ({
              write: async(part: Uint8Array): Promise<void> => void written.push(part),
              finalize: () => new Blob(written as BlobPart[], {type: mimeType})
            })
          };
        }
      }
    });
    if(save) vi.spyOn(appManagersManager, 'getServiceMessagePort').mockReturnValue({} as any);
    const {type, bytes} = await download(makeDocument('image/webp', 'picture.webp'), file, save ? {downloadId: 'save'} : {}, cached, manager);
    vi.restoreAllMocks();
    return {
      type,
      original: Array.from(bytes).join() === Array.from(file).join(),
      converted: converted.length,
      downloaded: parts.length > 0
    };
  }

  it('is handed out as it is where the browser shows WebP', async() => {
    expect(await downloadWebp(['image/webp'])).toEqual({type: 'image/webp', original: true, converted: 0, downloaded: true});
  });

  it('is turned into PNG where the browser does not show WebP', async() => {
    expect(await downloadWebp([])).toEqual({type: 'image/png', original: false, converted: 1, downloaded: true});
  });

  describe('kept as the PNG it was turned into, where the browser shows WebP', () => {
    const cached = () => new Blob([PNG], {type: 'image/png'});

    it('is shown as it was kept', async() => {
      expect(await downloadWebp(['image/webp'], {cached: cached()})).toEqual({type: 'image/png', original: false, converted: 0, downloaded: false});
    });

    it('is saved as the original, downloaded again', async() => {
      expect(await downloadWebp(['image/webp'], {cached: cached(), save: true})).toEqual({type: 'image/webp', original: true, converted: 0, downloaded: true});
    });
  });
});
