/*
 * Originally from:
 * https://github.com/zhukov/webogram
 * Copyright (C) 2014 Igor Zhukov <igor.beatle@gmail.com>
 * https://github.com/zhukov/webogram/blob/master/LICENSE
 */

import type {UserAuth} from '@appManagers/constants';
import type {DcId, InvokeApiOptions, TrueDcId} from '@types';
import type {MethodDeclMap} from '@layer';
import type TcpObfuscated from '@lib/mtproto/transports/tcpObfuscated';
import sessionStorage from '@lib/sessionStorage';
import MTPNetworker, {MTMessage} from '@lib/mtproto/networker';
import {ConnectionType, constructTelegramWebSocketUrl, DcConfigurator, TransportType} from '@lib/mtproto/dcConfigurator';
import isValidDcId from '@lib/mtproto/isValidDcId';
import deferredPromise, {CancellablePromise} from '@helpers/cancellablePromise';
import App from '@config/app';
import {MOUNT_CLASS_TO} from '@config/debug';
import {IDB} from '@lib/files/idb';
import ctx from '@environment/ctx';
import noop from '@helpers/noop';
import Modes from '@config/modes';
import bytesFromHex from '@helpers/bytes/bytesFromHex';
import bytesToHex from '@helpers/bytes/bytesToHex';
import isObject from '@helpers/object/isObject';
import pause from '@helpers/schedulers/pause';
import withTimeout from '@helpers/schedulers/withTimeout';
import forgetSettledRequest from '@helpers/forgetSettledRequest';
import getAuthKeyFingerprint from '@lib/accounts/authKeyFingerprint';
import ApiManagerMethods from '@appManagers/apiManagerMethods';
import {getEnvironment} from '@environment/utils';
import tsNow from '@helpers/tsNow';
import transportController from '@lib/mtproto/transports/controller';
import MTTransport from '@lib/mtproto/transports/transport';
import AccountController from '@lib/accounts/accountController';
import {AppStoragesManager} from '@appManagers/appStoragesManager';
import commonStateStorage from '@lib/commonStateStorage';
import CacheStorageController from '@lib/files/cacheStorage';
import {AccountSessionData, ActiveAccountNumber} from '@lib/accounts/types';
import makeError from '@helpers/makeError';
import EncryptedStorageLayer from '@lib/encryptedStorageLayer';
import {getCommonDatabaseState} from '@config/databases/state';
import {saveEncryptionKeyForHandoff} from '@lib/passcode/keyHandoff';
import {announceSlotsMoved, isStoppedByPasscodeChange, whilePasscodeStays, whileShiftingSlots} from '@config/broadcastChannel';
import {ACCOUNT_NUMBERS, getPermAuthKeyFields} from '@lib/accounts/constants';
import DeferredIsUsingPasscode from '@lib/passcode/deferredIsUsingPasscode';
import {MTAuthKey} from '@lib/mtproto/authKey';
import TempAuthKeys, {StoredTempAuthKey} from '@lib/mtproto/tempAuthKeys';
import globalRootScope from '@lib/rootScope';
import RepayRequestHandler from '@appManagers/utils/repayRequestHandler';

const PREMIUM_FILE_NETWORKERS_COUNT = 6;
const REGULAR_FILE_NETWORKERS_COUNT = 3;
const DESTROY_NETWORKERS = true;
// longer than the pause between two calls of `keepUploadReady`. A term, not a hold to be let go of: a tab closed or crashed
// with the popup open lets go of nothing
const UPLOAD_READY_TIME = 15000;
const CHECK_PERM_AUTH_KEY_TIMEOUT = 30000;

// this worker's sign-outs under way, till their tabs are told: told, the tabs end the worker and its databases are
// closed, so with another sign-out on its way both wait for it too, or it would be cut half way through moving the slots
let signOutsUnderWay = 0, signOutsOver: CancellablePromise<void>;
// each by its change of the slots (`order`, of `slotsChanged`): one made later says where the slots are after the one
// made before
const toTellOnceDone: {tell: () => void, order: number}[] = [];
let slotsChanged = 0;
// those holding the slots to move them, which closing the worker would leave half moved (`closeSignOuts`). One still
// on its way there is cut before it changes anything - it may wait for good, in a worker another one's change of the
// passcode has stopped - and so is one that gets there once the worker is closing: the server's refusal signs the
// account out at the next start
let signOutsMovingSlots = 0, slotsLeft: CancellablePromise<void>, closingSignOuts = false;
const SLOT_LEFT_ERROR = 'the managers of an account gone from the slot did not go';

function beginSignOut() {
  if(!signOutsUnderWay++) {
    signOutsOver = deferredPromise();
  }
}

function endSignOut(told?: typeof toTellOnceDone[number]) {
  told && toTellOnceDone.push(told);
  if(--signOutsUnderWay) {
    return;
  }

  signOutsOver.resolve();
  if(!toTellOnceDone.length) {
    return;
  }

  IDB.closeDatabases();
  toTellOnceDone.splice(0).sort((a, b) => a.order - b.order).forEach(({tell}) => tell());
}

async function whileMovingSlots<T>(task: () => Promise<T>) {
  if(closingSignOuts) {
    return 'stopped' as const;
  }

  if(!signOutsMovingSlots++) {
    slotsLeft = deferredPromise();
  }

  try {
    return await task();
  } finally {
    if(!--signOutsMovingSlots) {
      slotsLeft.resolve();
    }
  }
}

/**
 * What this worker waits for before it retires when another worker has moved the slots: its sign-outs under way go to
 * their end (each finds its slot by its session; cut, its account would stay if the server may not have it signed out).
 * With the passcode on as without: what they read and write of the slots is what the disk keeps
 */
export async function whenSignOutsLetGo() {
  if(signOutsUnderWay) {
    await signOutsOver;
  }
}

/** The sign-outs holding the slots go to their end (cut, they would leave them half moved) and none gets to them from now on */
export function closeSignOuts() {
  closingSignOuts = true;
  return signOutsMovingSlots ? slotsLeft : undefined;
}

function makePermAuthKeyData(dcId: DcId, permanent: {authKey: MTAuthKey, serverSalt: Uint8Array}) {
  const {ak, ss} = getPermAuthKeyFields(dcId);
  return {
    [ak]: bytesToHex(permanent.authKey.key),
    [ss]: bytesToHex(permanent.serverSalt)
  };
}

export class ApiManager extends ApiManagerMethods {
  private fillTimeManagerOffsetPromise: Promise<void>;

  /** Before the first connection, and before a tab is told what the server's clock is (`getServerTimeOffset`) */
  private fillTimeManagerOffset() {
    if(this.fillTimeManagerOffsetPromise) {
      return this.fillTimeManagerOffsetPromise;
    }

    const reportTimeOffset = (timeOffset: number) => this.rootScope.dispatchEvent('server_time_offset', timeOffset);
    this.timeManager.onTimeOffsetChange = (timeOffset) => {
      sessionStorage.set({
        server_time_offset: timeOffset
      });
      reportTimeOffset(timeOffset);
    };

    return this.fillTimeManagerOffsetPromise = sessionStorage.get('server_time_offset').then((timeOffset) => {
      if(timeOffset) {
        this.timeManager.timeOffset = timeOffset;
        reportTimeOffset(timeOffset);
      }
    }, () => {});
  }

  /** Once the offset the device kept is in: a worker that has not connected yet would otherwise answer with none */
  public async getServerTimeOffset() {
    await this.fillTimeManagerOffset();
    return this.timeManager.getServerTimeOffset();
  }

  private cachedNetworkers: {
    [transportType in TransportType]: {
      [connectionType in ConnectionType]: {
        [dcId: DcId]: MTPNetworker[]
      }
    }
  };

  private gettingNetworkers: {[dcIdAndType: string]: Promise<MTPNetworker> | undefined};
  private tempAuthKeys: {[dcIdAndCluster: string]: TempAuthKeys};
  // one check of a DC's permanent key at a time: both of its clusters bind to it
  private checkingPermAuthKeys: Map<DcId, Promise<void>>;
  private permAuthKeysMadeAnew: Map<DcId, MTAuthKey>;
  // the permanent key this worker talks to each DC over: the one the account's slot had when it first connected there,
  // or one made here. The account's session is its own DC's (`holdsSession`)
  private permAuthKeysInUse: Map<DcId, string>;
  // the DCs it has connected to over another key than that one as well: its slot held another account's by then
  private otherPermAuthKeysUsed: Set<DcId>;
  // the keys made here as the account signed out: never written to its slot
  private unsavedPermAuthKeys: Set<string>;
  // the user signed in through these managers while the record of it is on its way to the slot (`setUserAuth`)
  private userBeingRecorded?: PeerId;
  private droppedTempAuthKeys: boolean;
  private baseDcId: DcId | undefined;

  private afterMessageTempIds: {
    [tempId: string]: {
      messageId?: string,
      promise: Promise<any>
    }
  };

  private transportType: TransportType;
  private uploadReadyUntil = 0;

  private loggingOut: boolean;
  // the slot's record the sign-out took for this worker's: its requests go with these keys and no others, whatever the
  // slot holds by the time they connect. None when it was not this worker's: nothing goes to the server then
  private signingOutAs: AccountSessionData;

  constructor() {
    super();
    this.name = 'API';

    this.cachedNetworkers = {} as any;
    this.gettingNetworkers = {};
    this.tempAuthKeys = {};
    this.checkingPermAuthKeys = new Map();
    this.permAuthKeysMadeAnew = new Map();
    this.permAuthKeysInUse = new Map();
    this.otherPermAuthKeysUsed = new Set();
    this.unsavedPermAuthKeys = new Set();
    this.baseDcId = 0;
    this.afterMessageTempIds = {};

    this.transportType = Modes.transport;

    // Make sure that the used autologin_token is no more than 10000 seconds old
    // https://core.telegram.org/api/url-authorization
    const REFRESH_CONFIG_INTERVAL = (10000 - 30) * 1000;
    setInterval(() => {
      this.getConfig(true);
    }, REFRESH_CONFIG_INTERVAL);
  }

  protected after() {
    const result = super.after();

    if(import.meta.env.VITE_MTPROTO_AUTO && Modes.multipleTransports) {
      transportController.addEventListener('transport', (transportType) => {
        this.changeTransportType(transportType);
      });
    }

    this.apiUpdatesManager.addMultipleEventsListeners({
      updateConfig: () => {
        this.getConfig(true);
        this.getAppConfig(true);
      }
    });

    this.rootScope.addEventListener('user_auth', () => {
      if(this.config) {
        this.apiUpdatesManager.processLocalUpdate({_: 'updateConfig'});
      }
    });

    this.rootScope.addEventListener('premium_toggle', (isPremium) => {
      this.iterateNetworkers(({networker, connectionType, dcId, transportType}) => {
        if(connectionType === 'client' || transportType !== 'websocket') {
          return;
        }

        const transport = networker.transport as TcpObfuscated;
        if(!transport) {
          this.log.error('wow what, no transport?', networker);
          return;
        }

        // the list a networker is in is the transport the account is on, not necessarily its own: Safari's uploads go
        // over HTTP (VITE_MTPROTO_HTTP_UPLOAD), which has no socket address to move
        if(!transport.changeUrl) {
          return;
        }

        // one waiting to connect again too: on the old address it would be turned away once Premium is over
        // (MTPROTO_CLUSTER_INVALID), and asked again for good
        const url = constructTelegramWebSocketUrl(dcId, connectionType, isPremium);
        if(url) {
          transport.changeUrl(url);
        }
      });
    });

    return result;
  }

  private getTransportType(connectionType: ConnectionType) {
    let transportType: TransportType;
    if(import.meta.env.VITE_MTPROTO_HTTP_UPLOAD) {
      transportType = connectionType === 'upload' && getEnvironment().IS_SAFARI ? 'https' : 'websocket';
    } else {
      transportType = this.transportType;
    }

    return transportType;
  }

  public getMemoryStats() {
    const total = {
      networkers: 0,
      sentMessages: 0,
      sentMessageBodyBytes: 0,
      pendingMessages: 0,
      pendingAcks: 0,
      sentResendReq: 0,
      lastServerMessages: 0
    };

    this.iterateNetworkers(({networker}) => {
      ++total.networkers;
      const stats = networker.getMemoryStats();
      for(const key in stats) {
        total[key as keyof typeof stats] += stats[key as keyof typeof stats];
      }
    });

    return total;
  }

  private iterateNetworkers(callback: (o: {networker: MTPNetworker, dcId: DcId, connectionType: ConnectionType, transportType: TransportType, index: number, array: MTPNetworker[]}) => void) {
    for(const transportType in this.cachedNetworkers) {
      const connections = this.cachedNetworkers[transportType as TransportType];
      for(const connectionType in connections) {
        const dcs = connections[connectionType as ConnectionType];
        for(const dcId in dcs) {
          const networkers = dcs[dcId as any as DcId];
          networkers.forEach((networker, idx, arr) => {
            callback({
              networker,
              dcId: +dcId as DcId,
              connectionType: connectionType as ConnectionType,
              transportType: transportType as TransportType,
              index: idx,
              array: arr
            });
          });
        }
      }
    }
  }

  private chooseServer(dcId: DcId, connectionType: ConnectionType, transportType: TransportType, reuse = connectionType === 'client') {
    return this.dcConfigurator.chooseServer(dcId, connectionType, transportType, reuse, this.rootScope.premium);
  }

  public changeTransportType(transportType: TransportType) {
    const oldTransportType = this.transportType;
    if(oldTransportType === transportType) {
      return;
    }

    this.log('changing transport from', oldTransportType, 'to', transportType);

    const oldObject = this.cachedNetworkers[oldTransportType];
    const newObject = this.cachedNetworkers[transportType];
    this.cachedNetworkers[transportType] = oldObject;
    this.cachedNetworkers[oldTransportType] = newObject;

    this.transportType = transportType;

    for(const oldGetKey in this.gettingNetworkers) {
      const promise = this.gettingNetworkers[oldGetKey];
      delete this.gettingNetworkers[oldGetKey];

      const newGetKey = oldGetKey.replace(oldTransportType, transportType);
      this.gettingNetworkers[newGetKey] = promise;

      this.log('changed networker getKey from', oldGetKey, 'to', newGetKey)
    }

    this.iterateNetworkers((info) => {
      const transportType = this.getTransportType(info.connectionType);
      const transport = this.chooseServer(info.dcId, info.connectionType, transportType);
      this.changeNetworkerTransport(info.networker, transport);
    });
  }

  public async getBaseDcId() {
    if(this.baseDcId) {
      return this.baseDcId as TrueDcId;
    }

    const accountData = await AccountController.get(this.getAccountNumber());
    const baseDcId = accountData.dcId || accountData.sign_in_dc_id;
    if(!this.baseDcId) {
      // a DC no client connects to, kept before setBaseDcId refused one, gives way to the default: the slot's
      // requests went nowhere until site data was cleared
      if(!baseDcId || !isValidDcId(baseDcId, Modes.test)) {
        this.setBaseDcId(App.baseDcId);
      } else {
        this.baseDcId = baseDcId;
      }
    }

    return this.baseDcId as TrueDcId;
  }

  public async setUserAuth(userAuth: UserAuth | UserId) {
    if(typeof(userAuth) === 'string' || typeof(userAuth) === 'number') {
      userAuth = {dcID: 0, date: tsNow(true), id: userAuth.toPeerId(false)};
    }

    const recording = this.userBeingRecorded = userAuth.id;
    try {
      this.rootScope.dispatchEvent('user_auth', userAuth);

      if(!userAuth.dcID) {
        const baseDcId = await this.getBaseDcId();
        userAuth.dcID = baseDcId;
      }

      // a sign-in is over once the account is recorded: a tab that switches to it right after reads it. Into the slot
      // of this session only - its user's, or nobody's yet for a sign-in: another worker's sign-out may have moved the
      // slots
      const {date, id: userId, dcID} = userAuth as UserAuth;
      await AccountController.update(this.getAccountNumber(), (data) => {
        if(!this.holdsSession({...data, userId: data.userId || this.rootScope.myId})) {
          return;
        }

        return {date, userId, dcId: dcID as TrueDcId, sign_in_dc_id: undefined};
      });
    } finally {
      if(this.userBeingRecorded === recording) {
        this.userBeingRecorded = undefined;
      }
    }

    this.appAccountManager.saveSessionUser();
  }

  /** false for a DC the client does not connect to: the base stays where it is, and nothing of it is kept */
  public setBaseDcId(dcId: DcId) {
    if(!isValidDcId(dcId, Modes.test)) {
      this.log.error('invalid base dc:', dcId);
      return false;
    }

    const wasDcId = this.baseDcId;
    if(wasDcId && wasDcId === dcId) {
      return true;
    }

    if(wasDcId) {
      this.getNetworker(wasDcId).then((networker) => {
        this.setOnDrainIfNeeded(networker);
      });
    }

    this.baseDcId = dcId;

    // a slot with a DC is a signed-in account to Web A, which opens it as one: until the sign-in records it
    // (setUserAuth), the DC is kept apart, for a sign-in that goes on after a reload
    AccountController.update(this.getAccountNumber(), (data) => {
      const dcId = this.baseDcId as TrueDcId;
      if(!this.holdsSession(data)) {
        return;
      }

      if(data.userId) {
        return data.dcId === dcId ? undefined : {dcId};
      }

      return data.sign_in_dc_id === dcId ? undefined : {sign_in_dc_id: dcId};
    });

    return true;
  }

  /**
   * Whether the account's slot, as `data` has it, still holds the session this worker acts for: its user, and the key of
   * its own DC. Web A signs accounts in and out of the same slots and a worker of another build lives on meanwhile: the
   * account Web A has put there since is not this worker's to sign out. `exactly`: by the key too (one not connected yet
   * knows its user only)
   */
  private holdsSession(data: AccountSessionData, exactly?: boolean) {
    if(!this.isOfUser(data)) {
      return false;
    }

    const baseDcId = this.baseDcId;
    const permAuthKeyHex = baseDcId ? this.permAuthKeysInUse.get(baseDcId) : undefined;
    if(!baseDcId || !permAuthKeyHex) {
      return !exactly;
    }

    // a key made as the account signed out never reached its slot: its own slot is the one with no key there
    const slotKeyHex = data[getPermAuthKeyFields(baseDcId).ak];
    return slotKeyHex === permAuthKeyHex || (!exactly && !slotKeyHex && this.unsavedPermAuthKeys.has(permAuthKeyHex));
  }

  /** Whether nobody is signed in to the slot, as `data` has it, or the user these managers act for. Nobody too while the record of a user just signed in is on its way there: a write of the slot asked for before finds it so */
  private isOfUser(data: AccountSessionData) {
    const userId = data.userId || undefined;
    const myId = this.rootScope.myId || undefined;
    return userId === myId || (!userId && myId !== undefined && this.userBeingRecorded === myId);
  }

  /**
   * Whether a tab may use these managers for the account their slot holds now. They are made once for the worker's life,
   * and Web A signs accounts in and out of the slots meanwhile: managers that acted for an account gone from its slot, or
   * for a session of its user that Web A has replaced, keep all of it. `undefined` while they sign out: every tab of the
   * worker starts again once they have.
   *
   * `letGo`: managers that do not serve the slot go as a session the server refused goes, with nothing signed out
   * (`logOut`'s `slotLeft`): every tab of the worker starts again, and the worker made then reads the slot as it is
   */
  public async servesSlot(letGo?: boolean) {
    const accountNumber = this.getAccountNumber();
    // what is on its way to the slot lands first: a sign-in through these managers is recorded as it is announced
    await AccountController.whenUpdated(accountNumber);
    const accountData = await AccountController.get(accountNumber, true, true);
    if(this.loggingOut) {
      return;
    }

    // Web A's account of the other servers is nobody's here
    const serves = this.holdsSession({...accountData, userId: AccountController.getSignedInUserId(accountData)});
    if(!serves && letGo) {
      this.logOut(undefined, true).catch((err) => {
        this.log.error(SLOT_LEFT_ERROR, err);
      });
    }

    return serves;
  }

  /** `slotLeft`: the session was not refused, these managers are only no longer their slot's (servesSlot): nothing goes to the server and no slot is touched, wherever the session stands now. Only the tabs start again */
  public async logOut(migrateAccountTo?: ActiveAccountNumber, slotLeft?: boolean) {
    if(this.loggingOut) {
      return;
    }

    this.loggingOut = true;
    beginSignOut();

    const accountNumber = this.getAccountNumber();
    // whose sign-out it is, for the tabs: by the slot's number only, a tab of another worker of the site, which holds the
    // slots by the numbers they had, would take another account's for its own
    const signingOutUser: UserId | undefined = this.rootScope.myId || undefined;
    // this worker's session is in its slot, or - by its key - in the one another sign-out has moved it into since
    const slots = slotLeft ? [] : [accountNumber, ...ACCOUNT_NUMBERS.filter((slot) => slot !== accountNumber)];
    try {
      // what is on its way to the slot lands first: a sign-in dropped as a second one of its account is recorded as it
      // is announced
      await AccountController.whenUpdated(accountNumber);
      // nothing goes to the server with the keys of an account that is not this worker's
      for(const slot of slots) {
        const accountData = await AccountController.get(slot, true, true);
        if(this.holdsSession(accountData, slot !== accountNumber)) {
          this.signingOutAs = accountData;
          break;
        }
      }
    } catch(error) {
      endSignOut();
      throw error;
    }

    const logoutPromises: Promise<any>[] = [];

    for(let dcId = 1; dcId <= 5; dcId++) {
      const authKeyHex = this.signingOutAs?.[`dc${dcId as TrueDcId}_auth_key`];
      if(!authKeyHex) {
        continue;
      }

      // over the session's own key only: a connection the worker opened while its slot held another account's key
      // talks over that one, and the sign-out does not go there
      logoutPromises.push(this.getNetworker(dcId).then(() => {
        if(this.permAuthKeysInUse.get(dcId) === authKeyHex && !this.otherPermAuthKeysUsed.has(dcId)) {
          return this.invokeApi('auth.logOut', {}, {dcId, ignoreErrors: true});
        }
      }, noop));
    }

    const toldOf = (outcome: string, signedOutOf: ActiveAccountNumber | undefined, order: number): typeof toTellOnceDone[number] => ({
      tell: () => this.rootScope.dispatchEvent('logging_out', {
        accountNumber: signedOutOf ?? accountNumber,
        userId: signingOutUser,
        migrateTo: migrateAccountTo,
        slotsStay: outcome === 'slotsStay' || undefined,
        slotLeft: slotLeft || undefined
      }),
      order
    });

    const signOut = async(): Promise<typeof toTellOnceDone[number] | undefined> => {
      // a write still on its way would bring the data back after it is gone
      await AccountController.whenUpdated(accountNumber);

      let signedOutOf = undefined as ActiveAccountNumber | undefined,
        userId: UserId | undefined,
        walletToWipe = undefined as 'own' | 'all' | undefined,
        walletWiped = undefined as 'own' | 'all' | undefined;
      let handOff = false as boolean, order = 0;
      const wipeWallet = (which: 'own' | 'all') => {
        walletWiped ??= which;
        return import('@lib/wallet/vault').then(({default: WalletVault}): Promise<unknown> => {
          return which === 'all' ? WalletVault.wipeAll() : userId !== undefined ? new WalletVault(userId).wipe() : Promise.resolve();
        }).catch(noop);
      };

      // the wallet's keys go first, as on master: the worker may be let go of as soon as the slot is gone (a change of
      // the passcode elsewhere restarts its tabs), and nothing would wipe them then. And before the slots' lock: the
      // wallet's storage has a lock of its own, which a change of the passcode holds as it waits for the passcode's -
      // and so for every sign-out holding the slots. They go with this worker's session as it is found now; all of
      // them with the last account
      for(const slot of slots) {
        const accountData = await AccountController.get(slot, true, true);
        if(!this.holdsSession(accountData, slot !== accountNumber)) {
          continue;
        }

        userId = accountData.userId;
        const accounts = await AccountController.getAccounts(true);
        if(slot === 1 && !migrateAccountTo && accounts.every(([other, data]) => other === 1 && this.holdsSession(data))) {
          await wipeWallet('all');
        } else if(userId && !await AccountController.findOtherSlotOf(slot, userId, true)) {
          await wipeWallet('own');
        }

        break;
      }

      // the slot goes only while it holds this worker's session, read and removed at once, and no slot moves meanwhile:
      // Web A may have put another account into it, or another sign-out moved this one into the slot before. Else
      // nothing is touched - no slot, nothing kept of them
      const signOutOfSlot = async() => {
        for(const slot of slots) {
          const removed = await AccountController.removeIf(slot, (data) => {
            userId = data.userId;
            return this.holdsSession(data, slot !== accountNumber);
          });

          if(removed) {
            signedOutOf = slot;
            break;
          }
        }

        if(!signedOutOf) {
          return 'slotsStay';
        }

        // the wallet key never outlives the account on this device — nor goes before it: a slot signed out while
        // another one still holds the account (a second sign-in to it, dropped by appManagersManager) leaves it here
        if(userId && !await AccountController.findOtherSlotOf(signedOutOf, userId, true)) {
          walletToWipe = 'own';
        }

        if(!await AccountController.getTotalAccounts(true) && signedOutOf === 1 && !migrateAccountTo) {
          await Promise.all([
            (async() => {
              const keys: Parameters<typeof sessionStorage['delete']>[0][] = [
                'dc',
                'server_time_offset',
                'xt_instance',
                'user_auth',
                'k_build',
                'auth_key_fingerprint'
              ];
              for(let i = 1; i <= 5; ++i) {
                keys.push(`dc${i as TrueDcId}_server_salt`);
                keys.push(`dc${i as TrueDcId}_auth_key`);
                keys.push(`dc${i as TrueDcId}_hash`); // only for WebA
              }

              return Promise.all(keys.map((key) => sessionStorage.delete(key)));
            })(),
            AppStoragesManager.clearAllStoresForAccount(1),
            AppStoragesManager.clearSessionStores(),
            commonStateStorage.clear(),
            EncryptedStorageLayer.getInstance(getCommonDatabaseState(), 'localStorage__encrypted').clear(),
            CacheStorageController.deleteAllStorages()
          ]);

          // the wallet's storage key too: kept under the passcode, which goes with the last account, it would lock
          // out whoever signs in next
          walletToWipe = 'all';
          return 'wiped';
        }

        await AccountController.shiftAccounts(signedOutOf);
        await AppStoragesManager.shiftStorages(signedOutOf);
        return 'shifted';
      };

      const outcome = await whileShiftingSlots(() => whileMovingSlots(async() => {
        order = ++slotsChanged;
        const outcome = await signOutOfSlot();
        if(outcome !== 'slotsStay') {
          // the slots' records on the disk before the slots are let go, as what is kept of them (`moveAccountStorages`):
          // a reader let in next reads them there
          await sessionStorage.whenSaved();
          // the other workers of the site hold their accounts by the slots' numbers as they were
          announceSlotsMoved();
        }

        // whether the passcode is on is read while it stays: a change of it elsewhere, once the slots are let go,
        // stops this worker's reads for good - and the tabs are still told where the accounts went
        handOff = outcome !== 'wiped' && await DeferredIsUsingPasscode.isUsingPasscode();
        return outcome;
      })).catch((error) => {
        // another worker's change of the passcode has stopped this one: its tabs start it again, and the server's
        // refusal signs the account out then
        if(isStoppedByPasscodeChange()) return 'stopped' as const;
        throw error;
      });

      if(outcome === 'stopped') {
        return;
      }

      // what the slots showed otherwise once they were held (they changed in between), once they are let go. All of
      // them again with the last account: a change of the passcode may have sealed the wallets' storage anew meanwhile
      if(walletToWipe === 'all' || (walletToWipe && walletWiped !== 'all' && walletWiped !== walletToWipe)) {
        await wipeWallet(walletToWipe);
      }

      this.baseDcId = undefined;
      // Keep the screen unlocked even if the user logs out — tab-scoped, never on disk. With the key as it is once a
      // change of the passcode that waited for the slots is done: one in a tab of this worker replaces it. One elsewhere
      // stops this worker, whose key is then never read again, and its restart takes the tabs over
      if(handOff) {
        await whilePasscodeStays(async() => {
          if(!isStoppedByPasscodeChange()) {
            await saveEncryptionKeyForHandoff();
          }
        });
      }
      return toldOf(outcome, signedOutOf, order);
    };

    let wasCleared = false; // Prevent double logout 2 accounts in a row
    const clear = async() => {
      if(wasCleared) return;
      wasCleared = true;

      let told: Awaited<ReturnType<typeof signOut>>;
      try {
        told = await signOut();
      } catch(error) {
        if(!slotLeft) throw error;
        // nothing was signed out: the tabs start again all the same, and the worker made then reads the slot as it is
        this.log.error(SLOT_LEFT_ERROR, error);
        told = toldOf('slotsStay', undefined, ++slotsChanged);
      } finally {
        endSignOut(told);
      }
    };

    // with the keys gone sooner, auth.logOut is never sent over a slow connection and the session stays active in Devices
    setTimeout(clear, 3e3);

    return Promise.all(logoutPromises).catch((error) => {
      error.handled = true;
    }).finally(clear);
  }

  public static async forceLogOutAll() {
    const clearAllStoresPromises = ([1, 2, 3, 4] as ActiveAccountNumber[])
    .map(accountNumber => AppStoragesManager.clearAllStoresForAccount(accountNumber));

    await Promise.all([
      // no wallet key outlives the accounts on this device (the per-account logout wipes its own)
      import('@lib/wallet/vault').then(({default: WalletVault}) => WalletVault.wipeAll()).catch(noop),
      sessionStorage.localStorageProxy('clear'),
      commonStateStorage.clear(),
      EncryptedStorageLayer.getInstance(getCommonDatabaseState(), 'localStorage__encrypted').clear(),
      ...clearAllStoresPromises,
      CacheStorageController.deleteAllStorages()
    ]);

    IDB.closeDatabases();
    // This is a worker-wide logout. The global scope carries no account number.
    globalRootScope.dispatchEvent('logging_out', {});
  }

  private generateNetworkerGetKey(dcId: DcId, transportType: TransportType, connectionType: ConnectionType) {
    return [dcId, transportType, connectionType].join('-');
  }

  public getAuthKeyFromHex(authKeyHex: string) {
    return MTAuthKey.fromKey(bytesFromHex(authKeyHex));
  }

  private getMaxNetworkers(connectionType: ConnectionType, transportType: TransportType) {
    return connectionType === 'client' || transportType === 'https' ?
      1 :
      (this.rootScope.premium ? PREMIUM_FILE_NETWORKERS_COUNT : REGULAR_FILE_NETWORKERS_COUNT);
  }

  private getCachedNetworkers(dcId: DcId, connectionType: ConnectionType, transportType: TransportType) {
    if(!this.cachedNetworkers[transportType]) {
      this.cachedNetworkers[transportType] = {
        client: {},
        download: {},
        upload: {}
      };
    }

    const cache = this.cachedNetworkers[transportType][connectionType];
    if(!(dcId in cache)) {
      cache[dcId] = [];
    }

    return cache[dcId];
  }

  public getNetworker(dcId: DcId, options: InvokeApiOptions = {}): Promise<MTPNetworker> {
    const connectionType: ConnectionType = options.fileDownload ? 'download' : (options.fileUpload ? 'upload' : 'client');

    const transportType = this.getTransportType(connectionType);
    const networkers = this.getCachedNetworkers(dcId, connectionType, transportType);
    const maxNetworkers = this.getMaxNetworkers(connectionType, transportType);
    if(networkers.length) {
      let networker: MTPNetworker | undefined = networkers[0];
      if(maxNetworkers > 1) {
        let onlineRequests = Infinity, onlineNetworker: MTPNetworker | undefined;
        let minRequests = Infinity, minNetworker: MTPNetworker | undefined;
        for(const networker of networkers) {
          const {activeRequests, isOnline} = networker;
          if(activeRequests < onlineRequests && isOnline) {
            onlineRequests = activeRequests;
            onlineNetworker = networker;
          }

          if(activeRequests < minRequests) {
            minRequests = activeRequests;
            minNetworker = networker;
          }
        }

        const canOpen = networkers.length < maxNetworkers && onlineRequests;
        if(onlineNetworker) {
          // another one is for the requests after this: to connect takes several round trips, to wait behind the others less
          if(canOpen) this.openNetworker(dcId, connectionType, transportType).catch(noop);
          networker = onlineNetworker;
        } else {
          networker = canOpen ? undefined : minNetworker;
        }
      }

      if(networker) {
        return Promise.resolve(networker);
      }
    }

    return this.openNetworker(dcId, connectionType, transportType);
  }

  /** One more, whatever there are already; one at a time, so who asks while it is being made gets the same one */
  private openNetworker(dcId: DcId, connectionType: ConnectionType, transportType: TransportType): Promise<MTPNetworker> {
    const networkers = this.getCachedNetworkers(dcId, connectionType, transportType);
    let getKey = this.generateNetworkerGetKey(dcId, transportType, connectionType);
    const getting = this.gettingNetworkers[getKey];
    if(getting) {
      return getting;
    }

    const {ak, ss} = getPermAuthKeyFields(dcId);

    const fillTimeManagerOffsetPromise = this.fillTimeManagerOffset();

    if(!Modes.pfs) {
      this.dropTempAuthKeys();
    }

    let transport = this.chooseServer(dcId, connectionType, transportType);
    // a sign-out goes with the keys it took for this worker's, whatever the slot holds by now, and makes none
    const accountDataPromise = this.loggingOut ?
      Promise.resolve(this.signingOutAs ?? {} as AccountSessionData) :
      AccountController.get(this.getAccountNumber());
    return this.gettingNetworkers[getKey] = accountDataPromise
    .then((accountData) => [accountData[ak], accountData[ss]] as const)
    .then(async([authKeyHex, serverSaltHex]) => {
      await fillTimeManagerOffsetPromise;

      let networker: MTPNetworker | undefined, error: any;
      let permanent: {authKey: MTAuthKey, serverSalt: Uint8Array} | undefined;
      let permAuthKeyHex = authKeyHex;
      if(authKeyHex?.length === 512) {
        if(serverSaltHex?.length !== 16) {
          serverSaltHex = 'AAAAAAAAAAAAAAAA';
        }

        permanent = {
          authKey: await this.getAuthKeyFromHex(authKeyHex),
          serverSalt: bytesFromHex(serverSaltHex)
        };
      } else if(this.loggingOut) {
        error = makeError('CANCELED');
      } else {
        try {
          const auth = await this.authorizer.auth(dcId);
          permanent = {authKey: auth.authKey!, serverSalt: auth.serverSalt!};
          const data = makePermAuthKeyData(dcId, permanent);
          permAuthKeyHex = data[ak];
          // not into the slot of an account signing out: the slot is let go, or another account's by then
          const unsaved = (): undefined => void this.unsavedPermAuthKeys.add(data[ak]);
          if(this.loggingOut) {
            unsaved();
          }

          AccountController.update(this.getAccountNumber(), (slot) => {
            if(this.loggingOut) {
              return unsaved();
            }

            // only over what was there when it was read (nothing, or a key that is not one), and not into a slot of
            // another session: the slots may have moved since. The first key of a sign-in is all its session has
            const isOwn = dcId === this.baseDcId ? this.isOfUser(slot) : this.holdsSession(slot);
            return slot[ak] === authKeyHex && isOwn ? data : undefined;
          });
        } catch(_error) {
          error = _error;
        }
      }

      if(!error && permAuthKeyHex) {
        const inUse = this.permAuthKeysInUse.get(dcId);
        if(inUse === undefined) {
          this.permAuthKeysInUse.set(dcId, permAuthKeyHex);
        } else if(inUse !== permAuthKeyHex) {
          this.otherPermAuthKeysUsed.add(dcId);
        }
      }

      if(!error && permanent) {
        // with PFS the stored key only binds temporary ones, which do all the talking
        const tempAuthKeys = Modes.pfs ? this.getTempAuthKeys(dcId, connectionType !== 'client', permanent.authKey) : undefined;
        networker = this.networkerFactory.getNetworker({
          dcId,
          permAuthKey: permanent.authKey,
          authKey: tempAuthKeys ? undefined : permanent.authKey,
          serverSalt: tempAuthKeys ? undefined : permanent.serverSalt,
          tempAuthKeys,
          isFileDownload: connectionType === 'download',
          isFileUpload: connectionType === 'upload'
        });
      }

      // ! cannot get it before this promise because simultaneous changeTransport will change nothing
      const newTransportType = this.getTransportType(connectionType);
      if(newTransportType !== transportType) {
        getKey = this.generateNetworkerGetKey(dcId, newTransportType, connectionType);
        if(transport) {
          transport.destroy();
          DcConfigurator.removeTransport(this.dcConfigurator.chosenServers, transport);
        }

        if(networker) {
          transport = this.chooseServer(dcId, connectionType, newTransportType);
        }

        this.log('transport has been changed during authorization from', transportType, 'to', newTransportType);
      }

      delete this.gettingNetworkers[getKey];

      if(error || !networker) {
        this.log('get networker error', error, (error as Error)?.stack);
        throw error;
      }

      this.changeNetworkerTransport(networker, transport);
      networkers.unshift(networker);
      this.setOnDrainIfNeeded(networker);
      return networker;
    });
  }

  public getNetworkerVoid(dcId: DcId) {
    return this.getNetworker(dcId).then(noop, noop);
  }

  /**
   * Connects for an upload that is about to start; to be called every few seconds for as long as it is. All the
   * connections an upload takes: a file goes in parts of 64 KB, and with one connection open they would all go over it
   */
  public async keepUploadReady() {
    this.uploadReadyUntil = Date.now() + UPLOAD_READY_TIME;
    return this.openNetworkers(await this.getBaseDcId(), 'upload');
  }

  /**
   * Connects for downloads that are likely to start in a moment. Not kept: with nothing to download they close as after
   * any other. Only where there is a key: the connection one is made over stays open until a request takes it
   */
  public async prepareDownloads(dcId: DcId) {
    const accountData = await AccountController.get(this.getAccountNumber());
    if(accountData[getPermAuthKeyFields(dcId).ak]) {
      await this.openNetworkers(dcId, 'download');
    }
  }

  private async openNetworkers(dcId: DcId, connectionType: ConnectionType) {
    for(;;) {
      const transportType = this.getTransportType(connectionType);
      if(this.getCachedNetworkers(dcId, connectionType, transportType).length >= this.getMaxNetworkers(connectionType, transportType)) {
        return;
      }

      try {
        await this.openNetworker(dcId, connectionType, transportType);
      } catch(err) {
        return;
      }
    }
  }

  /** @param media the file connections go to the media cluster of the DC, which knows nothing of the temporary keys of the main one (-404) */
  private getTempAuthKeys(dcId: DcId, media: boolean, permAuthKey: MTAuthKey) {
    const connectionType: ConnectionType = media ? 'download' : 'client';
    const key = `${dcId}${media ? '-media' : ''}`;
    return this.tempAuthKeys[key] ??= new TempAuthKeys({
      permAuthKey,
      timeManager: this.timeManager,
      log: this.createLogger(`PFS-${key}`),
      createTransport: () => {
        const transport = this.chooseServer(dcId, connectionType, this.getTransportType(connectionType), false);
        if(!transport) {
          throw makeError('NETWORK_BAD_REQUEST');
        }
        return transport;
      },
      authTemp: (transport, expiresIn) => this.authorizer.authTemp(dcId, media, transport, expiresIn),
      createNetworker: (options) => this.networkerFactory.getHelperNetworker({
        ...options,
        dcId,
        serverSalt: options.authKey.serverSalt
      }),
      load: async() => (await AccountController.get(this.getAccountNumber())).temp_auth_keys?.[key],
      store: (stored) => this.storeTempAuthKey(key, stored),
      checkPermAuthKey: (permAuthKey) => {
        let promise = this.checkingPermAuthKeys.get(dcId);
        if(!promise) {
          this.checkingPermAuthKeys.set(dcId, promise = this.checkPermAuthKey(dcId, permAuthKey));
          forgetSettledRequest(this.checkingPermAuthKeys, dcId, promise);
        }

        return promise;
      }
    });
  }

  /**
   * Every binding to a permanent key the server has forgotten (it drops keys, of a session ended elsewhere among them) is
   * refused as unreadable, and nothing goes to the DC until it is made anew. The key is asked over itself first: a
   * binding can be refused for other reasons, and the account's authorization goes with the key. A forgotten one answers
   * -404 and is made anew: on the account's own DC the next request gets a 401 and the account is logged out, as tdlib
   * and tdesktop do; on another one the authorization is imported again.
   */
  private async checkPermAuthKey(dcId: DcId, permAuthKey: MTAuthKey) {
    // made anew meanwhile, by a check of the other cluster - or before this cluster was set up with the key read
    // earlier. Only the one made here is handed over: the slot may keep another account's by now
    const madeAnew = this.permAuthKeysMadeAnew.get(dcId);
    if(madeAnew && madeAnew !== permAuthKey) {
      this.setPermAuthKey(dcId, madeAnew);
      return;
    }

    if(this.loggingOut || AccountController.shifting) {
      return;
    }

    const {ak, ss} = getPermAuthKeyFields(dcId);
    const accountData = await AccountController.get(this.getAccountNumber());
    if(accountData[ak] !== bytesToHex(permAuthKey.key)) {
      return;
    }

    const known = deferredPromise<boolean>();
    const networker = this.networkerFactory.getHelperNetworker({
      dcId,
      permAuthKey,
      authKey: permAuthKey,
      serverSalt: accountData[ss]?.length === 16 ? bytesFromHex(accountData[ss]) : new Uint8Array(8),
      onAuthKeyNotFound: () => known.resolve(false)
    });
    networker.changeTransport(this.chooseServer(dcId, 'client', this.getTransportType('client'), false) ?? undefined);
    // any answer, an error too, comes over a key the server knows
    networker.wrapApiCall('help.getNearestDc').then(() => known.resolve(true), () => known.resolve(true));
    const isKnown = await withTimeout(known, CHECK_PERM_AUTH_KEY_TIMEOUT).finally(() => networker.destroy());
    if(isKnown !== false) {
      return;
    }

    this.log.warn('the server has forgotten the permanent auth key of DC', dcId);
    if(this.loggingOut) {
      return;
    }

    const auth = await this.authorizer.auth(dcId, true);
    const permanent = {authKey: auth.authKey!, serverSalt: auth.serverSalt!};
    const forgottenHex = bytesToHex(permAuthKey.key);
    const keyHex = bytesToHex(permanent.authKey.key);
    // made again, should the slot change meanwhile: whether the new key is the slot's is what was written last
    const written = await AccountController.update(this.getAccountNumber(), (data) => {
      // nothing is written for an account that is logging out, nor into a slot another account has moved to
      if(this.loggingOut || AccountController.shifting || data[ak] !== forgottenHex) {
        return;
      }

      return {
        ...makePermAuthKeyData(dcId, permanent),
        // the account's state is kept under this DC's key (loadState's CHANGED_AUTH), and the account is the same
        ...(dcId === App.baseDcId ? {auth_key_fingerprint: getAuthKeyFingerprint(keyHex)} : undefined)
      };
    });

    // or another worker of the session made one anew first, over the same key: that one is the slot's, and talks from
    // now on - temporary keys are bound to it as they are to the one before. Not on the account's DC: the key there is
    // what tells the session, and another one may be of a session signed in anew in Web A
    const keptHex = written[ak] === keyHex ? keyHex : (
      dcId !== this.baseDcId &&
      !this.loggingOut &&
      !AccountController.shifting &&
      written[ak]?.length === 512 &&
      written[ak] !== forgottenHex &&
      this.holdsSession(written) ? written[ak] : undefined
    );
    if(keptHex) {
      const kept = keptHex === keyHex ? permanent.authKey : await this.getAuthKeyFromHex(keptHex);
      this.permAuthKeysMadeAnew.set(dcId, kept);
      this.permAuthKeysInUse.set(dcId, keptHex);
      this.setPermAuthKey(dcId, kept);
    }
  }

  private setPermAuthKey(dcId: DcId, permAuthKey: MTAuthKey) {
    for(const key of [`${dcId}`, `${dcId}-media`]) {
      this.tempAuthKeys[key]?.setPermAuthKey(permAuthKey);
    }
  }

  /** Not written for an account that is logging out, nor while the accounts move to other slots after a log out, nor into a slot of another session (another worker's sign-out may have moved the slots) */
  private keepsTempAuthKeysIn(data: AccountSessionData) {
    return !this.loggingOut && !AccountController.shifting && this.holdsSession(data);
  }

  // Kept in the account's data next to the permanent keys they are bound to: encrypted with them
  // under a passcode, and gone with them at log out
  private storeTempAuthKey(key: string, stored: StoredTempAuthKey | undefined) {
    AccountController.update(this.getAccountNumber(), (data) => {
      if(!this.keepsTempAuthKeysIn(data)) {
        return;
      }

      const keys = {...data.temp_auth_keys};
      if(stored) {
        keys[key] = stored;
      } else {
        delete keys[key];
      }

      return {temp_auth_keys: keys};
    }).catch((err) => {
      this.log.error('can\'t keep temporary auth key', err);
    });
  }

  private dropTempAuthKeys() {
    if(this.droppedTempAuthKeys) {
      return;
    }

    this.droppedTempAuthKeys = true;
    AccountController.update(this.getAccountNumber(), (data) => {
      return data.temp_auth_keys && this.keepsTempAuthKeysIn(data) ? {temp_auth_keys: undefined} : undefined;
    }).catch(noop);
  }

  private changeNetworkerTransport(networker: MTPNetworker, transport?: MTTransport | null) {
    const oldTransport = networker.transport;
    if(oldTransport) {
      DcConfigurator.removeTransport(this.dcConfigurator.chosenServers, oldTransport);
    }

    networker.changeTransport(transport ?? undefined);
  }

  private onNetworkerDrain(networker: MTPNetworker) {
    if(Date.now() < this.uploadReadyUntil) {
      const transportType = this.getTransportType('upload');
      const networkers = this.getCachedNetworkers(networker.dcId, 'upload', transportType);
      // more than an upload takes once the transport has changed to HTTP, or Premium is over
      if(networkers.includes(networker) && networkers.length <= this.getMaxNetworkers('upload', transportType)) {
        networker.setDrainTimeout();
        return;
      }
    }

    this.log('networker drain', networker.dcId);
    networker.onDrain = undefined;
    this.changeNetworkerTransport(networker);
    networker.destroy();
    this.networkerFactory.removeNetworker(networker);
    DcConfigurator.removeTransport(this.cachedNetworkers, networker);
  }

  public setOnDrainIfNeeded(networker: MTPNetworker) {
    if(!DESTROY_NETWORKERS || networker.onDrain) {
      return;
    }

    const checkPromise: Promise<boolean> = networker.isFileNetworker ?
      Promise.resolve(true) :
      this.getBaseDcId().then((baseDcId) => networker.dcId !== baseDcId);
    checkPromise.then((canRelease) => {
      if(networker.onDrain) {
        return;
      }

      if(canRelease) {
        networker.onDrain = () => this.onNetworkerDrain(networker);
        networker.setDrainTimeout();
      }
    });
  }

  public setUpdatesProcessor(callback: (obj: any) => void) {
    this.networkerFactory.setUpdatesProcessor(callback);
  }

  public invokeApi<T extends keyof MethodDeclMap>(method: T, params: MethodDeclMap[T]['req'] = {}, options: InvokeApiOptions = {}): CancellablePromise<MethodDeclMap[T]['res']> {
    const deferred = deferredPromise<MethodDeclMap[T]['res']>();

    let {afterMessageId, prepareTempMessageId} = options;
    if(prepareTempMessageId) {
      // Drop the dependency on rejection too so later sends cannot chain to a failed request.
      const forget = () => {
        delete this.afterMessageTempIds[prepareTempMessageId];
      };
      deferred.then(forget, forget);
    }

    if(MOUNT_CLASS_TO) {
      const startTime = Date.now();
      const interval = ctx.setInterval(() => {
        if(!cachedNetworker || !cachedNetworker.isStopped()) {
          this.log.error('Request is still processing:', method, params, options, 'time:', (Date.now() - startTime) / 1000);
        }
      }, 5e3);

      deferred.catch(noop).finally(() => {
        clearInterval(interval);
      });
    }

    const rejectPromise = async(error: ApiError) => {
      if(!error) {
        error = makeError('ERROR_EMPTY');
      } else if(!isObject(error)) {
        error = makeError(undefined, error);
      }

      if((error.code === 401 && error.type === 'SESSION_REVOKED') ||
        (error.code === 406 && error.type === 'AUTH_KEY_DUPLICATED')) {
        this.logOut();
      }

      if(options.ignoreErrors) {
        throw error;
      }

      if(error.code === 406) {
        error.handled = true;
      }

      if(!options.noErrorBox) {
        setTimeout(() => {
          if(!error.handled) {
            if(error.code === 401) {
              this.logOut();
            } else {
            }

            error.handled = true;
          }
        }, 100);
      }

      throw error;
    };

    let dcId: DcId;

    let cachedNetworker: MTPNetworker;
    const performRequest = (): Promise<any> => {
      if(afterMessageId) {
        const after = this.afterMessageTempIds[afterMessageId];
        if(after) {
          options.afterMessageId = after.messageId;
        }
      }

      const promise = cachedNetworker.wrapApiCall(method, params, options);

      if(prepareTempMessageId) {
        this.afterMessageTempIds[prepareTempMessageId] = {
          messageId: (options as MTMessage).messageId,
          promise: deferred
        };
      }

      return promise.catch((error: ApiError) => {
        if(error.type !== 'FILE_REFERENCE_EXPIRED' && error.type !== 'FILE_REFERENCE_INVALID') {
          this.log.error('Error', error.code, error.type, this.baseDcId, dcId, method, params);
        }

        if(error.code === 401 && this.baseDcId === dcId) {
          if(error.type !== 'SESSION_PASSWORD_NEEDED') {
            // the slot's own session only: Web A takes a slot without a DC for one nobody is signed in to
            AccountController.update(this.getAccountNumber(), (data) => {
              return this.holdsSession(data) ? {dcId: undefined} : undefined;
            });
          }
          throw error;
        } else if(error.code === 401 && this.baseDcId && dcId !== this.baseDcId) {
          // the home DC's authorization imported once for the requests that hit 401 meanwhile, and anew for the next
          // 401 (as tdesktop's _authWaiters): kept for the session instead, one failed import would fail every later
          // request there, and a DC that has dropped the authorization since would send them round in circles
          return this.invokeApiSingleProcess({
            method: 'auth.exportAuthorization',
            params: {dc_id: dcId},
            options: {noErrorBox: true},
            processResult: (exportedAuth) => {
              return this.invokeApi('auth.importAuthorization', {
                id: exportedAuth.id,
                bytes: exportedAuth.bytes
              }, {dcId, noErrorBox: true});
            }
          }).then(() => performRequest());
        } else if(error.code === 303) {
          // a 303 of a kind not listed here is an ordinary error, as in tdesktop's onErrorDefault; FILE_MIGRATE comes
          // as a 303 too (payments.getBankCardData), and moves only the request, as its 400 below does
          const match = error.type.match(/^(PHONE_MIGRATE_|NETWORK_MIGRATE_|USER_MIGRATE_|STATS_MIGRATE_|FILE_MIGRATE_)(\d+)/);
          const newDcId = match && +match[2] as DcId;
          if(newDcId && newDcId !== dcId) {
            if(options.dcId || match[1] === 'FILE_MIGRATE_') {
              options.dcId = newDcId;
            } else if(!this.setBaseDcId(newDcId)) {
              throw error;
            }

            return this.invokeApi(method, params, options);
          }

          throw error;
        } else if(error.code === 400 && error.type.indexOf('FILE_MIGRATE') === 0) {
          const match = error.type.match(/^(FILE_MIGRATE_)(\d+)/);
          const newDcId = match && +match[2] as DcId;
          if(newDcId && newDcId !== dcId) {
            options.dcId = newDcId;
            return this.invokeApi(method, params, options);
          } else {
            throw error;
          }
        } else if(error.code === 400 && error.type === 'CONNECTION_NOT_INITED') {
          this.networkerFactory.unsetConnectionInited();
          return performRequest();
        } else if(!options.rawError && error.code === 420 && !error.type.includes('SLOWMODE_WAIT') && error.type !== 'FROZEN_METHOD_INVALID') {
          const match = error.type.match(/^FLOOD_WAIT_(\d+)/) || error.type.match(/_(\d+)_?/);
          let waitTime: number;
          if(match) {
            waitTime = +match[1];
          }

          if(error.type.includes('FLOOD_PREMIUM_WAIT')) {
            Promise.all([
              this.getAppConfig(),
              this.appStateManager.getState()
            ]).then(([appConfig, state]) => {
              const timestamp = tsNow(true);
              const notifyPeriod = appConfig.upload_premium_speedup_notify_period;
              const shouldShowToast = notifyPeriod !== undefined && (timestamp - (state.shownUploadSpeedTimestamp || 0)) >= notifyPeriod;
              if(!shouldShowToast) {
                return;
              }

              this.appStateManager.pushToState('shownUploadSpeedTimestamp', timestamp);
              this.rootScope.dispatchEvent('file_speed_limited', {
                increaseTimes: (options.fileUpload ? appConfig.upload_premium_speedup_upload : appConfig.upload_premium_speedup_download) || 10,
                isUpload: !!options.fileUpload
              });
            });
          }

          waitTime ||= 1;

          if(waitTime > (options.floodMaxTimeout ?? 60) && !options.prepareTempMessageId) {
            throw error;
          }

          return pause(waitTime * 1000).then(() => performRequest());
        } else if(!options.rawError && ['MSG_WAIT_FAILED', 'MSG_WAIT_TIMEOUT'].includes(error.type)) {
          const after = afterMessageId ? this.afterMessageTempIds[afterMessageId] : undefined;

          afterMessageId = undefined;
          delete options.afterMessageId;

          // sent on its own once the one it waited for is over, whichever way it went, as tdesktop resends it: taken
          // down with the one before, a text sent right after a sticker the chat refuses failed with its error
          if(after) return after.promise.then(() => performRequest(), () => performRequest());
          else return performRequest();
        } else if(!options.rawError && error.code === 500) {
          if(options.noRetry) {
            throw error;
          }

          const now = Date.now();
          if(options.stopTime) {
            if(now >= options.stopTime) {
              throw error;
            }
          }

          options.waitTime = options.waitTime ? Math.min(60, options.waitTime * 1.5) : 1;
          return pause(options.waitTime * 1000).then(() => performRequest());
        } else if((error.type === 'UNKNOWN' && !options.noRetry) || error.type === 'MTPROTO_CLUSTER_INVALID') { // cluster invalid - request from regular user to premium endpoint
          return pause(1000).then(() => performRequest());
        } else {
          // taken once: a reference refused fresh as well is the server's last word. Where the request ends here, the
          // callback does not go on with its error either (the tabs get a refused paid send's options:
          // insufficent_stars_for_message)
          const renew = options.renewFileReference;
          delete options.renewFileReference;
          if(renew && /^FILE_REFERENCE_/.test(error.type)) {
            return renew().then((renewed) => {
              if(!renewed) throw error;
              return performRequest();
            });
          }

          if(RepayRequestHandler.canHandleError(error))
            error = RepayRequestHandler.attachInvokeArgsToError(error, [method, params, options]);

          throw error;
        }
      });
    }

    let p: Promise<MTPNetworker>;
    const initialDcId = options.dcId || this.baseDcId;
    if(initialDcId) {
      dcId = initialDcId;
      p = this.getNetworker(dcId, options);
    } else {
      p = this.getBaseDcId().then((baseDcId) => this.getNetworker(dcId = baseDcId, options));
    }

    p.then((networker) => {
      cachedNetworker = networker;
      const promise = performRequest();
      cachedNetworker.attachPromise(deferred, options as MTMessage);
      return promise;
    })
    .then(deferred.resolve.bind(deferred))
    .catch(rejectPromise)
    .catch(deferred.reject.bind(deferred));

    return deferred;
  }
}
