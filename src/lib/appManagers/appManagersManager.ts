import ServiceMessagePort from '@lib/serviceWorker/serviceMessagePort';
import App from '@config/app';
import {MOUNT_CLASS_TO} from '@config/debug';
import callbackify from '@helpers/callbackify';
import callbackifyAll from '@helpers/callbackifyAll';
import noop from '@helpers/noop';
import findAndSplice from '@helpers/array/findAndSplice';
import deferredPromise, {CancellablePromise} from '@helpers/cancellablePromise';
import cryptoMessagePort from '@lib/crypto/cryptoMessagePort';
import lottieMessagePort from '@lib/lottie/lottieMessagePort';
import {THREADED_WORKER_TYPES, ThreadedWorkerType} from '@lib/threadedWorkerTypes';
import MTProtoMessagePort, {type MTProtoSingleManagerTaskPayload} from '@lib/mainWorker/mainMessagePort';
import {AppStoragesManager} from '@appManagers/appStoragesManager';
import {constructManagers, startManagers, type Managers} from '@appManagers/createManagers';
import {ActiveAccountNumber} from '@lib/accounts/types';
import AppStateManager, {type ResetStoragesPromise} from '@appManagers/appStateManager';
import rootScope from '@lib/rootScope';
import AccountController from '@lib/accounts/accountController';
import {ACCOUNT_NUMBERS} from '@lib/accounts/constants';
import type {CommonState, State} from '@config/state';
import {readSettingsWrittenSince, type SettingsChange} from '@lib/commonStateStorage';
import {logger} from '@lib/logger';
import pushSingleManager from '@appManagers/pushSingleManager';
import Modes from '@config/modes';
import SuperMessagePort from '@lib/superMessagePort';
import objectUrlRegistry from '@lib/mainWorker/objectUrlRegistry';
import {makeObjectUrlOwner, parseObjectUrlOwner} from '@helpers/objectUrlUtils';
import {releaseSharedObjectURLsWhere} from '@lib/mainWorker/sharedObjectUrlCache';

// for testing cases without video streaming
const CAN_USE_SERVICE_WORKER = !Modes.noServiceWorker;

type ManagersByAccount = Partial<Record<ActiveAccountNumber, Managers>>;
type CallForAll = MTProtoSingleManagerTaskPayload;
type StateManagersByAccount = Record<ActiveAccountNumber, AppStateManager>;
type ResetStorages = Awaited<ResetStoragesPromise>;

type ThreadedSharedWorker = {
  urls: string[],
  // the port of every member the worker has, by the member's number
  members: Map<number, MessagePort>,
  // how many members the tabs were last asked to have
  askedFor: number,
  promise: CancellablePromise<void> | undefined,
  superMessagePort: SuperMessagePort<any, any, any>,
  threads: number
};

export class AppManagersManager {
  private managersByAccount: ManagersByAccount = {};
  private managersPromises: Partial<Record<ActiveAccountNumber, Promise<Managers>>> = {};
  // Start the account shown by a tab first. Other signed-in accounts start afterward for unread counts and notifications.
  private waitingAccounts: Set<ActiveAccountNumber> = new Set();
  // calls made of every account's managers are replayed on the ones made later, a repeat replacing the one before
  private callsForAll: CallForAll[] = [];
  private sharedSettings: CancellablePromise<void> = deferredPromise();
  private sharedSettingsTaken = false;
  private storagesManagers: Partial<Record<ActiveAccountNumber, AppStoragesManager>> = {};
  private log = logger('MANAGERS');
  public readonly stateManagersByAccount: StateManagersByAccount;
  private threadedSharedWorkers: Record<ThreadedWorkerType, ThreadedSharedWorker>;

  private _isServiceWorkerOnline: boolean;

  private serviceMessagePort: ServiceMessagePort<true>;
  private _serviceMessagePort: MessagePort | undefined;

  constructor() {
    this._isServiceWorkerOnline = CAN_USE_SERVICE_WORKER;

    const makeThreadedSharedWorker = (
      superMessagePort: SuperMessagePort<any, any, any>,
      threads: number
    ): ThreadedSharedWorker => {
      const promise = deferredPromise<void>();
      const worker: ThreadedSharedWorker = {
        urls: [],
        members: new Map(),
        askedFor: 0,
        promise,
        superMessagePort,
        threads
      };
      promise.then(() => {
        worker.promise = undefined;
      });
      return worker;
    };

    this.threadedSharedWorkers = {
      crypto: makeThreadedSharedWorker(cryptoMessagePort, App.cryptoWorkers),
      lottie: makeThreadedSharedWorker(lottieMessagePort, App.lottieWorkers)
    };

    this.stateManagersByAccount = {
      1: new AppStateManager(1),
      2: new AppStateManager(2),
      3: new AppStateManager(3),
      4: new AppStateManager(4)
    };

    // stores are registered at worker start: a slot's managers may never be made, yet the passcode must encrypt and re-key its stores (AppStoragesManager)
    ACCOUNT_NUMBERS.forEach((accountNumber) => this.getStoragesManager(accountNumber));

    const managersByAccountAsArray = Object.values(this.stateManagersByAccount)

    managersByAccountAsArray.forEach((stateManager) => {
      stateManager.onSettingsUpdate = (settingsValue) => {
        managersByAccountAsArray.forEach((stateManagerToUpdate) => {
          if(stateManager !== stateManagerToUpdate)
            stateManagerToUpdate.updateLocalState('settings', settingsValue);
        });
      }
    })
  }

  public start() {
    const port = MTProtoMessagePort.getInstance<false>();

    port.addEventListener('manager', ({name, method, args, accountNumber}) => {
      if(accountNumber === undefined) {
        return this.callForAll({name, method, args});
      }

      return this.withAccountManagers(accountNumber, (managers) => callManager(managers, {name, method, args}));
    });

    port.addEventListener('threadedPort', ({type, member}, source, event) => {
      this.onThreadedPort(type, member, source, event.ports[0]);
    });

    for(const type of THREADED_WORKER_TYPES) {
      // * a member that went with the last tab connected to it (`SuperMessagePort.processLockTask`, the lock its
      // * worker tells): its place is free again, and the tabs that stay are asked to make it anew
      this.threadedSharedWorkers[type].superMessagePort.setOnPortDisconnect((gone) => {
        this.onThreadedPortGone(type, gone as MessagePort);
      });
    }

    cryptoMessagePort.onBusy = () => {
      const {members, threads, askedFor} = this.threadedSharedWorkers.crypto;
      const attached = members.size;
      if(attached >= threads || askedFor > attached) {
        return;
      }

      this.askForThreadedWorkers('crypto', attached + 1);
    };

    port.addEventListener('createProxyWorkerURLs', ({originalUrl, blob, type}) => {
      const {urls, threads} = this.threadedSharedWorkers[type];
      let length = urls.length;
      if(!length) {
        urls.push(originalUrl);
        ++length;
      }

      const maxLength = threads;
      if(length === maxLength) {
        return urls;
      }

      const newURLs = new Array(maxLength - length).fill(undefined).map((_, index) => {
        const owner = makeObjectUrlOwner('threaded-worker', type, length + index);
        return objectUrlRegistry.createShared(blob, owner);
      });
      urls.push(...newURLs);
      return urls;
    });

    rootScope.addEventListener('account_logged_in', async({accountNumber, userId}) => {
      // Web A can leave gaps in the slots, so a newly signed-in account may precede an existing slot for the same user.
      const existing = await AccountController.findOtherSlotOf(accountNumber, userId);
      if(existing) {
        const [otherAccountNumber] = existing;
        const managers = await this.getManagersForAccount(accountNumber);
        managers.apiManager.logOut(
          (otherAccountNumber > accountNumber ? otherAccountNumber - 1 : otherAccountNumber) as ActiveAccountNumber
        );
      }
    });

    rootScope.addEventListener('logging_out', ({accountNumber}) => {
      releaseSharedObjectURLsWhere((owner) => {
        const details = parseObjectUrlOwner(owner);
        return !!details &&
          details.namespace !== 'threaded-worker' &&
          (accountNumber === undefined || details.parts[0] === accountNumber);
      });
    });
  }

  /**
   * One port per member. A tab hands its port to the first member over as it starts: one that came after the pool
   * grew is told how many members it is to have, so that every tab is connected to every member - a member only the
   * tabs of before were connected to would go with the last of them, and what was sent to it would wait for good
   */
  public onThreadedPort(type: ThreadedWorkerType, member: number, source: MessageEventSource, threadedPort: MessagePort) {
    const threadedWorker = this.threadedSharedWorkers[type];
    if(!member && threadedWorker.askedFor > 1) {
      this.askForThreadedWorkers(type, threadedWorker.askedFor, source as MessagePort);
    }

    // a threaded worker can post its MessagePort before createProxyWorkerURLs has populated urls, so cap by the thread count too
    if(threadedWorker.members.has(member) || threadedWorker.members.size >= threadedWorker.threads) {
      // * told, not just closed: the worker keeps every port it hands out until told
      threadedWorker.superMessagePort.closePort(threadedPort);
      return;
    }

    threadedWorker.members.set(member, threadedPort);
    threadedWorker.superMessagePort.attachPort(threadedPort);
    threadedWorker.promise?.resolve();
  }

  /** The worker closes, and the ones it was given ports to may go on without it: they keep a port until told */
  public closeThreadedPorts() {
    for(const {members, superMessagePort} of Object.values(this.threadedSharedWorkers)) {
      const ports = [...members.values()];
      members.clear();
      ports.forEach((port) => superMessagePort.closePort(port));
    }
  }

  private onThreadedPortGone(type: ThreadedWorkerType, gone: MessagePort) {
    const threadedWorker = this.threadedSharedWorkers[type];
    for(const [member, threadedPort] of threadedWorker.members) {
      if(threadedPort !== gone) {
        continue;
      }

      threadedWorker.members.delete(member);
      this.log.warn('threaded worker is gone', type, member);
      MTProtoMessagePort.getInstance<false>().invokeVoid('growThreadedWorkers', {
        type,
        workers: Math.max(threadedWorker.askedFor, 1),
        anew: member
      });

      break;
    }
  }

  private askForThreadedWorkers(type: ThreadedWorkerType, workers: number, tab?: MessagePort) {
    this.threadedSharedWorkers[type].askedFor = workers;
    MTProtoMessagePort.getInstance<false>().invokeVoid('growThreadedWorkers', {type, workers}, tab);
  }

  private async createManagers(accountNumber: ActiveAccountNumber) {
    const stateManager = this.stateManagersByAccount[accountNumber];
    const appStoragesManager = this.getStoragesManager(accountNumber);
    const loaded = Promise.all([
      appStoragesManager.loadStorages(),
      this.sharedSettings,
      // In Modes.noWorker the crypto worker is never spawned: nothing to wait for, the threadedPort handshake never resolves
      Modes.noWorker ? Promise.resolve() : this.threadedSharedWorkers.crypto.promise
    ]);

    const constructed = constructManagers(appStoragesManager, stateManager, accountNumber);
    await loaded;

    const managers = await startManagers(constructed, stateManager.userId);
    this.callsForAll.forEach((call) => callManager(managers, call));
    this.managersByAccount[accountNumber] = managers;
    delete this.managersPromises[accountNumber];
    this.makeWaiting();
    return managers;
  }

  private getStoragesManager(accountNumber: ActiveAccountNumber) {
    const {resetStoragesPromise} = this.stateManagersByAccount[accountNumber];
    return this.storagesManagers[accountNumber] ??= new AppStoragesManager(accountNumber, resetStoragesPromise);
  }

  public getManagersForAccount(accountNumber: ActiveAccountNumber): Managers | Promise<Managers> {
    this.waitingAccounts.delete(accountNumber);
    return this.managersByAccount[accountNumber] ?? (this.managersPromises[accountNumber] ??= this.createManagers(accountNumber));
  }

  private isAccountWanted(accountNumber: ActiveAccountNumber) {
    return !!(this.managersByAccount[accountNumber] || this.managersPromises[accountNumber]);
  }

  public wantAccount(accountNumber: ActiveAccountNumber) {
    if(this.stateManagersByAccount[accountNumber] && !this.isAccountWanted(accountNumber)) {
      this.getManagersForAccount(accountNumber);
    }
  }

  /** One snapshot per slot: managers made later start as the user of the first tab's state; if someone signed in since, `apiManager.servesSlot` fails and tabs restart the worker. */
  public setAccountState(accountNumber: ActiveAccountNumber, userId: UserId | undefined, reset: ResetStorages) {
    const stateManager = this.stateManagersByAccount[accountNumber];
    if(stateManager.resetStoragesPromise.isFulfilled) {
      return;
    }

    stateManager.userId = userId;
    stateManager.resetStoragesPromise.resolve(reset);
    if(this.isAccountWanted(accountNumber)) {
      return;
    }

    if(!userId) {
      this.getStoragesManager(accountNumber).loadStorages().catch((err) => {
        this.log.error('the storages of the slot could not be loaded', accountNumber, err);
      });
      return;
    }

    this.waitingAccounts.add(accountNumber);
    if(!Object.keys(this.managersPromises).length) {
      this.makeWaiting();
    }
  }

  public setSharedSettings(common: CommonState, settingsChange?: SettingsChange) {
    if(this.sharedSettingsTaken) {
      return;
    }

    this.sharedSettingsTaken = true;
    const stateManager = this.stateManagersByAccount[1];
    const promises = (Object.keys(common) as (keyof CommonState)[]).map((key) => {
      return stateManager.pushToState(key as keyof State, common[key] as any, true, false, settingsChange);
    });

    // what other workers wrote of the settings since the tab read them is taken at once
    if(settingsChange?.from) {
      readSettingsWrittenSince(settingsChange.from.settings).then((written) => {
        stateManager.takeSettingsWrittenElsewhere(written);
      }, (err) => this.log.error('settings written since', err));
    }

    Promise.all(promises).then(() => this.sharedSettings.resolve(), (err) => this.sharedSettings.reject(err));
  }

  private makeWaiting() {
    for(const accountNumber of [...this.waitingAccounts]) {
      this.getManagersForAccount(accountNumber);
    }
  }

  private callForAll(call: CallForAll) {
    findAndSplice(this.callsForAll, (c) => c.name === call.name && c.method === call.method);
    this.callsForAll.push(call);

    const results = this.getMadeAccounts().map((accountNumber) => {
      const managers = this.managersByAccount[accountNumber];
      return managers ? callManager(managers, call) : this.managersPromises[accountNumber]?.then(noop);
    });

    return callbackifyAll(results, (results) => results);
  }

  private getMadeAccounts() {
    return ACCOUNT_NUMBERS.filter((accountNumber) => this.isAccountWanted(accountNumber));
  }

  public async getManagersByAccount(): Promise<ManagersByAccount> {
    await Promise.all(Object.values(this.stateManagersByAccount).map((stateManager) => stateManager.resetStoragesPromise));
    const accountNumbers = ACCOUNT_NUMBERS.filter((accountNumber) => {
      return this.isAccountWanted(accountNumber) || this.stateManagersByAccount[accountNumber].userId;
    });

    const managers = await Promise.all(accountNumbers.map((accountNumber) => this.getManagersForAccount(accountNumber)));
    return Object.fromEntries(accountNumbers.map((accountNumber, idx) => [accountNumber, managers[idx]]));
  }

  public withAccountManagers<T>(accountNumber: ActiveAccountNumber, callback: (managers: Managers) => T) {
    return callbackify(this.getManagersForAccount(accountNumber), callback);
  }

  public getReadyManagersByAccount(): ManagersByAccount {
    return {...this.managersByAccount};
  }

  public forEachMadeAccount(callback: (managers: Managers, accountNumber: ActiveAccountNumber) => void) {
    this.getMadeAccounts().forEach((accountNumber) => {
      this.withAccountManagers(accountNumber, (managers) => callback(managers, accountNumber));
    });
  }

  public get isServiceWorkerOnline() {
    return this._isServiceWorkerOnline;
  }

  public set isServiceWorkerOnline(value) {
    this._isServiceWorkerOnline = CAN_USE_SERVICE_WORKER ? value : false;
  }

  public getServiceMessagePort() {
    return this._isServiceWorkerOnline && this._serviceMessagePort ? this.serviceMessagePort : undefined;
  }

  /** An attached port gets a download alone: a call for no port in particular would wait for good, one an update replaced fails as it goes (detachPort). */
  public getServiceWorkerPort() {
    return this._serviceMessagePort;
  }

  public onServiceWorkerPort(event: MessageEvent<any>) {
    if(this.serviceMessagePort) {
      this._serviceMessagePort && this.serviceMessagePort.detachPort(this._serviceMessagePort);
      this._serviceMessagePort = undefined;
    } else {
      this.serviceMessagePort = new ServiceMessagePort();
      this.serviceMessagePort.addMultipleEventsListeners({
        requestFilePart: ({docId, dcId, offset, limit, accountNumber, priority}) => {
          return appManagersManager.withAccountManagers(accountNumber, (managers) => managers.appDocsManager.requestDocPart(docId, dcId, offset, limit, priority));
        },
        prioritizeFilePart: ({docId, offset, limit, accountNumber, priority}) => {
          if(priority) return appManagersManager.withAccountManagers(accountNumber, (managers) => managers.appDocsManager.prioritizeDocPart(docId, offset, limit, priority));
        },
        cancelFilePartRequests: ({docId, accountNumber}) => {
          return appManagersManager.withAccountManagers(accountNumber, (managers) => managers.appDocsManager.cancelDocPartsRequests(docId));
        },
        requestRtmpState({call, accountNumber}) {
          return appManagersManager.withAccountManagers(accountNumber, (managers) => managers.appGroupCallsManager.fetchRtmpState(call));
        },
        requestRtmpPart(payload) {
          const {request, dcId, accountNumber} = payload;
          return appManagersManager.withAccountManagers(accountNumber, (managers) => managers.appGroupCallsManager.fetchRtmpPart(request, dcId));
        },
        requestDoc(payload) {
          const {docId, accountNumber} = payload;
          return appManagersManager.withAccountManagers(accountNumber, (managers) => managers.appDocsManager.getDocById(docId));
        },
        downloadDoc(payload) {
          const {docId, accountNumber} = payload;
          return appManagersManager.withAccountManagers(accountNumber, (managers) => managers.appDocsManager.downloadHlsQualityFile(docId));
        },
        requestAltDocsByDoc(payload) {
          const {docId, accountNumber} = payload;
          return appManagersManager.withAccountManagers(accountNumber, (managers) => managers.appDocsManager.getAltDocsByDocument(docId));
        },
        decryptPush(payload) {
          return pushSingleManager.decryptPush(payload.p, payload.keyIdBase64);
        }
      });

      // the service worker let go of the port: nothing more is sent through it
      this.serviceMessagePort.setOnPortDisconnect((port) => {
        if(port === this._serviceMessagePort) {
          this._serviceMessagePort = undefined;
        }
      });
    }

    if(this._serviceMessagePort = event.ports[0]) {
      this.serviceMessagePort.attachPort(this._serviceMessagePort);
      // The lock lets the service worker detect this worker's exit and hand the stream port to another worker.
      this.serviceMessagePort.holdLock(this._serviceMessagePort);
    }
  }
}

function callManager(managers: Managers, {name, method, args}: CallForAll) {
  const manager = managers[name as keyof Managers];
  // @ts-ignore
  return manager[method](...args);
}

const appManagersManager = new AppManagersManager();
MOUNT_CLASS_TO && (MOUNT_CLASS_TO.appManagersManager = appManagersManager);
export default appManagersManager;
