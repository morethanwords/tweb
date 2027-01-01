import type {ModifyFunctionsToAsync} from '@types';
import {STATE_INIT, type State} from '@config/state';
import type {AvailableReaction, Chat, ChatFull, ChatPhoto, Message, MessagePeerReaction, Reaction, User, UserProfilePhoto} from '@layer';
import type {CryptoMethods} from '@lib/crypto/crypto_methods';
import type ThumbsStorage from '@lib/storages/thumbs';
import type {ThumbStorageMedia} from '@lib/storages/thumbs';
import type {MessagesStorageKey} from '@appManagers/appMessagesManager';
import type {PeerPhotoSize, SavedAvatarURLs} from '@appManagers/appAvatarsManager';
import rootScope, {BroadcastEvents} from '@lib/rootScope';
import webpWorkerController from '@lib/webp/webpWorkerController';
import DEBUG, {IS_PREVIEW, MOUNT_CLASS_TO} from '@config/debug';
import {clearLogBuffer, isLogBufferEnabled} from '@lib/debug/logsBuffer';
import App from '@config/app';
import sessionStorage from '@lib/sessionStorage';
import {noteSiteStartingAgain, noteSiteUnlocked, saveEncryptionKeyForHandoff, writeEncryptionKeyHandoff} from '@lib/passcode/keyHandoff';
import webPushApiManager from '@lib/webPushApiManager';
import {cleanUpLastAccount} from '@lib/accounts/signedOutCleanup';
import ENVIRONMENT from '@environment/index';
import loadStateForAllAccountsOnce, {forgetLoadedStates} from '@appManagers/utils/state/loadState';
import opusDecodeController, {getReceivedOpusMaxSize} from '@lib/opusDecodeController';
import MTProtoMessagePort, {ThreadedWorkerEvents} from '@lib/mainWorker/mainMessagePort';
import cryptoMessagePort from '@lib/crypto/cryptoMessagePort';
import SuperMessagePort, {WORKER_ANSWER_TIMEOUT} from '@lib/superMessagePort';
import IS_SHARED_WORKER_SUPPORTED from '@environment/sharedWorkerSupport';
import {IS_SAFARI} from '@environment/userAgent';
import toggleStorages from '@helpers/toggleStorages';
import idleController from '@helpers/idleController';
import compareTabsByLastUse from '@appManagers/utils/tabs/compareTabsByLastUse';
import ServiceMessagePort, {tellServiceWorker} from '@lib/serviceWorker/serviceMessagePort';
import deferredPromise, {CancellablePromise} from '@helpers/cancellablePromise';
import {makeWorkerURL} from '@helpers/setWorkerProxy';
import usableWorkerURL from '@helpers/usableWorkerURL';
import ServiceWorkerURL from '../../sw?worker&url';
import {getMainWorkerName, takeMainWorker, takeMainWorkerName} from '@lib/mainWorker/startMainWorker';
import {EXPECTED_ACCOUNT_KEY, isExpectedAsAnother, readExpectedAccount} from '@lib/accounts/redirectedStart';
import {dropBootSnapshotsOnEvent} from '@lib/bootSnapshot/common';
import setDeepProperty, {joinDeepPath, splitDeepPath} from '@helpers/object/setDeepProperty';
import getThumbKey from '@lib/storages/utils/thumbs/getThumbKey';
import {NULL_PEER_ID, TEST_NO_STREAMING, THUMB_TYPE_FULL} from '@appManagers/constants';
import generateEmptyThumb from '@lib/storages/utils/thumbs/generateEmptyThumb';
import getStickerThumbKey from '@lib/storages/utils/thumbs/getStickerThumbKey';
import callbackify from '@helpers/callbackify';
import isGlobalHistoryMessageId from '@appManagers/utils/messageId/isGlobalHistoryMessageId';
import {forgetLoadedURL, forgetLoadedURLs} from '@helpers/dom/loadedUrlCache';
import type {SharedObjectURLUpdate} from '@helpers/objectUrlUtils';
import {replaceAppStateSilent, setAppStateSilent} from '@stores/appState';
import '@stores/contentSettings';
import getObjectKeysAndSort from '@helpers/object/getObjectKeysAndSort';
import {reconcilePeer, reconcilePeers, resetPeers} from '@stores/peers';
import {AccountSession, getCurrentAccount, setCurrentAccount} from '@lib/accounts/getCurrentAccount';
import {getCurrentAccountFromURL} from '@lib/accounts/getCurrentAccountFromURL';
import {ActiveAccountNumber} from '@lib/accounts/types';
import {createProxiedManagersForAccount, getAccountManagers, getOtherAccountManagers} from '@lib/getProxiedManagers';
import {takesCallEvent} from '@lib/calls/callAccount';
import noop from '@helpers/noop';
import makeError from '@helpers/makeError';
import withTimeout from '@helpers/schedulers/withTimeout';
import AccountController from '@lib/accounts/accountController';
import getPeerTitleText from '@components/wrappers/getPeerTitleText';
import I18n from '@lib/langPack';
import {NOTIFICATION_BADGE_PATH} from '@config/notifications';
import {createAppURLForAccount} from '@lib/accounts/createAppURLForAccount';
import {changeAccount} from '@lib/accounts/changeAccount';
import {ACCOUNT_NUMBERS} from '@lib/accounts/constants';
import {appSettings, setAppSettingsSilent} from '@stores/appSettings';
import {batch} from 'solid-js';
import {reconcile, unwrap} from 'solid-js/store';
import createNotificationImage from '@helpers/createNotificationImage';
import EncryptionKeyStore, {importEncryptionKey} from '@lib/passcode/keyStore';
import DeferredIsUsingPasscode from '@lib/passcode/deferredIsUsingPasscode';
import CacheStorageController, {CacheStorageDbName} from '@lib/files/cacheStorage';
import type {PushSingleManager} from '@appManagers/pushSingleManager';
import getDeepProperty from '@helpers/object/getDeepProperty';
import isObject from '@helpers/object/isObject';
import copy from '@helpers/object/copy';
import {changedDeepPaths} from '@helpers/object/deepEqual';
import AppStorage from '@lib/storage';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {_changeHistoryStorageKey, _deleteHistoryStorage, _iterateHistoryStorages, _useHistoryStorage} from '@stores/historyStorages';
import {
  reconcileCommunityDialog,
  reconcileCommunityDialogs,
  reconcileCommunityFull,
  reconcileCommunityFulls,
  reconcileCommunityPeerLinkRequests,
  reconcileCommunityPeerLinkRequestsState,
  resetCommunities
} from '@stores/communities';
import SlicedArray, {SliceEnd} from '@helpers/slicedArray';
import {createHistoryStorageSearchSlicedArray} from '@appManagers/utils/messages/createHistoryStorage';
import tabId from '@config/tabId';
import Modes, {getURLWithoutFlags, LOADED_KEPT_FLAGS} from '@config/modes';
import appNavigationController from '@components/appNavigationController';
import {BroadcastChannelWrapper, createBroadcastChannelWrapper} from './broadcastChannelWrapper';
import {announceLock, isReloadForThisBuild, MainBroadcastChannelEvents, PASSCODE_CHANGE_WAIT, trackPasscodeChanges, unversionedMainBroadcastChannelName} from '@config/broadcastChannel';
import {
  CacheStorageThreadedControls,
  createCacheStorageThreadedControls,
  deleteObjectURLMirrorValue,
  reconcileObjectURLMirrorSnapshot,
  reconcileObjectURLMirrorValue
} from './apiManagerProxyUtils';
import type {ThreadedWorkerType} from '@lib/threadedWorkerTypes';
import type {
  CommunityDialog,
  CommunityPeerLinkRequestsState
} from '@appManagers/appCommunitiesManager';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import IS_PDF_TAB_PAGE from '@config/pdfTabPage';


export type Mirrors = {
  state: State | undefined,
  thumbs: ThumbsStorage['thumbsCache'],
  stickerThumbs: ThumbsStorage['stickerCachedThumbs'],
  availableReactions: MaybePromise<AvailableReaction[]> | undefined,
  messages: {
    [type in string]: {
      [mid in number]: Message.message | Message.messageService
    }
  },
  groupedMessages: {
    [groupedId in string]: Map<number, Message.message | Message.messageService>
  },
  peers: {
    [peerId in PeerId]: Exclude<Chat, Chat.chatEmpty> | User.user
  },
  communityFull: {
    [communityId in ChatId]: ChatFull.communityFull
  },
  communityDialogs: {
    [communityId in ChatId]: CommunityDialog
  },
  communityPeerLinkRequests: {
    [communityId in ChatId]: CommunityPeerLinkRequestsState
  },
  avatars: SavedAvatarURLs,
  historyStorage: any
};

export type MirrorTaskPayload<
  T extends keyof Mirrors = keyof Mirrors
> = {
  name: T,
  key?: string,
  value?: any,
  previousUrl?: string,
  previousUrls?: string[],
  accountNumber: ActiveAccountNumber
};

export type NotificationBuildMessageTaskPayload = {
  message: Message.message | Message.messageService,
  fwdCount?: number,
  peerReaction?: MessagePeerReaction,
  hideReactionSender?: boolean,
  showPreview?: boolean,
  noSound?: boolean,
  ringtoneId?: DocId,
  accountNumber: ActiveAccountNumber,
  isOtherTabActive?: boolean
};

export type NotificationBuildStoryTaskPayload = {
  story: {peerId: PeerId, storyId: number, hideSender?: boolean},
  accountNumber: ActiveAccountNumber,
  isOtherTabActive?: boolean
};

export type NotificationBuildStoryReactionTaskPayload = {
  // peerId is the one who reacted, storyId is our own story they reacted to
  storyReaction: {peerId: PeerId, storyId: number, reaction: Reaction, showPreview: boolean},
  accountNumber: ActiveAccountNumber,
  isOtherTabActive?: boolean
};

export type NotificationBuildTaskPayload =
  NotificationBuildMessageTaskPayload |
  NotificationBuildStoryTaskPayload |
  NotificationBuildStoryReactionTaskPayload;

export type TabState = {
  inCall?: boolean,
  chatPeerIds: PeerId[],
  idleStartTime: number,
  accountNumber: number,
  id: number
};

const SERVICE_WORKER_SCOPE = './';
const WORKER_SILENT_KEY = 'tweb-worker-silent';
const LOGGED_OUT_CLEANUP_TIMEOUT = 3000;
const SELF_USER_TIMEOUT = 3000;
const LOCK_SCREEN_TIMEOUT = 300;

/** As the worker has it: what it no longer has of an object goes from the tab too, which merging would keep */
function applySettingsUpdate({key, settings}: BroadcastEvents['settings_updated']) {
  const path = splitDeepPath(key).slice(1);
  setAppSettingsSilent(...path, reconcile(getDeepProperty(settings, path)));
}

class ApiManagerProxy extends MTProtoMessagePort {
  private mirrors: Mirrors;
  // the settings changed before this tab's own read of them is in (`loadAllStates`), which is older: taken after it
  private settingsUpdatesBeforeLoad: BroadcastEvents['settings_updated'][] | undefined = [];

  public newVersion: string | undefined;
  public oldVersion: string | undefined;

  private tabState: TabState;
  private allTabStates: TabState[];

  public share: ShareData | undefined;
  /** what the worker's lock toggles: the lock screen's controller sets it, so that this module does not import UI */
  public onToggleLock: (isLocked: boolean) => MaybePromise<void>;
  // this tab starts again, and says where to itself: every tab of the site was told to, or it signs out
  private startingAgainForSite: boolean;
  // the user has asked to lock the client (`willLock`), and the site is being locked or is (`lock`, `lockWithSite`)
  private lockAsked: boolean;
  private siteLocked: boolean;
  // settles once the tab is locked where it is: a passcode entered before would open what is still being closed
  private lockTaken: CancellablePromise<void> | undefined;
  // locked where it is, the app closed (`leaveWorker`)
  private lockedInPlace: boolean;
  private workerPort: MessagePort;
  private workerToldClosing: boolean;
  // the workers left for another one, still closing: what they tell is of the accounts let go of
  private leftWorkers: Map<MessageEventSource, () => void> = new Map();
  private serviceWorkerOffline: boolean;
  // the sign-outs of its worker the tab starts again after, once it has let go of what it holds (`onLoggedOut`)
  private loggedOut: BroadcastEvents['logging_out'][];
  // where this tab starts again as the managers of a slot that serve it no more go (isSlotServed): where it was
  // starting, or the account it was switching to, not where any tab of a slot whose account had left goes. Only while
  // the account session it asked in lasts: the account the tab shows since stays
  private startAgainFor: {url: URL, session: AccountSession} | undefined;
  private passcodeChanges = trackPasscodeChanges();
  private passcodeChangesHere = 0;

  public serviceMessagePort: ServiceMessagePort<true>;
  private lastServiceWorker: ServiceWorker;

  public tellServiceWorker<T extends Parameters<ServiceMessagePort<true>['invokeVoid']>[0]>(
    type: T,
    payload: Parameters<ServiceMessagePort<true>['invokeVoid']>[1]
  ) {
    return tellServiceWorker(this.serviceMessagePort, this.isServiceWorkerOnline() && !this.startingAgainForSite, type, payload);
  }

  private pingServiceWorkerPromise: CancellablePromise<void> | undefined;

  private processMirrorTaskMap: {
    [type in keyof Mirrors]?: (payload: MirrorTaskPayload) => void | boolean
  };

  private appConfig: MaybePromise<MTAppConfig> | undefined;

  private closeMTProtoWorker = noop;

  private threadedWorkerGrowers: {[type in ThreadedWorkerType]?: (workers: number) => number} = {};
  private threadedWorkerConnectors: {[type in ThreadedWorkerType]?: (member: number) => void} = {};
  private threadedWorkersWanted: {[type in ThreadedWorkerType]?: number} = {};
  private threadedWorkerRestarts: (() => Promise<void>)[] = [];

  // by the id given out here: the worker has its own, another one once it is replaced
  private intervals: Map<number, {callback: () => any, ms: number, workerId?: number}>;
  private lastIntervalId = 0;

  private serviceWorkerRegistration: ServiceWorkerRegistration;

  public pushSingleManager: ModifyFunctionsToAsync<PushSingleManager>;

  private mainBroadcastChannel: BroadcastChannelWrapper<MainBroadcastChannelEvents>;

  private cacheStorageThreadedControls: CacheStorageThreadedControls;
  private sharedObjectURLUpdateListeners = new Set<(update: SharedObjectURLUpdate) => void>();

  constructor() {
    super();

    this.mirrors = {
      state: undefined,
      thumbs: {},
      stickerThumbs: {},
      availableReactions: undefined,
      messages: {},
      groupedMessages: {},
      peers: {},
      communityFull: {},
      communityDialogs: {},
      communityPeerLinkRequests: {},
      avatars: {},
      historyStorage: undefined
    };

    this.pushSingleManager = this.createSingleManagerProxy('pushSingleManager');

    const reconcileObjectURLMirror = (payload: MirrorTaskPayload) => {
      if(!payload.key) {
        reconcileObjectURLMirrorSnapshot(
          this.mirrors[payload.name] as Record<string, any>,
          payload.value,
          payload.name === 'thumbs' ? 2 : 1
        );
        return false;
      }

      reconcileObjectURLMirrorValue(
        this.mirrors[payload.name] as object,
        payload.key,
        payload.value
      );
      return false;
    };

    this.processMirrorTaskMap = {
      stickerThumbs: reconcileObjectURLMirror,
      thumbs: reconcileObjectURLMirror,
      avatars: (payload) => {
        // deletions must prune emptied per-peer containers, and must not create a container for a peer this tab never cached
        if(payload.key && payload.value === undefined) {
          deleteObjectURLMirrorValue(this.mirrors.avatars as object, payload.key);
          return false;
        }
      },
      messages: (payload) => {
        if(!payload.key) {
          for(const key in payload.value) {
            for(const mid in payload.value[key]) {
              this.processMirrorTaskMap.messages?.({
                name: payload.name,
                accountNumber: payload.accountNumber,
                key: joinDeepPath(key, mid),
                value: payload.value[key][mid] as any
              });
            }
          }

          return;
        }

        const message = payload.value as Message.message | Message.messageService | undefined;
        let mid: number | undefined, groupedId: string | undefined;
        if(message) {
          mid = message.mid;
          groupedId = (message as Message.message).grouped_id;
        } else {
          const [key, _mid] = splitDeepPath(payload.key);
          mid = +_mid;
          const previousMessage = this.mirrors.messages[key]?.[mid];
          if(!previousMessage) {
            return;
          }

          groupedId = (previousMessage as Message.message).grouped_id;
        }

        if(!groupedId || mid === undefined) {
          return;
        }

        const map = this.mirrors.groupedMessages[groupedId] ??= new Map();
        if(!message) {
          map.delete(mid);

          if(!map.size) {
            delete this.mirrors.groupedMessages[groupedId];
          }
        } else {
          map.set(mid, message);
        }
      },

      state: (payload) => {
        if(payload.key) {
          setAppStateSilent(payload.key, payload.value);
        } else {
          console.error(payload);
        }
      },

      peers: (payload) => {
        if(payload.key) {
          reconcilePeer(payload.key.toPeerId(), payload.value as any);
        } else {
          reconcilePeers(payload.value);
        }
      },

      communityFull: (payload) => {
        if(payload.key) {
          reconcileCommunityFull(payload.key.toChatId(), payload.value);
        } else {
          reconcileCommunityFulls(payload.value);
        }
      },

      communityDialogs: (payload) => {
        if(payload.key) {
          reconcileCommunityDialog(payload.key.toChatId(), payload.value);
        } else {
          reconcileCommunityDialogs(payload.value);
        }
      },

      communityPeerLinkRequests: (payload) => {
        if(payload.key) {
          reconcileCommunityPeerLinkRequestsState(payload.key.toChatId(), payload.value);
        } else {
          reconcileCommunityPeerLinkRequests(payload.value);
        }
      },

      historyStorage: (payload) => {
        if(!payload.key) {
          batch(() => {
            for(const key in payload.value) {
              const historyStorage = payload.value[key];
              const [, setHistoryStorage] = _useHistoryStorage(key as any);
              if(historyStorage.searchHistorySerialized) {
                setHistoryStorage(
                  'searchHistory',
                  SlicedArray.fromJSON<`${PeerId}_${number}`>(historyStorage.searchHistorySerialized)
                );
                delete historyStorage.searchHistorySerialized;
              } else {
                setHistoryStorage(
                  'history',
                  SlicedArray.fromJSON<number>(historyStorage.historySerialized)
                );
                delete historyStorage.historySerialized;
              }

              setHistoryStorage(historyStorage);
            }
          });
          return false;
        }

        const splittedKey = splitDeepPath(payload.key);
        const [historyStorageKey, property, smth1, smth2] = splittedKey;
        const [historyStorage, setHistoryStorage] = _useHistoryStorage(historyStorageKey as any);

        if(property === 'delete') {
          this.clearHistoryStorage(historyStorageKey, [historyStorage, setHistoryStorage], true);
        } else if(property === 'key') {
          _changeHistoryStorageKey(historyStorageKey as any, payload.value);
          setHistoryStorage('key', payload.value);
        } else if(property === 'slices') {
          // @ts-ignore
          (historyStorage.searchHistory || historyStorage.history).slices[+smth1][smth2](...payload.value);
        } else if(property === 'history' || property === 'searchHistory') {
          let slicedArray: SlicedArray<any> | undefined = historyStorage.searchHistory || historyStorage.history;
          if(!slicedArray) {
            slicedArray = property === 'searchHistory' ? createHistoryStorageSearchSlicedArray() : new SlicedArray();
            setHistoryStorage(property, slicedArray);
          }

          // @ts-ignore
          slicedArray[smth1](...payload.value);
        } else {
          // what the worker put there takes the place of what was: a store merges an object into the one before it, which
          // would keep what the old had and the new lacks (a keyboard's rows under the force reply after it)
          batch(() => {
            if(isObject(historyStorage[property as keyof typeof historyStorage])) {
              setHistoryStorage(property as any, undefined);
            }

            setHistoryStorage(property as any, payload.value);
          });
        }

        return false;
      }
    };

    this.tabState = {
      accountNumber: getCurrentAccount(),
      chatPeerIds: [],
      idleStartTime: 0,
      id: tabId
    };

    this.intervals = new Map();

    this.log('constructor');

    // a PDF in a tab of its own is no tab of the app: it reaches no worker, and no worker counts it among the tabs
    if(!IS_PDF_TAB_PAGE) {
      if(!import.meta.env.VITE_MTPROTO_SW) {
        this.registerWorker();
      }

      this.registerServiceWorker();
      this.registerCryptoWorker();
    }

    const commonEventNames = new Set<keyof BroadcastEvents>([
      'language_change',
      'settings_updated',
      'theme_changed',
      'theme_change',
      'background_change',
      'logging_out',
      'notification_count_update',
      'account_logged_in',
      'notification_cancel',
      'notification_cancel_up_to',
      'toggle_using_passcode',
      'widget_storage_delete',
      'widget_storage_remap',
      'media_play'
    ]);

    let inCall = false;
    this.addMultipleEventsListeners({
      convertWebp: ({fileName, bytes}) => {
        return webpWorkerController.convert(fileName, bytes);
      },

      convertOpus: ({fileName, bytes}) => {
        return opusDecodeController.pushDecodeTask(bytes, false, getReceivedOpusMaxSize(bytes.length)).then((result) => result.bytes);
      },

      event: ({name, args, accountNumber}, source) => {
        if(this.leftWorkers.has(source)) return;
        const isDifferentAccount = accountNumber && accountNumber !== getCurrentAccount();
        // a chat or a message gone from an account, a sign-out, Clear cache: the snapshots go as the event comes, from the
        // start on, before the event of an account the tab does not show is left out here. With the snapshot off too
        // (Modes.snapshot): a tab with it on may have written one and closed. Never on the test servers, whose accounts are
        // kept apart
        !Modes.test && dropBootSnapshotsOnEvent(name, args, accountNumber || getCurrentAccount(), Modes.snapshot);
        // a call goes on after the tab has switched to another account: what is said about it comes from its own account
        const isTakenAsCallEvent = takesCallEvent(name, args, accountNumber || getCurrentAccount());
        if(isTakenAsCallEvent === false) return;
        if(isTakenAsCallEvent === undefined && isDifferentAccount && !commonEventNames.has(name as keyof BroadcastEvents)) return;
        // @ts-ignore
        rootScope.dispatchEventSingle(name, ...args);
      },

      localStorageProxy: (payload) => {
        return sessionStorage.localStorageProxy(payload.type, ...payload.args);
      },

      passcodeKeyHandoff: (payload) => {
        writeEncryptionKeyHandoff(payload);
      },

      mirror: this.onMirrorTask,

      sharedObjectURLUpdated: (update) => {
        if(update.previousUrl) {
          forgetLoadedURL(update.previousUrl);
        }
        this.sharedObjectURLUpdateListeners.forEach((listener) => listener(update));
      },

      receivedServiceMessagePort: () => {
        this.log.warn('mtproto worker received service message port');
      },

      tabsUpdated: (payload, source) => {
        if(this.leftWorkers.has(source)) return;
        this.allTabStates = payload;
        // A call can be on another account, and closing its tab ends it too.
        const hasCall = payload.some((tab) => tab.inCall);
        if(inCall !== hasCall) {
          inCall = hasCall;
          rootScope.dispatchEventSingle('media_call', inCall);
        }
        rootScope.dispatchEvent('notification_count_update');
      },

      callNotification: async(payload) => {
        const {accountNumber} = payload;
        const managers = createProxiedManagersForAccount(accountNumber);
        const peerId = payload.callerId.toPeerId();
        const peer = await managers.appPeersManager.getPeer(peerId);
        const title = await getPeerTitleText({peerId: peerId, managers, plainText: true, limitSymbols: 20, useManagers: true});

        const notification = new Notification(title, {
          body: I18n.format('Call.StatusCalling', true),
          icon: await createNotificationImage(managers, peerId, title),
          badge: NOTIFICATION_BADGE_PATH
        });
        notification.onclick = () => {
          const peerId = peer.id;
          const url = createAppURLForAccount(accountNumber, {
            p: '' + peerId.toPeerId(),
            call: '' + payload.callId
          });
          window.open(url, '_blank');
          notification.close();
        };
        setTimeout(() => {
          notification.close();
        }, 5_000);
      },

      log: (payload) => {
        console.log('[SharedWorker]', payload);
      },

      intervalCallback: (intervalId) => {
        for(const {callback, workerId} of this.intervals.values()) {
          if(workerId === intervalId) {
            callback();
            break;
          }
        }
      },

      growThreadedWorkers: ({type, workers, anew}, source) => {
        !this.leftWorkers.has(source) && this.ensureThreadedWorkers(type, workers, anew);
      },

      saveEncryptionKey: (payload, source) => this.takeKeyFrom(source, payload),

      toggleLock: (isLocked, source) => {
        !this.leftWorkers.has(source) && this.onToggleLock?.(isLocked);
      },

      // the worker closes as every tab of the site starts again: this page waits for it no more. One that hears that
      // message itself (it may come a moment after this, which the worker sends once it has it) starts again as the message
      // says (the address may change)
      workerClosing: (_, source) => {
        const letGo = this.leftWorkers.get(source);
        if(letGo) {
          letGo();
          return;
        }

        this.workerToldClosing = true;
        const port = this.workerPort;
        setTimeout(() => {
          if(!this.startingAgainForSite && !this.siteLocked && port === this.workerPort) {
            this.startAgainForSite();
          }
        }, 500);
      },

      toggleCacheStorage: (enabled, source) => {
        // * let go again as it was left (`leaveWorker`)
        if(this.leftWorkers.has(source)) return;
        CacheStorageController.temporarilyToggle(enabled);
      },

      resetEncryptableCacheStorages: () => {
        CacheStorageController.resetOpenEncryptableCacheStorages();
      },

      toggleUsingPasscode: ({isUsingPasscode, encryptionKey}, source) => this.takeKeyFrom(source, encryptionKey, () => {
        DeferredIsUsingPasscode.resolveDeferred(isUsingPasscode);
      }),

      // a sign-out of this worker may have moved the slots before, and its tabs not been told yet
      passcodeChangedElsewhere: () => {
        this.startAgainWithoutWorker();
      },

      slotsMovedElsewhere: () => {
        this.startAgainWithoutWorker(true);
      }
    });

    this.mainBroadcastChannel = createBroadcastChannelWrapper<MainBroadcastChannelEvents>(unversionedMainBroadcastChannelName);

    this.mainBroadcastChannel.on('reload', (payload) => {
      if(!isReloadForThisBuild(payload)) {
        return;
      }

      if(payload?.lock) {
        this.lockWithSite(payload.lock);
        return;
      }

      this.startAgainForSite(payload ? getURLWithoutFlags(payload.dropFlags) : undefined);
    });


    this.cacheStorageThreadedControls = createCacheStorageThreadedControls({apiManagerProxy: this});

    rootScope.addEventListener('language_change', this.onLanguageChange);
    rootScope.addEventListener('app_config', (appConfig) => this.appConfig = appConfig);

    rootScope.addEventListener('state_cleared', () => {
      _iterateHistoryStorages((key, value) => {
        this.clearHistoryStorage(key, value, false);
      });
    });

    window.addEventListener('online', () => {
      rootScope.managers.networkerFactory.forceReconnectTimeout();
    });

    rootScope.addEventListener('logging_out', (loggedOut) => {
      // the worker's sign-outs come one after another in the order they were made, each with the slots as the one before
      // left them: the tab goes where all of them together have put its account
      if(this.loggedOut) {
        this.loggedOut.push(loggedOut);
        return;
      }

      this.loggedOut = [loggedOut];
      // to where the sign-out says, not where the worker closing as told (`workerClosing`) would have it
      this.startingAgainForSite = true;
      // with nothing signed out the accounts' own stay as they are: the push subscription, the service worker, t.me's word
      // that one is signed in
      const signedOut = !loggedOut.slotLeft;
      Promise.all([
        toggleStorages(false, true),
        // TODO: Check here
        // both wait for a service worker that may never come up
        signedOut && withTimeout(cleanUpLastAccount(), LOGGED_OUT_CLEANUP_TIMEOUT),
        this.invokeVoid('terminate', undefined),
        signedOut && this.serviceWorkerRegistration?.unregister().catch(noop)
      ]).finally(() => {
        this.onLoggedOut(this.loggedOut);
      });
    });

    rootScope.addEventListener('settings_updated', (update) => {
      if(this.settingsUpdatesBeforeLoad) {
        this.settingsUpdatesBeforeLoad.push(update);
      } else {
        applySettingsUpdate(update);
      }
    });

    rootScope.addEventListener('toggle_using_passcode', (value) => {
      DeferredIsUsingPasscode.resolveDeferred(value);
    });

    // told to a worker: a PDF's tab of its own has none, and what is sent to none waits for good
    if(!IS_PDF_TAB_PAGE) {
      idleController.addEventListener('change', (idle) => {
        this.updateTabStateIdle(idle);
      });
      // * a tab opened in the background and not looked at yet goes after every tab left
      if(idleController.isIdle && document.hidden) this.updateTabState('idleStartTime', 1);
      else this.updateTabStateIdle(idleController.isIdle);
    }
  }

  private clearHistoryStorage(
    historyStorageKey: string,
    value: ReturnType<typeof _useHistoryStorage>,
    shouldDelete: boolean
  ) {
    const [historyStorage, setHistoryStorage] = value;
    const slicedArray: SlicedArray<any> | undefined = historyStorage.searchHistory || historyStorage.history;
    if(slicedArray) {
      slicedArray.slices.splice(0, Infinity);
      const slice = slicedArray.constructSlice();
      slicedArray.slices.unshift(slice);
    }
    shouldDelete && _deleteHistoryStorage(historyStorageKey as any);
    setHistoryStorage({
      count: null,
      _maxId: undefined,
      maxOutId: undefined,
      replyMarkup: undefined,
      readMaxId: undefined,
      readOutboxMaxId: undefined,
      unreadCount: undefined,
      triedToReadMaxId: undefined
    });
  }

  private onLoggedOut(loggedOut: BroadcastEvents['logging_out'][]) {
    const currentAccount = getCurrentAccount();
    const userId = rootScope.myId?.toUserId();
    // where the tab's account is after each of them: nowhere once it is signed out, or in the slot of the session it had
    // there already, when it was signed in to twice (`migrateTo`), which the later ones move as well
    let accountNumber: ActiveAccountNumber | undefined = currentAccount, migrated = false;
    for(const event of loggedOut) {
      // managers of a slot that serve it no more went: nobody was signed out, and no slot moved
      if(event.slotLeft) {
        continue;
      }

      if(!event.accountNumber) {
        accountNumber = undefined;
        break;
      }

      // the slot signed out: by the number the tab has for it after the ones before, but one that moved nothing names the
      // number its account had in this worker, the tab's own
      const ofThisSlot = event.accountNumber === (event.slotsStay ? currentAccount : accountNumber);
      // and of the tab's user, when it says: another worker of the site may have moved the slots since this one numbered
      // them, and the tab's number is then another account's (which the start finds the tab's account by, `expectAccount`)
      const ofThisAccount = ofThisSlot && (!event.userId || !userId || event.userId === userId);
      if(ofThisAccount) {
        if(!event.migrateTo) {
          accountNumber = undefined;
          break;
        }

        accountNumber = event.migrateTo;
        migrated = true;
      } else if(!event.slotsStay && accountNumber && accountNumber > event.accountNumber) {
        accountNumber = (accountNumber - 1) as ActiveAccountNumber;
      }
    }

    let url = new URL(location.href);
    const startAgainFor = this.startAgainFor;
    // nothing but managers of slots that serve them no more went: no slot moved, nobody was signed out
    if(startAgainFor && !startAgainFor.session.ended && loggedOut.every((event) => event.slotLeft)) {
      url = startAgainFor.url;
    } else if(!accountNumber) {
      url.hash = '';
      url.search = '';
    } else {
      url = migrated ? createAppURLForAccount(accountNumber) : this.addressOf(accountNumber);
      this.expectAccount(accountNumber);
    }

    if(Modes.test) {
      url.searchParams.set('test', '1');
    }

    this.closeMTProtoWorker();

    appNavigationController.reload(url);
  }

  public onLanguageChange = (language: string) => {
    rootScope.managers.all.networkerFactory.setLanguage(language);
    rootScope.managers.appAttachMenuBotsManager.onLanguageChange();
  };

  public sendEnvironment() {
    this.log('Passing environment:', ENVIRONMENT);
    this.invoke('environment', ENVIRONMENT);
    // The worker's own location.search has no ?debug=1: mirror the page's state (debug, or logs collected from Settings →
    // Experimental) so the worker records logs too; re-applied on every (re)connect.
    this.invokeVoid('setLogBufferEnabled', isLogBufferEnabled());
  }

  public pingServiceWorkerWithIframe() {
    if(this.pingServiceWorkerPromise) {
      return this.pingServiceWorkerPromise;
    }

    const promise = this.pingServiceWorkerPromise = deferredPromise<void>();
    const iframe = document.createElement('iframe');
    iframe.hidden = true;
    const onFinish = () => {
      clearTimeout(timeout);
      setTimeout(() => {
        this.pingServiceWorkerPromise = undefined;
      }, 10e3);

      iframe.removeEventListener('load', onLoad);
      iframe.removeEventListener('error', onError);
      iframe.remove();
    };
    const onLoad = () => {
      onFinish();
      promise.resolve();
    };
    const onError = () => {
      onFinish();
      promise.reject();
    };
    iframe.addEventListener('load', onLoad);
    iframe.addEventListener('error', onError);
    iframe.src = 'ping/' + (Math.random() * 0xFFFFFFFF | 0) + '.nocache';
    document.body.append(iframe);

    const timeout = window.setTimeout(onError, 1500);
    return promise;
  }

  private attachServiceWorker(serviceWorker: ServiceWorker) {
    if(this.lastServiceWorker === serviceWorker) {
      this.log.warn('trying to attach same service worker');
      return;
    }

    this.lastServiceWorker && this.serviceMessagePort.detachPort(this.lastServiceWorker);
    this.serviceMessagePort.attachSendPort(this.lastServiceWorker = serviceWorker);
    this.serviceMessagePort.invokeVoid('hello', undefined);
    this.serviceMessagePort.invokeVoid('environment', ENVIRONMENT);
    this.serviceMessagePort.invokeVoid('setLogBufferEnabled', isLogBufferEnabled());
    this.sendPasscodeStateToServiceWorker();
  }

  /** The service worker keeps the passcode state only in memory and the browser restarts it at will, so it is told again on every `hello` */
  private sendPasscodeStateToServiceWorker() {
    DeferredIsUsingPasscode.isUsingPasscode().then((isUsingPasscode) => {
      // the other tabs may be locked in their pages, and none of them would take back a key given by one on its way out
      const encryptionKey = isUsingPasscode && !this.startingAgainForSite ? EncryptionKeyStore.getUndeferred() : undefined;
      this.serviceMessagePort.invokeVoid('toggleUsingPasscode', encryptionKey ?
        {type: 'full', isUsingPasscode, encryptionKey} :
        {type: 'init', isUsingPasscode}
      );
    });
  }

  /** One that is registered but does not control the page serves it nothing: only an attached one counts */
  public isServiceWorkerOnline() {
    return !!this.lastServiceWorker;
  }

  private tellServiceWorkerOffline() {
    this.serviceWorkerOffline = true;
    this.invokeVoid('serviceWorkerOnline', false);
  }

  private _registerServiceWorker() {
    // Behind the preview's sign-in proxy Chrome gets a redirect for a module worker, but not for a classic one.
    // Only a bundled preview can use the standalone script: the dev server serves ES imports.
    const type = (import.meta.env.PROD || import.meta.env.VITE_BUNDLED_DEV) && IS_PREVIEW ? 'classic' : 'module';
    navigator.serviceWorker.register(
      ServiceWorkerURL,
      {type, scope: SERVICE_WORKER_SCOPE}
    ).then((registration) => {
      if(TEST_NO_STREAMING) {
        throw 1;
      }

      this.log('SW registered', registration);
      this.serviceWorkerRegistration = registration;

      const url = new URL(window.location.href);
      const FIX_KEY = 'swfix';
      const swfix = Number(url.searchParams.get(FIX_KEY)) || 0;
      if(registration.active && !navigator.serviceWorker.controller) {
        if(swfix >= 3) {
          throw new Error('no controller');
        }

        // ! doubtful fix for hard refresh
        return registration.unregister().then(() => {
          url.searchParams.set(FIX_KEY, '' + (swfix + 1));
          appNavigationController.navigateToUrl(url.toString());
        });
      }

      if(swfix) {
        url.searchParams.delete(FIX_KEY);
        history.pushState(undefined, '', url);
      }

      const sw = registration.installing || registration.waiting || registration.active;
      sw?.addEventListener('statechange', (e) => {
        this.log('SW statechange', e);
      });

      const controller = navigator.serviceWorker.controller || sw;
      if(!controller) {
        throw new Error('no controller');
      }

      this.attachServiceWorker(controller);

      if(import.meta.env.VITE_MTPROTO_SW) {
        this.onWorkerFirstMessage(controller);
      }
    }).catch((err) => {
      this.log.error('SW registration failed!', err);

      this.tellServiceWorkerOffline();
    });
  }

  private registerServiceWorker() {
    if(!('serviceWorker' in navigator)) { // none in this browser: the worker takes one for online until told otherwise
      this.tellServiceWorkerOffline();
      return;
    }

    if(Modes.noServiceWorker) {
      // the registrations are the origin's: every tab's, and the other client's (/a/). Only the switch kept for the site
      // takes one away, and only this client's own; a URL (?noServiceWorker=1), which any link can carry, just keeps its own
      // tab from registering
      if(LOADED_KEPT_FLAGS.has('noServiceWorker')) {
        const scope = new URL(SERVICE_WORKER_SCOPE, document.baseURI).href;
        navigator.serviceWorker.getRegistrations().then((regs) => {
          return regs.find((reg) => reg.scope === scope)?.unregister();
        }).then((success) => {
          success &&
            window.location.reload();
        });
      }

      return;
    }

    this.serviceMessagePort = webPushApiManager.serviceMessagePort = new ServiceMessagePort<true>();

    // worker.register does not load it, only navigator.serviceWorker does
    const worker = navigator.serviceWorker;
    this._registerServiceWorker();

    worker.addEventListener('controllerchange', () => {
      this.log.warn('controllerchange');

      const controller = worker.controller;
      if(!controller) {
        return;
      }

      this.attachServiceWorker(controller);

      controller.addEventListener('error', (e) => {
        this.log.error('controller error:', e);
      });
    });

    if(import.meta.env.VITE_MTPROTO_SW) {
      this.attachListenPort(worker);
    } else {
      this.serviceMessagePort.attachListenPort(worker);
      this.serviceMessagePort.addMultipleEventsListeners({
        port: (payload, source, event) => {
          this.log.warn('got service worker port');
          this.invokeVoid('serviceWorkerPort', undefined, undefined, [event.ports[0]]);
        },

        serviceCryptoPort: (_, __, event) => {
          cryptoMessagePort.sendToOnePort(event.ports[0]);
        },

        hello: (payload, source) => {
          this.log('got hello from service worker');
          this.serviceMessagePort.resendLockTask(source);
          this.serviceMessagePort.invokeVoid('environment', ENVIRONMENT);
          this.serviceMessagePort.invokeVoid('tabAccount', getCurrentAccount());
          this.sendPasscodeStateToServiceWorker();
        },

        share: (payload) => {
          this.log('will try to share something');
          this.share = payload;
        },

        clearCacheStoragesByNames: async(payload) => {
          await this.clearCacheStoragesByNames(payload);
        }
      });
    }

    worker.addEventListener('messageerror', (e) => {
      this.log.error('SW messageerror:', e);
    });
  }

  /** At least so many members, no more than the pool may have; says how many this tab has made (one till the pool is registered) */
  public ensureThreadedWorkers(type: ThreadedWorkerType, workers: number, anew?: number) {
    this.threadedWorkersWanted[type] = Math.max(this.threadedWorkersWanted[type] ?? 1, workers);
    anew !== undefined && this.threadedWorkerConnectors[type]?.(anew);
    return this.threadedWorkerGrowers[type]?.(workers) ?? 1;
  }

  public async registerThreadedWorker({
    type,
    createWorker: _createWorker,
    superMessagePort
  }: {
    type: ThreadedWorkerType,
    createWorker: () => SharedWorker | Worker,
    superMessagePort: SuperMessagePort<ThreadedWorkerEvents, ThreadedWorkerEvents, any>
  }) {
    const get = (url: string) => {
      return fetch(url).then((response) => response.text()).then((text) => {
        const pathnameSplitted = location.pathname.split('/');
        pathnameSplitted[pathnameSplitted.length - 1] = '';
        const pre = location.origin + pathnameSplitted.join('/');
        text = text.replace(/(import (?:.+? from )?['"])\//g, '$1' + pre);

        const blob = new Blob([text], {type: 'application/javascript'});
        return blob;
      });
    };

    const workerHandler = {
      construct(target: any, args: any): any {
        return {
          url: makeWorkerURL(args[0]).toString()
        };
      }
    };

    const originals = [
      Worker,
      typeof(SharedWorker) !== 'undefined' && SharedWorker
    ].filter((w): w is typeof Worker | typeof SharedWorker => !!w);
    originals.forEach((w) => window[w.name as any] = new Proxy(w, workerHandler));

    const worker = _createWorker();

    originals.forEach((w) => window[w.name as any] = w as any);

    const originalUrl = (worker as any).url;

    const createWorker = (url: string) => new constructor(url, {type: 'module'});
    const attachWorkerToPort = (worker: SharedWorker | Worker) => this.attachWorkerToPort(
      worker,
      superMessagePort,
      type
    );
    // Safari silently wedges a {type:'module'} SharedWorker used for lottie sticker decoding:
    // frames never arrive, no error is thrown, and every sticker canvas stays blank (never appended).
    // Keep MTProto/crypto on the shared worker, but hand the lottie pool per-tab dedicated Workers.
    const constructor = IS_SHARED_WORKER_SUPPORTED && !(IS_SAFARI && type === 'lottie') ? SharedWorker : Worker;

    // Ports of workers this tab had to build for itself (see usableWorkerURL) must not travel to the main worker: a
    // tab-local worker dies with its tab, while the main worker counts threaded ports up to a cap and never counts them
    // back down, so one closed tab would starve the pool for every other one.
    const tabLocalPorts = new Set<MessageEventSource>();
    const members = new Map<MessageEventSource, number>();

    superMessagePort.addEventListener('port', (payload, source, event) => {
      const port = event.ports[0];
      const member = members.get(source);
      if(tabLocalPorts.has(source) || member === undefined) {
        superMessagePort.closePort(port);
        return;
      }

      this.invokeVoid('threadedPort', {type, member}, undefined, [port]);
    });

    const connect = (member: number, url: string) => {
      const port = attachWorkerToPort(createWorker(url));
      members.set(port, member);
      return port;
    };

    connect(0, originalUrl);

    // * a member the main worker has lost is connected to again, which makes it anew for the first tab to do so. The
    // * tab's port of before is left as it is: closing it would fail what the tab itself waits for there, and a store
    // * whose decryption fails is read as empty. Not a member this tab made for itself, which the main worker never had.
    // * The first one from the start: it may be lost while this tab is still finding out the addresses of the others
    this.threadedWorkerConnectors[type] = (member) => !member && connect(0, originalUrl);

    let blob: Blob | undefined;
    let urls: string[] = [], usableUrls: string[] = [];
    // The pool's other members come only once its work asks for them (`ensureThreadedWorkers`): each one costs the tab a
    // thread, a heap and its own copy of the code (a few MB, busy or not), and most of a session needs no more than the first
    let made = 1;
    const grow = (workers: number) => {
      for(; made < Math.min(workers, usableUrls.length); ++made) {
        const port = connect(made, usableUrls[made]);
        if(usableUrls[made] !== urls[made]) {
          tabLocalPorts.add(port);
        }
      }

      return made;
    };

    const startGrowing = async() => {
      const source = blob ??= await get(originalUrl);
      urls = await this.invoke('createProxyWorkerURLs', {originalUrl, blob: source, type});
      // Probe all member URLs before registering the grower so callers can route work to a new member as soon as it is requested.
      usableUrls = await Promise.all(urls.map((url, member) => member ? usableWorkerURL(
        url,
        source,
        () => this.log.warn(type, 'threaded worker URL is not loadable in this tab, using a local one')
      ) : url));

      this.threadedWorkerConnectors[type] = (member) => {
        if(member < made && usableUrls[member] === urls[member]) {
          connect(member, urls[member]);
        }
      };
      this.threadedWorkerGrowers[type] = grow;
      grow(this.threadedWorkersWanted[type] ?? 1);
    };

    // * the main worker is another one: the members' addresses, made by the one before, went with it. Only the crypto
    // * pool works for it: its first member, which the service worker is on too, stays and gives the new one a port, and
    // * the others are made anew once it asks for them
    this.threadedWorkerRestarts.push(() => {
      this.threadedWorkerGrowers[type] = undefined;
      usableUrls.forEach((url, member) => url !== urls[member] && URL.revokeObjectURL(url));
      if(type === 'crypto') {
        members.forEach((member, port) => {
          if(!member) {
            cryptoMessagePort.invokeVoid('handOutPort', undefined, port as MessagePort);
            return;
          }

          members.delete(port);
          tabLocalPorts.delete(port);
          cryptoMessagePort.invokeVoid('terminate', undefined, port as MessagePort);
          // what is told goes out in a microtask: closed right away, the port would not take it
          queueMicrotask(() => cryptoMessagePort.closePort(port as MessagePort));
        });
        made = 1;
        this.threadedWorkersWanted[type] = 1;
      }

      return startGrowing();
    });

    await startGrowing();

    if(DEBUG) {
      console.log('Workers URLs', type, usableUrls);
    }
  }

  private async registerCryptoWorker() {
    if(Modes.noWorker) {
      // The registry side adds an `invoke` listener on the shared cryptoMessagePort singleton: CryptoMessagePort.invokeCryptoNew
      // short-circuits into a same-realm listener, so no port bridge is needed.
      await import('./crypto/crypto.worker');
      return;
    }

    await this.registerThreadedWorker({
      type: 'crypto',
      createWorker: () => {
        return new Worker(
          new URL('./crypto/crypto.worker.ts', import.meta.url),
          {type: 'module'}
        );
      },
      superMessagePort: cryptoMessagePort
    });
  }

  private registerWorker() {
    if(import.meta.env.VITE_MTPROTO_SW) {
      return;
    }

    if(Modes.noWorker) {
      // Both ends of a MessageChannel looped back into the same realm so the worker module's listeners run in the main thread
      // under the same call stack as the proxy. start-preview / dev only: multi-tab dedup is lost.
      const channel = new MessageChannel();
      this.attachPort(channel.port1);
      this.closeMTProtoWorker = () => channel.port1.close();
      import('./mainWorker/index.worker').then((mod) => {
        mod.connectInProcessTab(channel.port2);
      });
      return;
    }

    const worker = takeMainWorker();
    this.closeMTProtoWorker = (worker as SharedWorker).port ?
      () => (worker as SharedWorker).port.close() :
      () => (worker as Worker).terminate();

    this.onWorkerFirstMessage(worker);
  }

  private attachWorkerToPort(
    worker: SharedWorker | Worker,
    messagePort: SuperMessagePort<any, any, any>,
    type: string
  ) {
    const port: MessagePort = (worker as SharedWorker).port || worker as any;
    messagePort.attachPort(port);

    worker.addEventListener('error', (err) => {
      this.log.error(type, 'worker error', err);
    });

    return port;
  }

  private onWorkerFirstMessage(worker: any) {
    this.log('set webWorker');

    if(import.meta.env.VITE_MTPROTO_SW) {
      this.attachSendPort(worker);
    } else {
      this.workerToldClosing = false;
      this.workerPort = this.attachWorkerToPort(worker, this, 'mtproto');
      this.startAgainIfSilent(this.workerPort);
    }
  }

  /**
   * A worker that closes as this page comes to it never answers: every tab told to start again closes its worker, and a
   * page reloading by the same message may get to it before it has heard. The page starts again then and finds a new one,
   * once a minute at most (a worker only slow to start is waited for after that). A worker that has answered and closes
   * after tells the page itself (`workerClosing`)
   */
  private startAgainIfSilent(port: MessagePort) {
    this.whenAnswers(port, WORKER_ANSWER_TIMEOUT).then((answered) => {
      if(answered) {
        // the next time it is silent, after another start of the whole site, is not this one
        appNavigationController.releaseReloadTurn(WORKER_SILENT_KEY);
      } else if(appNavigationController.takeReloadTurn(WORKER_SILENT_KEY, 60e3)) {
        this.log.error('the worker does not answer, starting again');
        appNavigationController.reload();
      }
    });
  }

  public async loadAllStates() {
    const loadedStates = await loadStateForAllAccountsOnce();
    const movedTo = this.takeExpectedAccount(loadedStates);
    if(movedTo) {
      await this.handKeyToStart();
      changeAccount(movedTo, false, true);
      return new Promise<never>(noop);
    }

    this.dispatchUserAuth();

    const stateForThisAccount = loadedStates[getCurrentAccount()];
    this.newVersion = stateForThisAccount.newVersion;
    this.oldVersion = stateForThisAccount.oldVersion;
    this.mirrors['state'] = stateForThisAccount.state;
    // * in the objects there are: what stays in its page through a lock has some of them at hand (`chat.appConfig`)
    replaceAppStateSilent(stateForThisAccount.state);
    setAppSettingsSilent(stateForThisAccount.common.settings);
    this.settingsUpdatesBeforeLoad?.forEach(applySettingsUpdate);
    this.settingsUpdatesBeforeLoad = undefined;

    return loadedStates;
  }

  private async dispatchUserAuth(single?: boolean, accountData?: Awaited<ReturnType<typeof AccountController.get>>) {
    accountData ??= await AccountController.get(getCurrentAccount());
    if(accountData.userId) {
      rootScope[single ? 'dispatchEventSingle' : 'dispatchEvent']('user_auth', {
        dcID: accountData.dcId || 0,
        date: accountData.date || (Date.now() / 1000 | 0),
        id: accountData.userId.toPeerId(false)
      });
    }
  }

  /** Moves this tab's mirrors to another signed-in account: whatever the previous one left is dropped and the worker sends the new one's snapshots. The UI of the previous account must be gone by now. */
  public async switchAccount(accountNumber: ActiveAccountNumber) {
    // its events are let in from here on, and what they bring is checked against it (an incoming call is the account's
    // only when it is addressed to it)
    const accountData = await AccountController.get(accountNumber);
    setCurrentAccount(accountNumber);
    void this.dispatchUserAuth(true, accountData);
    this.updateTabState('accountNumber', accountNumber);
    // the service worker streams media for the account of the tab, and the tab's url would not tell it
    this.serviceMessagePort?.invokeVoid('tabAccount', accountNumber);
    this.resetAccountMirrors();
    await this.takeAccount(accountNumber);
  }

  /** What the tab mirrors of the account it shows, from its worker */
  private async takeAccount(accountNumber: ActiveAccountNumber) {
    const managers = bindManagersToSession(rootScope.managers);
    const [state] = await Promise.all([
      managers.appStateManager.getState(),
      this.invoke('mirrorAll', {accountNumber})
    ]);

    this.mirrors.state = state;
    replaceAppStateSilent(state);

    // an account this tab has not shown yet can lack even itself, and the screens read it at once
    if(!this.mirrors.peers[rootScope.myId]) {
      const self = managers.appUsersManager.getApiUsers([{_: 'inputUserSelf'}]).catch(noop);
      await (this.lockedInPlace ? withTimeout(self, SELF_USER_TIMEOUT) : self);
    }

    rootScope.premium = await managers.rootScope.getPremium();
  }

  private resetAccountMirrors() {
    const {avatars} = this.mirrors;
    for(const peerId in avatars) {
      const sizes = avatars[peerId];
      for(const size in sizes) {
        const url = sizes[size as keyof typeof sizes];
        typeof(url) === 'string' && forgetLoadedURL(url);
      }
    }

    // thumbs and stickerThumbs are left to the snapshot: it reconciles them in full
    this.mirrors.avatars = {};
    this.mirrors.messages = {};
    this.mirrors.groupedMessages = {};
    this.mirrors.peers = {};
    this.mirrors.availableReactions = undefined;
    this.appConfig = undefined;
    resetPeers();
    _iterateHistoryStorages((key, value) => {
      this.clearHistoryStorage(key, value, true);
    });
  }

  public hasTabOpenFor(accountNumber: ActiveAccountNumber) {
    return !!this.allTabStates.find((tab) => tab.accountNumber === accountNumber);
  }

  public getOpenTabsCount() {
    return this.allTabStates.length;
  }

  /**
   * Whether a message still waits for the server: it is kept in the worker's memory alone, its draft already gone. One
   * that failed is not counted: it would ask at every close until it is deleted
   */
  public hasUnsentMessages() {
    return Object.values(this.mirrors.messages).some((storage) => {
      // * `pending` alone has also what is made to be looked at and never sent (`generateStandaloneOutgoingMessage`)
      return Object.values(storage).some((message) => message?.pending && message.pFlags.is_outgoing && !message.error);
    });
  }

  public sendAllStates(loadedStates: Awaited<ReturnType<ApiManagerProxy['loadAllStates']>>) {
    const promises: Promise<any>[] = [];
    for(let i = 1; i <= 4; i++) {
      const state = loadedStates[i as ActiveAccountNumber];
      const promise = this.invoke('state', {
        ...state,
        accountNumber: i as ActiveAccountNumber
      });

      promises.push(promise);
    }

    return Promise.all(promises);
  }

  public invokeCrypto<Method extends keyof CryptoMethods>(method: Method, ...args: Parameters<CryptoMethods[typeof method]>) {
    if(!import.meta.env.VITE_MTPROTO_WORKER) {
      return;
    }

    return cryptoMessagePort.invokeCrypto(method, ...args);
  }

  // not the service worker's: it is one for all tabs, and one deactivated by an update would turn off the cache of the new ones
  public async toggleStorages(enabled: boolean, clearWrite: boolean) {
    await toggleStorages(enabled, clearWrite);
    this.invoke('toggleStorages', {enabled, clearWrite});
  }

  public async getMirror<T extends keyof Mirrors>(name: T) {
    const mirror = this.mirrors[name];
    return mirror;
  }

  public addSharedObjectURLUpdateListener(listener: (update: SharedObjectURLUpdate) => void) {
    this.sharedObjectURLUpdateListeners.add(listener);
    return () => this.sharedObjectURLUpdateListeners.delete(listener);
  }

  public getState() {
    return this.getMirror('state');
  }

  /** The tab of its account in use, or the one left last: what every tab hears of sounds or shows in this one alone */
  public isLeastIdleTab() {
    const {tabState} = this;
    return this.allTabStates.every((tab) =>
      tab.accountNumber !== tabState.accountNumber ||
      tab.id === tabState.id ||
      compareTabsByLastUse(tabState, tab) < 0
    );
  }

  public getCacheContext(
    media: ThumbStorageMedia,
    thumbSize: string = THUMB_TYPE_FULL,
    key = getThumbKey(media)
  ) {
    return this.mirrors.thumbs[key]?.[thumbSize] || generateEmptyThumb(thumbSize);
  }

  public getStickerCachedThumb(docId: DocId, toneIndex: string | number) {
    const key = getStickerThumbKey(docId, toneIndex);
    return this.mirrors.stickerThumbs[key];
  }

  public getAvailableReactions() {
    return this.mirrors.availableReactions ||= rootScope.managers.appReactionsManager.getAvailableReactions();
  }

  public getReaction(reaction: string) {
    return callbackify(this.getAvailableReactions(), (availableReactions) => {
      return availableReactions.find((availableReaction) => availableReaction.reaction === reaction);
    });
  }

  public getMessageFromStorage(key: MessagesStorageKey, mid: number) {
    if(key.endsWith('history') && isGlobalHistoryMessageId(mid)) {
      key = this.getGlobalHistoryMessagesStorage();
    }

    const cache = this.mirrors.messages[key];
    return cache?.[mid];
  }

  public getGroupsFirstMessage(message: Message.message) {
    if(!message?.grouped_id) return message;

    const storage = this.mirrors.groupedMessages[message.grouped_id];
    let minMid = Number.MAX_SAFE_INTEGER;
    for(const mid of storage.keys()) {
      if(mid < minMid) {
        minMid = mid;
      }
    }

    return storage.get(minMid);
  }

  public getMidsByGroupedId(groupedId: string, sort: 'asc' | 'desc' = 'asc') {
    return getObjectKeysAndSort(this.mirrors.groupedMessages[groupedId], sort);
  }

  public getMessagesByGroupedId(groupedId: string) {
    const mids = this.getMidsByGroupedId(groupedId, 'asc');
    const storage = this.mirrors.groupedMessages[groupedId];
    return mids.map((mid) => storage.get(mid) as Message.message);
  }

  public getHistoryMessagesStorage(peerId: PeerId): MessagesStorageKey {
    return `${peerId}_history`;
  }

  public getLogsMessagesStorage(peerId: PeerId): MessagesStorageKey {
    return `${peerId}_logs`;
  }

  public getGlobalHistoryMessagesStorage(): MessagesStorageKey {
    return this.getHistoryMessagesStorage(NULL_PEER_ID);
  }

  public getMessageById(messageId: number) {
    if(isGlobalHistoryMessageId(messageId)) {
      return this.getMessageFromStorage(this.getGlobalHistoryMessagesStorage(), messageId);
    }
  }

  public getMessageByPeer(peerId: PeerId, messageId: number) {
    if(!peerId) {
      return this.getMessageById(messageId);
    }

    return (
      this.getMessageFromStorage(this.getHistoryMessagesStorage(peerId), messageId) ||
      this.getMessageFromStorage(this.getLogsMessagesStorage(peerId), messageId)
    );
  }

  public getMessageByPeerOrScheduled(peerId: PeerId, messageId: number, isScheduled?: boolean) {
    return isScheduled ?
      this.getMessageFromStorage(`${peerId}_scheduled`, messageId) :
      this.getMessageByPeer(peerId, messageId);
  }

  public getPeerForAccount(peerId: PeerId, accountNumber: ActiveAccountNumber) {
    const managers = createProxiedManagersForAccount(accountNumber);
    return managers.appPeersManager.getPeer(peerId);
  }

  public getPeer(peerId: PeerId) {
    return this.mirrors.peers[peerId];
  }

  public getUser(userId: UserId) {
    return this.mirrors.peers[userId.toPeerId(false)] as User.user;
  }

  public getChat(chatId: ChatId) {
    return this.mirrors.peers[chatId.toPeerId(true)] as Exclude<Chat, Chat.chatEmpty>;
  }

  public getCommunityFull(communityId: ChatId) {
    return this.mirrors.communityFull[communityId];
  }

  public getCommunityDialog(communityId: ChatId) {
    return this.mirrors.communityDialogs[communityId];
  }

  public getCommunityPeerLinkRequests(communityId: ChatId) {
    return this.mirrors.communityPeerLinkRequests[communityId];
  }

  public isForum(peerId: PeerId) {
    const peer = this.getPeer(peerId);
    return !!(peer as Chat.channel)?.pFlags?.forum;
  }

  public isBotforum(peerId: PeerId) {
    const peer = this.getPeer(peerId);
    return !!(peer as User.user)?.pFlags?.bot_forum_view;
  }

  public isMonoforum(peerId: PeerId) {
    const peer = this.getPeer(peerId);
    return !!(peer as Chat.channel)?.pFlags?.monoforum;
  }

  public canManageBotforumTopics(peerId: PeerId) {
    const peer = this.getPeer(peerId);
    return !!(peer as User.user)?.pFlags?.bot_forum_can_manage_topics;
  }

  public isAvatarCached(peerId: PeerId, size?: PeerPhotoSize) {
    const saved = this.mirrors.avatars[peerId];
    if(size === undefined) {
      return !!saved;
    }

    return !!(saved && saved[size] && !(saved[size] instanceof Promise));
  }

  public loadAvatar(peerId: PeerId, photo: UserProfilePhoto.userProfilePhoto | ChatPhoto.chatPhoto, size: PeerPhotoSize, accountNumber?: ActiveAccountNumber) {
    const otherAccountManagers = accountNumber ? getOtherAccountManagers(accountNumber) : undefined;
    if(otherAccountManagers) {
      return otherAccountManagers.appAvatarsManager.loadAvatar(peerId, photo, size);
    }

    const saved = this.mirrors.avatars[peerId] ??= {};
    if(saved[size]) {
      return saved[size];
    }

    // one asked for an account by name (a call's, which outlives a switch) goes through that account's own managers: what
    // comes back once the tab is on another account still reaches whoever asked
    const managers = accountNumber ? getAccountManagers(accountNumber) : bindManagersToSession(rootScope.managers);
    const promise = saved[size] = managers.appAvatarsManager.loadAvatar(peerId, photo, size);
    // Don't cache a failed load permanently so a retry works: any rejection (e.g. FILE_ID_INVALID for a stale photo_id),
    // or a video load that resolved to nothing. Successful loads overwrite the entry with the URL via 'mirror'.
    const isVideo = size === 'photo_video' || size === 'photo_video_full';
    Promise.resolve(promise).then(
      (url) => { if(isVideo && !url && saved[size] === promise) delete saved[size]; },
      () => { if(saved[size] === promise) delete saved[size]; }
    );
    return promise;
  }

  public getAppConfig(overwrite?: boolean) {
    if(overwrite) {
      this.appConfig = undefined;
    }

    if(!this.appConfig) {
      const promise = rootScope.managers.apiManager.getAppConfig().then((appConfig) => {
        if(this.appConfig === promise) {
          this.appConfig = appConfig;
        }

        return appConfig;
      }, (err) => {
        // refused (the client is locked): asked again by the next one who wants it
        if(this.appConfig === promise) {
          this.appConfig = undefined;
        }

        throw err;
      });

      return this.appConfig = promise;
    }

    return this.appConfig;
  }

  public isPremiumFeaturesHidden(): MaybePromise<boolean> {
    return callbackify(this.isPremiumPurchaseBlocked(), (isPremiumPurchaseBlocked) => {
      return isPremiumPurchaseBlocked && !rootScope.premium;
    });
  }

  public isPremiumPurchaseBlocked(): MaybePromise<boolean> {
    return callbackify(this.getAppConfig(), (appConfig) => {
      return !!appConfig.premium_purchase_blocked;
    });
  }

  public async hasSomeonePremium() {
    let hasSomeonePremium = false;
    for(const accountNumber of await AccountController.getAccountNumbers()) {
      const managers = createProxiedManagersForAccount(accountNumber);
      hasSomeonePremium ||= await managers.rootScope.getPremium();
      if(hasSomeonePremium) break;
    }

    return hasSomeonePremium;
  }

  public updateTabState<T extends keyof TabState>(key: T, value: TabState[T]) {
    this.tabState[key] = value;
    this.invokeVoid('tabState', this.tabState);
  }

  public updateTabStateIdle(idle: boolean) {
    this.updateTabState('idleStartTime', idle ? Date.now() : 0);
  }

  private onMirrorTask = (payload: MirrorTaskPayload, source?: MessageEventSource) => {
    if(source && this.leftWorkers.has(source)) return;
    const {name, key, value, accountNumber} = payload;
    if(payload.previousUrl) {
      forgetLoadedURL(payload.previousUrl);
    }
    payload.previousUrls?.forEach(forgetLoadedURL);

    const isSettingsUpdate = name === 'state' && key === 'settings';
    if(!isSettingsUpdate && accountNumber !== getCurrentAccount()) return;

    const result = this.processMirrorTaskMap[name]?.(payload);
    if(result === false) {
      return;
    }

    if(key === undefined) {
      this.mirrors[name] = value;
      return;
    }

    const mirror = this.mirrors[name] ??= {} as any;
    setDeepProperty(mirror, key, value, true);
  };

  public async setInterval(callback: () => void, ms: number) {
    const intervalId = ++this.lastIntervalId;
    this.intervals.set(intervalId, {callback, ms});
    await this.startInterval(intervalId);
    return intervalId;
  }

  private async startInterval(intervalId: number) {
    const interval = this.intervals.get(intervalId);
    if(interval) interval.workerId = await this.invoke('setInterval', interval.ms);
  }

  public async clearInterval(intervalId: number) {
    const workerId = this.intervals.get(intervalId)?.workerId;
    this.intervals.delete(intervalId);
    if(workerId !== undefined) await this.invoke('clearInterval', workerId);
  }

  private createSingleManagerProxy<T>(name: string): ModifyFunctionsToAsync<T> {
    const proxy = new Proxy({}, {
      get: (target, p, receiver) => {
        return (...args: any[]) => {
          const promise = apiManagerProxy.invoke('singleManager', {
            name,
            method: p as string,
            args
          });

          return promise;
        };
      }
    });

    return proxy as any;
  }

  /** From the moment they ask no key is handed over, and a start of this tab's own on the way locks the site at once */
  public willLock() {
    this.lockAsked = true;
    this.lockTaken ??= deferredPromise();
    noteSiteStartingAgain();
  }

  /** Once. The tab stays in its page when it can, unless it is to go to `url` */
  public lock(url?: URL) {
    if(this.siteLocked) {
      return;
    }

    noteSiteStartingAgain();
    takeMainWorkerName(announceLock(this.mainBroadcastChannel, getMainWorkerName()));
    this.takeLock(url);
  }

  /** Another tab or a worker has locked the site. Heard by a tab locked already, it takes its new worker down as well */
  private lockWithSite(lock: string) {
    if(!takeMainWorkerName(lock)) {
      return;
    }

    noteSiteStartingAgain();
    if(!this.siteLocked) {
      this.takeLock();
    } else if(this.lockedInPlace) {
      this.leaveWorker();
    }
  }

  private async takeLock(url?: URL) {
    this.siteLocked = true;
    this.lockTaken ??= deferredPromise();
    if(!url && await this.closeAppForLock()) {
      this.leaveWorker();
    } else {
      // * told of the lock with no lock screen up too: the page may be a while going, and the wallet and what is playing are not to wait for that
      rootScope.dispatchEventSingle('app_locked');
      this.forgetServiceWorkerKey();
      this.startAgainForSite(url);
    }
  }

  public whenLockTaken() {
    return this.lockTaken;
  }

  public isLockedInPlace() {
    return !!this.lockedInPlace;
  }

  /** From the lock being asked for till the app is opened again */
  public isLocked() {
    return !!(this.lockAsked || this.siteLocked || this.lockedInPlace);
  }

  /** The app closed behind the lock screen. False where only starting the page again locks the tab: no app is up in it, a call is, or its worker cannot be replaced */
  private async closeAppForLock() {
    if(
      this.startingAgainForSite ||
      this.passcodeChanges.whenDone() ||
      this.passcodeChangesHere ||
      import.meta.env.VITE_MTPROTO_SW ||
      Modes.noWorker ||
      !hotReloadGuard.canCloseForLock?.()
    ) {
      return false;
    }

    try {
      // the screen covers the app by then: what is on it may take as long as it likes to load
      const screen = Promise.resolve(this.onToggleLock(true));
      // not loaded after all, it has nowhere to enter the passcode
      screen.catch(() => this.siteLocked && this.startAgainForSite());
      await withTimeout(screen, LOCK_SCREEN_TIMEOUT);
      // asked again: an account switch may have begun meanwhile
      return hotReloadGuard.canCloseForLock() && await hotReloadGuard.closeForLock() && !this.startingAgainForSite;
    } catch(err) {
      this.log.error('the app could not be closed for the lock', err);
      return false;
    }
  }

  /** Locked where it is, the tab keeps nothing of its accounts: not the passcode's key, nor what it has read and been told of them */
  public forgetAccounts() {
    this.forgetEncryptionKey();
    AppStorage.forgetEncryptedForAll();
    sessionStorage.forgetCache();
    forgetLoadedStates();
    clearLogBuffer();

    this.resetAccountMirrors();
    reconcileObjectURLMirrorSnapshot(this.mirrors.thumbs, {}, 2);
    reconcileObjectURLMirrorSnapshot(this.mirrors.stickerThumbs, {}, 1);
    this.mirrors.communityFull = {};
    this.mirrors.communityDialogs = {};
    this.mirrors.communityPeerLinkRequests = {};
    resetCommunities();
    this.settingsUpdatesBeforeLoad = [];
    replaceAppStateSilent(this.mirrors.state = copy(STATE_INIT));
    rootScope.premium = false;
  }

  /** The passcode's key as a worker hands it over. Nothing is taken of one the tab has left, or leaves meanwhile */
  private async takeKeyFrom(worker: MessageEventSource, bytes: Parameters<typeof importEncryptionKey>[0], beforeSaving?: () => void) {
    if(this.leftWorkers.has(worker)) return;
    const port = this.workerPort;
    const encryptionKey = await importEncryptionKey(bytes);
    if(port !== this.workerPort) return;
    beforeSaving?.();
    EncryptionKeyStore.save(encryptionKey);
  }

  private forgetEncryptionKey() {
    EncryptionKeyStore.resetDeferred();
    this.forgetServiceWorkerKey();
  }

  private forgetServiceWorkerKey() {
    this.serviceMessagePort?.invokeVoid('forgetEncryptionKey', undefined);
  }

  /** The worker closes once every tab has left it: nothing more is asked of it, and another one takes its place */
  private leaveWorker() {
    // the passcode may have just been entered here, or its key come from the worker
    this.forgetEncryptionKey();
    // paused by a tab changing the passcode, which has gone with the lock
    CacheStorageController.temporarilyToggle(true);
    this.lockedInPlace = true;
    this.lockAsked = false;
    this.lockTaken?.resolve();

    const {workerPort: port, closeMTProtoWorker} = this;
    const letGo = () => {
      this.leftWorkers.delete(port);
      this.detachPort(port);
      // a worker of this tab alone does not close by itself, only tells when it may be
      closeMTProtoWorker();
    };
    this.leftWorkers.set(port, letGo);
    this.invokeVoid('leave', undefined, port);
    this.abandonPort(port);
    this.workerToldClosing && letGo();
    this.startLockedWorker();
  }

  /** As at the start of a locked page. Another tab may have unlocked it already */
  private startLockedWorker() {
    forgetLoadedURLs();
    rootScope.dispatchEventSingle('worker_replaced');

    this.registerWorker();
    this.sendEnvironment();
    this.invokeVoid('tabState', this.tabState);
    this.serviceWorkerOffline && this.tellServiceWorkerOffline();
    this.threadedWorkerRestarts.forEach((restart) => restart());
    for(const intervalId of this.intervals.keys()) {
      this.startInterval(intervalId);
    }

    this.invoke('isLocked', undefined).then((isLocked) => {
      if(!isLocked) this.onToggleLock(false);
    }, noop);
  }

  /**
   * The tab locked where it is has the passcode's key again, and its worker too: the accounts are read anew, as at a
   * start. False when only a start will do (`startAgainUnlocked`): its account is no longer in its slot, or a newer
   * version has started in another tab, whose data this one must not write over
   */
  public async openAfterLock() {
    const accountNumber = getCurrentAccount();
    const {myId} = rootScope;
    this.siteLocked = this.lockAsked = false;
    this.lockTaken = undefined;
    noteSiteUnlocked();

    if((await sessionStorage.get('k_build', false) ?? 0) > App.build) return false;

    const settingsBefore = copy(unwrap(appSettings));
    const loadedStates = await this.loadAllStates();
    const {state, userId, common: {settings}} = loadedStates[accountNumber];
    if(state.authState._ !== 'authStateSignedIn' || userId?.toPeerId(false) !== myId) {
      return false;
    }

    await this.sendAllStates(loadedStates);
    setCurrentAccount(accountNumber);
    this.onLanguageChange(I18n.getLastRequestedLangCode());
    await this.takeAccount(accountNumber);
    this.lockedInPlace = false;
    // changed meanwhile in a tab of another worker, which has told only its own tabs
    changedDeepPaths(settingsBefore, settings).forEach((path) => rootScope.dispatchEventSingle('settings_updated', {
      key: joinDeepPath('settings', path),
      value: getDeepProperty(settings, path),
      settings,
      writtenElsewhere: true
    }));
    if(settings.theme !== settingsBefore.theme) rootScope.dispatchEventSingle('theme_change');
    return true;
  }

  public async startAgainUnlocked() {
    this.startingAgainForSite = true;
    this.expectAccount(getCurrentAccount());
    await this.handKeyToStart();
    appNavigationController.reload();
  }

  /**
   * The worker they share goes first, so none of them comes back to it. `dropFlags` leave every tab's URL; `url` is
   * where this tab goes when its own query string changes more than that
   */
  public reloadEveryTab(dropFlags: string[] = [], url?: URL) {
    // counted before the others hear it: a tab whose page is on its way to the next one hears nothing
    noteSiteStartingAgain();
    this.invokeVoid('terminate', undefined);
    this.mainBroadcastChannel.emit('reload', dropFlags.length ? {dropFlags} : undefined);
    this.startAgainForSite(url ?? getURLWithoutFlags(dropFlags));
  }

  /**
   * Another worker of the site has changed the passcode or moved the slots: this worker goes first, so that this tab does
   * not come back to it. The tab starts again with its own account (`expectAccount`); `handKey`: with the passcode's key,
   * which is as it was
   */
  private async startAgainWithoutWorker(handKey?: boolean) {
    // already starting again - after its worker's sign-outs, or with the site: that start knows where to go
    if(this.startingAgainForSite) {
      return;
    }

    // the account and its address as they are now: a switch in place may begin while the key is handed over
    const accountNumber = getCurrentAccount();
    const url = this.addressOf(accountNumber);
    this.expectAccount(accountNumber);
    if(this.lockAsked) {
      this.lock(url);
      return;
    }

    this.startingAgainForSite = true;
    toggleStorages(false, true);
    this.invokeVoid('terminate', undefined);
    handKey && await this.handKeyToStart();
    if(this.lockAsked) {
      this.lock(url);
      return;
    }

    appNavigationController.reload(url);
  }

  /**
   * The slot the start looks for its account from (`expectAccount`) is the address's. Its chat goes with it while the
   * address is the account's, as in a slot that moved - not across a switch in place, which changes the account first
   */
  private addressOf(accountNumber: ActiveAccountNumber) {
    const addressAccount = getCurrentAccountFromURL(location.href);
    return createAppURLForAccount(accountNumber, undefined, addressAccount === accountNumber || addressAccount === getCurrentAccount());
  }

  private async handKeyToStart() {
    if(EncryptionKeyStore.getUndeferred()) {
      await saveEncryptionKeyForHandoff().catch(noop);
    }
  }

  /**
   * This tab starts again on its own, as `accountNumber`: its account (`rootScope.myId`) is the one it is to start with,
   * wherever the slots have put it by then - a worker's sign-out moves them after it (`takeExpectedAccount`)
   */
  private expectAccount(accountNumber: ActiveAccountNumber, userId = rootScope.myId?.toUserId()) {
    if(!userId) {
      return;
    }

    try {
      window.sessionStorage.setItem(EXPECTED_ACCOUNT_KEY, accountNumber + ':' + userId);
    } catch(err) {}
  }

  /**
   * The slot its account has when the start this tab was to make as another (`expectAccount`) finds it moved there.
   * Taken once: the next start is the user's own. An account found nowhere is not looked for
   */
  private takeExpectedAccount(loadedStates: Awaited<ReturnType<typeof loadStateForAllAccountsOnce>>) {
    const expected = readExpectedAccount();
    try {
      window.sessionStorage.removeItem(EXPECTED_ACCOUNT_KEY);
    } catch(err) {}

    const currentAccount = getCurrentAccount();
    if(!expected || !isExpectedAsAnother(expected, currentAccount, loadedStates[currentAccount].userId ?? '')) {
      return;
    }

    const {userId} = expected;
    const movedTo = ACCOUNT_NUMBERS.find((accountNumber) => loadedStates[accountNumber].userId === userId);
    // Carry the expected user across the redirect because the slots can move again before the next start.
    movedTo && this.expectAccount(movedTo, userId);
    return movedTo;
  }

  /**
   * As every tab of the site starts again. Not while the worker turns the passcode on or off or changes it for this tab:
   * the page gone, the worker may go with it and leave what it moves half way. A worker that does not answer is not
   * waited for long
   */
  private startAgainForSite(url?: URL) {
    this.startingAgainForSite = true;
    noteSiteStartingAgain();
    const changing = this.passcodeChanges.whenDone();
    callbackify(changing && withTimeout(changing, PASSCODE_CHANGE_WAIT), () => {
      appNavigationController.reload(url);
    });
  }

  /**
   * With what the tab itself does of the change before and after the worker's part (the caches paused, the key saved):
   * locked in the middle, it starts again, for closed in place it would go on with it. That start waits for the worker's
   * part alone: a worker told to go answers nothing of the rest
   */
  public async whilePasscodeChanges<T>(change: () => Promise<T>) {
    ++this.passcodeChangesHere;
    try {
      return await change();
    } finally {
      --this.passcodeChangesHere;
    }
  }

  /** Not once the site starts again: this tab goes */
  public changePasscodeInWorker<T>(invoke: () => Promise<T>) {
    if(this.startingAgainForSite) {
      return Promise.reject(makeError('CANCELED'));
    }

    return this.passcodeChanges.add(invoke());
  }

  /** Where this tab starts again as the managers of a slot go for not serving it (isSlotServed): at `url`, nor once the account `session` is over. Not `starting` any more: not there, unless another has been asked for since */
  public startAgainAt(url: URL | undefined, session: AccountSession, starting: boolean) {
    if(starting) {
      url && (this.startAgainFor = {url, session});
    } else if(url && this.startAgainFor?.url === url) {
      this.startAgainFor = undefined;
    }
  }

  public isStartingAgain() {
    return !!this.startingAgainForSite;
  }

  public isLoggingOut() {
    return !!this.loggedOut;
  }

  public async clearCacheStoragesByNames(names: CacheStorageDbName[]) {
    await this.cacheStorageThreadedControls.clearCacheStoragesByNames(names);
  }
}

interface ApiManagerProxy extends MTProtoMessagePort<true> {}

const apiManagerProxy = new ApiManagerProxy();
MOUNT_CLASS_TO.apiManagerProxy = apiManagerProxy;
export default apiManagerProxy;
