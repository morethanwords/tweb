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
import makeError from '@helpers/makeError';
import deferredPromise from '@helpers/cancellablePromise';
import Modes from '@config/modes';
import {IS_SANDBOX_PAGE} from '@config/debug';
import {IS_WORKER} from '@helpers/context';
import {ActiveAccountNumber} from '@lib/accounts/types';
import commonStateStorage, {listenSettingsWrittenElsewhere, PASSCODE_ENABLED_KEY, readIsUsingPasscode, readSettingsWrittenSince, resetPendingNotifications} from '@lib/commonStateStorage';
import DeferredIsUsingPasscode from '@lib/passcode/deferredIsUsingPasscode';
import AppStorage from '@lib/storage';
import {AppStoragesManager} from '@appManagers/appStoragesManager';
import EncryptionKeyStore, {exportEncryptionKey, importEncryptionKey} from '@lib/passcode/keyStore';
import sessionStorage from '@lib/sessionStorage';
import CacheStorageController from '@lib/files/cacheStorage';
import {ApiManager, closeSignOuts, whenSignOutsLetGo} from '@appManagers/apiManager';
import {useAutoLock} from '@lib/mainWorker/useAutoLock';
import pushSingleManager from '@appManagers/pushSingleManager';
import {createBroadcastChannelWrapper} from '@lib/broadcastChannelWrapper';
import {announcePasscodeChange, isReloadForThisBuild, listenPasscodeChangesElsewhere, listenSlotsMovedElsewhere, MainBroadcastChannelEvents, trackPasscodeChanges, unversionedMainBroadcastChannelName} from '@config/broadcastChannel';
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

// * another worker of the site changed the passcode, or moved the slots: this one holds nothing of it any more, and a
// * tab that connects still is sent to start again, with a worker of its own - told what its tabs were (`retire`)
let retiredWith: 'passcodeChangedElsewhere' | 'slotsMovedElsewhere';

function retire(tell: typeof retiredWith) {
  retiredWith = tell;
  port.invokeVoid(tell, undefined);
}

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

  state: ({state, resetStorages, pushedKeys, newVersion, oldVersion, userId, accountNumber, common, settingsChange}) => {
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
          // * of the settings, only what the start filled in or moved: a tab of another worker of the site may have
          // * changed them since they were read for it
          const promise = appStateManager.pushToState(key as any, value, true, !pushedKeysCombined.includes(key), settingsChange);
          promises.push(promise);
        }

        // * what other workers of the site wrote of the settings since the tab read them, before this one listened:
        // * taken, and shown to the tabs, as soon as it is read - the settings are in already, for every account
        if(accountNumber === 1 && settingsChange?.from) {
          readSettingsWrittenSince(settingsChange.from.settings).then((written) => {
            appStateManager.takeSettingsWrittenElsewhere(written);
          }, (err) => log.error('settings written since', err));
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

  toggleUsingPasscode: (payload, source) => answerPasscodeChange(async() => {
    // * whether it is on says where the accounts are kept to whoever reads them (`whilePasscodeStays`): it is on before
    // * anything is encrypted and off once everything is decrypted - stopped half way, what is left in the clear is
    // * encrypted at the next start (`encryptLeftovers`). Set as the tab would set it, for the account it is on, by the
    // * one write that turns it (`turnPasscode`), and on the disk before the change is done: this worker may close right
    // * after it (`selfTerminate`)
    const setIsUsingPasscode = () => commonStateStorage.turnPasscode(
      payload.isUsingPasscode,
      () => appManagersManager.stateManagersByAccount[payload.accountNumber].setByKey(PASSCODE_ENABLED_KEY, payload.isUsingPasscode)
    );

    await whileChangingPasscode(async() => {
      // * already as asked (two tabs turned it on, say): turned on again, the plain copy of the accounts' slots -
      // * emptied the first time - would go over the encrypted one. Nor when it cannot be read: what this writes would
      // * not reach the disk, the accounts moved all the same. Nothing is changed
      const isUsingPasscode = await readIsUsingPasscode();
      if(isUsingPasscode === undefined || isUsingPasscode === payload.isUsingPasscode) {
        throw makeError('CANCELED');
      }

      const encryptionKey = payload.isUsingPasscode ? await importEncryptionKey(payload.encryptionKey) : undefined;
      // * the accounts are moved out of the encrypted store as it is kept, read anew: read before anything changes, so
      // * that a store that cannot be read stops the change here
      if(!payload.isUsingPasscode) {
        await sessionStorage.loadEncryptable();
      }

      // * who is in the slots as this client keeps them, before Web A sees them again
      const slots = payload.isUsingPasscode ? undefined : await AppStoragesManager.readSlotsBeforeDecrypting();
      if(payload.isUsingPasscode) {
        // * as Web A last sees the slots: still in the clear, while this worker reads them there
        await AppStoragesManager.settleBotStoresOfEverySlot();
        // * what checks the passcode goes with the change it is for, and before the setting that asks for it
        await commonStateStorage.set({passcode: payload.toStore});
        await setIsUsingPasscode();
      }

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
        // * as Web A first sees the slots again: what was kept with the passcode on goes with its user from now on. Before
        // * the setting says it is off: it goes off with the stores marked (unless marking them failed) - a worker stopped
        // * before that starts again with it on
        await AppStoragesManager.settleBotStoresOfEverySlot(slots);
        EncryptionKeyStore.save(null);
        await setIsUsingPasscode();
      }
    });

    pushSingleManager.registerAgain();

    await tellOtherTabs(() => port.invokeExceptSourceAsync('toggleUsingPasscode', payload, source));

    unlock();
  }),

  changePasscode: ({toStore, encryptionKey: encryptionKeyBytes}, source) => answerPasscodeChange(async() => {
    await whileChangingPasscode(async() => {
      const encryptionKey = await importEncryptionKey(encryptionKeyBytes);

      // * the accounts' records are written over what is kept: none goes between the read with the old key and the
      // * write with the new one
      await sessionStorage.whileKeyChanges(async() => {
        // * the storages have to be read while the old key is still around, the ones that were never
        // * opened would otherwise stay encrypted with it and become unreadable
        await Promise.all([
          AppStorage.loadEncryptedForAll(),
          sessionStorage.loadEncryptable()
        ]);

        // * once they are read: a change that fails reading them leaves the passcode they open with
        await commonStateStorage.set({passcode: toStore});
        EncryptionKeyStore.save(encryptionKey);
        await Promise.all([
          AppStorage.reEncryptEncrypted(),
          sessionStorage.reEncryptEncryptable()
        ]);
      });
    });

    await tellOtherTabs(() => port.invokeExceptSourceAsync('saveEncryptionKey', encryptionKeyBytes, source));
  }),

  isLocked: async(_, source) => {
    const isUsingPasscode = await DeferredIsUsingPasscode.isUsingPasscode();
    if(isUsingPasscode) {
      if(!autoLockControls.isLocked()) {
        const encryptionKey = await exportEncryptionKey(await EncryptionKeyStore.get());
        // * not if it locked meanwhile (closing, say)
        if(!autoLockControls.isLocked()) {
          await port.invoke('saveEncryptionKey', encryptionKey, undefined, source);
        }
      }
      return autoLockControls.isLocked();
    }

    return false;
  },

  toggleLockOthers: (value, source) => {
    if(value) autoLockControls.setIsLocked(true);
    else unlock();
    port.invokeExceptSource('toggleLock', value, source);
  },

  saveEncryptionKey: async(payload, source) => {
    const encryptionKey = await importEncryptionKey(payload);
    // * a closing worker takes no key: a change of the passcode it lets finish reads with the one it has
    if(closingForReload.isFulfilled) {
      throw makeError('CANCELED');
    }

    EncryptionKeyStore.save(encryptionKey);
    unlock();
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

// * the tabs' changes of the passcode this worker makes, from their asking till they are answered
const passcodeChanges = trackPasscodeChanges();

/**
 * A tab turns the passcode on, off or changes it: this worker does not close till the change is done and the tab is
 * answered (`selfTerminate`), and begins none once it is closing - the site starts again, and the tab goes with it
 */
function answerPasscodeChange<T>(change: () => Promise<T>): Promise<T> {
  if(passcodeChanges.isLetGo()) {
    return Promise.reject(makeError('CANCELED'));
  }

  return passcodeChanges.add(change());
}

/**
 * The worker's other tabs told of a change it made (`tell`, with its key): not by a worker that closes or retires -
 * every tab starts again anyway, and a closing one, locked, hands no key out - nor waited for once it does
 */
function tellOtherTabs(tell: () => Promise<unknown>) {
  return passcodeChanges.tell(tell);
}

/**
 * Turning the passcode on, off or changing it. The keys of the notifications not read yet go: kept encrypted with the
 * passcode on and in the clear with it off, those of before would not be read
 */
// * the changes still waiting for their turn as the worker closes or retires are not made (`passcodeChanges.letGo`)
function whileChangingPasscode(change: () => Promise<void>) {
  return announcePasscodeChange(mainBroadcastChannel, async() => {
    resetPendingNotifications();
    await change();
  }, passcodeChanges.signal);
}

const autoLockControls = useAutoLock({
  onLock: () => {
    mainBroadcastChannel.emitVoid('reload');
    // * as the others: a channel does not hear what it sends itself
    closeForReload();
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
    retire('passcodeChangedElsewhere');
  }
});

// * another worker of the site has signed an account out and moved the slots after it: this one holds its accounts by
// * the slots' numbers as they were, and would write one's keys and what is kept of it into another's slot. What it
// * has under way there goes to its end - a sign-out finds its slot by its session - and begins no more, a change of
// * the passcode still waiting for its turn is not made, then it reads and writes nothing, and its tabs start again,
// * each with its account wherever it is now (one that connects later starts again too)
let slotsMovedElsewhere = false;
listenSlotsMovedElsewhere(mainBroadcastChannel, () => {
  if(slotsMovedElsewhere || retiredWith || closingForReload.isFulfilled) {
    return;
  }

  slotsMovedElsewhere = true;
  // * a change of the passcode would carry the slots as this worker read them into what it writes
  passcodeChanges.letGo();
  // * its sign-outs under way first, then as it closes: one begun meanwhile is not cut half way
  whenSignOutsLetGo().then(() => callbackify(whenNothingIsCut(), () => {
    // * closing meanwhile, or retired, its tabs are told so
    if(retiredWith || closingForReload.isFulfilled) {
      return;
    }

    toggleStorages(false, true);
    retire('slotsMovedElsewhere');
  }));
});

// * a setting changed in a tab of another worker of the site: this one's tabs show it too. The settings are kept for all
// * the accounts, the first one's state holds them
listenSettingsWrittenElsewhere((written) => {
  appManagersManager.stateManagersByAccount[1].takeSettingsWrittenElsewhere(written);
});

// * every tab of the site starts again (a lock above all, from a tab or another worker's auto-lock), and whoever
// * asks takes down its own worker only - the site may have more, a SharedWorker is one per URL (`makeWorkerURL`).
// * This one goes too, not waiting for its last tab to leave: a tab that came back to it meanwhile would find it
// * unlocked and be handed the passcode's key. Locked at once and for good, it tells its tabs first - a page
// * reloading by the same message may have got here before it, and would wait for it for good - and those still
// * coming in the moment left. A passcode change it makes is let finish first: told now, a page would start again
// * only to come back to it, and what the change moves would be left half way
const closingForReload = deferredPromise<void>();
let toldClosing = false;
mainBroadcastChannel.on('reload', (payload) => {
  if(isReloadForThisBuild(payload)) {
    closeForReload();
  }
});

function closeForReload() {
  if(closingForReload.isFulfilled) {
    return;
  }

  closingForReload.resolve();
  passcodeChanges.letGo();
  autoLockControls.setIsLocked(true);
  callbackify(whenNothingIsCut(), () => {
    toldClosing = true;
    port.invokeVoid('workerClosing', undefined);
    // * once what is sent has gone (a microtask later)
    setTimeout(selfTerminate, 0);
  });
}

function unlock() {
  if(!closingForReload.isFulfilled) {
    autoLockControls.setIsLocked(false);
  }
}

appTabsManager.onTabStateChange = () => {
  const tabs = appTabsManager.getTabs();
  const areAllIdle = tabs.every((tab) => !!tab.state.idleStartTime);

  autoLockControls.setAreAllIdle(areAllIdle);
  if(!tabs.length && DeferredIsUsingPasscode.isUsingPasscodeUndeferred()) {
    selfTerminate();
  }
};

const onTabConnect = (source: MessageEventSource) => {
  if(closingForReload.isFulfilled) {
    toldClosing && port.invokeVoid('workerClosing', undefined, source as MessagePort);
    return;
  }

  objectUrlRegistry.registerSource(source);
  appTabsManager.addTab(source);
  if(retiredWith) {
    port.invokeVoid(retiredWith, undefined, source);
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


/**
 * What closing would cut half way, till it is done: the passcode changes this worker makes, and its sign-outs moving
 * the slots - none begins from now on (nothing to wait for: undefined)
 */
function whenNothingIsCut() {
  const underWay = [passcodeChanges.whenDone(), closeSignOuts()].filter(Boolean);
  return underWay.length ? Promise.all(underWay) : undefined;
}

function selfTerminate() {
  // * not half way through a passcode change or moving the slots: what they move would be left half moved. It closes as
  // * for a reload, once they are done
  if(whenNothingIsCut()) {
    closeForReload();
    return;
  }

  resetSharedObjectURLCaches();
  objectUrlRegistry.dispose();
  if(typeof(SharedWorkerGlobalScope) !== 'undefined') {
    self.close();
  }
}
