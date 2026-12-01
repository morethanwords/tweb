import readBlobAsUint8Array from '@helpers/blob/readBlobAsUint8Array';
import bufferConcats from '@helpers/bytes/bufferConcats';
import deferredPromise, {CancellablePromise} from '@helpers/cancellablePromise';
import tryPatchMp4 from '@helpers/fixChromiumMp4';
import debounce, {DebounceReturnType} from '@helpers/schedulers/debounce';
import pause from '@helpers/schedulers/pause';
import {InputFileLocation} from '@layer';
import getClientAccount from '@lib/serviceWorker/clientAccounts';
import {ActiveAccountNumber} from '@lib/accounts/types';
import CacheStorageController from '@lib/files/cacheStorage';
import {DownloadOptions, MyUploadFile} from '@appManagers/apiFileManager';
import {getMtprotoMessagePort, log, serviceMessagePort} from '@lib/serviceWorker/index.service';
import {ServiceRequestFilePartTaskPayload} from '@lib/serviceWorker/serviceMessagePort';
import timeout from '@lib/serviceWorker/timeout';

const ctx = self as any as ServiceWorkerGlobalScope;

const deferredPromises: Map<MessagePort, {[taskId: string]: CancellablePromise<MyUploadFile>}> = new Map();
const cacheStorage = new CacheStorageController('cachedStreamChunks');
const USE_CACHE = true;
const TEST_SLOW = false;
const PRELOAD_SIZE = 20 * 1024 * 1024;

setInterval(() => {
  const mtprotoMessagePort = getMtprotoMessagePort();
  for(const [messagePort, promises] of deferredPromises) {
    if(messagePort === mtprotoMessagePort) {
      continue;
    }

    for(const taskId in promises) {
      const promise = promises[taskId];
      promise.reject();
    }

    deferredPromises.delete(messagePort);
  }
}, 120e3);

type StreamRange = [number, number];
type StreamId = `${ActiveAccountNumber}-${DocId}`;

// The mime type is read out of the request URL, so it is fully attacker-controlled:
// echoing it back would let file bytes be served as markup from the app origin, where
// script can read the auth keys. This endpoint only ever serves streamable media
// (getDocumentURL picks it for doc.supportsStreaming), so anything else is handed to
// the browser as an opaque download instead.
const STREAMABLE_MIME_TYPE = /^(?:video|audio|image)\/[\w.+-]+$/;

/** The type of a media response: of a medium, or none the browser would render, and never sniffed into another */
export function setMediaContentType(headers: Record<string, string>, mimeType: string) {
  headers['Content-Type'] = STREAMABLE_MIME_TYPE.test(mimeType) ? mimeType : 'application/octet-stream';
  headers['X-Content-Type-Options'] = 'nosniff';
}

const streams: Map<StreamId, Stream> = new Map();
(ctx as any).streams = streams;
class Stream {
  private destroyDebounced: DebounceReturnType<() => void>;
  private id: StreamId;
  private limitPart: number;
  private loadedOffsets: Set<number> = new Set();
  private shouldPatchMp4: boolean | number;
  private inUse: number;

  constructor(private info: DownloadOptions) {
    this.id = Stream.getId(info);
    streams.set(this.id, this);
    this.inUse = 0;

    // ! если грузить очень большое видео чанками по 512Кб в мобильном Safari, то стрим не запустится
    this.limitPart = info.size > (75 * 1024 * 1024) ? STREAM_CHUNK_UPPER_LIMIT : STREAM_CHUNK_MIDDLE_LIMIT;
    this.destroyDebounced = debounce(this.destroy, 150000, false, true);
  }

  private destroy = () => {
    if(this.inUse > 0) { // still attached to a <video>; re-arm and re-check later instead of killing a live stream
      this.destroyDebounced();
      return;
    }

    this.destroyDebounced.clearTimeout();
    streams.delete(this.id);
    serviceMessagePort.invokeVoid('cancelFilePartRequests', {
      docId: Stream.getDocId(this.info),
      accountNumber: this.info.accountNumber
    }, getMtprotoMessagePort());
  };

  public toggleInUse = (inUse: boolean) => {
    this.inUse = Math.max(0, this.inUse + (inUse ? 1 : -1));
    if(!this.inUse) {
      this.destroy();
    }
  };

  private async requestFilePartFromWorker(alignedOffset: number, limit: number, fromPreload = false) {
    const payload: ServiceRequestFilePartTaskPayload = {
      docId: Stream.getDocId(this.info),
      dcId: this.info.dcId,
      offset: alignedOffset,
      limit,
      accountNumber: this.info.accountNumber
    };

    const taskId = JSON.stringify(payload);

    const mtprotoMessagePort = getMtprotoMessagePort();
    let promises = deferredPromises.get(mtprotoMessagePort);
    if(!promises) {
      deferredPromises.set(mtprotoMessagePort, promises = {});
    }

    let deferred = promises[taskId];
    if(deferred) {
      return deferred.then((uploadFile) => uploadFile.bytes);
    }

    this.loadedOffsets.add(alignedOffset);

    deferred = promises[taskId] = deferredPromise();

    serviceMessagePort.invoke('requestFilePart', payload, undefined, mtprotoMessagePort, undefined, 60e3)
    .then(deferred.resolve.bind(deferred), deferred.reject.bind(deferred)).finally(() => {
      if(promises[taskId] === deferred) {
        delete promises[taskId];

        if(!Object.keys(promises).length) {
          deferredPromises.delete(mtprotoMessagePort);
        }
      }
    });

    const bytesPromise = deferred.then((uploadFile) => uploadFile.bytes);

    if(USE_CACHE) {
      this.saveChunkToCache(bytesPromise, alignedOffset, limit);
      !fromPreload && this.preloadChunks(alignedOffset, PRELOAD_SIZE);
    }

    return bytesPromise;
  }

  private requestFilePartFromCache(alignedOffset: number, limit: number, fromPreload?: boolean) {
    if(!USE_CACHE) {
      return Promise.resolve();
    }

    const key = this.getChunkKey(alignedOffset, limit);
    return cacheStorage.getFile(key).then((blob: Blob) => {
      return fromPreload ? new Uint8Array() : readBlobAsUint8Array(blob);
    }, (error: ApiError) => {
      // cache miss (NO_ENTRY_FOUND) or any other failure — including a bare cache
      // timeout that rejects with `undefined` — must fall back to the worker, never throw
      if(error?.type === 'NO_ENTRY_FOUND') {
        return;
      }
    });
  }

  private requestFilePart(alignedOffset: number, limit: number, fromPreload?: boolean) {
    const promise = this.requestFilePartFromCache(alignedOffset, limit, fromPreload).then((bytes) => {
      return bytes || this.requestFilePartFromWorker(alignedOffset, limit, fromPreload);
    });

    if(TEST_SLOW) {
      return promise.then((bytes) => {
        log.warn('delaying chunk', alignedOffset, limit);
        return pause(3000).then(() => {
          log.warn('releasing chunk', alignedOffset, limit);
          return bytes;
        });
      });
    }

    return promise;
  }

  private saveChunkToCache(deferred: Promise<Uint8Array>, alignedOffset: number, limit: number) {
    return deferred.then((bytes) => {
      const key = this.getChunkKey(alignedOffset, limit);
      const response = new Response(bytes as BodyInit);

      return cacheStorage.save({entryName: key, response, size: bytes.length, contentType: 'application/octet-stream'});
    }).catch(() => {}); // best-effort cache write; a failed/cancelled chunk must not surface as an unhandled rejection
  }

  private preloadChunk(offset: number) {
    if(this.loadedOffsets.has(offset)) {
      return;
    }

    this.loadedOffsets.add(offset);
    this.requestFilePart(offset, this.limitPart, true).catch(() => {}); // fire-and-forget read-ahead
  }

  private preloadChunks(from: number, size: number) {
    if(!from) { // at the very start prime the file's last chunk (mp4 `moov`/duration usually lives there)
      if(this.info.size) {
        this.preloadChunk(alignOffset(this.info.size - 1, this.limitPart));
      }
      return;
    }

    // read ahead a window of `size` bytes from the current position; align the start to
    // the chunk grid so every preloaded offset is a valid (chunk-aligned) MTProto offset
    let offset = alignOffset(from, this.limitPart);
    let end = offset + size;
    if(end > this.info.size) {
      end = this.info.size;
    }

    for(; offset < end; offset += this.limitPart) {
      this.preloadChunk(offset);
    }
  }

  public requestRange(range: StreamRange) {
    this.destroyDebounced();

    const possibleResponse = responseForSafariFirstRange(range, this.info.mimeType, this.info.size);
    if(possibleResponse) {
      return possibleResponse;
    }

    let [offset, end] = range;

    /* if(info.size > limitPart && isSafari && offset === limitPart) {
      //end = info.size - 1;
      //offset = info.size - 1 - limitPart;
      offset = info.size - (info.size % limitPart);
    } */

    const limit = end && end < this.limitPart ?
      Math.max(SMALLEST_CHUNK_LIMIT, alignLimit(end - offset + 1)) :
      this.limitPart;
    const alignedOffset = alignOffset(offset, limit);

    if(!end) {
      end = Math.min(offset + limit, this.info.size - 1);
    }

    let overflow: number;
    if(offset !== alignedOffset || end !== (alignedOffset + limit)) {
      overflow = end - alignedOffset - limit + 1;
    }

    const parts = Promise.all([
      this.requestFilePart(alignedOffset, limit),
      overflow > 0 && this.requestFilePart(alignedOffset + limit, limit)
    ]);

    return parts.then((parts) => {
      let ab = bufferConcats(...parts.filter(Boolean));
      // log.debug('[stream] requestFilePart result:', result);

      // if(isSafari) {
      if(offset !== alignedOffset || end !== (alignedOffset + limit)) {
        const sliceStart = offset - alignedOffset;
        const sliceEnd = end - alignedOffset + 1;
        ab = ab.slice(sliceStart, sliceEnd);
      }

      if(this.shouldPatchMp4 === true || this.shouldPatchMp4 === alignedOffset) {
        if(tryPatchMp4(ab)) {
          this.shouldPatchMp4 = alignedOffset;
        }
      }
      // if(this.shouldPatchMp4) {
      //   tryPatchMp4(ab);
      // }

      const headers: Record<string, string> = {
        'Accept-Ranges': 'bytes',
        'Content-Range': `bytes ${offset}-${offset + ab.byteLength - 1}/${this.info.size || '*'}`,
        'Content-Length': `${ab.byteLength}`
      };

      if(this.info.mimeType) {
        setMediaContentType(headers, this.info.mimeType);
      }

      // simulate slow connection
      // setTimeout(() => {
      return new Response(ab, {
        status: 206,
        statusText: 'Partial Content',
        headers
      });
      // }, 2.5e3);
    });
  }

  private getChunkKey(alignedOffset: number, limit: number) {
    return this.id + '?offset=' + alignedOffset + '&limit=' + limit;
  }

  public patchChromiumMp4() {
    this.shouldPatchMp4 = true;
  }

  public static get(info: DownloadOptions) {
    return streams.get(this.getId(info)) ?? new Stream(info);
  }

  public static getExisting(info: DownloadOptions) {
    return streams.get(this.getId(info));
  }

  private static getId(info: DownloadOptions): StreamId {
    return `${info.accountNumber}-${this.getDocId(info)}`;
  }

  private static getDocId(info: DownloadOptions) {
    return (info.location as InputFileLocation.inputDocumentFileLocation).id;
  }
}

function parseInfo(params: string) {
  return JSON.parse(decodeURIComponent(params)) as DownloadOptions;
}

/**
 * Media elements fetch with mode 'cors'/'no-cors'; a navigation or an iframe from another origin is never a
 * legitimate way into a media endpoint, and it is the only way its response could be rendered as a document.
 */
export function refuseNavigation(event: FetchEvent) {
  if(event.request.mode !== 'navigate') {
    return false;
  }

  event.respondWith(new Response('', {status: 403, statusText: 'Forbidden'}));
  return true;
}

export default function onStreamFetch(event: FetchEvent, params: string, search: string) {
  if(refuseNavigation(event)) {
    return;
  }

  async function performRequest() {
    const range = parseRange(event.request.headers.get('Range'));
    const info = parseInfo(params);

    const client = await ctx.clients.get(event.clientId);
    // Theoretically should never happen otherwise
    if(client?.type === 'window') info.accountNumber = await getClientAccount(client);

    const stream = Stream.get(info);

    if(search === '_crbug1250841') {
      stream.patchChromiumMp4();
    }

    return stream.requestRange(range);
  }

  // log.debug('[stream]', url, offset, end);

  event.respondWith(Promise.race([
    timeout(45 * 1000),
    performRequest()
  ]));
}

export function toggleStreamInUse({url, inUse, accountNumber}: {url: string, inUse: boolean, accountNumber: ActiveAccountNumber}) {
  [url] = url.split('?');
  const needle = 'stream/';
  const index = url.indexOf(needle);
  const info = parseInfo(url.slice(index + needle.length));
  info.accountNumber = accountNumber;
  // only create a stream when marking it in use; releasing one that was already
  // destroyed (e.g. by the idle debounce) must not resurrect a zombie stream
  const stream = inUse ? Stream.get(info) : Stream.getExisting(info);
  stream?.toggleInUse(inUse);
}

function responseForSafariFirstRange(range: StreamRange, mimeType: string, size: number): Response {
  if(range[0] === 0 && range[1] === 1) {
    return new Response(new Uint8Array(2).buffer, {
      status: 206,
      statusText: 'Partial Content',
      headers: {
        'Accept-Ranges': 'bytes',
        'Content-Range': `bytes 0-1/${size || '*'}`,
        'Content-Length': '2',
        'Content-Type': mimeType || 'video/mp4'
      }
    });
  }

  return null;
}

/* const STREAM_CHUNK_UPPER_LIMIT = 256 * 1024;
const SMALLEST_CHUNK_LIMIT = 256 * 4; */
/* const STREAM_CHUNK_UPPER_LIMIT = 1024 * 1024;
const SMALLEST_CHUNK_LIMIT = 1024 * 4; */
const STREAM_CHUNK_MIDDLE_LIMIT = 512 * 1024;
const STREAM_CHUNK_UPPER_LIMIT = 1024 * 1024;
// MTProto's upload.getFile requires `limit` to be a multiple of 4 KB and to divide 1 MB
const SMALLEST_CHUNK_LIMIT = 4 * 1024;

export function parseRange(header: string): StreamRange {
  if(!header) return [0, 0];
  const [, chunks] = header.split('=');
  const ranges = chunks.split(', ');
  const [offset, end] = ranges[0].split('-');

  return [+offset, +end || 0];
}

function alignOffset(offset: number, base = SMALLEST_CHUNK_LIMIT) {
  return offset - (offset % base);
}

function alignLimit(limit: number) {
  // smallest power of two >= limit, without the floating-point error of Math.log
  return limit <= 1 ? 1 : 2 ** (32 - Math.clz32(limit - 1));
}
