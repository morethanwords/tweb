import type {ModifyFunctionsToAsync} from '@types';
import {type State} from '@config/state';
import type {Chat, ChatFull, ChatPhoto, Message, MessagePeerReaction, PeerNotifySettings, Reaction, User, UserProfilePhoto} from '@layer';
import type {CryptoMethods} from '@lib/crypto/crypto_methods';
import type ThumbsStorage from '@lib/storages/thumbs';
import type {ThumbStorageMedia} from '@lib/storages/thumbs';
import type {AppReactionsManager} from '@appManagers/appReactionsManager';
import type {MessagesStorageKey} from '@appManagers/appMessagesManager';
import type {AppAvatarsManager, PeerPhotoSize} from '@appManagers/appAvatarsManager';
import rootScope, {BroadcastEvents} from '@lib/rootScope';
import webpWorkerController from '@lib/webp/webpWorkerController';
import DEBUG, {MOUNT_CLASS_TO} from '@config/debug';
import {isLogBufferEnabled} from '@lib/debug/logsBuffer';
import sessionStorage from '@lib/sessionStorage';
import {noteSiteStartingAgain, saveEncryptionKeyForHandoff, writeEncryptionKeyHandoff} from '@lib/passcode/keyHandoff';
import webPushApiManager from '@lib/webPushApiManager';
import {cleanUpLastAccount} from '@lib/accounts/signedOutCleanup';
import ENVIRONMENT from '@environment/index';
import loadStateForAllAccountsOnce from '@appManagers/utils/state/loadState';
import opusDecodeController, {getReceivedOpusMaxSize} from '@lib/opusDecodeController';
import MTProtoMessagePort, {ThreadedWorkerEvents} from '@lib/mainWorker/mainMessagePort';
import cryptoMessagePort from '@lib/crypto/cryptoMessagePort';
import SuperMessagePort, {WORKER_ANSWER_TIMEOUT} from '@lib/superMessagePort';
import IS_SHARED_WORKER_SUPPORTED from '@environment/sharedWorkerSupport';
import {IS_SAFARI} from '@environment/userAgent';
import toggleStorages from '@helpers/toggleStorages';
import idleController from '@helpers/idleController';
import ServiceMessagePort, {tellServiceWorker} from '@lib/serviceWorker/serviceMessagePort';
import deferredPromise, {CancellablePromise} from '@helpers/cancellablePromise';
import {makeWorkerURL} from '@helpers/setWorkerProxy';
import usableWorkerURL from '@helpers/usableWorkerURL';
import ServiceWorkerURL from '../../sw?worker&url';
import {takeMainWorker} from '@lib/mainWorker/startMainWorker';
import {EXPECTED_ACCOUNT_KEY, isExpectedAsAnother, readExpectedAccount} from '@lib/accounts/redirectedStart';
import {dropBootSnapshotsOnEvent} from '@lib/bootSnapshot/common';
import setDeepProperty, {joinDeepPath, splitDeepPath} from '@helpers/object/setDeepProperty';
import getThumbKey from '@lib/storages/utils/thumbs/getThumbKey';
import {NULL_PEER_ID, TEST_NO_STREAMING, THUMB_TYPE_FULL} from '@appManagers/constants';
import generateEmptyThumb from '@lib/storages/utils/thumbs/generateEmptyThumb';
import getStickerThumbKey from '@lib/storages/utils/thumbs/getStickerThumbKey';
import callbackify from '@helpers/callbackify';
import isGlobalHistoryMessageId from '@appManagers/utils/messageId/isGlobalHistoryMessageId';
import {forgetLoadedURL} from '@helpers/dom/loadedUrlCache';
import type {SharedObjectURLUpdate} from '@helpers/objectUrlUtils';
import {replaceAppStateSilent, setAppStateSilent} from '@stores/appState';
// * keeps the page's ignored restriction reasons in step with the mirrored state from the start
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
import {setAppSettingsSilent} from '@stores/appSettings';
import {batch} from 'solid-js';
import {reconcile} from 'solid-js/store';
import createNotificationImage from '@helpers/createNotificationImage';
import EncryptionKeyStore, {importEncryptionKey} from '@lib/passcode/keyStore';
import DeferredIsUsingPasscode from '@lib/passcode/deferredIsUsingPasscode';
import CacheStorageController, {CacheStorageDbName} from '@lib/files/cacheStorage';
import type {PushSingleManager} from '@appManagers/pushSingleManager';
import getDeepProperty from '@helpers/object/getDeepProperty';
import isObject from '@helpers/object/isObject';
import {_changeHistoryStorageKey, _deleteHistoryStorage, _iterateHistoryStorages, _useHistoryStorage} from '@stores/historyStorages';
import {
  reconcileCommunityDialog,
  reconcileCommunityDialogs,
  reconcileCommunityFull,
  reconcileCommunityFulls,
  reconcileCommunityPeerLinkRequests,
  reconcileCommunityPeerLinkRequestsState
} from '@stores/communities';
import SlicedArray, {SliceEnd} from '@helpers/slicedArray';
import {createHistoryStorageSearchSlicedArray} from '@appManagers/utils/messages/createHistoryStorage';
import tabId from '@config/tabId';
import Modes, {getURLWithoutFlags, LOADED_KEPT_FLAGS} from '@config/modes';
import appNavigationController from '@components/appNavigationController';
import {BroadcastChannelWrapper, createBroadcastChannelWrapper} from './broadcastChannelWrapper';
import {isReloadForThisBuild, MainBroadcastChannelEvents, PASSCODE_CHANGE_WAIT, trackPasscodeChanges, unversionedMainBroadcastChannelName} from '@config/broadcastChannel';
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
  state: State,
  thumbs: ThumbsStorage['thumbsCache'],
  stickerThumbs: ThumbsStorage['stickerCachedThumbs'],
  availableReactions: AppReactionsManager['availableReactions'] | Promise<AppReactionsManager['availableReactions']>,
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
  avatars: AppAvatarsManager['savedAvatarURLs'],
  historyStorage: any
};

export type MirrorTaskPayload<
  T extends keyof Mirrors = keyof Mirrors
  // K extends keyof Mirrors[T] = keyof Mirrors[T],
  // J extends Mirrors[T][K] = Mirrors[T][K]
> = {
  name: T,
  // key?: K,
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
  peerTypeNotifySettings?: PeerNotifySettings,
  /** the chat's sound is off: shown without one */
  noSound?: boolean,
  accountNumber: ActiveAccountNumber,
  isOtherTabActive?: boolean
};

export type NotificationBuildStoryTaskPayload = {
  story: {peerId: PeerId, storyId: number},
  accountNumber: ActiveAccountNumber,
  isOtherTabActive?: boolean
};

export type NotificationBuildStoryReactionTaskPayload = {
  // * peerId is the one who reacted, storyId is our own story they reacted to
  storyReaction: {peerId: PeerId, storyId: number, reaction: Reaction, showPreview: boolean},
  accountNumber: ActiveAccountNumber,
  isOtherTabActive?: boolean
};

// * discriminated union: `'story' in payload` / `'storyReaction' in payload` narrow to their variant
export type NotificationBuildTaskPayload =
  NotificationBuildMessageTaskPayload |
  NotificationBuildStoryTaskPayload |
  NotificationBuildStoryReactionTaskPayload;

export type TabState = {
  chatPeerIds: PeerId[],
  idleStartTime: number,
  accountNumber: number,
  id: number
};

// * this client's own registration, of all the origin has
const SERVICE_WORKER_SCOPE = './';
// * when a page last started again for want of its worker's first answer (`WORKER_ANSWER_TIMEOUT`)
const WORKER_SILENT_KEY = 'tweb-worker-silent';
// * how long what a sign-out does in the tab may keep it from starting again
const LOGGED_OUT_CLEANUP_TIMEOUT = 3000;

/**
 * A setting as the worker has changed it, into what the tab shows: as the worker has it - what it no longer has of an
 * object goes from the tab too, which would keep it if the object were merged into what it had
 */
function applySettingsUpdate({key, settings}: BroadcastEvents['settings_updated']) {
  const path = splitDeepPath(key).slice(1);
  setAppSettingsSilent(...path, reconcile(getDeepProperty(settings, path)));
}

class ApiManagerProxy extends MTProtoMessagePort {
  // private worker: /* Window */Worker;
  // private sockets: Map<number, Socket> = new Map();
  private mirrors: Mirrors;
  // * the settings changed before this tab's own read of them is in (`loadAllStates`), which is older: taken after it
  private settingsUpdatesBeforeLoad: BroadcastEvents['settings_updated'][] = [];

  public newVersion: string;
  public oldVersion: string;

  private tabState: TabState;
  private allTabStates: TabState[];

  public share: ShareData;
  /** what the worker's lock toggles: the lock screen's controller sets it, so that this module does not import UI */
  public onToggleLock: (isLocked: boolean) => void;
  // * this tab starts again, and says where to itself: every tab of the site was told to, or it signs out
  private startingAgainForSite: boolean;
  // * the user has asked to lock the client (`willLock`), and the site has been told to start again locked (`lock`)
  private lockAsked: boolean;
  private siteLocked: boolean;
  // * the sign-outs of its worker the tab starts again after, once it has let go of what it holds (`onLoggedOut`)
  private loggedOut: BroadcastEvents['logging_out'][];
  // * where this tab starts again as the managers of a slot that serve it no more go (isSlotServed): where it was
  // * starting, or the account it was switching to - not where any tab of a slot whose account had left goes. Only
  // * while the account session it asked in lasts: the account the tab shows since stays
  private startAgainFor: {url: URL, session: AccountSession};
  // * the worker turning the passcode on or off or changing it for this tab (`changePasscodeInWorker`)
  private passcodeChanges = trackPasscodeChanges();

  public serviceMessagePort: ServiceMessagePort<true>;
  private lastServiceWorker: ServiceWorker;

  /** see tellServiceWorker */
  public tellServiceWorker<T extends Parameters<ServiceMessagePort<true>['invokeVoid']>[0]>(
    type: T,
    payload: Parameters<ServiceMessagePort<true>['invokeVoid']>[1]
  ) {
    return tellServiceWorker(this.serviceMessagePort, !!this.lastServiceWorker, type, payload);
  }

  private pingServiceWorkerPromise: CancellablePromise<void>;

  private processMirrorTaskMap: {
    [type in keyof Mirrors]?: (payload: MirrorTaskPayload) => void | boolean
  };

  private appConfig: MaybePromise<MTAppConfig>;

  private closeMTProtoWorker = noop;

  // * makes the pool of a type at least so many members, and says how many there are (see `ensureThreadedWorkers`)
  private threadedWorkerGrowers: {[type in ThreadedWorkerType]?: (workers: number) => number} = {};
  private threadedWorkersWanted: {[type in ThreadedWorkerType]?: number} = {};

  private intervals: Map<number, () => any>;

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
        // * deletions must prune emptied per-peer containers, and must not
        // * create a container for a peer this tab never cached
        if(payload.key && payload.value === undefined) {
          deleteObjectURLMirrorValue(this.mirrors.avatars as object, payload.key);
          return false;
        }
      },
      messages: (payload) => {
        if(!payload.key) { // * mirroring all messages at once
          for(const key in payload.value) {
            for(const mid in payload.value[key]) {
              this.processMirrorTaskMap.messages({
                name: payload.name,
                accountNumber: payload.accountNumber,
                key: joinDeepPath(key, mid),
                value: payload.value[key][mid] as any
              });
            }
          }

          return;
        }

        const message = payload.value as Message.message | Message.messageService;
        let mid: number, groupedId: string;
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

        if(!groupedId) {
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
        if(!payload.key) { // * mirroring all history storages at once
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
          let slicedArray: SlicedArray<any> = historyStorage.searchHistory || historyStorage.history;
          if(!slicedArray) {
            slicedArray = property === 'searchHistory' ? createHistoryStorageSearchSlicedArray() : new SlicedArray();
            setHistoryStorage(property, slicedArray);
          }

          // @ts-ignore
          slicedArray[smth1](...payload.value);
        } else {
          // * what the worker put there takes the place of what was: a store merges an object into the one before
          // * it, which would keep what the old had and the new lacks (a keyboard's rows under the force reply after it)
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

    // * a PDF in a tab of its own is no tab of the app: it reaches no worker, and no worker counts it among the tabs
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
      // media of a tab on any other account pauses when this one starts playing
      'media_play'
    ]);

    // const perf = performance.now();
    this.addMultipleEventsListeners({
      convertWebp: ({fileName, bytes}) => {
        return webpWorkerController.convert(fileName, bytes);
      },

      convertOpus: ({fileName, bytes}) => {
        return opusDecodeController.pushDecodeTask(bytes, false, getReceivedOpusMaxSize(bytes.length)).then((result) => result.bytes);
      },

      event: ({name, args, accountNumber}) => {
        const isDifferentAccount = accountNumber && accountNumber !== getCurrentAccount();
        // * a chat or a message gone from an account, a sign-out, Clear cache: the snapshots go as the event comes, from
        // * the start on - before the event of an account the tab does not show is left out here. With the snapshot off
        // * too (Modes.snapshot): a tab with it on may have written one and closed. Never on the test servers, whose
        // * accounts are kept apart
        !Modes.test && dropBootSnapshotsOnEvent(name, args, accountNumber || getCurrentAccount(), Modes.snapshot);
        // * a call goes on after the tab has switched to another account: what is said about it comes
        // * from its own account, whichever the tab shows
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

      tabsUpdated: (payload) => {
        this.allTabStates = payload;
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
        const callback = this.intervals.get(intervalId);
        if(callback) {
          callback();
        }
      },

      growThreadedWorkers: ({type, workers}) => {
        this.ensureThreadedWorkers(type, workers);
      },

      saveEncryptionKey: async(payload) => {
        EncryptionKeyStore.save(await importEncryptionKey(payload));
      },

      toggleLock: (isLocked) => {
        this.onToggleLock?.(isLocked);
      },

      // * the worker closes as every tab of the site starts again: this page waits for it no more. One that hears that
      // * message itself - it may come a moment after this, which the worker sends once it has it - starts again as
      // * the message says (the address may change)
      workerClosing: () => {
        setTimeout(() => {
          if(!this.startingAgainForSite) {
            this.startAgainForSite();
          }
        }, 500);
      },

      toggleCacheStorage: (enabled) => {
        CacheStorageController.temporarilyToggle(enabled);
      },

      resetEncryptableCacheStorages: () => {
        CacheStorageController.resetOpenEncryptableCacheStorages();
      },

      toggleUsingPasscode: async(payload) => {
        const encryptionKey = await importEncryptionKey(payload.encryptionKey);
        DeferredIsUsingPasscode.resolveDeferred(payload.isUsingPasscode);
        EncryptionKeyStore.save(encryptionKey);
      },

      // * a sign-out of this worker may have moved the slots before, and its tabs not been told yet
      passcodeChangedElsewhere: () => {
        this.startAgainWithoutWorker();
      },

      // * the passcode stays as it is
      slotsMovedElsewhere: () => {
        this.startAgainWithoutWorker(true);
      }

      // hello: () => {
      //   this.log.error('time hello', performance.now() - perf);
      // }
    });

    this.mainBroadcastChannel = createBroadcastChannelWrapper<MainBroadcastChannelEvents>(unversionedMainBroadcastChannelName);

    this.mainBroadcastChannel.on('reload', (payload) => {
      if(!isReloadForThisBuild(payload)) {
        return;
      }

      this.startAgainForSite(payload ? getURLWithoutFlags(payload.dropFlags) : undefined);
    });


    this.cacheStorageThreadedControls = createCacheStorageThreadedControls({apiManagerProxy: this});

    // this.addTaskListener('socketProxy', (task) => {
    //   const socketTask = task.payload;
    //   const id = socketTask.id;
    //   //console.log('socketProxy', socketTask, id);

    //   if(socketTask.type === 'send') {
    //     const socket = this.sockets.get(id);
    //     socket.send(socketTask.payload);
    //   } else if(socketTask.type === 'close') { // will remove from map in onClose
    //     const socket = this.sockets.get(id);
    //     socket.close();
    //   } else if(socketTask.type === 'setup') {
    //     const socket = new Socket(socketTask.payload.dcId, socketTask.payload.url, socketTask.payload.logSuffix);

    //     const onOpen = () => {
    //       //console.log('socketProxy onOpen');
    //       this.postMessage({
    //         type: 'socketProxy',
    //         payload: {
    //           type: 'open',
    //           id
    //         }
    //       });
    //     };
    //     const onClose = () => {
    //       this.postMessage({
    //         type: 'socketProxy',
    //         payload: {
    //           type: 'close',
    //           id
    //         }
    //       });

    //       socket.removeEventListener('open', onOpen);
    //       socket.removeEventListener('close', onClose);
    //       socket.removeEventListener('message', onMessage);
    //       this.sockets.delete(id);
    //     };
    //     const onMessage = (buffer: ArrayBuffer) => {
    //       this.postMessage({
    //         type: 'socketProxy',
    //         payload: {
    //           type: 'message',
    //           id,
    //           payload: buffer
    //         }
    //       });
    //     };

    //     socket.addEventListener('open', onOpen);
    //     socket.addEventListener('close', onClose);
    //     socket.addEventListener('message', onMessage);
    //     this.sockets.set(id, socket);
    //   }
    // });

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
      // * the worker's sign-outs come one after another in the order they were made, each with the slots as the one
      // * before left them: the tab goes where all of them together have put its account
      if(this.loggedOut) {
        this.loggedOut.push(loggedOut);
        return;
      }

      this.loggedOut = [loggedOut];
      // * to where the sign-out says, not where the worker closing as told (`workerClosing`) would have it
      this.startingAgainForSite = true;
      // * with nothing signed out the accounts' own stay as they are: the push subscription, the service worker, t.me's
      // * word that one is signed in
      const signedOut = !loggedOut.slotLeft;
      // const toClear: CacheStorageDbName[] = ['cachedFiles', 'cachedStreamChunks'];
      Promise.all([
        toggleStorages(false, true),
        // TODO: Check here
        // * both wait for a service worker that may never come up
        signedOut && withTimeout(cleanUpLastAccount(), LOGGED_OUT_CLEANUP_TIMEOUT),
        this.invokeVoid('terminate', undefined), // * terminate mtproto worker
        signedOut && this.serviceWorkerRegistration?.unregister().catch(noop) // * release storages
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

    // * (told to a worker: a PDF's tab of its own has none, and what is sent to none waits for good)
    if(!IS_PDF_TAB_PAGE) {
      idleController.addEventListener('change', (idle) => {
        this.updateTabStateIdle(idle);
      });
      this.updateTabStateIdle(idleController.isIdle);
    }

    // this.sendState();
  }

  private clearHistoryStorage(
    historyStorageKey: string,
    value: ReturnType<typeof _useHistoryStorage>,
    shouldDelete: boolean
  ) {
    const [historyStorage, setHistoryStorage] = value;
    const slicedArray: SlicedArray<any> = historyStorage.searchHistory || historyStorage.history;
    slicedArray.slices.splice(0, Infinity);
    const slice = slicedArray.constructSlice();
    // slice.setEnd(SliceEnd.Bottom);
    slicedArray.slices.unshift(slice);
    shouldDelete && _deleteHistoryStorage(historyStorageKey as any);
    setHistoryStorage({
      count: null,
      _maxId: undefined,
      maxOutId: undefined,
      replyMarkup: undefined,
      readMaxId: undefined,
      readOutboxMaxId: undefined,
      triedToReadMaxId: undefined
    });
  }

  /** The tab starts again after its worker's sign-outs (`loggedOut`, in the order they were made) */
  private onLoggedOut(loggedOut: BroadcastEvents['logging_out'][]) {
    const currentAccount = getCurrentAccount();
    const userId = rootScope.myId?.toUserId();
    // * where the tab's account is after each of them: nowhere once it is signed out, or in the slot of the session it
    // * had there already, when it was signed in to twice (`migrateTo`) - which the later ones move as well
    let accountNumber: ActiveAccountNumber = currentAccount, migrated = false;
    for(const event of loggedOut) {
      // * managers of a slot that serve it no more went: nobody was signed out, and no slot moved
      if(event.slotLeft) {
        continue;
      }

      if(!event.accountNumber) {
        accountNumber = undefined;
        break;
      }

      // * the slot signed out: by the number the tab has for it after the ones before - but one that moved nothing names
      // * the number its account had in this worker, the tab's own
      const ofThisSlot = event.accountNumber === (event.slotsStay ? currentAccount : accountNumber);
      // * and of the tab's user, when it says: another worker of the site may have moved the slots since this one numbered
      // * them, and the tab's number is then another account's (which the start finds the tab's account by, `expectAccount`)
      const ofThisAccount = ofThisSlot && (!event.userId || !userId || event.userId === userId);
      if(ofThisAccount) {
        if(!event.migrateTo) {
          accountNumber = undefined;
          break;
        }

        accountNumber = event.migrateTo;
        migrated = true;
      } else if(!event.slotsStay && accountNumber > event.accountNumber) {
        --accountNumber;
      }
    }

    let url = new URL(location.href);
    const startAgainFor = this.startAgainFor;
    // * nothing but managers of slots that serve them no more went: no slot moved, nobody was signed out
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

    // Make sure managers don't have any obsolete data
    this.closeMTProtoWorker(); // might be useless because of the above `this.invokeVoid('terminate', undefined)` ⬆️

    appNavigationController.reload(url);
  }

  public onLanguageChange = (language: string) => {
    rootScope.managers.all.networkerFactory.setLanguage(language);
    rootScope.managers.appAttachMenuBotsManager.onLanguageChange();
  };

  public sendEnvironment() {
    this.log('Passing environment:', ENVIRONMENT);
    this.invoke('environment', ENVIRONMENT);
    // The worker's own location.search has no ?debug=1, so DEBUG is false there
    // in production. Mirror the page's state - debug, or logs collected from
    // Settings → Experimental - so the worker records logs too. Fire-and-forget;
    // re-applied on every (re)connect.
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
      setTimeout(() => { // ping once in 10 seconds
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

  /**
   * The service worker keeps the passcode state only in memory, and the browser restarts it at will -
   * so it is told again on every `hello`, with the key when this tab is unlocked
   */
  private sendPasscodeStateToServiceWorker() {
    DeferredIsUsingPasscode.isUsingPasscode().then((isUsingPasscode) => {
      const encryptionKey = isUsingPasscode ? EncryptionKeyStore.getUndeferred() : undefined;
      this.serviceMessagePort.invokeVoid('toggleUsingPasscode', encryptionKey ?
        {type: 'full', isUsingPasscode, encryptionKey} :
        {type: 'init', isUsingPasscode}
      );
    });
  }

  public isServiceWorkerOnline() {
    return !!this.serviceWorkerRegistration;
  }

  private _registerServiceWorker() {
    // if(import.meta.env.DEV && IS_SAFARI) {
    //   return;
    // }

    navigator.serviceWorker.register(
      // * doesn't work
      // new URL('../../../sw.ts', import.meta.url),
      // '../../../sw',
      ServiceWorkerURL,
      {type: 'module', scope: SERVICE_WORKER_SCOPE}
    ).then((registration) => {
      if(TEST_NO_STREAMING) {
        throw 1;
      }

      this.log('SW registered', registration);
      this.serviceWorkerRegistration = registration;

      const url = new URL(window.location.href);
      const FIX_KEY = 'swfix';
      const swfix = +url.searchParams.get(FIX_KEY) || 0;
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
      sw.addEventListener('statechange', (e) => {
        this.log('SW statechange', e);
      });

      const controller = navigator.serviceWorker.controller || registration.installing || registration.waiting || registration.active;
      this.attachServiceWorker(controller);

      if(import.meta.env.VITE_MTPROTO_SW) {
        this.onWorkerFirstMessage(controller);
      }
    }).catch((err) => {
      this.log.error('SW registration failed!', err);

      this.invokeVoid('serviceWorkerOnline', false);
    });
  }

  private registerServiceWorker() {
    if(!('serviceWorker' in navigator)) { // * none in this browser: the worker takes one for online until told otherwise
      this.invokeVoid('serviceWorkerOnline', false);
      return;
    }

    if(Modes.noServiceWorker) {
      // * the registrations are the origin's: every tab's, and the other client's (/a/). Only the switch kept for the
      // * site takes one away, and only this client's own; a URL (?noServiceWorker=1), which any link can carry, just
      // * keeps its own tab from registering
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

    // this.addMultipleEventsListeners({
    //   hello: () => {
    //     // this.serviceMessagePort.invokeVoid('port', undefined);
    //   }
    // });

    // ! I hate webpack - it won't load it by using worker.register, only navigator.serviceWorker will do it.
    const worker = navigator.serviceWorker;
    this._registerServiceWorker();

    // worker.startMessages();

    worker.addEventListener('controllerchange', () => {
      this.log.warn('controllerchange');

      const controller = worker.controller;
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

  /**
   * Makes the pool of a type at least so many members, no more than it may have, and says how many this tab
   * has made: one till the pool is registered.
   */
  public ensureThreadedWorkers(type: ThreadedWorkerType, workers: number) {
    // * kept for the pool that is not registered yet
    this.threadedWorkersWanted[type] = Math.max(this.threadedWorkersWanted[type] ?? 1, workers);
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
    ].filter(Boolean);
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

    // Ports of workers this tab had to build for itself (see usableWorkerURL) - they must not travel
    // to the main worker: a tab-local worker dies with its tab, while the main worker counts threaded
    // ports up to a cap and never counts them back down, so one closed tab would starve the pool for
    // every other one. The tab drives its own fallback worker directly; the main worker keeps the
    // shared members it already has.
    const tabLocalPorts = new Set<MessageEventSource>();
    // * each member's place in the pool, by its port: the main worker keeps one port per member
    const members = new Map<MessageEventSource, number>();

    superMessagePort.addEventListener('port', (payload, source, event) => {
      const port = event.ports[0];
      if(tabLocalPorts.has(source)) {
        port.close();
        return;
      }

      this.invokeVoid('threadedPort', {type, member: members.get(source)}, undefined, [port]);
    });

    const firstWorker = createWorker(originalUrl);
    members.set(attachWorkerToPort(firstWorker), 0);

    const blob = await get(originalUrl);
    const urls = await this.invoke('createProxyWorkerURLs', {originalUrl, blob, type});
    // * probed now, so that a member asked for is made at once: what is routed right after the ask goes to it
    const usableUrls = await Promise.all(urls.map((url, member) => member ? usableWorkerURL(
      url,
      blob,
      () => this.log.warn(type, 'threaded worker URL is not loadable in this tab, using a local one')
    ) : url));

    // * The pool's other members come only once its work asks for them (`ensureThreadedWorkers`): each one
    // * costs the tab a thread, a heap and its own copy of the code - a few MB, busy or not - and most of a
    // * session needs no more than the first
    let made = 1;
    const grow = this.threadedWorkerGrowers[type] = (workers) => {
      for(; made < Math.min(workers, usableUrls.length); ++made) {
        const port = attachWorkerToPort(createWorker(usableUrls[made]));
        members.set(port, made);
        if(usableUrls[made] !== urls[made]) {
          tabLocalPorts.add(port);
        }
      }

      return made;
    };

    // * what was asked for before the pool was here
    grow(this.threadedWorkersWanted[type] ?? 1);

    if(DEBUG) {
      console.log('Workers URLs', type, usableUrls);
    }
  }

  private async registerCryptoWorker() {
    if(Modes.noWorker) {
      // Import the registry side; it adds an `invoke` listener on the shared
      // cryptoMessagePort singleton. CryptoMessagePort.invokeCryptoNew detects
      // a same-realm listener and short-circuits directly into it, so no port
      // bridge is needed.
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
      // Loop both ends of a MessageChannel back into the same realm so the
      // worker module's listeners run in the main thread under the same call
      // stack as the proxy. start-preview / dev only — multi-tab dedup is lost.
      const channel = new MessageChannel();
      this.attachPort(channel.port1);
      this.closeMTProtoWorker = () => channel.port1.close();
      import('./mainWorker/index.worker').then((mod) => {
        mod.connectInProcessTab(channel.port2);
      });
      return;
    }

    // * started by the page's first module (mainWorker/startMainWorker), owned here from now on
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

    // this.worker = worker;
    if(import.meta.env.VITE_MTPROTO_SW) {
      this.attachSendPort(worker);
    } else {
      this.startAgainIfSilent(this.attachWorkerToPort(worker, this, 'mtproto'));
    }
  }

  /**
   * A worker that closes as this page comes to it never answers, and the page would wait for it for good: every tab
   * of the site told to start again closes its worker, and a page reloading by the same message may get to the worker
   * before it has heard it. The page starts again then, and finds a new one - once a minute at most: a worker that is
   * only slow to start is waited for after that. A worker that has answered and closes after tells the page itself
   * (`workerClosing`)
   */
  private startAgainIfSilent(port: MessagePort) {
    this.whenAnswers(port, WORKER_ANSWER_TIMEOUT).then((answered) => {
      if(answered) {
        // * the next time it is silent, after another start of the whole site, is not this one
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
      // * the page goes
      return new Promise<never>(noop);
    }

    this.dispatchUserAuth();

    const stateForThisAccount = loadedStates[getCurrentAccount()];
    this.newVersion = stateForThisAccount.newVersion;
    this.oldVersion = stateForThisAccount.oldVersion;
    this.mirrors['state'] = stateForThisAccount.state;
    setAppStateSilent(stateForThisAccount.state);
    setAppSettingsSilent(stateForThisAccount.common.settings);
    this.settingsUpdatesBeforeLoad.forEach(applySettingsUpdate);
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

  /**
   * Moves this tab's mirrors to another signed-in account: whatever the previous one left is dropped,
   * the worker sends the new one's snapshots, and its state replaces the old one's.
   * The UI of the previous account must be gone by now.
   */
  public async switchAccount(accountNumber: ActiveAccountNumber) {
    // * who the account is goes in with it: its events are let in from here on, and what they bring is checked
    // * against it (an incoming call is the account's only when it is addressed to it)
    const accountData = await AccountController.get(accountNumber);
    setCurrentAccount(accountNumber);
    void this.dispatchUserAuth(true, accountData);
    // * the session of the account switched to, which begins here
    // oxlint-disable-next-line tweb/managers-before-await -- the new account's session, begun just above
    const managers = bindManagersToSession(rootScope.managers);
    this.updateTabState('accountNumber', accountNumber);
    // * the service worker streams media for the account of the tab, and the tab's url would not tell it
    this.serviceMessagePort?.invokeVoid('tabAccount', accountNumber);
    this.resetAccountMirrors();

    const [state] = await Promise.all([
      managers.appStateManager.getState(),
      this.invoke('mirrorAll', {accountNumber})
    ]);

    this.mirrors.state = state;
    replaceAppStateSilent(state);

    // * an account this tab has not shown yet can lack even itself, and the screens read it at once
    if(!this.mirrors.peers[rootScope.myId]) {
      await managers.appUsersManager.getApiUsers([{_: 'inputUserSelf'}]).catch(noop);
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

    // * thumbs and stickerThumbs are left to the snapshot: it reconciles them in full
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

  public async toggleStorages(enabled: boolean, clearWrite: boolean) {
    await toggleStorages(enabled, clearWrite);
    this.invoke('toggleStorages', {enabled, clearWrite});
    this.serviceMessagePort?.invokeVoid('toggleStorages', {enabled, clearWrite});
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

  public getAllTabStates() {
    return [...this.allTabStates];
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
    // * use global storage instead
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
    for(const [mid, message] of storage) {
      if(message.mid < minMid) {
        minMid = message.mid;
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
    // return mids.map((mid) => this.getMessageFromStorage(storage, mid) as Message.message);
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

  // * of the chat's history, or of its scheduled messages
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
    const otherAccountManagers = getOtherAccountManagers(accountNumber);
    if(otherAccountManagers) {
      return otherAccountManagers.appAvatarsManager.loadAvatar(peerId, photo, size);
    }

    const saved = this.mirrors.avatars[peerId] ??= {};
    if(saved[size]) {
      return saved[size];
    }

    // * one asked for an account by name - a call's, which outlives a switch - goes through that account's own
    // * managers: what comes back once the tab is on another account still reaches whoever asked
    const managers = accountNumber ? getAccountManagers(accountNumber) : bindManagersToSession(rootScope.managers);
    const promise = saved[size] = managers.appAvatarsManager.loadAvatar(peerId, photo, size);
    // Don't permanently cache a failed load — allow a retry: any rejection
    // (e.g. FILE_ID_INVALID for a stale photo_id), or a video load that
    // resolved to nothing.
    // (Successful loads overwrite this entry with the URL via the 'mirror' message.)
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

  public getTabState() {
    return this.tabState;
  }

  private onMirrorTask = (payload: MirrorTaskPayload) => {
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

    if(!payload.hasOwnProperty('key')) {
      this.mirrors[name] = value;
      return;
    }

    const mirror = this.mirrors[name] ??= {} as any;
    setDeepProperty(mirror, key, value, true);
  };

  public async setInterval(callback: () => void, ms: number) {
    const intervalId = await this.invoke('setInterval', ms);
    this.intervals.set(intervalId, callback);
    return intervalId;
  }

  public async clearInterval(intervalId: number) {
    this.intervals.delete(intervalId);
    await this.invoke('clearInterval', intervalId);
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

  /**
   * The user locks the client: every tab of the site starts again once the lock screen is in (`lock`). From the moment
   * they ask no key is handed over, and a start of this tab's own on the way locks the site at once
   */
  public willLock() {
    this.lockAsked = true;
    noteSiteStartingAgain();
  }

  /** Once, `url`: where this tab goes */
  public lock(url?: URL) {
    if(this.siteLocked) {
      return;
    }

    this.siteLocked = true;
    this.reloadEveryTab(undefined, url);
  }

  /**
   * Every tab of the site starts again. The worker they share goes first, so none of them comes back to it: the
   * next one starts with what has changed (the site's other workers close on the `reload` themselves). `dropFlags` leave every tab's URL; `url` is where this tab goes, when its
   * own query string changes more than that
   */
  public reloadEveryTab(dropFlags: string[] = [], url?: URL) {
    // * counted before the others hear it: a tab whose page is on its way to the next one hears nothing
    noteSiteStartingAgain();
    this.invokeVoid('terminate', undefined);
    this.mainBroadcastChannel.emit('reload', dropFlags.length ? {dropFlags} : undefined);
    this.startAgainForSite(url ?? getURLWithoutFlags(dropFlags));
  }

  /**
   * The worker holds nothing any more - another worker of the site has changed the passcode or moved the slots - and
   * goes first, so that this tab does not come back to it. The tab starts again with its own account (`expectAccount`);
   * `handKey`: with the passcode's key, which is as it was
   */
  private async startAgainWithoutWorker(handKey?: boolean) {
    // * already starting again - after its worker's sign-outs, or with the site: that start knows where to go
    if(this.startingAgainForSite) {
      return;
    }

    // * the account and its address as they are now: a switch in place may begin while the key is handed over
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
    // * or asked for while the key was being handed over: the page goes before the lock screen is in
    if(this.lockAsked) {
      this.lock(url);
      return;
    }

    appNavigationController.reload(url);
  }

  /**
   * The address this tab starts again at as `accountNumber`: the slot the start looks for its account from
   * (`expectAccount`) is the address's. Its chat goes with it while the address is the account's, as it is in a slot
   * that moved - not across a switch in place, which changes the account before the address
   */
  private addressOf(accountNumber: ActiveAccountNumber) {
    const addressAccount = getCurrentAccountFromURL(location.href);
    return createAppURLForAccount(accountNumber, undefined, addressAccount === accountNumber || addressAccount === getCurrentAccount());
  }

  /** The passcode's key, when this tab has it, for the start it is about to make: it is not asked for again */
  private async handKeyToStart() {
    if(EncryptionKeyStore.getUndeferred()) {
      await saveEncryptionKeyForHandoff().catch(noop);
    }
  }

  /**
   * This tab starts again on its own, as `accountNumber`: its account (`rootScope.myId`) is the one it is to start
   * with, wherever the slots have put it by then - a worker's sign-out moves the slots after it, and this tab's worker
   * may not have been the one or been told (`takeExpectedAccount`)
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
   * The slot its account has, when the start that this tab was to make as another (`expectAccount`) finds it moved
   * there. Taken once: the next start is the user's own, but for the one it goes to. An account found nowhere is not
   * looked for
   */
  private takeExpectedAccount(loadedStates: Awaited<ReturnType<typeof loadStateForAllAccountsOnce>>) {
    const expected = readExpectedAccount();
    try {
      window.sessionStorage.removeItem(EXPECTED_ACCOUNT_KEY);
    } catch(err) {}

    const currentAccount = getCurrentAccount();
    if(!isExpectedAsAnother(expected, currentAccount, loadedStates[currentAccount].userId)) {
      return;
    }

    const {userId} = expected;
    const movedTo = ACCOUNT_NUMBERS.find((accountNumber) => loadedStates[accountNumber].userId === userId);
    // * and looked for there again: the slots may move once more before that start reads them
    movedTo && this.expectAccount(movedTo, userId);
    return movedTo;
  }

  /**
   * As every tab of the site starts again. Not while the worker turns the passcode on or off or changes it for this tab:
   * the page gone, the worker may go with it (it goes with its last tab) and leave what it moves half way. A worker
   * that does not answer is not waited for long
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
   * The worker turns the passcode on or off or changes it for this tab (`invoke` asks it to). Not once the site starts
   * again: this tab goes
   */
  public changePasscodeInWorker<T>(invoke: () => Promise<T>) {
    if(this.startingAgainForSite) {
      return Promise.reject(makeError('CANCELED'));
    }

    return this.passcodeChanges.add(invoke());
  }

  /**
   * Where this tab starts again as the managers of a slot go for not serving it (isSlotServed): at `url` - nor once the
   * account `session` is over. Not `starting` any more: not there, unless another one has been asked for since
   */
  public startAgainAt(url: URL, session: AccountSession, starting: boolean) {
    if(starting) {
      url && (this.startAgainFor = {url, session});
    } else if(url && this.startAgainFor?.url === url) {
      this.startAgainFor = undefined;
    }
  }

  /** Whether this tab is on its way to start again: with the site, or after its worker's sign-outs */
  public isStartingAgain() {
    return !!this.startingAgainForSite;
  }

  /** Whether a sign-out of its worker has come to this tab: it starts again after it (`onLoggedOut`) */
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
