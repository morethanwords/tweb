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
// * a call the tab made of every account's managers (`managers.all`)
type CallForAll = MTProtoSingleManagerTaskPayload;
type StateManagersByAccount = Record<ActiveAccountNumber, AppStateManager>;
type ResetStorages = Awaited<ResetStoragesPromise>;

type ThreadedSharedWorker = {
  urls: string[],
  // * the members a port of which is attached, by their place in the pool
  members: Set<number>,
  promise: CancellablePromise<void>,
  superMessagePort?: SuperMessagePort<any, any, any>,
  threads: number
};

/**
 * The managers of an account are made as something asks for them: the account a tab shows first (`wantAccount`, as it
 * says which one it shows), then the other signed-in accounts, once those are ready (their unread counts and
 * notifications), and a slot nobody is signed in to only when asked for (a sign-in in it). What a tab hands over of a
 * slot's state goes into its storages as it comes, whenever its managers are made (`setAccountState`)
 */
export class AppManagersManager {
  // * the accounts whose managers are ready, and those being made
  private managersByAccount: ManagersByAccount = {};
  private managersPromises: Partial<Record<ActiveAccountNumber, Promise<Managers>>> = {};
  // * signed-in accounts no tab shows: made once one a tab shows is ready (`makeWaiting`)
  private waitingAccounts: Set<ActiveAccountNumber> = new Set();
  // * what was asked of every account's managers: those made later are asked it too, in the same order, the same call
  // * asked again taking the place of the one before (the language, the connections let go or taken up)
  private callsForAll: CallForAll[] = [];
  // * each account's state has come from a tab (`setAccountState`)
  // * the settings every account shares, in every account's state (`setSharedSettings`): before any account starts
  private sharedSettings: CancellablePromise<void> = deferredPromise();
  private sharedSettingsTaken = false;
  private storagesManagers: Partial<Record<ActiveAccountNumber, AppStoragesManager>> = {};
  private log = logger('MANAGERS');
  public readonly stateManagersByAccount: StateManagersByAccount;
  private threadedSharedWorkers: {[type in ThreadedWorkerType]?: ThreadedSharedWorker};

  private _isServiceWorkerOnline: boolean;

  private serviceMessagePort: ServiceMessagePort<true>;
  private _serviceMessagePort: MessagePort

  constructor() {
    this._isServiceWorkerOnline = CAN_USE_SERVICE_WORKER;

    this.threadedSharedWorkers = {};
    for(
      const {type, superMessagePort, threads} of THREADED_WORKER_TYPES.map((type) => {
        return {
          type,
          superMessagePort: type === 'crypto' ? cryptoMessagePort : lottieMessagePort,
          threads: type === 'crypto' ? App.cryptoWorkers : App.lottieWorkers
        };
      })
    ) {
      this.threadedSharedWorkers[type] = {
        urls: [],
        members: new Set(),
        promise: deferredPromise(),
        superMessagePort,
        threads
      };

      this.threadedSharedWorkers[type].promise.then(() => {
        this.threadedSharedWorkers[type].promise = undefined;
      });
    }

    this.stateManagersByAccount = {
      1: new AppStateManager(1),
      2: new AppStateManager(2),
      3: new AppStateManager(3),
      4: new AppStateManager(4)
    };

    // * every slot's stores, those the passcode encrypts among them, are registered as the worker starts, as they were
    // * when every slot's managers were made then: a slot's managers may never be made, its stores are encrypted all the
    // * same as the passcode goes on, and re-keyed as it changes (AppStoragesManager)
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
      const threadedWorker = this.threadedSharedWorkers[type];
      const port = event.ports[0];
      // * One port per member: every tab connected to a member hands one over, and tabs opened before the
      // * pool grows all connect to the first. A threaded worker can post its MessagePort before
      // * createProxyWorkerURLs has populated urls, so cap by the configured thread count too.
      if(threadedWorker.members.has(member) || threadedWorker.members.size >= threadedWorker.threads) {
        port.close();
        return;
      }

      threadedWorker.members.add(member);
      threadedWorker.superMessagePort.attachPort(port);
      threadedWorker.promise?.resolve();
    });

    // * The tabs make the crypto pool's members past the first only once its work asks for them: one more
    // * at a time, asked for again only once the one asked for has come
    let cryptoWorkersAskedFor = 0;
    cryptoMessagePort.onBusy = () => {
      const {members, threads} = this.threadedSharedWorkers.crypto;
      const attached = members.size;
      if(attached >= threads || cryptoWorkersAskedFor > attached) {
        return;
      }

      cryptoWorkersAskedFor = attached + 1;
      port.invokeVoid('growThreadedWorkers', {type: 'crypto', workers: cryptoWorkersAskedFor});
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
      // * a new account goes to the first free slot, and Web A leaves gaps: the same one may be after it
      const existing = await AccountController.findOtherSlotOf(accountNumber, userId);
      if(existing) {
        const [otherAccountNumber] = existing;
        const managers = await this.getManagersForAccount(accountNumber);
        // * the slots after the one signed out move down by one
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

  private async createManagers(accountNumber: ActiveAccountNumber) {
    const stateManager = this.stateManagersByAccount[accountNumber];
    const appStoragesManager = this.getStoragesManager(accountNumber);
    const loaded = Promise.all([
      // new Promise(() => {}),
      appStoragesManager.loadStorages(),
      this.sharedSettings,
      // In Modes.noWorker the crypto worker is never spawned — the registry
      // is imported into the main realm and cryptoMessagePort short-circuits
      // same-realm callers via invokeCryptoNew's early-out. There's nothing
      // to wait for and the threadedPort handshake never resolves, so skip.
      Modes.noWorker ? Promise.resolve() : this.threadedSharedWorkers.crypto.promise
    ]);

    // * made while the storages are read and the state comes from the tab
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

  /** The managers of the account: made now, if nothing has asked for them yet */
  public getManagersForAccount(accountNumber: ActiveAccountNumber): Managers | Promise<Managers> {
    this.waitingAccounts.delete(accountNumber);
    return this.managersByAccount[accountNumber] ?? (this.managersPromises[accountNumber] ??= this.createManagers(accountNumber));
  }

  private isAccountWanted(accountNumber: ActiveAccountNumber) {
    return !!(this.managersByAccount[accountNumber] || this.managersPromises[accountNumber]);
  }

  /** A tab shows the account: its managers are made first */
  public wantAccount(accountNumber: ActiveAccountNumber) {
    if(this.stateManagersByAccount[accountNumber] && !this.isAccountWanted(accountNumber)) {
      this.getManagersForAccount(accountNumber);
    }
  }

  /**
   * The tab's state of the account has come (`state`): the user signed in to the slot (`userId`, none for an empty one)
   * and what it resets of the account's storages and writes of its state as its managers start (`reset`).
   *
   * ! One snapshot per slot: its managers, made now or long after, start as the user of the same state their storages
   * ! are read with - the first tab's; a later tab's state is late for both. Someone may have signed in to the slot since
   * ! (another client): managers made then are still those of the snapshot, they do not serve the slot
   * ! (`apiManager.servesSlot`) and every tab starts again with a worker that reads the slot as it is - as managers made
   * ! at the worker's start do. A user from a later state over the first one's storages would pass that check
   *
   * A signed-in account no tab shows is made once one a tab shows is ready - at once when one is, or none is being made.
   * Of a slot nobody is signed in to, whose managers may be made long after, if ever, only the storages are loaded now
   */
  public setAccountState(accountNumber: ActiveAccountNumber, userId: UserId, reset: ResetStorages) {
    const stateManager = this.stateManagersByAccount[accountNumber];
    // * the state's coming is what resolves the storages' reset: a repeat delivery is late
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

  /**
   * The settings every account shares, as the first slot's state from the tab holds them: taken once, from the first tab
   * that hands the states over, into every account's state before any account's managers start - the account shown may
   * be another one, and nobody may be signed in to the first slot
   */
  public setSharedSettings(common: CommonState, settingsChange: SettingsChange) {
    if(this.sharedSettingsTaken) {
      return;
    }

    this.sharedSettingsTaken = true;
    const stateManager = this.stateManagersByAccount[1];
    const promises = (Object.keys(common) as (keyof CommonState)[]).map((key) => {
      return stateManager.pushToState(key as keyof State, common[key] as any, true, false, settingsChange);
    });

    // * what other workers of the site wrote of the settings since the tab read them, before this one listened:
    // * taken, and shown to the tabs, as soon as it is read - the settings are in already, for every account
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

  /**
   * Every account's managers asked the same (`managers.all`): those ready or being made, each with what it answers. An
   * account made later is asked it too (`callsForAll`)
   */
  private callForAll(call: CallForAll) {
    findAndSplice(this.callsForAll, (c) => c.name === call.name && c.method === call.method);
    this.callsForAll.push(call);

    // * those being made are asked it as they are ready (createManagers)
    const results = this.getMadeAccounts().map((accountNumber) => {
      const managers = this.managersByAccount[accountNumber];
      return managers ? callManager(managers, call) : this.managersPromises[accountNumber].then(noop);
    });

    return callbackifyAll(results, (results) => results);
  }

  // * the accounts whose managers are ready or being made
  private getMadeAccounts() {
    return ACCOUNT_NUMBERS.filter((accountNumber) => this.isAccountWanted(accountNumber));
  }

  /**
   * The managers of every account in use: those made or being made, and every signed-in one - once the tab has handed
   * over each account's state, which says who is signed in where
   */
  public async getManagersByAccount(): Promise<ManagersByAccount> {
    await Promise.all(Object.values(this.stateManagersByAccount).map((stateManager) => stateManager.resetStoragesPromise));
    const accountNumbers = ACCOUNT_NUMBERS.filter((accountNumber) => {
      return this.isAccountWanted(accountNumber) || this.stateManagersByAccount[accountNumber].userId;
    });

    const managers = await Promise.all(accountNumbers.map((accountNumber) => this.getManagersForAccount(accountNumber)));
    return Object.fromEntries(accountNumbers.map((accountNumber, idx) => [accountNumber, managers[idx]]));
  }

  /** Runs `callback` on the account's managers - at once when they are ready, once they are up otherwise */
  public withAccountManagers<T>(accountNumber: ActiveAccountNumber, callback: (managers: Managers) => T) {
    return callbackify(this.getManagersForAccount(accountNumber), callback);
  }

  /** The managers ready now, whatever is still being made */
  public getReadyManagersByAccount(): ManagersByAccount {
    return {...this.managersByAccount};
  }

  /**
   * Each account's managers made or being made, for `callback` as they are ready (each a tab joining the worker is sent a
   * snapshot of)
   */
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

  // * none while no port of the service worker is attached: what is saved to disk is made in the tab then
  public getServiceMessagePort() {
    return this._isServiceWorkerOnline && this._serviceMessagePort ? this.serviceMessagePort : undefined;
  }

  /**
   * The port of the service worker attached now, whether or not a tab has said it is online (another tab whose own
   * registration failed says it is not, and this one goes on). What is asked of it for a download is its alone: one an
   * update puts in its place knows nothing of the download, and a call addressed to this port fails as it goes
   * (detachPort), where one for no port in particular waited for good
   */
  public getServiceWorkerPort() {
    return this._serviceMessagePort;
  }

  public onServiceWorkerPort(event: MessageEvent<any>) {
    if(this.serviceMessagePort) {
      // * none when the service worker let go of the one before
      this._serviceMessagePort && this.serviceMessagePort.detachPort(this._serviceMessagePort);
      this._serviceMessagePort = undefined;
    } else {
      this.serviceMessagePort = new ServiceMessagePort();
      this.serviceMessagePort.addMultipleEventsListeners({
        requestFilePart: (payload) => {
          const {docId, dcId, offset, limit, accountNumber} = payload;
          return appManagersManager.withAccountManagers(accountNumber, (managers) => managers.appDocsManager.requestDocPart(docId, dcId, offset, limit));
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

      // * the service worker let go of the port (it was taken from this worker for another one): nothing more is sent
      // * through it
      this.serviceMessagePort.setOnPortDisconnect((port) => {
        if(port === this._serviceMessagePort) {
          this._serviceMessagePort = undefined;
        }
      });
    }

    // * port can be undefined in the future
    if(this._serviceMessagePort = event.ports[0]) {
      this.serviceMessagePort.attachPort(this._serviceMessagePort);
      // * the service worker streams through this worker while it holds the port, and once it is gone hands a tab of
      // * another worker of the site a new one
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
