// just to include
import '@lib/polyfill';
import '@helpers/peerIdPolyfill';

import cryptoWorker from '@lib/crypto/cryptoMessagePort';
import {setEnvironment} from '@environment/utils';
import transportController from '@lib/mtproto/transports/controller';
import MTProtoMessagePort from '@lib/mainWorker/mainMessagePort';
import appManagersManager from '@appManagers/appManagersManager';
import listenMessagePort from '@helpers/listenMessagePort';
import {logger} from '@lib/logger';
import {clearLogBuffer, getLogEntries, setLogBufferEnabled} from '@lib/debug/logsBuffer';
import {readThreadMemory} from '@lib/debug/memoryStats';
import {getMemoryWriterStats} from '@lib/files/memoryWriter';
import toggleStorages from '@helpers/toggleStorages';
import appTabsManager from '@appManagers/appTabsManager';
import callbackify from '@helpers/callbackify';
import Modes from '@config/modes';
import {IS_SANDBOX_PAGE} from '@config/debug';
import {IS_WORKER} from '@helpers/context';
import {ActiveAccountNumber} from '@lib/accounts/types';
import commonStateStorage, {resetPendingNotifications} from '@lib/commonStateStorage';
import DeferredIsUsingPasscode from '@lib/passcode/deferredIsUsingPasscode';
import AppStorage from '@lib/storage';
import EncryptionKeyStore, {exportEncryptionKey, importEncryptionKey} from '@lib/passcode/keyStore';
import sessionStorage from '@lib/sessionStorage';
import CacheStorageController from '@lib/files/cacheStorage';
import {ApiManager} from '@appManagers/apiManager';
import {useAutoLock} from '@lib/mainWorker/useAutoLock';
import pushSingleManager from '@appManagers/pushSingleManager';
import {createBroadcastChannelWrapper} from '@lib/broadcastChannelWrapper';
import {announcePasscodeChange, isReloadForThisBuild, listenPasscodeChangesElsewhere, MainBroadcastChannelEvents, unversionedMainBroadcastChannelName} from '@config/broadcastChannel';
import objectUrlRegistry from '@lib/mainWorker/objectUrlRegistry';
import SharedObjectUrlCache, {getSharedObjectURLCacheStats, resetSharedObjectURLCaches} from '@lib/mainWorker/sharedObjectUrlCache';
import TabIntervals from '@lib/mainWorker/tabIntervals';


const log = logger('MTPROTO');
// let haveState = false;

// pass isMaster=false so the non-master singleton lookup is correct when this
// module is imported into the main thread under Modes.noWorker (otherwise
// MTProtoMessagePort.MASTER_INSTANCE would be overwritten).
const port = new MTProtoMessagePort<false>(false);

const backgroundObjectURLCache = new SharedObjectUrlCache<string>({
  getOwner: (owner) => owner,
  maxBytes: 32 * 1024 * 1024,
  maxURLs: 16,
  onEvict: (owner, url) => {
    port.invokeExceptSource('sharedObjectURLUpdated', {owner, previousUrl: url});
  }
});
const mainBroadcastChannel = createBroadcastChannelWrapper<MainBroadcastChannelEvents>(unversionedMainBroadcastChannelName);
const tabIntervals = new TabIntervals((intervalId, source) => {
  port.invokeVoid('intervalCallback', intervalId, source);
});

// * another worker of the site changed the passcode: this one holds nothing of it any more, and a tab that connects
// * still is sent to start again, with a worker of its own (listenPasscodeChangesElsewhere)
let isRetired = false;

const singleManagers = {
  [pushSingleManager.name]: pushSingleManager
};

port.addMultipleEventsListeners({
  environment: (environment) => {
    setEnvironment(environment);

    // Probes the base DC every 10 s until a WebSocket opens. A sandbox runs on fixtures with no
    // session (this worker's URL carries the page's `?popups=1` / `?widgets=1`): nothing there may
    // reach Telegram, and nothing needs a transport.
    if(import.meta.env.VITE_MTPROTO_AUTO && Modes.multipleTransports && !IS_SANDBOX_PAGE) {
      transportController.waitForWebSocket();
    }
  },

  crypto: ({method, args}) => {
    return cryptoWorker.invokeCrypto(method as any, ...args as any);
  },

  getLogs: () => getLogEntries(),

  clearLogs: () => clearLogBuffer(),

  getMemoryStats: async() => {
    const urls = objectUrlRegistry.getStats();
    const caches = getSharedObjectURLCacheStats();
    const cacheStorage = CacheStorageController.getStats();

    // * Summed over accounts: this thread is shared by all of them, and so is the footprint
    const files = {
      downloadPromises: 0,
      uploadPromises: 0,
      queuedPulls: 0,
      activeDownloads: 0,
      filePartReferences: 0,
      refreshReferencePromises: 0
    };
    const net = {
      networkers: 0,
      sentMessages: 0,
      sentMessageBodyBytes: 0,
      pendingMessages: 0,
      pendingAcks: 0,
      sentResendReq: 0,
      lastServerMessages: 0
    };
    const data = {
      messageStorages: 0,
      cachedMessages: 0,
      historyStorages: 0,
      threadHistoryStorages: 0,
      searchStorages: 0
    };

    // * Never force creation from a diagnostic - report zeroes instead if they are not up yet
    const managersByAccount = appManagersManager.areManagersCreated ?
      await appManagersManager.getManagersByAccount() :
      {} as Awaited<ReturnType<typeof appManagersManager.getManagersByAccount>>;
    for(const accountNumber in managersByAccount) {
      const managers = managersByAccount[+accountNumber as ActiveAccountNumber];
      const fileStats = managers.apiFileManager.getMemoryStats();
      for(const key in fileStats) {
        files[key as keyof typeof fileStats] += fileStats[key as keyof typeof fileStats];
      }

      const netStats = managers.apiManager.getMemoryStats();
      for(const key in netStats) {
        net[key as keyof typeof netStats] += netStats[key as keyof typeof netStats];
      }

      const dataStats = managers.appMessagesManager.getMemoryStats();
      for(const key in dataStats) {
        data[key as keyof typeof dataStats] += dataStats[key as keyof typeof dataStats];
      }
    }

    // * Process-wide, not per account - summing it over accounts would multiply it by their count
    const writers = getMemoryWriterStats();
    return readThreadMemory('mtproto', {
      accounts: Object.keys(managersByAccount).length,
      downloadBuffers: writers.writers,
      downloadBufferBytes: writers.bytes,
      ...urls,
      cappedCaches: caches.caches,
      cappedCacheEntries: caches.entries,
      cappedCacheBytes: caches.bytes,
      cacheStorages: cacheStorage.storages,
      cacheStorageInFlight: cacheStorage.inFlightOperations,
      cacheStorageInFlightBytes: cacheStorage.inFlightSaveBytes,
      ...files,
      ...net,
      ...data
    });
  },

  setLogBufferEnabled: (enabled) => setLogBufferEnabled(enabled),

  state: ({state, resetStorages, pushedKeys, newVersion, oldVersion, userId, accountNumber, common, refetchStorages}) => {
    // if(haveState) {
    //   return;
    // }

    log('got state', accountNumber, state, pushedKeys);

    const appStateManager = appManagersManager.stateManagersByAccount[accountNumber];
    appStateManager.userId = userId;
    appStateManager.newVersion = newVersion;
    appStateManager.oldVersion = oldVersion;

    // * a tab that knows of a new version the account's updates started without (the tab that started them could
    // * not read the state, or came first with nothing new): the version's message comes now
    if(newVersion) {
      callbackify(appManagersManager.getManagersByAccount(), (managers) => {
        managers[accountNumber]?.apiUpdatesManager.deliverChangelog();
      });
    }

    // * preserve self user
    if(userId && resetStorages.has('users')) {
      resetStorages.set('users', [userId]);
    }

    appStateManager.resetStoragesPromise.resolve({
      storages: resetStorages,
      refetch: refetchStorages,
      callback: async() => {
        const promises: Promise<any>[] = [];

        const map: Map<string, any> = new Map();
        const pushedKeysCombined: string[] = [...pushedKeys];
        if(accountNumber === 1) {
          for(const key in common) {
            map.set(key, common[key as keyof typeof common]);
            pushedKeysCombined.push(key as any); // ! unoptimized, but it's ok for now since it's only one key
          }
        }

        for(const key in state) {
          map.set(key, state[key as keyof typeof state]);
        }

        for(const [key, value] of map) {
          const promise = appStateManager.pushToState(key as any, value, true, !pushedKeysCombined.includes(key));
          promises.push(promise);
        }

        await Promise.all(promises);
      }
    });
    // haveState = true;
  },

  toggleStorages: ({enabled, clearWrite}) => {
    return toggleStorages(enabled, clearWrite);
  },

  // * the snapshots travel the same port ahead of the reply, so they are in place when it resolves
  mirrorAll: ({accountNumber}, source) => {
    return callbackify(appManagersManager.getManagersByAccount(), (managers) => {
      mirrorAccountTo(managers[accountNumber], source);
    });
  },

  event: (payload, source) => {
    log('will redirect event', payload, source);
    port.invokeExceptSource('event', payload, source);
  },

  serviceWorkerOnline: (online) => {
    appManagersManager.isServiceWorkerOnline = online;
  },

  serviceWorkerPort: (payload, source, event) => {
    appManagersManager.onServiceWorkerPort(event);
    port.invokeVoid('receivedServiceMessagePort', undefined, source);
  },

  updateObjectURLPins: (updates, source) => {
    objectUrlRegistry.updateObjectURLPins(updates, source);
  },

  createSharedObjectURL: ({blob, owner}) => {
    return backgroundObjectURLCache.getOrCreate(owner, blob);
  },

  // * Only worker-minted URLs (or non-blob strings) may be adopted here: a
  // * blob URL minted by a tab dies with that tab while the registry would
  // * keep serving it to the others.
  setSharedObjectURL: ({url, owner}, source) => {
    const {previousUrl} = backgroundObjectURLCache.adopt(owner, url);
    port.invokeExceptSource('sharedObjectURLUpdated', {owner, previousUrl, url}, source);
  },

  releaseSharedObjectURL: ({url, owner}) => {
    backgroundObjectURLCache.delete(owner, url);
  },

  setInterval: (timeout, source) => {
    return tabIntervals.set(timeout, source);
  },

  clearInterval: (intervalId, source) => {
    tabIntervals.clear(intervalId, source);
  },

  terminate: () => {
    selfTerminate();
  },

  toggleUsingPasscode: async(payload, source) => {
    await whileChangingPasscode(async() => {
      const encryptionKey = payload.isUsingPasscode ? await importEncryptionKey(payload.encryptionKey) : undefined;
      DeferredIsUsingPasscode.resolveDeferred(payload.isUsingPasscode);
      // * when disabling, the old key stays until everything is decrypted - a store nobody has opened
      // * yet still has to be read with it
      if(payload.isUsingPasscode) {
        EncryptionKeyStore.save(encryptionKey);
      }

      await Promise.all([
        AppStorage.toggleEncryptedForAll(payload.isUsingPasscode),
        payload.isUsingPasscode ?
          sessionStorage.encryptEncryptable() :
          sessionStorage.decryptEncryptable()
      ]);

      if(!payload.isUsingPasscode) {
        EncryptionKeyStore.save(null);
      }
    });

    pushSingleManager.registerAgain();

    await port.invokeExceptSourceAsync('toggleUsingPasscode', payload, source);

    autoLockControls.setIsLocked(false);
  },

  changePasscode: async({toStore, encryptionKey: encryptionKeyBytes}, source) => {
    await whileChangingPasscode(async() => {
      const encryptionKey = await importEncryptionKey(encryptionKeyBytes);
      await commonStateStorage.set({passcode: toStore});

      // * the storages have to be read while the old key is still around, the ones that were never
      // * opened would otherwise stay encrypted with it and become unreadable
      await Promise.all([
        AppStorage.loadEncryptedForAll(),
        sessionStorage.loadEncryptable()
      ]);

      EncryptionKeyStore.save(encryptionKey);
      await Promise.all([
        AppStorage.reEncryptEncrypted(),
        sessionStorage.reEncryptEncryptable()
      ]);
    });

    await port.invokeExceptSourceAsync('saveEncryptionKey', encryptionKeyBytes, source);
  },

  isLocked: async(_, source) => {
    const isUsingPasscode = await DeferredIsUsingPasscode.isUsingPasscode();
    if(isUsingPasscode) {
      if(!autoLockControls.isLocked()) {
        await port.invoke('saveEncryptionKey', await exportEncryptionKey(await EncryptionKeyStore.get()), undefined, source);
      }
      return autoLockControls.isLocked();
    }

    return false;
  },

  toggleLockOthers: (value, source) => {
    autoLockControls.setIsLocked(value);
    port.invokeExceptSource('toggleLock', value, source);
  },

  saveEncryptionKey: async(payload, source) => {
    EncryptionKeyStore.save(await importEncryptionKey(payload));
    autoLockControls.setIsLocked(false);
    await port.invokeExceptSourceAsync('saveEncryptionKey', payload, source);
  },

  localStorageEncryptedProxy: (payload) => {
    return sessionStorage.encryptedStorageProxy(payload.type, ...payload.args);
  },

  toggleCacheStorage: async(enabled: boolean, source) => {
    CacheStorageController.temporarilyToggle(enabled);
    await port.invokeExceptSourceAsync('toggleCacheStorage', enabled, source);
  },

  // * and the other tabs: what they have open of the caches cleared is of caches deleted, where nothing they save stays
  resetEncryptableCacheStorages: async(_, source) => {
    CacheStorageController.resetOpenEncryptableCacheStorages();
    await port.invokeExceptSourceAsync('resetEncryptableCacheStorages', undefined, source);
  },

  forceLogout: async() => {
    await ApiManager.forceLogOutAll();
  },

  toggleUninteruptableActivity: ({activity, active}, source) => {
    autoLockControls.toggleUninteruptableActivity(source, activity, active);
  },

  singleManager: (payload) => {
    const manager = singleManagers[payload.name];
    // @ts-ignore
    return manager[payload.method](...payload.args);
  },

  disableCacheStoragesByNames: (names) => {
    CacheStorageController.temporarilyToggleByNames(names, false);
  },

  enableCacheStoragesByNames: (names) => {
    CacheStorageController.temporarilyToggleByNames(names, true);
  },

  resetOpenCacheStoragesByNames: (names) => {
    CacheStorageController.resetOpenStoragesByNames(names);
  }

  // socketProxy: (task) => {
  //   const socketTask = task.payload;
  //   const id = socketTask.id;

  //   const socketProxied = socketsProxied.get(id);
  //   if(socketTask.type === 'message') {
  //     socketProxied.dispatchEvent('message', socketTask.payload);
  //   } else if(socketTask.type === 'open') {
  //     socketProxied.dispatchEvent('open');
  //   } else if(socketTask.type === 'close') {
  //     socketProxied.dispatchEvent('close');
  //     socketsProxied.delete(id);
  //   }
  // },
});

log('MTProto start');

appManagersManager.start();
appManagersManager.getManagersByAccount();
appTabsManager.start();

let isFirst = true;

/**
 * Turning the passcode on, off or changing it. The keys of the notifications not read yet go: kept encrypted with the
 * passcode on and in the clear with it off, those of before would not be read
 */
function whileChangingPasscode(change: () => Promise<void>) {
  return announcePasscodeChange(mainBroadcastChannel, async() => {
    resetPendingNotifications();
    await change();
  });
}

const autoLockControls = useAutoLock({
  onLock: () => {
    mainBroadcastChannel.emitVoid('reload');
    selfTerminate();
  },
  getPort: () => port
});

// * another worker of the site turns the passcode on, changes it or turns it off: this one writes nothing more - the
// * keys of the accounts in the clear among what it read at its start - and answers no tab with what it knew (a tab
// * asking now waits), and once that worker is done its tabs end it and start again with what is stored
listenPasscodeChangesElsewhere(mainBroadcastChannel, {
  onChanging: () => {
    toggleStorages(false, true);
    DeferredIsUsingPasscode.resetDeferred();
    EncryptionKeyStore.resetDeferred();
    autoLockControls.setIsLocked(true);
  },
  onChanged: () => {
    isRetired = true;
    port.invokeVoid('passcodeChangedElsewhere', undefined);
  }
});

// * every tab of the site starts again (a lock above all, from a tab or another worker's auto-lock), and whoever
// * asks takes down its own worker only - the site may have more, a SharedWorker is one per URL (`makeWorkerURL`).
// * This one goes too, not waiting for its last tab to leave: a tab that came back to it meanwhile would find it
// * unlocked and be handed the passcode's key. Locked at once, it tells its tabs first - a page reloading by the same
// * message may have got here before it, and would wait for it for good - and those still coming in the moment left
let closingForReload = false;
mainBroadcastChannel.on('reload', (payload) => {
  if(!isReloadForThisBuild(payload) || closingForReload) {
    return;
  }

  closingForReload = true;
  autoLockControls.setIsLocked(true);
  port.invokeVoid('workerClosing', undefined);
  // * once what is sent has gone (a microtask later)
  setTimeout(selfTerminate, 0);
});

appTabsManager.onTabStateChange = () => {
  const tabs = appTabsManager.getTabs();
  const areAllIdle = tabs.every((tab) => !!tab.state.idleStartTime);

  autoLockControls.setAreAllIdle(areAllIdle);
  if(!tabs.length && DeferredIsUsingPasscode.isUsingPasscodeUndeferred()) {
    selfTerminate();
  }
};

const onTabConnect = (source: MessageEventSource) => {
  if(closingForReload) {
    port.invokeVoid('workerClosing', undefined, source as MessagePort);
    return;
  }

  objectUrlRegistry.registerSource(source);
  appTabsManager.addTab(source);
  if(isRetired) {
    port.invokeVoid('passcodeChangedElsewhere', undefined, source);
    return;
  }

  if(isFirst) {
    isFirst = false;
    resetPendingNotifications();
  } else {
    callbackify(appManagersManager.getManagersByAccount(), (managers) => {
      for(const key in managers) {
        mirrorAccountTo(managers[key as any as ActiveAccountNumber], source);
      }
    });
  }
};

// * snapshots of one account's mirrors for one tab: on connect, and when the tab switches to that account
function mirrorAccountTo(
  managers: Awaited<ReturnType<typeof appManagersManager.getManagersByAccount>>[ActiveAccountNumber],
  source: MessageEventSource
) {
  managers.thumbsStorage.mirrorAll(source);
  managers.appPeersManager.mirrorAllPeers(source);
  managers.appMessagesManager.mirrorAllMessages(source);
}

const onTabDisconnect = (source: MessageEventSource) => {
  objectUrlRegistry.releaseSource(source);
  tabIntervals.releaseSource(source);
  appTabsManager.deleteTab(source);
  autoLockControls.removeTab(source);
};

// Auto-listen only when actually running inside a Worker context.
// In Modes.noWorker the proxy imports this module and drives connectInProcessTab
// manually; falling through to listenMessagePort's else-branch would attach
// `self` (the window) as a port and intercept unrelated window.postMessage.
if(IS_WORKER) {
  listenMessagePort(port, onTabConnect, onTabDisconnect);
}

// Used by apiManagerProxy in Modes.noWorker: feed it one end of a MessageChannel
// whose other end is attached to the proxy. Mirrors the SharedWorker `connect`
// flow but for an in-realm port pair.
export function connectInProcessTab(p: MessagePort) {
  port.attachListenPort(p);
  port.attachSendPort(p);
  p.start?.();
  onTabConnect(p as any);
}


function selfTerminate() {
  resetSharedObjectURLCaches();
  objectUrlRegistry.dispose();
  if(typeof(SharedWorkerGlobalScope) !== 'undefined') {
    self.close();
  }
}
