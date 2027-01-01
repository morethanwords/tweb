import '@lib/polyfill';
import '@helpers/peerIdPolyfill';

import cryptoWorker from '@lib/crypto/cryptoMessagePort';
import {setEnvironment} from '@environment/utils';
import transportController from '@lib/mtproto/transports/controller';
import MTProtoMessagePort from '@lib/mainWorker/mainMessagePort';
import appManagersManager from '@appManagers/appManagersManager';
import type {Managers} from '@appManagers/createManagers';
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
import {isFlagInURL} from '@config/flags';
import MTPNetworker from '@lib/mtproto/networker';
import {IS_SANDBOX_PAGE} from '@config/debug';
import {IS_WORKER} from '@helpers/context';
import {ActiveAccountNumber} from '@lib/accounts/types';
import commonStateStorage, {listenSettingsWrittenElsewhere, PASSCODE_ENABLED_KEY, readIsUsingPasscode, resetPendingNotifications} from '@lib/commonStateStorage';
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
import {announceLock, announcePasscodeChange, isReloadForThisBuild, listenPasscodeChangesElsewhere, listenSlotsMovedElsewhere, MainBroadcastChannelEvents, trackPasscodeChanges, unversionedMainBroadcastChannelName} from '@config/broadcastChannel';
import objectUrlRegistry from '@lib/mainWorker/objectUrlRegistry';
import SharedObjectUrlCache, {getSharedObjectURLCacheStats, resetSharedObjectURLCaches} from '@lib/mainWorker/sharedObjectUrlCache';
import TabIntervals from '@lib/mainWorker/tabIntervals';
import anonymize, {maskedFile} from '@lib/debug/langShotsAnonymize';
import fallbackAnswer from '@lib/debug/langShotsFallback';
import {NetworkerFactory} from '@appManagers/networkerFactory';


const log = logger('MTPROTO');

// Dialog and history reads can themselves send delivery receipts before the page installs its manager stubs.
if((import.meta.env.DEV || import.meta.env.VITE_PREVIEW) && isFlagInURL('langShotsReadOnly')) {
  const allowed = new Set([
    // A media DC can require the existing session's authorization before a file read.
    'auth.exportAuthorization', 'auth.importAuthorization',
    'account.getAccountTTL', 'account.getAuthorizations', 'account.getAutoDownloadSettings', 'account.getAutoSaveSettings',
    'account.getBusinessChatLinks', 'account.getChatThemes', 'account.getConnectedBots', 'account.getContactSignUpNotification',
    'account.getContentSettings', 'account.getDefaultEmojiStatuses', 'account.getDefaultGroupPhotoEmojis',
    'account.getDefaultProfilePhotoEmojis', 'account.getGlobalPrivacySettings', 'account.getNotifyExceptions',
    'account.getNotifySettings', 'account.getPasskeys', 'account.getPassword', 'account.getPrivacy', 'account.getReactionsNotifySettings',
    'account.getRecentEmojiStatuses', 'account.getSavedMusicIds', 'account.getSavedRingtones', 'account.getThemes',
    'account.getUniqueGiftChatThemes', 'account.getWallPapers', 'account.getWebAuthorizations',
    'aicompose.getTones', 'bots.getBotInfo', 'bots.getBotRecommendations', 'channels.getAdminedPublicChannels', 'channels.getChannelRecommendations', 'channels.getChannels',
    'channels.getFullChannel', 'channels.getGroupsForDiscussion', 'channels.getMessages', 'channels.getParticipant', 'channels.getParticipants', 'channels.getSendAs',
    'chatlists.getChatlistUpdates', 'chatlists.getExportedInvites', 'communities.getJoinedCommunities',
    'contacts.getBirthdays', 'contacts.getBlocked', 'contacts.getContacts', 'contacts.getStatuses', 'contacts.getTopPeers',
    'contacts.resolveUsername', 'contacts.search', 'ephemeral.getWelcomeMessages', 'help.getAppConfig', 'help.getCdnConfig', 'help.getConfig', 'help.getCountriesList',
    'help.getNearestDc', 'help.getPeerColors', 'help.getPeerProfileColors', 'help.getPremiumPromo', 'help.getPromoData',
    'help.getTimezonesList', 'langpack.getDifference', 'langpack.getLangPack', 'langpack.getLanguage', 'langpack.getLanguages',
    'langpack.getStrings', 'messages.getAdminsWithInvites', 'messages.getAllDrafts', 'messages.getAllStickers', 'messages.getArchivedStickers', 'messages.getAttachMenuBots',
    'messages.getAvailableEffects', 'messages.getAvailableReactions', 'messages.getChats', 'messages.getCommonChats',
    'messages.getCustomEmojiDocuments', 'messages.getDefaultHistoryTTL', 'messages.getDefaultTagReactions', 'messages.getDialogFilters',
    'messages.getDialogUnreadMarks', 'messages.getDialogs', 'messages.getDiscussionMessage', 'messages.getEmojiGroups',
    'messages.getEmojiKeywords', 'messages.getEmojiKeywordsDifference', 'messages.getEmojiKeywordsLanguages', 'messages.getEmojiStickers',
    'messages.getEmojiStickerGroups', 'messages.getExportedChatInvites', 'messages.getFavedStickers', 'messages.getFeaturedEmojiStickers', 'messages.getFeaturedStickers', 'messages.getForumTopics',
    'messages.getForumTopicsByID', 'messages.getFullChat', 'messages.getHistory', 'messages.getMessages', 'messages.getMessagesReactions',
    'messages.getOutboxReadDate', 'messages.getPaidReactionPrivacy', 'messages.getPeerDialogs', 'messages.getPeerSettings', 'messages.getPinnedDialogs',
    'messages.getPinnedSavedDialogs', 'messages.getQuickReplies', 'messages.getRecentReactions', 'messages.getRecentStickers',
    'messages.getReplies', 'messages.getSavedDialogs', 'messages.getSavedGifs', 'messages.getSavedHistory', 'messages.getSavedReactionTags',
    'messages.getScheduledHistory', 'messages.getScheduledMessages', 'messages.getSearchCounters', 'messages.getSearchResultsCalendar', 'messages.getSponsoredMessages',
    'messages.getStickerSet', 'messages.getStickers',
    'messages.getSuggestedDialogFilters', 'messages.getTopReactions', 'messages.getTranscriptionLangs', 'messages.getTranscriptionModels',
    'messages.search', 'messages.searchGlobal', 'payments.getPremiumGiftCodeOptions', 'payments.getSavedStarGifts',
    'payments.getStarGiftCollections', 'payments.getStarGifts', 'payments.getStarsStatus', 'payments.getStarsTopupOptions', 'payments.getStarsTransactions',
    'phone.getCallConfig', 'photos.getUserPhotos', 'premium.getBoostsList', 'premium.getBoostsStatus', 'stories.getAlbums', 'stories.getAllReadPeerStories', 'stories.getAllStories', 'stories.getPeerMaxIDs',
    'stories.getPeerStories', 'stories.getPinnedStories', 'stories.getStoriesArchive', 'stories.getStoriesByID', 'stories.searchPosts',
    'updates.getChannelDifference', 'updates.getDifference', 'updates.getState', 'upload.getCdnFile', 'upload.getCdnFileHashes',
    'upload.getFile', 'upload.getFileHashes', 'upload.getWebFile', 'users.getFullUser', 'users.getRequirementsToContact',
    'users.getSavedMusic', 'users.getUsers', 'wallet.getState'
  ]);
  // * what the server sends unasked names people too
  const {setUpdatesProcessor} = NetworkerFactory.prototype;
  NetworkerFactory.prototype.setUpdatesProcessor = function(callback) {
    return setUpdatesProcessor.call(this, (obj: any) => callback(anonymize(obj)));
  };

  const send = MTPNetworker.prototype.wrapApiCall;
  MTPNetworker.prototype.wrapApiCall = function(method, params, options) {
    const masked = maskedFile(method, params);
    if(masked) return Promise.resolve(masked as any);
    if(Modes.test && allowed.has(method)) {
      return send.call(this, method, params, options).then(anonymize, (err: ApiError) => {
        const answer = (err as any)?.type === 'RPC_CALL_FAIL' && fallbackAnswer(method, params);
        if(!answer) throw err;
        console.info('[langshots] answered for the server:', method);
        return answer;
      });
    }
    console.info('[langshots] blocked in worker:', method);
    return Promise.resolve(method === 'messages.receivedMessages' ? [] : undefined);
  };
}

// isMaster=false so the non-master singleton lookup is right when this module is imported into the main thread under Modes.noWorker (else MTProtoMessagePort.MASTER_INSTANCE would be overwritten)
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

    // a sandbox runs on fixtures with no session: nothing there may reach Telegram, so no transport probing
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

    // never force creation from a diagnostic: only accounts whose managers are up
    const managersByAccount = appManagersManager.getReadyManagersByAccount();
    for(const accountNumber in managersByAccount) {
      const managers = managersByAccount[+accountNumber as ActiveAccountNumber];
      if(!managers) continue;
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

  state: ({state, resetStorages, unreadable, pushedKeys, newVersion, oldVersion, userId, accountNumber, common, settingsChange}) => {
    log('got state', accountNumber, state, pushedKeys);

    const appStateManager = appManagersManager.stateManagersByAccount[accountNumber];
    appStateManager.newVersion = newVersion;
    appStateManager.oldVersion = oldVersion;

    if(newVersion) {
      appManagersManager.forEachMadeAccount((managers, madeAccountNumber) => {
        madeAccountNumber === accountNumber && managers.apiUpdatesManager.deliverChangelog();
      });
    }

    if(userId && resetStorages.has('users')) {
      resetStorages.set('users', [userId]);
    }

    // of the shared settings the first slot's state holds, only what the start filled in or moved is written: a tab of another worker of the site may have changed them since
    if(accountNumber === 1) {
      appManagersManager.setSharedSettings(common, settingsChange);
    }

    const reset = {
      storages: resetStorages,
      unreadable,
      callback: async() => {
        const promises: Promise<any>[] = [];
        for(const key in state) {
          const promise = appStateManager.pushToState(key as keyof typeof state, state[key as keyof typeof state], true, !pushedKeys.has(key as keyof typeof state));
          promises.push(promise);
        }

        await Promise.all(promises);
      }
    };

    appManagersManager.setAccountState(accountNumber, userId, reset);
  },

  toggleStorages: ({enabled, clearWrite}) => {
    return toggleStorages(enabled, clearWrite);
  },

  // the snapshots travel the same port ahead of the reply, so they are in place when it resolves
  mirrorAll: ({accountNumber}, source) => {
    return appManagersManager.withAccountManagers(accountNumber, (managers) => {
      mirrorAccountTo(managers, source);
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

  // only worker-minted URLs (or non-blob strings) may be adopted here: a tab-minted blob URL dies with that tab while the registry would keep serving it to the others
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

  // only for a lock, which this worker may have come too late to hear
  leave: (_, source) => {
    closeForLock();
    onTabDisconnect(source);
  },

  toggleUsingPasscode: (payload, source) => answerPasscodeChange(async() => {
    // set as the tab would set it, for the account it is on, by the one write that turns it (`turnPasscode`), and on the disk before the change is done: this worker may close right after (`selfTerminate`). On before anything is encrypted and off once everything is decrypted - stopped half way, what is left in the clear is encrypted at the next start (`encryptLeftovers`)
    const setIsUsingPasscode = () => commonStateStorage.turnPasscode(
      payload.isUsingPasscode,
      () => appManagersManager.stateManagersByAccount[payload.accountNumber].setByKey(PASSCODE_ENABLED_KEY, payload.isUsingPasscode)
    );

    await whileChangingPasscode(async() => {
      // already as asked (two tabs turned it on): turned on again, the plain copy of the slots - emptied the first time - would go over the encrypted one. Nor when it cannot be read: what this writes would not reach the disk, the accounts moved all the same. Nothing is changed
      const isUsingPasscode = await readIsUsingPasscode();
      if(isUsingPasscode === undefined || isUsingPasscode === payload.isUsingPasscode) {
        throw makeError('CANCELED');
      }

      const encryptionKey = payload.isUsingPasscode && payload.encryptionKey ? await importEncryptionKey(payload.encryptionKey) : undefined;
      // read before anything changes, so a store that cannot be read stops the change here
      if(!payload.isUsingPasscode) {
        await Promise.all([
          sessionStorage.loadEncryptable(),
          AppStorage.reloadSharedEncryptedForAll()
        ]);
      }

      const slots = payload.isUsingPasscode ? undefined : await AppStoragesManager.readSlotsBeforeDecrypting();
      if(payload.isUsingPasscode) {
        await AppStoragesManager.settleBotStoresOfEverySlot();
        // what checks the passcode goes with the change it is for, and before the setting that asks for it
        await commonStateStorage.set({passcode: payload.toStore});
        await setIsUsingPasscode();
      }

      DeferredIsUsingPasscode.resolveDeferred(payload.isUsingPasscode);
      // when disabling, the old key stays until everything is decrypted: a store nobody has opened yet still has to be read with it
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
        // before the setting says it is off: it goes off with the stores marked (unless marking failed), so a worker stopped before that starts again with it on
        await AppStoragesManager.settleBotStoresOfEverySlot(slots);
        EncryptionKeyStore.save();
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

      // the accounts' records are written over what is kept: none goes between the read with the old key and the write with the new one
      await sessionStorage.whileKeyChanges(async() => {
        // read while the old key is around, or the never-opened storages would stay encrypted with it and become unreadable
        await Promise.all([
          AppStorage.loadEncryptedForAll(),
          sessionStorage.loadEncryptable()
        ]);

        // set only once they are read: a change that fails reading them leaves the passcode they open with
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
        const key = await EncryptionKeyStore.get();
        const encryptionKey = key ? await exportEncryptionKey(key) : undefined;
        if(encryptionKey && !autoLockControls.isLocked()) {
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
    // a closing worker takes no key: a change of the passcode it lets finish reads with the one it has
    if(isClosing()) {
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

  // Reset handles in other tabs too. Writes through a handle to a deleted cache never reach the replacement cache.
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
});

log('MTProto start');

appManagersManager.start();
appTabsManager.start();

let isFirst = true;

const passcodeChanges = trackPasscodeChanges();

/** A tab turns the passcode on, off or changes it: this worker does not close till the change is done and the tab is answered (`selfTerminate`), and begins none once it is closing */
function answerPasscodeChange<T>(change: () => Promise<T>): Promise<T> {
  if(passcodeChanges.isLetGo()) {
    return Promise.reject(makeError('CANCELED'));
  }

  return passcodeChanges.add(change());
}

/** The worker's other tabs told of a change it made (`tell`, with its key): not by a worker that closes or retires, every tab starts again anyway */
function tellOtherTabs(tell: () => Promise<unknown>) {
  return passcodeChanges.tell(tell);
}

/** Turning the passcode on, off or changing it. The keys of the notifications not read yet go: kept encrypted with the passcode on and in the clear with it off, those of before would not be read */
function whileChangingPasscode(change: () => Promise<void>) {
  return announcePasscodeChange(mainBroadcastChannel, async() => {
    resetPendingNotifications();
    await change();
  }, passcodeChanges.signal);
}

const autoLockControls = useAutoLock({
  onLock: () => {
    announceLock(mainBroadcastChannel, self.name);
    // BroadcastChannel skips the sender, so close this worker directly as well.
    closeForLock();
  },
  getPort: () => port
});

// another worker of the site turns the passcode on, changes it or off: this one writes nothing more (the accounts' keys in the clear among what it read at its start) and answers no tab with what it knew; once that worker is done its tabs end this one and start again with what is stored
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

// another worker of the site signed an account out and moved the slots: this one holds its accounts by the old slot numbers and would write one's keys into another's slot. What it has under way goes to its end (a sign-out finds its slot by its session) and begins no more, a pending passcode change is not made, and its tabs start again
let slotsMovedElsewhere = false;
listenSlotsMovedElsewhere(mainBroadcastChannel, () => {
  if(slotsMovedElsewhere || retiredWith || closingForReload.isFulfilled) {
    return;
  }

  slotsMovedElsewhere = true;
  passcodeChanges.letGo();
  whenSignOutsLetGo().then(() => callbackify(whenNothingIsCut(), () => {
    if(retiredWith || closingForReload.isFulfilled) {
      return;
    }

    toggleStorages(false, true);
    retire('slotsMovedElsewhere');
  }));
});

listenSettingsWrittenElsewhere((written) => {
  appManagersManager.stateManagersByAccount[1].takeSettingsWrittenElsewhere(written);
});

// every tab of the site starts again (a lock above all), and whoever asks takes down its own worker only (a SharedWorker is one per URL, `makeWorkerURL`). This one goes too, not waiting for its last tab: one that came back meanwhile would find it unlocked and be handed the passcode's key. Locked at once and for good, it tells its tabs first (a page reloading by the same message may have got here before it and would wait for good). A passcode change it makes is let finish first: what it moves would be left half way
const closingForReload = deferredPromise<void>();
let toldClosing = false;
// * the tabs that stay in their pages save what is typed in them on their way out: a lock waits for that, no longer than this
const LOCK_SAVES_WAIT = 5e3;
let closingForLock = false;
mainBroadcastChannel.on('reload', (payload) => {
  if(payload?.lock) {
    closeForLock();
  } else if(isReloadForThisBuild(payload)) {
    closeForReload();
  }
});

/** Locked at once, and closed when its tabs have left it. None comes back: those of after the lock are on a worker of another name */
function closeForLock() {
  if(closingForLock) {
    return;
  }

  closingForLock = true;
  passcodeChanges.letGo();
  autoLockControls.setIsLocked(true);
  setTimeout(closeForReload, appTabsManager.hasTabs() ? LOCK_SAVES_WAIT : 0);
}

function closeForReload() {
  if(closingForReload.isFulfilled) {
    return;
  }

  closingForReload.resolve();
  passcodeChanges.letGo();
  autoLockControls.setIsLocked(true);
  callbackify(whenNothingIsCut(), () => {
    toldClosing = true;
    appManagersManager.closeThreadedPorts();
    port.invokeVoid('workerClosing', undefined);
    // Give the workerClosing message time to flush before terminating this worker.
    setTimeout(selfTerminate, 0);
  });
}

function isClosing() {
  return closingForLock || closingForReload.isFulfilled;
}

function unlock() {
  if(!isClosing()) {
    autoLockControls.setIsLocked(false);
  }
}

appTabsManager.onTabStateChange = () => {
  const tabs = appTabsManager.getTabs();
  tabs.forEach((tab) => appManagersManager.wantAccount(tab.state.accountNumber as ActiveAccountNumber));
  appManagersManager.forEachMadeAccount((managers, accountNumber) => {
    const states = tabs.map((tab) => tab.state).filter((state) => state.accountNumber === accountNumber);
    managers.filtersStorage.setOpenedPeerIds(states.map(({chatPeerIds}) => chatPeerIds[chatPeerIds.length - 1]).filter(Boolean));
  });
  const areAllIdle = tabs.every((tab) => !!tab.state.idleStartTime);

  autoLockControls.setAreAllIdle(areAllIdle);
  if(!appTabsManager.hasTabs() && DeferredIsUsingPasscode.isUsingPasscodeUndeferred()) {
    // the tabs that have left for a lock are still to be told
    closingForLock ? closeForReload() : selfTerminate();
  }
};

const onTabConnect = (source: MessageEventSource) => {
  if(isClosing()) {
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
    appManagersManager.forEachMadeAccount((managers) => mirrorAccountTo(managers, source));
  }
};

function mirrorAccountTo(
  managers: Managers,
  source: MessageEventSource
) {
  managers.thumbsStorage.mirrorAll(source);
  managers.appPeersManager.mirrorAllPeers(source);
  managers.appMessagesManager.mirrorAllMessages(source);
}

const onTabDisconnect = (source: MessageEventSource) => {
  objectUrlRegistry.releaseSource(source);
  tabIntervals.releaseSource(source);
  const tabId = appTabsManager.getTabs().find((tab) => tab.source === source)?.state.id;
  if(tabId !== undefined) appManagersManager.forEachMadeAccount((managers) => {
    managers.apiFileManager.stopWaitingForTab(tabId);
    managers.apiUpdatesManager.unsubscribeTab(tabId);
  });
  appTabsManager.deleteTab(source);
  autoLockControls.removeTab(source);
};

// Auto-listen only inside a Worker: in Modes.noWorker the proxy imports this module and drives connectInProcessTab, and listenMessagePort's else-branch would attach `self` (the window) as a port and intercept unrelated window.postMessage
if(IS_WORKER) {
  listenMessagePort(port, onTabConnect, onTabDisconnect);
}

export function connectInProcessTab(p: MessagePort) {
  port.attachListenPort(p);
  port.attachSendPort(p);
  p.start?.();
  onTabConnect(p as any);
}


function whenNothingIsCut() {
  const underWay = [passcodeChanges.whenDone(), closeSignOuts()].filter(Boolean);
  return underWay.length ? Promise.all(underWay) : undefined;
}

function selfTerminate() {
  // not half way through a passcode change or moving the slots: what they move would be left half moved. Closes as for a reload once they are done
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
