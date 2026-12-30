import type {DownloadMediaOptions, DownloadOptions} from '@appManagers/apiFileManager';
import type {AppMessagesManager} from '@appManagers/appMessagesManager';
import type {MyDocument} from '@appManagers/appDocsManager';
import deferredPromise, {bindPromiseToDeferred, CancellablePromise} from '@helpers/cancellablePromise';
import {InputFile, InputFileLocation, Photo, PhotoSize} from '@layer';
import getFileNameForUpload from '@helpers/getFileNameForUpload';
import {TabManagers} from '@lib/managers';
import rootScope from '@lib/rootScope';
import {MOUNT_CLASS_TO} from '@config/debug';
import noop from '@helpers/noop';
import getDownloadMediaDetails from '@appManagers/utils/download/getDownloadMediaDetails';
import getDownloadFileNameFromOptions from '@appManagers/utils/download/getDownloadFileNameFromOptions';
import indexOfAndSplice from '@helpers/array/indexOfAndSplice';
import makeError from '@helpers/makeError';
import forgetFailedRequest from '@helpers/forgetFailedRequest';
import {saveBlobAs} from '@helpers/dom/createDownloadAnchor';
import {getFileNameByLocation} from '@helpers/fileName';
import getDocumentDownloadOptions from '@appManagers/utils/docs/getDocumentDownloadOptions';
import getPhotoDownloadOptions from '@appManagers/utils/photos/getPhotoDownloadOptions';
import apiManagerProxy from '@lib/apiManagerProxy';
import {IS_MOBILE_SAFARI} from '@environment/userAgent';
import isWebFileLocation from '@appManagers/utils/webFiles/isWebFileLocation';
import {MIME_TYPE_EXTENSION_MAP} from '@environment/mimeTypeMap';
import {isObjectURL} from '@helpers/objectUrlUtils';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import {listenDownloadProgress} from '@lib/files/downloadWaiting';

export type ResponseMethodBlob = 'blob';
export type ResponseMethodJson = 'json';
export type ResponseMethod = ResponseMethodBlob | ResponseMethodJson;

export type DownloadBlob = CancellablePromise<Blob>;
export type DownloadUrl = CancellablePromise<string>;
export type DownloadJson = CancellablePromise<any>;
export type Download = DownloadBlob | DownloadUrl;
type CachedDownloadUrl = DownloadUrl & {resolvedObjectURL?: string};

export type Progress = {done: number, fileName: string, total: number, offset: number};
export type ProgressCallback = (details: Progress) => void;

type DownloadType = 'url' | 'blob' | 'void' | 'disc';
type DownloadSlot = DownloadType | 'upload';

export function getDiscFileName(options: DownloadMediaOptions) {
  if(options.fileName) return options.fileName;
  const {media} = options;
  const downloadOptions = media._ === 'document' ?
    getDocumentDownloadOptions(media) :
    getPhotoDownloadOptions(media as any, options.thumb as PhotoSize.photoSize);
  const docFileName = (media as MyDocument).file_name;
  if(docFileName) return docFileName;
  let name = getFileNameByLocation(downloadOptions.location);
  const ext = downloadOptions.mimeType && MIME_TYPE_EXTENSION_MAP[downloadOptions.mimeType];
  if(ext) name += '.' + ext;
  return name;
}

// Resolved downloads are kept only to dedup a repeat request for the same media (the viewer paging back and forth, a
// bubble re-rendering), and bounded: unbounded they held every Blob a day-old tab had downloaded. Sized like the
// worker-side object-URL caches.
const RESOLVED_DOWNLOAD_LIMIT = 64;
const RESOLVED_DOWNLOAD_BYTES_LIMIT = 32 * 1024 * 1024;

export class AppDownloadManager {
  private downloads: {[fileName: string]: {main: Download} & {[type in DownloadSlot]?: Download}} = {};
  // insertion order is LRU order; re-inserting on read moves an entry to the end
  private resolved: Map<string, {fileName: string, type: DownloadType, size: number}> = new Map();
  private resolvedBytes = 0;
  // whole downloads their callers keep themselves (forgetDownload): let go of as they come, never counted
  private unkept: WeakSet<Download> = new WeakSet();
  private progress: {[fileName: string]: Progress} = {};
  // A download to disc whose service worker handshake fails goes on as a plain download under the file name without
  // '_download': its progress is for the deferred kept under the streamed name
  private progressAliases: {[fileName: string]: string} = {};
  private managers: TabManagers;

  // To be assigned elsewhere in the app, importing confirmationPopup here will result in an importing error
  public showPollCancelConfirmation: (randomId: string) => void;

  public construct(managers: TabManagers) {
    this.managers = managers;
    // a download still on its way when the tab switches accounts is the previous account's, and what it brings is
    // dropped: the next account asks for the same file anew rather than wait on it
    rootScope.addEventListener('account_switched', () => {
      for(const fileName in this.downloads) {
        const download = this.downloads[fileName];
        const isPending = Object.values(download).some((deferred) => !deferred.isFulfilled && !deferred.isRejected);
        if(isPending) {
          delete this.downloads[fileName];
          delete this.progress[fileName];
        }
      }
    });

    rootScope.addEventListener('worker_replaced', () => {
      this.downloads = {};
      this.progress = {};
      this.resolved.clear();
      this.resolvedBytes = 0;
    });

    rootScope.addEventListener('download_progress', (details) => {
      for(const fileName of [details.fileName, this.progressAliases[details.fileName]]) {
        if(!fileName) continue;
        const download = this.downloads[fileName];
        if(download?.main?.notifyAll) {
          this.progress[fileName] = details;
          download.main.notifyAll(details);
        }
      }
    });
  }

  private getNewDeferred<T>(fileName: string, type?: DownloadType): CancellablePromise<T> {
    const deferred = deferredPromise<T>();
    const slot: DownloadSlot = type ?? 'upload';

    let download = this.downloads[fileName];
    // unless the entry has been let go meanwhile (an account switch) and the file asked for anew
    const isOwnEntry = () => this.downloads[fileName] === download;
    if(!download) {
      download = this.downloads[fileName] = {
        main: deferred as any
      };

      const runCancel = async() => {
        const managers = bindManagersToSession(this.managers);
        if(await this.confirmBeforeCancelingPollUpload(fileName)) return;

        const error = makeError('DOWNLOAD_CANCELED');

        managers.apiFileManager.cancelDownload(fileName);

        deferred.reject(error);
        deferred.cancel = noop;
      };

      deferred.cancel = () => {
        runCancel();
      };

      deferred.catch(() => {
        if(isOwnEntry()) this.clearDownload(fileName, type);
      }).finally(() => {
        if(isOwnEntry()) delete this.progress[fileName];
      });
    } else {
      const main = download.main;
      (['cancel', 'addNotifyListener', 'notify', 'notifyAll'] as (keyof CancellablePromise<void>)[]).forEach((key) => {
        if(!main[key]) {
          return;
        }

        // @ts-ignore
        deferred[key] = main[key].bind(main);
      });

      // a request of another kind for the file that fails is let go too, as the first one is: kept, every later request of
      // its kind would get that failure without asking. A save to disk is let go below, once settled (cleared here first, a
      // save retried at once would be the one that clearing takes away)
      if(type !== 'disc') forgetFailedRequest(
        deferred,
        () => isOwnEntry() ? download[slot] : undefined,
        () => this.clearDownload(fileName, type)
      );
    }

    const haveToClear = type === 'disc';
    if(haveToClear) {
      deferred.catch(noop).finally(() => {
        if(isOwnEntry()) this.clearDownload(fileName, type);
      });
    }

    download[slot] = deferred as any;
    return deferred;
  }

  private async confirmBeforeCancelingPollUpload(fileName: string) {
    const randomId = await this.managers.appPollsManager.getRandomIdByUploadingFileName(fileName);
    if(!randomId || !this.showPollCancelConfirmation) return false;

    this.showPollCancelConfirmation(randomId);

    return true;
  }

  public getNewDeferredForUpload<T extends Promise<any>>(fileName: string, promise: T) {
    const deferred: CancellablePromise<Awaited<T>> = this.getNewDeferred<Awaited<T>>(fileName);
    const download = this.downloads[fileName];
    promise.then(deferred.resolve.bind(deferred), deferred.reject.bind(deferred));

    // a failed upload is the caller's to handle: a bare finally() would report it again as unhandled
    deferred.catch(noop).finally(() => {
      if(this.downloads[fileName] === download) this.clearDownload(fileName);
    });

    return deferred;
  }

  private resolvedKey(fileName: string, type: DownloadType) {
    return type + ':' + fileName;
  }

  private trackResolved(fileName: string, type: DownloadType, deferred: Download, value: any) {
    // already cleared while settling (the 'disc' path does that), or let go with an account switch
    if(this.downloads[fileName]?.[type] !== deferred) {
      return;
    } else if(this.unkept.has(deferred)) {
      this.clearDownload(fileName, type);
      // its record gone already, the settling download's own cleanup takes it for another's
      if(!this.downloads[fileName]) delete this.progress[fileName];
      return;
    }

    const key = this.resolvedKey(fileName, type);
    const size = value instanceof Blob ? value.size : 0;
    this.forgetResolved(key);
    this.resolved.set(key, {fileName, type, size});
    this.resolvedBytes += size;

    while(this.resolved.size > RESOLVED_DOWNLOAD_LIMIT || this.resolvedBytes > RESOLVED_DOWNLOAD_BYTES_LIMIT) {
      const oldest = this.resolved.keys().next();
      if(oldest.done || oldest.value === key) { // never evict the entry that just arrived
        break;
      }

      const entry = this.resolved.get(oldest.value);
      this.forgetResolved(oldest.value);
      if(entry) {
        this.clearDownload(entry.fileName, entry.type);
      }
    }
  }

  private forgetResolved(key: string) {
    const entry = this.resolved.get(key);
    if(!entry) {
      return;
    }

    this.resolvedBytes -= entry.size;
    this.resolved.delete(key);
  }

  private clearDownload(fileName: string, type?: DownloadType) {
    const downloads = this.downloads[fileName];
    if(!downloads) {
      return;
    }

    if(type) {
      this.forgetResolved(this.resolvedKey(fileName, type));
    }

    delete downloads[type ?? 'upload'];

    const length = Object.keys(downloads).length;
    if(!length || ('main' in downloads && length === 1)) {
      delete this.downloads[fileName];
      // The record goes as a whole (an upload finalizing clears it without a type), so every type still tracked for this
      // file must go with it, or the budget counts ghosts
      for(const key in downloads) {
        this.forgetResolved(this.resolvedKey(fileName, key as DownloadType));
      }
    }
  }

  public getUpload(fileName: string): NonNullable<Awaited<ReturnType<AppMessagesManager['sendFile']>>>['promise'] {
    let deferred: CancellablePromise<any> | undefined = this.getDownload(fileName);
    if(deferred) {
      return deferred;
    }

    deferred = this.getNewDeferred<any>(fileName);
    this.managers.appMessagesManager.getUploadPromise(fileName)
    .then(deferred.resolve.bind(deferred), deferred.reject.bind(deferred));
    return deferred;
  }

  private d(fileName: string, getPromise: () => Promise<any>, type: DownloadType): Download {
    const existing = this.getDownload(fileName, type);
    if(existing) return existing;

    const deferred = this.getNewDeferred<any>(fileName, type);
    getPromise().then(deferred.resolve.bind(deferred), deferred.reject.bind(deferred));
    deferred.then((value) => this.trackResolved(fileName, type, deferred, value), noop);
    if(type === 'url') {
      const urlDeferred = deferred as CachedDownloadUrl;
      urlDeferred.then((url) => {
        urlDeferred.resolvedObjectURL = url;
      }, noop);
    }
    return deferred;
  }

  public download(options: DownloadOptions): DownloadBlob {
    if((options.location as InputFileLocation.inputDocumentFileLocation).file_reference) {
      throw new Error('download document with file_reference is not supported, use downloadMedia instead');
    }

    const fileName = getDownloadFileNameFromOptions(options);
    return this.d(fileName, () => this.managers.apiFileManager.download(options), 'blob') as any;
  }

  public downloadMedia(options: DownloadMediaOptions, type: DownloadType = 'blob', promiseBefore?: Promise<any>): DownloadBlob {
    const {fileName} = getDownloadMediaDetails(options);

    if(type === 'url') {
      const cached = this.getDownload(fileName, type) as CachedDownloadUrl | undefined;
      const resolvedObjectURL = cached?.resolvedObjectURL;
      if(
        resolvedObjectURL &&
        isObjectURL(resolvedObjectURL) &&
        apiManagerProxy.getCacheContext(options.media as any, options.thumb?.type).url !== resolvedObjectURL
      ) {
        // The worker evicted this URL and already invalidated the tab mirror: do not hand a newly rendered element the
        // fulfilled promise's revoked value; let the worker recreate/re-adopt a URL from its Blob cache.
        this.clearDownload(fileName, type);
      }
    }

    return this.d(fileName, () => {
      // the account session the file is asked in: a save that waits for the service worker first goes nowhere once the tab
      // is on another account
      const {apiFileManager} = bindManagersToSession(this.managers);
      let cb: any;
      if(type === 'url') {
        cb = apiFileManager.downloadMediaURL;
      } else if(type === 'void') {
        cb = apiFileManager.downloadMediaVoid;
      } else {
        cb = apiFileManager.downloadMedia;
      }

      if(promiseBefore) {
        const download = this.downloads[fileName][type];
        const checkCancel = () => {
          if(download?.isRejected) {
            throw makeError('DOWNLOAD_CANCELED');
          }
        };

        return promiseBefore.then(() => {
          checkCancel();
          return cb(options);
        }, () => {
          checkCancel();
          delete options.downloadId;
          const {fileName: plainFileName} = getDownloadMediaDetails(options);
          this.progressAliases[plainFileName] = fileName;
          const promise = cb(options);
          promise.catch(noop).finally(() => {
            if(this.progressAliases[plainFileName] === fileName) {
              delete this.progressAliases[plainFileName];
            }
          });
          return promise;
        });
      }

      return cb(options);
    }, type) as any;
  }

  /**
   * Lets go of a file downloaded whole (`downloadMedia`) that would be kept for the next ask of it: now if it is in, or
   * as it comes, never counted among the downloads kept (a large one would push them all out). For one its caller keeps
   * itself; asked again, it is read anew
   */
  public forgetDownload(options: DownloadMediaOptions) {
    const {fileName} = getDownloadMediaDetails(options);
    const download = this.downloads[fileName]?.blob;
    if(download?.isFulfilled) {
      this.clearDownload(fileName, 'blob');
    } else if(download) {
      this.unkept.add(download);
    }
  }

  public downloadMediaURL(options: DownloadMediaOptions): DownloadUrl {
    return this.downloadMedia(options, 'url') as any;
  }

  public downloadMediaVoid(options: DownloadMediaOptions): DownloadBlob {
    return this.downloadMedia(options, 'void');
  }

  public upload(file: File | Blob, fileName?: string, promise?: Promise<any>) {
    if(!fileName) {
      fileName = getFileNameForUpload(file);
    }

    if(!promise) {
      promise = this.managers.apiFileManager.upload({file, fileName});
    }

    const deferred = this.getNewDeferredForUpload(fileName, promise);
    return deferred as any as CancellablePromise<InputFile>;
  }

  public getDownload(fileName: string, type?: DownloadType) {
    const d = this.downloads[fileName];
    const download = d && d[type ?? 'upload'];
    if(download && type) {
      const key = this.resolvedKey(fileName, type);
      const entry = this.resolved.get(key);
      if(entry) {
        this.resolved.delete(key);
        this.resolved.set(key, entry);
      }
    }

    return download;
  }

  private canSaveViaServiceWorker() {
    return !IS_MOBILE_SAFARI && !!apiManagerProxy.serviceMessagePort;
  }

  /**
   * The download of this document on its way (from this tab or another) for a place that only shows it: its save
   * streamed to the disk, else a plain download of it. It never starts one and rejects with `NO_ENTRY_FOUND` when there
   * is none: a save over already would be downloaded anew, unasked, and that download's own `document_downloading` would
   * set off the next one. Kept out of `downloads`, so that no request that would start the file ever waits on one that
   * may find nothing
   */
  public attachToDownloadToDisc(doc: MyDocument): DownloadBlob {
    const downloadIds = this.canSaveViaServiceWorker() ? ['1', undefined] : [undefined];
    const fileNames = downloadIds.map((downloadId) => getDownloadMediaDetails({media: doc, downloadId}).fileName);
    const started = this.getDownload(fileNames[0], 'disc') as DownloadBlob | undefined;
    if(started) {
      return started;
    }

    const {apiFileManager} = bindManagersToSession(this.managers);
    const deferred = deferredPromise<Blob>();
    let fileName: string;
    deferred.cancel = () => {
      apiFileManager.cancelDownload(fileName);
      deferred.reject(makeError('DOWNLOAD_CANCELED'));
    };

    const unlisten = listenDownloadProgress(() => fileName, (details) => deferred.notifyAll?.(details));
    deferred.catch(noop).finally(unlisten);

    const join = (index: number): Promise<Blob> => {
      fileName = fileNames[index];
      return apiFileManager.downloadMedia({media: doc, downloadId: downloadIds[index], onlyAttach: true}).catch((err: ApiError) => {
        if(err?.type !== 'NO_ENTRY_FOUND' || index === fileNames.length - 1 || deferred.isRejected) {
          throw err;
        }

        return join(index + 1);
      });
    };

    bindPromiseToDeferred(join(0), deferred);
    return deferred;
  }

  public saveBlobToDisc(options: DownloadMediaOptions, blob: Blob) {
    saveBlobAs(blob, getDiscFileName(options));
  }

  public downloadToDisc(options: DownloadMediaOptions, justAttach?: boolean) {
    const media = options.media;
    const isDocument = media._ === 'document';
    const isWebFile = isWebFileLocation(media);
    if(!isDocument && !isWebFile && !options.thumb) {
      options.thumb = (media as Photo.photo).sizes.slice().pop() as PhotoSize.photoSize;
    }

    // Automatic downloads have no iframe to consume a stream. Leave the streamed name free for an explicit save.
    if(justAttach) return this.downloadMedia(options, 'disc');

    let pingPromise: Promise<any> | undefined, iframe: HTMLIFrameElement | undefined;
    if(this.canSaveViaServiceWorker()) {
      const id = '' + (Math.random() * 0x7FFFFFFF | 0);
      const url = `d/${id}`;
      options.downloadId = id;

      pingPromise = apiManagerProxy.pingServiceWorkerWithIframe();

      const {iframe: _iframe, onSuccess, onError} = this.createDownloadIframe(url);
      iframe = _iframe;

      pingPromise = pingPromise.then(() => {
        const deferred = deferredPromise<void>();

        const onFinish = (good: boolean) => {
          clearTimeout(timeout);
          apiManagerProxy.serviceMessagePort.removeEventListener('downloadRequestReceived', onDownloadRequestReceived);
          if(good) deferred.resolve();
          else deferred.reject();
        };

        const onDownloadRequestReceived = (downloadId: string) => {
          if(downloadId === id) {
            onFinish(true);
          }
        };

        apiManagerProxy.serviceMessagePort.addEventListener('downloadRequestReceived', onDownloadRequestReceived);

        const timeout = window.setTimeout(() => {
          onFinish(false);
        }, 1500);

        onSuccess();

        return deferred;
      }, (err) => {
        onError();
        throw err;
      });
    }

    const promise = this.downloadMedia(options, 'disc', pingPromise);

    let element: HTMLElement | undefined, hadProgress = false;
    const onProgress = () => {
      if(hadProgress) {
        return;
      }

      hadProgress = true;
      element = iframe;

      if(promise.listeners) {
        indexOfAndSplice(promise.listeners, onProgress);
      }
    };

    promise.addNotifyListener(onProgress);
    promise.then((blob) => {
      if(!blob) {
        return;
      }

      this.saveBlobToDisc(options, blob);
    }).catch(noop).finally(() => {
      if(!hadProgress) {
        onProgress();
      }

      setTimeout(() => {
        element?.remove();
      }, 1000);
    });

    return promise;
  }

  private createDownloadIframe(url: string) {
    const iframe = document.createElement('iframe');
    iframe.hidden = true;

    return {
      iframe,
      onSuccess: () => {
        iframe.src = url;
        document.body.append(iframe);
      },
      onError: () => {
        console.error('falling back to normal download');
      }
    };
  }
}

const appDownloadManager = new AppDownloadManager();
if(import.meta.hot) import.meta.hot.accept();
MOUNT_CLASS_TO && (MOUNT_CLASS_TO.appDownloadManager = appDownloadManager);
export default appDownloadManager;
