import {logger, LogTypes} from '@lib/logger';
import {CACHE_ASSETS_NAME, requestCache} from '@lib/serviceWorker/cache';
import onStreamFetch, {toggleStreamInUse} from '@lib/serviceWorker/stream';
import {closeAllNotifications, fillPushObject, onPing, onShownNotification, resetPushAccounts} from '@lib/serviceWorker/push';
import CacheStorageController from '@lib/files/cacheStorage';
import {IS_SAFARI} from '@environment/userAgent';
import ServiceMessagePort from '@lib/serviceWorker/serviceMessagePort';
import {clearLogBuffer, getLogEntries, setLogBufferEnabled} from '@lib/debug/logsBuffer';
import listenMessagePort from '@helpers/listenMessagePort';
import {deleteClientAccount, setClientAccount} from '@lib/serviceWorker/clientAccounts';
import {getWindowClients} from '@helpers/context';
import handleDownload from '@lib/serviceWorker/download';
import onShareFetch, {checkWindowClientForDeferredShare} from '@lib/serviceWorker/share';
import {onRtmpFetch, onRtmpLeftCall} from '@lib/serviceWorker/rtmp';
import {onHlsQualityFileFetch} from '@lib/hls/onHlsQualityFileFetch';
import {get500ErrorResponse} from '@lib/serviceWorker/errors';
import {onHlsStreamFetch} from '@lib/hls/onHlsStreamFetch';
import {onHlsPlaylistFetch} from '@lib/hls/onHlsPlaylistFetch';
import {setEnvironment} from '@environment/utils';
import cryptoMessagePort from '@lib/crypto/cryptoMessagePort';
import {WORKER_ANSWER_TIMEOUT} from '@lib/superMessagePort';
import EncryptionKeyStore from '@lib/passcode/keyStore';
import DeferredIsUsingPasscode from '@lib/passcode/deferredIsUsingPasscode';
import {watchMtprotoOnDev} from '@lib/serviceWorker/watchMtprotoOnDev';
import {watchCacheStoragesLifetime} from './clearOldCache';
import {fetchEngineFrame, isEngineFrameNavigation} from '@lib/dictation/tinyasr/engineFrameDocument';

// #if MTPROTO_SW
// #endif

export const log = logger('SW', LogTypes.Error | LogTypes.Debug | LogTypes.Log | LogTypes.Warn, true);
const ctx = self as any as ServiceWorkerGlobalScope;

// #if !MTPROTO_SW
// The site may run several MTProto workers (a SharedWorker is one per URL, the tab's query string included): this port leads to the worker of the tab it went through, which holds a lock for it.
// It is let go of once that worker goes, or once its tab goes before any worker took it; the next tab to answer gets a new one.
let _mtprotoMessagePort: MessagePort | undefined;
let mtprotoPortWindowId: string | undefined;
export const getMtprotoMessagePort = () => _mtprotoMessagePort;
// the tabs whose workers did not answer through the ports they were handed, in the order they last did not
const unansweredWindowIds: Set<string> = new Set();
let waitingWindows: Map<string, WindowClient> | undefined;
const UNANSWERED_WINDOW_WAIT = 1e3;

// goes to the crypto worker of the tab it went through and lives as long as that tab: not with the MTProto worker's port, which may move to a tab with no crypto worker
let _cryptoMessagePort: MessagePort | undefined;
let cryptoPortWindowId: string | undefined;

export const invokeVoidAll: ServiceMessagePort['invokeVoid'] = (...args) => {
  getWindowClients().then((windowClients) => {
    windowClients.forEach((windowClient) => {
      // @ts-ignore
      serviceMessagePort.invokeVoid(...args, windowClient);
    });
  });
};

log('init');

const sendMessagePort = (source: WindowClient) => {
  const channel = new MessageChannel();
  const port = channel.port1;
  serviceMessagePort.attachPort(_mtprotoMessagePort = port);
  mtprotoPortWindowId = source.id;
  serviceMessagePort.invokeVoid('port', undefined, source, [channel.port2]);
  !_cryptoMessagePort && sendCryptoPort(source);

  // the tab answered hello, not its worker: one whose worker has gone answers all the same and may stay. Not the crypto port: a tab with no crypto worker never hands it on
  serviceMessagePort.whenAnswers(port, WORKER_ANSWER_TIMEOUT).then((answered) => {
    unansweredWindowIds.delete(source.id);
    if(!answered && port === _mtprotoMessagePort) {
      unansweredWindowIds.add(source.id);
      replaceMessagePorts('mtproto port not answered');
    }
  });
};

const sendCryptoPort = (source: WindowClient) => {
  const channel = new MessageChannel();
  cryptoMessagePort.attachPort(_cryptoMessagePort = channel.port1);
  cryptoPortWindowId = source.id;
  serviceMessagePort.invokeVoid('serviceCryptoPort', undefined, source, [channel.port2]);
};

const sendMessagePortIfNeeded = (source: WindowClient) => {
  if(_mtprotoMessagePort) {
    !_cryptoMessagePort && sendCryptoPort(source);
    return;
  }

  if(unansweredWindowIds.has(source.id)) {
    // Give a different tab first chance at the port. Retry the oldest failed tab after the wait because its worker may only be slow.
    if(!waitingWindows) {
      const windows = waitingWindows = new Map();
      setTimeout(() => {
        waitingWindows = undefined;
        if(_mtprotoMessagePort) {
          return;
        }

        const id = [...unansweredWindowIds].find((id) => windows.has(id) && connectedWindows.has(id));
        const windowClient = id ? windows.get(id) : undefined;
        windowClient ? sendMessagePort(windowClient) : checkWindows('unanswered windows gone');
      }, UNANSWERED_WINDOW_WAIT);
    }

    waitingWindows.set(source.id, source);
    return;
  }

  log('sending message port for mtproto');
  sendMessagePort(source);
};

// what waits on it fails on both sides (saves to disk too) and is asked again of the next ones; the crypto worker keeps every port it is given, so the other sides let go as well
const letGoOfCryptoPort = () => {
  const cryptoPort = _cryptoMessagePort;
  _cryptoMessagePort = cryptoPortWindowId = undefined;
  cryptoPort && cryptoMessagePort.closePort(cryptoPort);
};

const letGoOfMessagePorts = () => {
  const mtprotoPort = _mtprotoMessagePort;
  _mtprotoMessagePort = mtprotoPortWindowId = undefined;
  if(mtprotoPort) {
    serviceMessagePort.closePort(mtprotoPort);
    onDownloadPortGone(mtprotoPort);
  }

  (!cryptoPortWindowId || !connectedWindows.has(cryptoPortWindowId)) && letGoOfCryptoPort();
};

const replaceMessagePorts = (reason: string) => {
  log.warn(reason);
  letGoOfMessagePorts();
  checkWindows(reason);
};

const onWindowConnected = (source: WindowClient, from: string) => {
  const _log = log.bindPrefix('windowConnected');
  _log('new', source.id, 'from', from, 'before', connectedWindows.size);

  if(source.frameType === 'none') {
    log.warn('maybe a bugged Safari starting window', source.id);
    return;
  }

  if(connectedWindows.has(source.id)) {
    _log('already connected', source.id);
    sendMessagePortIfNeeded(source);
    return;
  }

  _log('before', Array.from(connectedWindows));
  serviceMessagePort.invokeVoid('hello', undefined, source);
  sendMessagePortIfNeeded(source);
  connectedWindows.set(source.id, source);
  _log('after', Array.from(connectedWindows));

  checkWindowClientForDeferredShare(source);
};

export const serviceMessagePort = new ServiceMessagePort<false>();

serviceMessagePort.addMultipleEventsListeners({
  environment: (environment) => {
    setEnvironment(environment);
  },

  getLogs: () => getLogEntries(),

  setLogBufferEnabled: (enabled) => setLogBufferEnabled(enabled),

  clearLogs: () => clearLogBuffer(),

  notificationsClear: (accountNumber) => closeAllNotifications(undefined, accountNumber),

  toggleStorages: ({enabled, clearWrite}) => {
    CacheStorageController.toggleStorage(enabled, clearWrite);
  },

  pushPing: (payload, source) => {
    onPing(payload, source);
  },

  hello: (payload, source) => {
    onWindowConnected(source as any as WindowClient, 'hello');
  },

  shownNotification: onShownNotification,
  leaveRtmpCall: onRtmpLeftCall,

  toggleStreamInUse,

  tabAccount: (accountNumber, source) => {
    setClientAccount((source as any as WindowClient).id, accountNumber);
  },

  toggleCacheStorage: (enabled) => {
    CacheStorageController.temporarilyToggle(enabled);
  },

  resetEncryptableCacheStorages: () => {
    CacheStorageController.resetOpenEncryptableCacheStorages();
  },

  toggleUsingPasscode: (payload) => {
    DeferredIsUsingPasscode.resolveDeferred(payload.isUsingPasscode);

    // Make sure the promise is not resloved to null in case the encryption key is not provided and we have a passcode set
    if(payload.type === 'full') {
      EncryptionKeyStore.save(payload.encryptionKey);
    }
  },

  saveEncryptionKey: (payload) => {
    EncryptionKeyStore.save(payload);
  },

  forgetEncryptionKey: () => {
    EncryptionKeyStore.resetDeferred();
    // * paused by a tab changing the passcode, which starts again with the lock
    CacheStorageController.temporarilyToggle(true);
    resetPushAccounts();
    // * a tab late to the lock says it when another may be unlocked again: that one gives the key back in answer
    invokeVoidAll('hello', undefined);
  },

  fillPushObject,

  disableCacheStoragesByNames: (names) => {
    CacheStorageController.temporarilyToggleByNames(names, false);
  },

  enableCacheStoragesByNames: (names) => {
    CacheStorageController.temporarilyToggleByNames(names, true);
  },

  resetOpenCacheStoragesByNames: (names) => {
    CacheStorageController.resetOpenStoragesByNames(names);
  }
});

const {
  onDownloadFetch,
  onClosedWindows: onDownloadClosedWindows,
  onPortGone: onDownloadPortGone
} = handleDownload(serviceMessagePort);

const helloAwaiting: Set<string> = new Set();
let checkingWindows: Promise<void> | undefined;

// a window is connected once it answers: only the app's tabs do, never one with no app in it (the Document PiP window), which would take the MTProto port with nobody to read it
async function helloWindows(from: string) {
  const windowClients = await getWindowClients();
  const length = windowClients.length;
  log(`got ${length} windows from`, from);
  windowClients.forEach((windowClient) => {
    if(windowClient.frameType === 'none') {
      log.warn('skipping bugged Safari starting window', windowClient.id);
      return;
    }

    if(helloAwaiting.has(windowClient.id)) {
      return;
    }

    log('checking window', windowClient.id);
    helloAwaiting.add(windowClient.id);
    // a busy or frozen tab answers long after it is asked: dropping a late answer left the worker with no MTProto port
    serviceMessagePort.invoke('hello', undefined, undefined, windowClient).then(() => {
      onWindowConnected(windowClient, from);
    }, (err) => {
      log.error('failed to send hello to window', windowClient.id, err);
    }).finally(() => {
      helloAwaiting.delete(windowClient.id);
    });
  });
}

const checkWindows = (from: string) => checkingWindows ??= helloWindows(from).finally(() => {
  checkingWindows = undefined;
});
checkWindows('startup check');

const connectedWindows: Map<string, WindowClient> = new Map();
(self as any).connectedWindows = connectedWindows;
listenMessagePort(serviceMessagePort, undefined, (source) => {
  log('something has disconnected', source);
  if(!(source instanceof WindowClient)) {
    if(source && source === _mtprotoMessagePort) {
      replaceMessagePorts('mtproto worker gone');
    }

    return;
  }

  if(!connectedWindows.has(source.id)) {
    log.warn('it is not a connected window');
    return;
  }

  connectedWindows.delete(source.id);
  unansweredWindowIds.delete(source.id);
  deleteClientAccount(source.id);
  log('window disconnected, left', connectedWindows.size);
  if(!connectedWindows.size) {
    log.warn('no windows left');

    if(DeferredIsUsingPasscode.isUsingPasscodeUndeferred()) {
      resetPushAccounts();
    }

    EncryptionKeyStore.resetDeferred();
    DeferredIsUsingPasscode.resetDeferred();

    letGoOfMessagePorts();

    onDownloadClosedWindows();
  } else {
    if(source.id === mtprotoPortWindowId && (!_mtprotoMessagePort || !serviceMessagePort.isLockTold(_mtprotoMessagePort))) {
      replaceMessagePorts('mtproto port not taken');
    }

    if(source.id === cryptoPortWindowId) {
      letGoOfCryptoPort();
      checkWindows('crypto port gone');
    }
  }
});
// #endif

watchCacheStoragesLifetime({
  onStorageError: async({storageName, error}) => {
    log(`Error clearing old cache in ${storageName}:`, error);
    log(`Clearing cache storage ${storageName}`);

    const windowClients = await getWindowClients();
    if(!windowClients.length) return;

    await serviceMessagePort.invoke('clearCacheStoragesByNames', [storageName], undefined, windowClients[0]);
  }
});

watchMtprotoOnDev({connectedWindows, onWindowConnected});

const onFetch = (event: FetchEvent): void => {
  if(isEngineFrameNavigation(event.request)) {
    return event.respondWith(fetchEngineFrame(event.request, CACHE_ASSETS_NAME));
  }

  if(
    import.meta.env.PROD &&
    !IS_SAFARI &&
    event.request.url.indexOf(location.origin + '/') === 0 &&
    event.request.url.match(/\.(js|css|jpe?g|json|wasm|png|mp3|svg|tgs|ico|woff2?|ttf|mesh)(?:\?.*)?$/)
  ) {
    return event.respondWith(requestCache(event));
  }

  if(import.meta.env.DEV && event.request.url.match(/\.([jt]sx?|s?css)?($|\?)/)) {
    return;
  }

  // a tab the worker does not count as connected (its startup answer was lost) still asks for files, which hang with no MTProto port; the request may come from the PiP window, so every window is asked again
  if(!_mtprotoMessagePort) {
    checkWindows('fetch');
  }

  try {
    const [scope, _params] = event.request.url.split('/').slice(-2);
    const [params, search] = _params.split('?');

    switch(scope) {
      case 'stream': {
        onStreamFetch(event, params, search);
        break;
      }

      case 'd':
      case 'download': {
        onDownloadFetch(event, params);
        break;
      }

      case 'share': {
        onShareFetch(event, params);
        break;
      }

      case 'ping': {
        event.respondWith(new Response('pong'));
        break;
      }

      case 'rtmp': {
        onRtmpFetch(event, params, search);
        break;
      }

      case 'hls': {
        onHlsPlaylistFetch(event, params, search);
        break;
      }

      case 'hls_quality_file': {
        onHlsQualityFileFetch(event, params, search);
        break;
      }

      case 'hls_stream': {
        onHlsStreamFetch(event, params, search);
        break;
      }
    }
  } catch(err) {
    log.error('fetch error', err);
    event.respondWith(get500ErrorResponse());
  }
};

const onChangeState = () => {
  ctx.onfetch = onFetch;
};

ctx.addEventListener('install', (event) => {
  log('installing');
  event.waitUntil(ctx.skipWaiting().then(() => log('skipped waiting')));
});

ctx.addEventListener('activate', (event) => {
  log('activating', ctx);
  event.waitUntil(ctx.caches.delete(CACHE_ASSETS_NAME).then(() => log('cleared assets cache')));
  event.waitUntil(ctx.clients.claim().then(() => log('claimed clients')));
});

ctx.onoffline = ctx.ononline = onChangeState;

onChangeState();
