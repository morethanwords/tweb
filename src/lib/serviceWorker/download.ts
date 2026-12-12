import type {ServiceDownloadTaskPayload} from '@lib/serviceWorker/serviceMessagePort';
import type ServiceMessagePort from '@lib/serviceWorker/serviceMessagePort';
import deferredPromise, {CancellablePromise} from '@helpers/cancellablePromise';
import makeError from '@helpers/makeError';
import withTimeout from '@helpers/schedulers/withTimeout';
import forgetSettledRequest from '@helpers/forgetSettledRequest';
import {logger} from '@lib/logger';
import {invokeVoidAll, log} from '@lib/serviceWorker/index.service';

type DownloadType = Uint8Array;
type DownloadItem = ServiceDownloadTaskPayload & {
  log: ReturnType<typeof logger>,
  readableStream: ReadableStream<DownloadType>,
  controller: ReadableStreamController<Uint8Array>,
  promise: CancellablePromise<void>,
  used?: boolean,
  port: MessageEventSource
};
const downloadMap: Map<string, DownloadItem> = new Map();
// a download is made in the MTProto worker after the tab has heard of its request, two threads away and back: busy ones take longer than any fixed pause, so the request waits, up to this
const DOWNLOAD_WAIT_TIMEOUT = 10e3;
const downloadWaits: Map<string, CancellablePromise<void>> = new Map();
const DOWNLOAD_ERROR = makeError('UNKNOWN');
const DOWNLOAD_TEST = false;

(self as any).downloadMap = downloadMap;

type A = Parameters<ServiceMessagePort<false>['addMultipleEventsListeners']>[0];

const events: A = {
  download: (payload, source) => {
    const {id} = payload;
    if(downloadMap.has(id)) {
      return Promise.reject(DOWNLOAD_ERROR);
    }

    const log = logger('DOWNLOAD-' + id);
    log('prepare');

    const strategy = new CountQueuingStrategy({highWaterMark: 1});

    const promise = deferredPromise<void>();
    promise.then(() => {
      setTimeout(() => {
        downloadMap.delete(id);
      }, 5e3);
    }, () => {
      downloadMap.delete(id);
    });

    let controller: ReadableStreamController<any>;
    const readable = new ReadableStream({
      start: (_controller) => {
        controller = _controller;
      },

      cancel: (reason) => {
        log('cancel', id, reason);
        promise.reject(DOWNLOAD_ERROR);
      }
    }, strategy);

    const item: DownloadItem = {
      ...payload,
      readableStream: readable,
      promise,
      controller,
      log,
      port: source
    };

    downloadMap.set(id, item);
    downloadWaits.get(id)?.resolve();

    return promise.catch(() => {throw DOWNLOAD_ERROR});
  },

  downloadChunk: ({id, chunk}) => {
    const item = downloadMap.get(id);
    if(!item) {
      return Promise.reject();
    }

    // @ts-ignore
    return item.controller.enqueue(chunk);
  },

  downloadFinalize: (id) => {
    const item = downloadMap.get(id);
    if(!item) {
      return Promise.reject();
    }

    item.log('finalize');

    item.promise.resolve();
    return item.controller.close();
  },

  downloadCancel: (id) => {
    const item = downloadMap.get(id);
    if(!item) {
      return;
    }

    item.log('cancel');

    item.promise.reject();
    return item.controller.error();
  }
};

export default function handleDownload(serviceMessagePort: ServiceMessagePort<false>) {
  serviceMessagePort.addMultipleEventsListeners(events);

  return {
    onDownloadFetch,
    onClosedWindows: cancelAllDownloads,
    onPortGone: cancelDownloadsThrough
  };
}

// the port these come through is gone and no more parts come: they fail rather than wait for good; one with all its parts (finalized) is read to its end
function cancelDownloadsThrough(port: MessageEventSource) {
  for(const item of downloadMap.values()) {
    if(item.port === port && !item.promise.isFulfilled) {
      item.log('its port has gone');
      item.promise.reject(DOWNLOAD_ERROR);
      item.controller.error(DOWNLOAD_ERROR);
    }
  }
}

function onDownloadFetch(event: FetchEvent, params: string) {
  invokeVoidAll('downloadRequestReceived', params);

  const promise = waitForDownload(params).then(() => {
    const item = downloadMap.get(params);
    if(!item || (item.used && !DOWNLOAD_TEST)) {
      log.warn('no such download', params);
      return;
    }

    item.log('fetch');
    item.used = true;
    const stream = item.readableStream;
    const response = new Response(stream, {headers: item.headers, status: 200});
    return response;
  });

  event.respondWith(promise);
}

function waitForDownload(id: string) {
  if(downloadMap.has(id)) {
    return Promise.resolve();
  }

  let wait = downloadWaits.get(id);
  if(!wait) {
    downloadWaits.set(id, wait = deferredPromise());
    forgetSettledRequest(downloadWaits, id, wait);
    withTimeout(wait, DOWNLOAD_WAIT_TIMEOUT).then(() => wait.resolve());
  }

  return wait;
}

function cancelAllDownloads() {
  log('cancelling all downloads');
  if(downloadMap.size) {
    for(const [id, item] of downloadMap) {
      item.controller.error();
    }
  }
}
