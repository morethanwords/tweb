/*
 * Originally from:
 * https://github.com/zhukov/webogram
 * Copyright (C) 2014 Igor Zhukov <igor.beatle@gmail.com>
 * https://github.com/zhukov/webogram/blob/master/LICENSE
 */

import type {ReferenceBytes} from '@lib/storages/references';
import Modes from '@config/modes';
import LIMIT_DEFAULTS from '@config/limitDefaults';
import deferredPromise, {CancellablePromise} from '@helpers/cancellablePromise';
import forgetSettledRequest from '@helpers/forgetSettledRequest';
import {randomLong} from '@helpers/random';
import {Document, InputFile, InputFileLocation, InputWebFileLocation, Photo, PhotoSize, UploadFile, UploadWebFile, VideoSize, WebDocument} from '@layer';
import {DcId} from '@types';
import CacheStorageController from '@lib/files/cacheStorage';
import {LogTypes} from '@lib/logger';
import noop from '@helpers/noop';
import readBlobAsArrayBuffer from '@helpers/blob/readBlobAsArrayBuffer';
import bytesToHex from '@helpers/bytes/bytesToHex';
import findAndSplice from '@helpers/array/findAndSplice';
import fixFirefoxSvg from '@helpers/fixFirefoxSvg';
import {AppManager} from '@appManagers/manager';
import {getEnvironment} from '@environment/utils';
import MTProtoMessagePort from '@lib/mainWorker/mainMessagePort';
import getFileNameForUpload from '@helpers/getFileNameForUpload';
import type {Progress} from '@lib/appDownloadManager';
import getDownloadMediaDetails from '@appManagers/utils/download/getDownloadMediaDetails';
// import networkStats from '@appManagers/networkStats';
import getDownloadFileNameFromOptions from '@appManagers/utils/download/getDownloadFileNameFromOptions';
import StreamWriter from '@lib/files/streamWriter';
import FileStorage from '@lib/files/fileStorage';
import {MAX_FILE_SAVE_SIZE} from '@appManagers/constants';
import throttle from '@helpers/schedulers/throttle';
import makeError from '@helpers/makeError';
import readBlobAsUint8Array from '@helpers/blob/readBlobAsUint8Array';
import DownloadStorage from '@lib/files/downloadStorage';
import copy from '@helpers/object/copy';
import {EXTENSION_MIME_TYPE_MAP, MIME_TYPE_EXTENSION_MAP} from '@environment/mimeTypeMap';
import isWebFileLocation from '@appManagers/utils/webFiles/isWebFileLocation';
import appManagersManager from '@appManagers/appManagersManager';
import clamp from '@helpers/number/clamp';
import insertInDescendSortedArray from '@helpers/array/insertInDescendSortedArray';
import {ActiveAccountNumber} from '@lib/accounts/types';
import assumeType from '@helpers/assumeType';
import pause from '@helpers/schedulers/pause';
import toArray from '@helpers/array/toArray';

export type DownloadOptions = {
  dcId: DcId,
  location: InputFileLocation | InputWebFileLocation,
  size?: number,
  fileName?: string,
  mimeType?: MTMimeType,
  limitPart?: number,
  queueId?: number,
  onlyCache?: boolean,
  downloadId?: string,
  accountNumber?: ActiveAccountNumber,
  /** The file is a wallpaper's, drawn as the chat's background: a pattern (.tgv) is unpacked into its picture */
  wallPaper?: boolean
  // getFileMethod: Parameters<CacheStorageController['getFile']>[1]
};

export type DownloadMediaOptions = {
  media: Photo.photo | Document.document | WebDocument | InputWebFileLocation,
  thumb?: PhotoSize | Extract<VideoSize, VideoSize.videoSize>,
  fileName?: string
  queueId?: number,
  onlyCache?: boolean,
  downloadId?: string,
  /**
   * Join the transfer of this file already on its way, never start one: with nothing downloading it the promise
   * rejects with `NO_ENTRY_FOUND`. For a place that only shows a download started elsewhere
   */
  onlyAttach?: boolean,
  /** The document is a wallpaper's, asked for to draw the background: see `DownloadOptions.wallPaper` */
  wallPaper?: boolean
};

type DownloadPromise = CancellablePromise<Blob>;

export type MyUploadFile = UploadFile.uploadFile | UploadWebFile.uploadWebFile;

// export interface RefreshReferenceTask extends WorkerTaskVoidTemplate {
//   type: 'refreshReference',
//   payload: ReferenceBytes,
// };

// export interface RefreshReferenceTaskResponse extends WorkerTaskVoidTemplate {
//   type: 'refreshReference',
//   payload: ReferenceBytes,
//   originalPayload: ReferenceBytes
// };

const DO_NOT_UPLOAD_FILES = false;
const PREPARE_CACHE = false;

const MAX_DOWNLOAD_FILE_PART_SIZE = 1 * 1024 * 1024;
const MAX_UPLOAD_FILE_PART_SIZE = 512 * 1024;
const MIN_PART_SIZE = 64 * 1024;
const AVG_PART_SIZE = 512 * 1024;
const TGS_MAX_DECOMPRESSED_SIZE = 8 * 1024 * 1024;
// .tgv is a gzipped SVG wallpaper pattern — a few hundred KB in practice. Without a
// cap a sender-supplied gzip bomb (deflate reaches ~1032:1) expands unbounded inside
// the crypto worker, which also carries all transport obfuscation.
const TGV_MAX_DECOMPRESSED_SIZE = 8 * 1024 * 1024;

const REGULAR_DOWNLOAD_DELTA = (9 * 512 * 1024) / MIN_PART_SIZE;
// const PREMIUM_DOWNLOAD_DELTA = REGULAR_DOWNLOAD_DELTA * 2;
const PREMIUM_DOWNLOAD_DELTA = (56 * 512 * 1024) / MIN_PART_SIZE;

const IGNORE_ERRORS: Set<ErrorType> = new Set([
  'DOWNLOAD_CANCELED',
  'UPLOAD_CANCELED',
  'UNKNOWN',
  'NO_NEW_CONTEXT'
]);

type InvokeApiWithReferenceContext = {file_reference: ReferenceBytes};

// * use together with appDocsManager `TEST_FILE_REFERENCE`
// let TEST_FILE_REFERENCE_DOC_ID: DocId = '5436366378309293244';

const mimeTypesCompressed = new Set<string>([
  'application/zip',
  'application/x-7z-compressed',
  'application/x-rar-compressed',
  'application/gzip',
  'application/x-bzip2',
  'application/x-xz',
  'application/zstd',
  'application/pdf',
  'application/epub+zip',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/wasm',
  'application/x-protobuf',
  'application/octet-stream'
]);

function isAlreadyCompressed(mimeType: string): boolean {
  return (
    mimeType.startsWith('image/') ||
    mimeType.startsWith('video/') ||
    mimeType.startsWith('audio/') ||
    mimeTypesCompressed.has(mimeType)
  );
}

export class ApiFileManager extends AppManager {
  private cacheStorage = new CacheStorageController('cachedFiles');
  private downloadStorage = new DownloadStorage();

  private downloadPromises: {
    [fileName: string]: DownloadPromise
  } = {};

  private requestFilePartReferences: Map<ReferenceBytes, Set<CancellablePromise<any>>> = new Map();
  // * the latest of the requests given a key by invokeApiWithReference, until it settles
  private referenceRequestKeys: Map<string, Promise<unknown>> = new Map();

  // private downloadToDiscPromises: {
  //   [fileName: string]: DownloadPromise
  // } = {};

  private uploadPromises: {
    [fileName: string]: CancellablePromise<InputFile>
  } = {};

  private downloadPulls: {
    [dcId: string]: Array<{
      id: number,
      queueId: number,
      cb: () => any,
      deferred: {
        resolve: (...args: any[]) => void,
        reject: (...args: any[]) => void
      },
      activeDelta: number,
      priority: number
    }>
  } = {};
  private downloadActives: {[dcId: string]: number} = {};

  // * a reference's refresh while it is on its way, by the bytes it refreshes: the requests that used them share it
  public refreshReferencePromises: Map<string, CancellablePromise<ReferenceBytes>> = new Map();

  private tempId = 0;
  private queueId = 0;
  private debug = Modes.debug;

  private maxUploadParts = LIMIT_DEFAULTS.upload_max_fileparts_default;
  private maxDownloadParts = LIMIT_DEFAULTS.upload_max_fileparts_premium;
  private webFileDcId: DcId;

  constructor() {
    super();
    this.name = 'AFM';
    this.logTypes = LogTypes.Error | LogTypes.Log;
  }

  protected after() {
    this.rootScope.addEventListener('config', (config) => {
      this.webFileDcId = config.webfile_dc_id;
    });

    const setPartLimits = (appConfig: MTAppConfig) => {
      // * a config without the keys leaves the limits at what they were, not undefined (which refuses nothing and counts NaN parts)
      const premiumParts = appConfig.upload_max_fileparts_premium ?? LIMIT_DEFAULTS.upload_max_fileparts_premium;
      const defaultParts = appConfig.upload_max_fileparts_default ?? LIMIT_DEFAULTS.upload_max_fileparts_default;
      this.maxUploadParts = this.rootScope.premium ? premiumParts : defaultParts;
      this.maxDownloadParts = premiumParts;
    };

    this.rootScope.addEventListener('app_config', setPartLimits);
    // * Premium bought or gone in the session: its upload limit comes or goes with it, not with the next app config
    this.rootScope.addEventListener('premium_toggle', async() => {
      setPartLimits(await this.apiManager.getAppConfig());
    });

    if(PREPARE_CACHE) {
      const perf = performance.now();
      const storage = this.getFileStorage();
      storage.timeoutOperation(async(cache) => {
        const [requests, responses] = await Promise.all([cache.keys(), cache.matchAll()]);

        for(let i = 0, length = requests.length; i < length; ++i) {
          const request = requests[i];
          const response = responses[i];
          const url = request.url;
          const size = +response.headers.get('content-length');
          const splitted = url.split('/').pop().split('_');
          if(splitted[0] === 'photo' || splitted[0] === 'document') {
            this.thumbsStorage.setCacheContextURL(
              {_: splitted[0], id: splitted[1]} as Photo.photo,
              splitted[2],
              '',
              size
            );
          }
        }

        console.log('finished cache preparing', performance.now() - perf);
      });
    }
  }

  private downloadRequest<DcId extends 'upload' | number, R>({
    dcId,
    id,
    cb,
    activeDelta,
    queueId = 0,
    priority = 0
  }: {
    dcId: DcId,
    id: number,
    cb: () => R,
    activeDelta: number,
    queueId?: number,
    priority?: number
  }): R {
    if(this.downloadPulls[dcId] === undefined) {
      this.downloadPulls[dcId] = [];
      this.downloadActives[dcId] = 0;
    }

    const downloadPull = this.downloadPulls[dcId];

    const promise = new Promise((resolve, reject) => {
      const element: typeof downloadPull[0] = {id, queueId, cb, deferred: {resolve, reject}, activeDelta, priority};
      insertInDescendSortedArray(downloadPull, element, 'priority', -1);
    });

    // setTimeout(() => {
    this.downloadCheck(dcId);
    // }, 0);

    return promise as R;
  }

  private downloadCheck(dcId: string | number) {
    const downloadPull = this.downloadPulls[dcId];
    const downloadLimit = /* dcId === 'upload' ? 24 :  */(this.rootScope.premium ? PREMIUM_DOWNLOAD_DELTA : REGULAR_DOWNLOAD_DELTA);
    // const downloadLimit = Infinity;

    if(this.downloadActives[dcId] >= downloadLimit || !downloadPull?.length) {
      return false;
    }

    // const data = downloadPull.shift();
    const data = downloadPull[0].priority ? downloadPull.shift() : findAndSplice(downloadPull, (d) => d.queueId === 0) || findAndSplice(downloadPull, (d) => d.queueId === this.queueId) || downloadPull.shift();
    const activeDelta = data.activeDelta || 1;

    this.downloadActives[dcId] += activeDelta;

    const promise = data.cb();
    // const networkPromise = networkStats.waitForChunk(dcId as DcId, activeDelta * MIN_PART_SIZE);
    /* Promise.race([
      promise
      // networkPromise
    ]) */promise.then(() => {
      this.downloadActives[dcId] -= activeDelta;
      this.downloadCheck(dcId);

      // networkPromise.resolve();
    }, (error: ApiError) => {
      if(!IGNORE_ERRORS.has(error?.type)) {
        this.log.error('downloadCheck error:', error);
      }

      this.downloadActives[dcId] -= activeDelta;
      this.downloadCheck(dcId);

      // networkPromise.reject(error);
    }).finally(() => {
      promise.then(data.deferred.resolve, data.deferred.reject);
    });
  }

  public setQueueId(queueId: number) {
    // this.log.error('setQueueId', queueId);
    this.queueId = queueId;
  }

  // * The download side of the worker's footprint, per account. The whole-file buffers those
  // * downloads hold are process-wide, so memoryStats adds them once, not once per account.
  public getMemoryStats() {
    let queuedPulls = 0, activeDownloads = 0;
    for(const dcId in this.downloadPulls) {
      queuedPulls += this.downloadPulls[dcId].length;
    }

    for(const dcId in this.downloadActives) {
      activeDownloads += this.downloadActives[dcId];
    }

    return {
      downloadPromises: Object.keys(this.downloadPromises).length,
      uploadPromises: Object.keys(this.uploadPromises).length,
      queuedPulls,
      activeDownloads,
      filePartReferences: this.requestFilePartReferences.size,
      refreshReferencePromises: this.refreshReferencePromises.size
    };
  }

  private getFileStorage() {
    return this.cacheStorage;
  }

  public cancelDownload(fileName: string) {
    const promises = [this.downloadPromises[fileName], this.uploadPromises[fileName]].filter(Boolean);
    let canceled = false;
    for(let i = 0, length = promises.length; i < length; ++i) {
      const promise = promises[i];
      if(promise && !promise.isRejected && !promise.isFulfilled) {
        promise.cancel();
        canceled = true;
      }
    }

    // a rich message's media past its bytes is still uploading, or a file send waits its turn to upload: the
    // messages manager gives it up
    return canceled ||
      !!this.appMessagesManager?.cancelPreparedRichMessageMedia(fileName) ||
      !!this.appMessagesManager?.cancelQueuedFileSend(fileName);
  }

  public cancelDownloadByReference(reference: ReferenceBytes) {
    const set = this.requestFilePartReferences.get(reference);
    if(set) {
      for(const promise of set) {
        promise.reject(makeError('DOWNLOAD_CANCELED'));
      }
    }
  }

  public requestWebFilePart({
    dcId,
    location,
    offset,
    limit,
    id,
    queueId,
    checkCancel
  }: {
    dcId: DcId,
    location: InputWebFileLocation,
    offset: number,
    limit: number,
    id?: number,
    queueId?: number,
    checkCancel?: () => void
  }) {
    return this.downloadRequest({
      dcId: this.webFileDcId,
      id,
      cb: async() => { // do not remove async, because checkCancel will throw an error
        checkCancel?.();

        if('url' in location) {
          const url = location.url;
          if(this.isLocalWebFile(url)) {
            return fetch(url)
            .then((response) => response.arrayBuffer())
            .then((arrayBuffer) => {
              const extension = url.split('.').pop() as MTFileExtension;
              const mimeType = EXTENSION_MIME_TYPE_MAP[extension] || 'application/octet-stream';
              const ret: UploadWebFile.uploadWebFile = {
                _: 'upload.webFile',
                size: arrayBuffer.byteLength,
                mime_type: mimeType,
                file_type: {_: 'storage.fileUnknown'},
                mtime: 0,
                bytes: new Uint8Array(arrayBuffer)
              };
              return ret;
            });
          } else if(this.isWebAppExtFile(url)) {
            const url_ = url.replace('web-app-ext:', '');
            const res = await fetch(url_, {
              method: 'GET',
              headers: {
                'Range': `bytes=${offset}-${offset + limit - 1}`
              }
            });
            const arrayBuffer = await res.arrayBuffer();

            const rangesHeader = res.headers.get('content-range');
            let totalSize = parseInt(rangesHeader?.split('/')[1] ?? '0');
            if(offset == 0) {
              if(totalSize === 0) {
              // try issuing a HEAD request
                const resHead = await fetch(url_, {method: 'HEAD'}).catch((): null => null);
                if(resHead && resHead.status === 200) {
                  totalSize = parseInt(resHead.headers.get('content-length') ?? '0');
                }

                if(totalSize === 0) {
                // try issuing a GET request and skip reading the body
                  const resGet = await fetch(url_, {method: 'GET'}).catch((): null => null);
                  if(resGet && resGet.status === 200) {
                    totalSize = parseInt(resGet.headers.get('content-length') ?? '0');
                  }
                }
              }
            }

            return {
              _: 'upload.webFile',
              size: totalSize,
              mime_type: res.headers.get('content-type') ?? 'application/octet-stream',
              file_type: {_: 'storage.fileUnknown'},
              mtime: 0,
              bytes: new Uint8Array(arrayBuffer)
            } satisfies UploadWebFile.uploadWebFile;
          }
        }

        return this.apiManager.invokeApi('upload.getWebFile', {
          location,
          offset,
          limit
        }, {
          dcId: this.webFileDcId,
          fileDownload: true
        });
      },
      activeDelta: this.getDelta(limit),
      queueId
    });
  }

  public requestFilePart({
    dcId,
    location,
    offset,
    limit,
    id,
    queueId,
    checkCancel,
    floodMaxTimeout,
    priority
  }: {
    dcId: DcId,
    location: InputFileLocation,
    offset: number,
    limit: number,
    id?: number,
    queueId?: number,
    checkCancel?: () => void,
    floodMaxTimeout?: number,
    priority?: number
  }) {
    const cb = () => this.invokeApiWithReference({
      context: location as InputFileLocation.inputDocumentFileLocation,
      callback: () => {
        return this.apiManager.invokeApi('upload.getFile', {
          location,
          offset,
          limit
        }, {
          dcId,
          fileDownload: true,
          floodMaxTimeout
        }) as Promise<MyUploadFile>;
      },
      checkCancel
    });

    return this.downloadRequest({
      dcId,
      id,
      cb,
      activeDelta: this.getDelta(limit),
      queueId,
      priority
    });
  }

  /* private convertBlobToBytes(blob: Blob) {
    return blob.arrayBuffer().then((buffer) => new Uint8Array(buffer));
  } */

  private getDelta(bytes: number) {
    return bytes / MIN_PART_SIZE;
  }

  private getLimitPart(size: number, isUpload: boolean): number {
    if(!size) { // * sometimes size can be 0 (e.g. avatars, webDocuments)
      return AVG_PART_SIZE;
    }

    // return 1 * 1024 * 1024;

    let bytes = MIN_PART_SIZE;

    const maxParts = isUpload ? this.maxUploadParts : this.maxDownloadParts;
    const maxPartSize = isUpload ? MAX_UPLOAD_FILE_PART_SIZE : MAX_DOWNLOAD_FILE_PART_SIZE;
    // usually it will stick to 512Kb size if the file is too big
    while((size / bytes) > maxParts && bytes < maxPartSize) {
      bytes *= 2;
    }
    /* if(size < 1e6 || !size) bytes = 512;
    else if(size < 3e6) bytes = 256;
    else bytes = 128; */

    return bytes;
  }

  private uncompressTGS = (bytes: Uint8Array, fileName: string) => {
    // this.log('uncompressTGS', bytes, bytes.slice().buffer);
    // slice нужен потому что в uint8array - 5053 length, в arraybuffer - 5084
    return this.cryptoWorker.invokeCrypto('gzipUncompress', bytes.slice().buffer, false, TGS_MAX_DECOMPRESSED_SIZE) as Promise<Uint8Array>;
  };

  private uncompressTGV = (bytes: Uint8Array, fileName: string) => {
    // this.log('uncompressTGS', bytes, bytes.slice().buffer);
    // slice нужен потому что в uint8array - 5053 length, в arraybuffer - 5084
    const buffer = bytes.slice().buffer;
    if(getEnvironment().IS_FIREFOX) {
      return this.cryptoWorker.invokeCrypto('gzipUncompress', buffer, true, TGV_MAX_DECOMPRESSED_SIZE).then((text) => {
        return fixFirefoxSvg(text as string);
      }).then((text) => {
        const textEncoder = new TextEncoder();
        return textEncoder.encode(text);
      });
    }

    return this.cryptoWorker.invokeCrypto('gzipUncompress', buffer, false, TGV_MAX_DECOMPRESSED_SIZE) as Promise<Uint8Array>;
  };

  private convertWebp = (bytes: Uint8Array, fileName: string) => {
    const instance = MTProtoMessagePort.getInstance<false>();
    return instance.invoke('convertWebp', {fileName, bytes});
  };

  private convertOpus = (bytes: Uint8Array, fileName: string) => {
    const instance = MTProtoMessagePort.getInstance<false>();
    return instance.invoke('convertOpus', {fileName, bytes});
  };

  // * will handle file deletion from the other side
  private useReference<T>(reference: ReferenceBytes, promise: Promise<T>) {
    const deferred = deferredPromise<T>();
    promise.then(deferred.resolve.bind(deferred), deferred.reject.bind(deferred));

    let set = this.requestFilePartReferences.get(reference);
    if(!set) {
      this.requestFilePartReferences.set(reference, set = new Set());
    }

    set.add(deferred);

    // * a request that fails is for whoever made it: no copy of the failure is left unhandled here
    const forget = () => {
      set.delete(deferred);
      if(!set.size) {
        this.requestFilePartReferences.delete(reference);
      }
    };
    deferred.then(forget, forget);

    return deferred;
  }

  // do not remove async, because checkCancel will throw an error
  public async invokeApiWithReference<T>({
    context,
    callback,
    checkCancel,
    change,
    key
  }: {
    context: InvokeApiWithReferenceContext,
    callback: () => Promise<T>,
    checkCancel?: () => void,
    // * a change sent with the reference (a fave, a saved track), not a download: it is the server's to answer even once
    // nothing here knows the document any more (a download is cancelled then: cancelDownloadByReference), and it is sent
    // once more at most - a reference the server keeps refusing, fresh as it is, does not keep it going back and forth
    change?: boolean,
    // * what the change is of (a sticker among the faved ones): a later request of the same key, sent while this one goes
    // back for a fresh reference, has the last word - sent once more after it, this one would undo it, so it fails
    key?: string
  }) {
    checkCancel?.();

    const isSuperseded = () => key && this.referenceRequestKeys.get(key) !== request;
    const invoke = async(retried?: boolean): Promise<T> => {
      checkCancel?.(); // do not remove async, because checkCancel will throw an error

      // * as the context holds them now: renewed in it since this request was first sent, they are the fresh ones
      const reference = (context as InvokeApiWithReferenceContext).file_reference;
      const referenceUsedHex = reference ? bytesToHex(reference) : undefined;
      let promise = callback();
      if(reference && !change) {
        promise = this.useReference(reference, promise);
      }

      return promise.catch(async(err: ApiError) => {
        checkCancel?.();

        if((err.type === 'FILE_REFERENCE_EXPIRED' || err.type === 'FILE_REFERENCE_INVALID') && !(change && retried)) {
          /**
           * this is to test the case when reference is already refreshed by another request
           * but this one with old reference is not finished yet,
           * so it will try to refresh the reference again,
           * and it can cause an error 'NO_NEW_CONTEXT',
           * since it will try to refresh already refreshed reference
           */
          // if(
          //   TEST_FILE_REFERENCE_DOC_ID &&
          //   (context as InputFileLocation.inputDocumentFileLocation).id === TEST_FILE_REFERENCE_DOC_ID
          // ) {
          //   assumeType<InputFileLocation.inputDocumentFileLocation>(context);
          //   TEST_FILE_REFERENCE_DOC_ID = undefined;
          //   await pause(1000);
          // }

          return this.putFreshReference(
            context as InvokeApiWithReferenceContext,
            referenceUsedHex,
            isSuperseded
          ).then(() => {
            if(isSuperseded()) {
              throw err;
            }

            return invoke(true);
          });
        }

        throw err;
      });
    };

    // * sent already: invoke sends at once
    const request = invoke();
    if(key) {
      this.referenceRequestKeys.set(key, request);
      forgetSettledRequest(this.referenceRequestKeys, key, request);
    }

    return request;
  }

  /**
   * A fresh file reference for `context` in place of the bytes a request was refused with (`usedHex`), put into it:
   * whether one came - already renewed by another request counts
   */
  public renewReference(context: InvokeApiWithReferenceContext, usedHex: string) {
    return this.putFreshReference(context, usedHex).then(() => true, () => false);
  }

  /**
   * A fresh file reference for `context` in place of the bytes a request was refused with (`usedHex`), put into it
   * unless the request is over (`isOver`): a copy of the bytes (not the array the media keeps) is renewed elsewhere,
   * and sent again as it is, it would be refused again
   */
  private putFreshReference(context: InvokeApiWithReferenceContext, usedHex: string, isOver?: () => boolean) {
    return this.refreshReference(context, context.file_reference, usedHex).then((refreshed) => {
      if(!isOver?.()) {
        context.file_reference = refreshed;
      }
    });
  }

  /** A change of all that the keys starting with `prefix` stand for (a list cleared) supersedes their requests */
  public supersedeReferenceRequests(prefix: string) {
    for(const key of this.referenceRequestKeys.keys()) {
      if(key.startsWith(prefix)) {
        this.referenceRequestKeys.delete(key);
      }
    }
  }

  private refreshReference(
    inputFileLocation: InvokeApiWithReferenceContext,
    reference: typeof inputFileLocation['file_reference'],
    usedHex: string
  ) {
    const hex = bytesToHex(reference);
    if(hex !== usedHex) { // * probably another request was already finished
      return Promise.resolve(reference);
    }

    let deferred = this.refreshReferencePromises.get(hex);
    if(!deferred) {
      deferred = deferredPromise();
      // * one settled is not kept: after a failure the next request with these bytes tries again (a context of theirs
      // may have come back since), and bytes put back after a refresh (an older copy of the document saved again) are
      // refreshed anew instead of sent once more as they are, again and again
      this.refreshReferencePromises.set(hex, deferred);
      forgetSettledRequest(this.refreshReferencePromises, hex, deferred);

      this.referencesStorage.refreshReference(reference).then((reference) => {
        if(hex === bytesToHex(reference)) {
          deferred.reject(makeError('REFERENCE_IS_NOT_REFRESHED'));
        }

        deferred.resolve(reference);
      }, deferred.reject.bind(deferred));
    }

    return deferred;
  }

  // * (any of several names: one row asks for the ways its file can be on its way at once)
  public isDownloading(fileName: string | string[]) {
    return toArray(fileName).some((fileName) => !!this.downloadPromises[fileName]);
  }

  public getDownload(fileName: string) {
    return this.downloadPromises[fileName];
  }

  public getUpload(fileName: string) {
    return this.uploadPromises[fileName];
  }

  private getConvertMethod(mimeType: MTMimeType, wallPaper?: boolean) {
    let process: ApiFileManager['uncompressTGS'] | ApiFileManager['convertWebp'];
    if(mimeType === 'application/x-tgwallpattern' && wallPaper) {
      process = this.uncompressTGV;
      mimeType = 'image/svg+xml';
    } else if(mimeType === 'image/svg+xml' || mimeType === 'application/x-tgwallpattern') {
      // * an SVG is a page of this origin to a tab that opens it, script and all: what someone sent is never handed
      // * out as one, and only a wallpaper's pattern is unpacked into a picture (tdesktop's WallPaperDocument)
      mimeType = 'application/octet-stream';
    } else if(mimeType === 'image/webp' && !getEnvironment().IMAGE_MIME_TYPES_SUPPORTED.has(mimeType)) {
      process = this.convertWebp;
      mimeType = 'image/png';
    } else if(mimeType === 'application/x-tgsticker') {
      process = this.uncompressTGS;
      mimeType = 'application/json';
    } else if(mimeType === 'audio/ogg' && !getEnvironment().IS_OPUS_SUPPORTED) {
      process = this.convertOpus;
      mimeType = 'audio/wav';
    }

    return {mimeType, process};
  }

  private isLocalWebFile(url: string) {
    return url?.startsWith('assets/');
  }

  private isWebAppExtFile(url: string) {
    return url?.startsWith('web-app-ext:');
  }

  public download(options: DownloadOptions): DownloadPromise {
    const log = this.log.bindPrefix('download');
    let size = options.size ?? 0;
    const {dcId, location} = options;
    let {downloadId} = options;
    if(downloadId && !appManagersManager.getServiceMessagePort()) {
      log.error('fallback to blob', options);
      downloadId = undefined;
    }

    const originalMimeType = options.mimeType;
    const convertMethod = this.getConvertMethod(originalMimeType, options.wallPaper);
    const {process} = convertMethod;
    options.mimeType = convertMethod.mimeType || 'image/jpeg';

    const fileName = getDownloadFileNameFromOptions(options);
    const cacheFileName = downloadId ? getDownloadFileNameFromOptions({...copy(options), downloadId: undefined}) : fileName;
    const cacheStorage: FileStorage = this.getFileStorage();
    const downloadStorage: FileStorage = downloadId ? this.downloadStorage : undefined;
    let deferred: DownloadPromise = downloadId ? undefined : this.downloadPromises[fileName];

    log('start', fileName, options, size);

    if(deferred) {
      return deferred;
    }

    // if(deferred) {
    //   if(size) {
    //     return deferred.then(async(blob) => {
    //       if(blob instanceof Blob && blob.size < size) {
    //         log('downloadFile need to deleteFile, wrong size:', blob.size, size);

    //         try {
    //           await this.delete(fileName);
    //         } finally {
    //           return this.download(options);
    //         }
    //       } else {
    //         return blob;
    //       }
    //     });
    //   } else {
    //     return deferred;
    //   }
    // }

    const errorHandler = (item: typeof cachePrepared, error: ApiError) => {
      if(item?.error) {
        return;
      }

      for(const p of prepared) {
        if(item && item !== p) {
          continue;
        }

        p.error = error;
        p.deferred.reject(error);
      }
    };

    const isWebFile = isWebFileLocation(location);
    const isLocalWebFile = isWebFile && this.isLocalWebFile((location as InputWebFileLocation.inputWebFileLocation).url);
    const isWebAppExtFile = isWebFile && this.isWebAppExtFile((location as InputWebFileLocation.inputWebFileLocation).url);
    const id = this.tempId++;
    const limitPart = isLocalWebFile ?
      size :
      options.limitPart || this.getLimitPart(size, false);

    let getFile: FileStorage['getFile'] = cacheStorage.getFile.bind(cacheStorage);

    let cachePrepared: ReturnType<FileStorage['prepareWriting']> & {writer?: StreamWriter, error?: ApiError},
      downloadPrepared: typeof cachePrepared;
    const prepared: (typeof cachePrepared)[] = [];
    const possibleSize = size || limitPart;

    const getErrorsCount = () => prepared.reduce((acc, item) => acc + +!!item.error, 0);

    const attach = (item: typeof cachePrepared, fileName: string) => {
      const {deferred} = item;
      const _errorHandler = errorHandler.bind(null, item);

      deferred.cancel = () => deferred.reject(makeError('DOWNLOAD_CANCELED'));
      deferred.catch((error) => {
        _errorHandler(error);
        item.writer?.truncate?.();
      }).finally(() => {
        if(this.downloadPromises[fileName] === deferred) {
          delete this.downloadPromises[fileName];
        }

        delete item.writer;
        // indexOfAndSplice(prepared, item);
      });

      this.downloadPromises[fileName] = deferred;

      prepared.push(item);
    };

    if(cacheStorage && (!downloadStorage || possibleSize <= MAX_FILE_SAVE_SIZE)) {
      cachePrepared = cacheStorage.prepareWriting(cacheFileName, possibleSize, options.mimeType)
      attach(cachePrepared, cacheFileName);
    }

    if(downloadStorage) {
      let downloadFileName = options.fileName; // it's doc file_name
      if(!downloadFileName) {
        downloadFileName = cacheFileName;
        const ext = MIME_TYPE_EXTENSION_MAP[options.mimeType];
        if(ext) {
          downloadFileName += '.' + ext;
        }
      }

      downloadPrepared = downloadStorage.prepareWriting({
        fileName: downloadFileName,
        downloadId,
        size: possibleSize,
        mimeType: options.mimeType
      });
      attach(downloadPrepared, fileName);

      if(cachePrepared) { // cancel cache too
        downloadPrepared.deferred.catch((err) => cachePrepared.deferred.reject(err));
      }

      // this.downloadToDiscPromises[cacheFileName] = deferred;
      // deferred.catch(noop).finally(() => {
      //   if(this.downloadToDiscPromises[cacheFileName] === deferred) {
      //     delete this.downloadToDiscPromises[cacheFileName];
      //   }
      // });
    }

    deferred = downloadPrepared?.deferred ?? cachePrepared.deferred;

    if(downloadStorage && process) { // then have to load file again
      getFile = downloadStorage.getFile.bind(downloadStorage);
    }

    getFile(cacheFileName).then(async(blob: Blob) => {
      checkCancel();

      // * kept before a file someone sent stopped being handed out as an SVG
      if(blob.type === 'image/svg+xml' && options.mimeType !== blob.type) {
        blob = blob.slice(0, blob.size, options.mimeType);
      }

      // * a WebP kept as the PNG it was converted to, before the browser was found to show WebP, is shown as it is; saved,
      // * it is the original, downloaded again
      if(downloadPrepared && blob.type === 'image/png' && originalMimeType === 'image/webp') {
        throw makeError('NO_ENTRY_FOUND');
      }

      // if(blob.size < size) {
      //   if(!options.onlyCache) {
      //     await this.delete(cacheFileName);
      //     checkCancel();
      //   }

      //   throw makeError('NO_ENTRY_FOUND');
      // }

      if(downloadPrepared) {
        const writer = downloadPrepared.writer = downloadPrepared.getWriter();
        checkCancel();

        const arr = await readBlobAsUint8Array(blob);
        checkCancel();
        await writer.write(arr);
        checkCancel();

        downloadPrepared.deferred.resolve(await writer.finalize());
      }

      if(cachePrepared) {
        cachePrepared.deferred.resolve(blob);
      }
    }).catch(async(err: ApiError) => {
      if(options.onlyCache) {
        errorHandler(null, err);
        return;
      }

      prepared.forEach((p) => {
        p.writer = p.getWriter();
      });

      const maxRequests = Infinity;

      const requestPart = (isWebFile ? this.requestWebFilePart : this.requestFilePart).bind(this);

      if(isWebFile && this.webFileDcId === undefined && !isLocalWebFile && !isWebAppExtFile) {
        await this.apiManager.getConfig();
        checkCancel();
      }

      const progress: Progress = {done: 0, offset: 0, total: size, fileName};
      const dispatchProgress = () => {
        try {
          checkCancel();
          progress.done = done;
          this.rootScope.dispatchEvent('download_progress', progress);
        } catch(err) {}
      };

      const throttledDispatchProgress = throttle(dispatchProgress, 50, true);

      let done = 0;
      let _writePromise: CancellablePromise<void> = Promise.resolve(),
        _offset = 0;
      const superpuper = async() => {
        if(_offset && _offset >= size) { // * a file of a whole number of parts has nothing past its last one
          return;
        }

        const writeDeferred = deferredPromise<void>();
        const writePromise = _writePromise;
        const offset = _offset;
        _writePromise = writeDeferred;
        _offset += limitPart;
        try {
          checkCancel();

          const requestPerf = performance.now();
          const result = await requestPart({
            dcId,
            location: location as never,
            offset,
            limit: limitPart,
            id,
            queueId: options.queueId,
            checkCancel
          });
          checkCancel();
          const requestTime = performance.now() - requestPerf;

          const bytes = result.bytes;

          const byteLength = bytes.byteLength;
          log('requestPart result', fileName, result);

          if(size === 0 && result._ === 'upload.webFile' && result.size > 0) {
            size = result.size;
          }

          const isFinal = (offset + limitPart) >= size || !byteLength;
          if(byteLength) {
            done += byteLength;

            if(isFinal) {
              dispatchProgress();
            } else {
              superpuper();
              throttledDispatchProgress();
            }
          }

          // * an empty part past the end finishes the file too, so it waits for every part before it as well
          const writeQueuePerf = performance.now();
          await writePromise;
          checkCancel();
          const writeQueueTime = performance.now() - writeQueuePerf;

          if(byteLength) {
            const perf = performance.now();
            await Promise.all(prepared.map(({writer}) => writer?.write(bytes, offset)));
            checkCancel();
            downloadId && log('write time', performance.now() - perf, 'request time', requestTime, 'queue time', writeQueueTime);
          }

          if(isFinal) {
            if(!size || done < size) {
              prepared.forEach(({writer}) => writer?.trim?.(done));
            }
          }

          if(isFinal && process) {
            const promises = prepared
            .filter(({writer}) => writer?.getParts && writer.replaceParts)
            .map(async({writer}) => {
              const bytes = writer.getParts();
              const processedResult = await process(bytes, cacheFileName);
              writer.replaceParts(processedResult);
            });

            await Promise.all(promises);
            checkCancel();
          }

          writeDeferred.resolve();

          if(isFinal) {
            prepared.forEach((item) => {
              const {deferred, writer} = item;
              if(deferred.isFulfilled || deferred.isRejected || !writer) {
                return;
              }

              // * what is kept is what the file was turned into, which can be many times the bytes downloaded
              const size = (process && writer.getParts?.().byteLength) || done;
              const result = writer.finalize(size <= MAX_FILE_SAVE_SIZE);
              deferred.resolve(result);
            });
          }
        } catch(err) {
          errorHandler(null, err as ApiError);
          writeDeferred.resolve();
        }
      };

      for(let i = 0, length = clamp(size / limitPart, 1, maxRequests); i < length; ++i) {
        superpuper();
      }
    }).catch(noop);

    const checkCancel = () => {
      if(getErrorsCount() === prepared.length) {
        throw prepared[0].error;
      }

      // * the file is whole: a part still waiting to be asked for is past its end (the size it was said to have was
      // * more than it has), and is not asked for
      if(prepared.every((item) => item.deferred.isFulfilled)) {
        throw makeError('DOWNLOAD_CANCELED');
      }
    };

    return deferred;
  }

  public downloadMedia(options: DownloadMediaOptions): DownloadPromise {
    let {media, thumb} = options;
    const isPhoto = media._ === 'photo';
    if(isPhoto && !thumb) {
      return Promise.reject('preloadPhoto photoEmpty!');
    }

    // get original instance with correct file_reference instead of using copies
    const isDocument = media._ === 'document';
    // const isWebDocument = media._ === 'webDocument';
    if(isDocument) media = this.appDocsManager.getDoc((media as Document.document).id);
    else if(isPhoto) media = this.appPhotosManager.getPhoto((media as Photo.photo).id);
    options.media = media || options.media;

    const {fileName, downloadOptions} = getDownloadMediaDetails(options);

    let promise = this.getDownload(fileName);
    if(!promise) {
      if(options.onlyAttach) {
        return Promise.reject(makeError('NO_ENTRY_FOUND'));
      }

      promise = this.download(downloadOptions);

      if(isDocument && !thumb) {
        this.rootScope.dispatchEvent('document_downloading', (media as Document.document).id);
        promise.then(() => {
          this.rootScope.dispatchEvent('document_downloaded', (media as Document.document).id);
        }).catch(noop);
      }
    }

    return promise;
  }

  public downloadMediaURL(options: DownloadMediaOptions): Promise<string> {
    const {media, thumb} = options;

    const cacheContext = this.thumbsStorage.getCacheContext(media as any, thumb?.type);
    if((thumb ? (cacheContext.downloaded >= ('size' in thumb ? thumb.size : 0)) : true) && cacheContext.url) {
      return Promise.resolve(cacheContext.url);
    }

    return this.downloadMedia(options).then((blob) => {
      let cacheContext = this.thumbsStorage.getCacheContext(media as any, thumb?.type);
      if(!cacheContext.downloaded || !cacheContext.url || cacheContext.downloaded < blob.size) {
        cacheContext = this.thumbsStorage.setCacheContextBlob(
          media as any,
          cacheContext.type,
          blob,
          blob.size
        );
      }

      return cacheContext.url;
    });
  }

  public downloadMediaVoid(options: DownloadMediaOptions) {
    return this.downloadMedia(options).then(noop);
  }

  private delete(fileName: string) {
    delete this.downloadPromises[fileName];
    return this.getFileStorage().delete(fileName);
  }

  public upload({file, fileName}: {file: Blob | File, fileName?: string}) {
    fileName ||= getFileNameForUpload(file);

    const fileSize = file.size;
    const isBigFile = fileSize >= 10485760;
    const partSize = this.getLimitPart(fileSize, true);
    const activeDelta = this.getDelta(partSize);
    const totalParts = DO_NOT_UPLOAD_FILES ? 0 : Math.ceil(fileSize / partSize);
    const fileId = randomLong();
    const resultInputFile: InputFile = {
      _: isBigFile ? 'inputFileBig' : 'inputFile',
      id: fileId as any,
      parts: totalParts,
      name: fileName,
      md5_checksum: ''
    };

    const deferred = deferredPromise<typeof resultInputFile>();
    if(totalParts > this.maxUploadParts) {
      deferred.reject(makeError('FILE_TOO_BIG'));
      return deferred;
    }

    // * no bytes, no part to send (the server takes no empty one), and nothing would ever settle the upload
    if(!fileSize && !DO_NOT_UPLOAD_FILES) {
      deferred.reject(makeError('FILE_EMPTY'));
      return deferred;
    }

    let canceled = false, resolved = false;
    let errorHandler = (error: ApiError) => {
      if(error?.type !== 'UPLOAD_CANCELED') {
        this.log.error('up error', error);
      }

      deferred.reject(error);
      canceled = true;
      errorHandler = noop;
    };

    const method = isBigFile ? 'upload.saveBigFilePart' : 'upload.saveFilePart';
    const id = this.tempId++;

    const self = this;
    function* generator() {
      let _part = 0, doneParts = 0;
      for(let offset = 0; offset < fileSize; offset += partSize) {
        const part = _part++; // 0, 1
        yield self.downloadRequest({
          dcId: 'upload',
          id,
          cb: async() => {
            checkCancel();

            const blob = file.slice(offset, offset + partSize);
            const buffer = await readBlobAsArrayBuffer(blob);
            checkCancel();

            self.debug && self.log(
              'Upload file part, isBig:',
              isBigFile,
              part,
              buffer.byteLength,
              new Uint8Array(buffer).length,
              new Uint8Array(buffer).slice().length
            );

            return self.apiManager.invokeApi(method, {
              file_id: fileId,
              file_part: part,
              file_total_parts: totalParts,
              bytes: buffer
            } as any, {
              fileUpload: true,
              gzipCompress: isAlreadyCompressed(file.type) ? undefined : true
            }).then(() => {
              if(canceled) {
                return;
              }

              ++doneParts;
              const progress: Progress = {done: Math.min(doneParts * partSize, fileSize), offset, total: fileSize, fileName};
              deferred.notify(progress);

              if(doneParts >= totalParts) {
                deferred.resolve(resultInputFile);
                resolved = true;
              }
            }, errorHandler);
          },
          activeDelta
        }).catch(errorHandler);
      }
    }

    const checkCancel = () => {
      if(canceled) {
        throw makeError('UPLOAD_CANCELED');
      }
    };

    deferred.cancel = () => {
      if(!canceled && !resolved) {
        canceled = true;
        errorHandler(makeError('UPLOAD_CANCELED'));
      }
    };

    deferred.notify = (progress: Progress) => {
      deferred.notifyAll(progress); // * the message it is sent with tells the chat that a file is being sent
      this.rootScope.dispatchEvent('download_progress', progress);
    };

    // * the failure (a cancel among them) is its owner's to handle: this chain only lets go of the upload
    deferred.finally(() => {
      if(this.uploadPromises[fileName] === deferred) {
        delete this.uploadPromises[fileName];
      }
    }).catch(noop);

    this.uploadPromises[fileName] = deferred;

    const it = generator();
    const process = () => {
      if(canceled) return;
      const r = it.next();
      if(r.done || canceled) return;
      (r.value as Promise<void>).then(process);
    };

    const maxRequests = Infinity;
    for(let i = 0, length = Math.min(maxRequests, totalParts); i < length; ++i) {
      process();
    }

    return deferred;
  }
}
