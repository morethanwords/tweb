import ServiceMessagePort from '@lib/serviceWorker/serviceMessagePort';
import App from '@config/app';
import {MOUNT_CLASS_TO} from '@config/debug';
import callbackify from '@helpers/callbackify';
import deferredPromise, {CancellablePromise} from '@helpers/cancellablePromise';
import cryptoMessagePort from '@lib/crypto/cryptoMessagePort';
import lottieMessagePort from '@lib/lottie/lottieMessagePort';
import {THREADED_WORKER_TYPES, ThreadedWorkerType} from '@lib/threadedWorkerTypes';
import MTProtoMessagePort from '@lib/mainWorker/mainMessagePort';
import {AppStoragesManager} from '@appManagers/appStoragesManager';
import createManagers from '@appManagers/createManagers';
import {ActiveAccountNumber} from '@lib/accounts/types';
import AppStateManager from '@appManagers/appStateManager';
import rootScope from '@lib/rootScope';
import AccountController from '@lib/accounts/accountController';
import pushSingleManager from '@appManagers/pushSingleManager';
import Modes from '@config/modes';
import SuperMessagePort from '@lib/superMessagePort';
import objectUrlRegistry from '@lib/mainWorker/objectUrlRegistry';
import {makeObjectUrlOwner, parseObjectUrlOwner} from '@helpers/objectUrlUtils';
import {releaseSharedObjectURLsWhere} from '@lib/mainWorker/sharedObjectUrlCache';

type Managers = Awaited<ReturnType<typeof createManagers>>;

// for testing cases without video streaming
const CAN_USE_SERVICE_WORKER = !Modes.noServiceWorker;

type ManagersByAccount = Record<ActiveAccountNumber, Managers>;
type StateManagersByAccount = Record<ActiveAccountNumber, AppStateManager>;

type ThreadedSharedWorker = {
  urls: string[],
  // * the members a port of which is attached, by their place in the pool
  members: Set<number>,
  promise: CancellablePromise<void>,
  superMessagePort?: SuperMessagePort<any, any, any>,
  threads: number
};

export class AppManagersManager {
  private managersByAccount: Promise<ManagersByAccount> | ManagersByAccount;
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
      return callbackify(this.getManagersByAccount(), (managersByAccount) => {
        if(accountNumber === undefined) {
          const results: any[] = [];
          for(const accountNumber in managersByAccount) {
            const managers = managersByAccount[+accountNumber as any as ActiveAccountNumber];
            const manager = managers[name as keyof Managers];
            // @ts-ignore
            results.push(manager[method](...args));
          }

          return results.some((result) => result instanceof Promise) ? Promise.all(results) : results;
        }

        const managers = managersByAccount[accountNumber];
        const manager = managers[name as keyof Managers];
        // @ts-ignore
        return manager[method](...args);
      });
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
        const managersByAccount = await this.getManagersByAccount();
        // * the slots after the one signed out move down by one
        managersByAccount[accountNumber].apiManager.logOut(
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

  private async createManagers() {
    const promises = ([1, 2, 3, 4] as ActiveAccountNumber[]).map(async(accountNumber) => {
      const stateManager = this.stateManagersByAccount[accountNumber]
      const appStoragesManager = new AppStoragesManager(accountNumber, stateManager.resetStoragesPromise);

      await Promise.all([
        // new Promise(() => {}),
        appStoragesManager.loadStorages(),
        // In Modes.noWorker the crypto worker is never spawned — the registry
        // is imported into the main realm and cryptoMessagePort short-circuits
        // same-realm callers via invokeCryptoNew's early-out. There's nothing
        // to wait for and the threadedPort handshake never resolves, so skip.
        Modes.noWorker ? Promise.resolve() : this.threadedSharedWorkers.crypto.promise
      ]);

      const managers = await createManagers(
        appStoragesManager,
        stateManager,
        accountNumber,
        stateManager.userId
      );

      return [
        accountNumber,
        managers
      ] as const;
    });

    const accountNumberToManagersPairs = await Promise.all(promises);
    this.managersByAccount = Object.fromEntries(accountNumberToManagersPairs) as ManagersByAccount;

    return this.managersByAccount;
  }

  public getManagersByAccount() {
    return this.managersByAccount ??= this.createManagers();
  }

  // * For diagnostics only (see memoryStats): reading a report must never be what CREATES the
  // * managers - getManagersByAccount() would do exactly that.
  public get areManagersCreated() {
    return !!this.managersByAccount;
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
          return callbackify(appManagersManager.getManagersByAccount(), (managersByAccount) => {
            const {docId, dcId, offset, limit, accountNumber} = payload;
            return managersByAccount[accountNumber].appDocsManager.requestDocPart(docId, dcId, offset, limit);
          });
        },
        cancelFilePartRequests: ({docId, accountNumber}) => {
          return callbackify(appManagersManager.getManagersByAccount(), (managersByAccount) => {
            return managersByAccount[accountNumber].appDocsManager.cancelDocPartsRequests(docId);
          });
        },
        requestRtmpState({call, accountNumber}) {
          return callbackify(appManagersManager.getManagersByAccount(), (managersByAccount) => {
            return managersByAccount[accountNumber].appGroupCallsManager.fetchRtmpState(call);
          });
        },
        requestRtmpPart(payload) {
          return callbackify(appManagersManager.getManagersByAccount(), (managersByAccount) => {
            const {request, dcId, accountNumber} = payload;
            return managersByAccount[accountNumber].appGroupCallsManager.fetchRtmpPart(request, dcId);
          });
        },
        requestDoc(payload) {
          return callbackify(appManagersManager.getManagersByAccount(), (managersByAccount) => {
            const {docId, accountNumber} = payload;
            return managersByAccount[accountNumber].appDocsManager.getDocById(docId);
          });
        },
        downloadDoc(payload) {
          return callbackify(appManagersManager.getManagersByAccount(), (managersByAccount) => {
            const {docId, accountNumber} = payload;
            return managersByAccount[accountNumber].appDocsManager.downloadHlsQualityFile(docId);
          });
        },
        requestAltDocsByDoc(payload) {
          return callbackify(appManagersManager.getManagersByAccount(), (managersByAccount) => {
            const {docId, accountNumber} = payload;
            const {appDocsManager} = managersByAccount[accountNumber];
            return appDocsManager.getAltDocsByDocument(docId);
          });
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

const appManagersManager = new AppManagersManager();
MOUNT_CLASS_TO && (MOUNT_CLASS_TO.appManagersManager = appManagersManager);
export default appManagersManager;
