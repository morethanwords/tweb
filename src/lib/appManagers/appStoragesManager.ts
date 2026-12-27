import {AccountDatabase, BOT_STORE_NAMES, BotStoreName, getDatabaseState, STORE_OWNER_KEY} from '@config/databases/state';
import {whileClaimingBotStore, whilePasscodeStays, whileSlotsStay} from '@config/broadcastChannel';
import {BroadcastChannelWrapper, createBroadcastChannelWrapper} from '@lib/broadcastChannelWrapper';
import {ACCOUNT_NUMBERS, MAX_ACCOUNTS} from '@lib/accounts/constants';
import AccountController from '@lib/accounts/accountController';
import IDBStorage from '@lib/files/idb';
import DeferredIsUsingPasscode from '@lib/passcode/deferredIsUsingPasscode';
import {readIsUsingPasscode} from '@lib/commonStateStorage';
import EncryptionKeyStore from '@lib/passcode/keyStore';
import AppStorage from '@lib/storage';
import noop from '@helpers/noop';
import EncryptedStorageLayer from '@lib/encryptedStorageLayer';
import {ResetStoragesPromise} from '@appManagers/appStateManager';
import {AppManager} from '@appManagers/manager';
import {ActiveAccountNumber} from '@lib/accounts/types';
import createStorages from '@appManagers/utils/storages/createStorages';
import loadStorages from '@appManagers/utils/storages/loadStorages';
import {logger} from '@lib/logger';
import makeError from '@helpers/makeError';

const log = logger('ACCOUNT-STORAGES');

/** Who is signed in to each slot as stored now (Web A writes them in another), and what of a slot's stores is not emptied for its user (`keepsOf`) */
type Slots = Awaited<ReturnType<typeof readSlots>>;

// * read as stored now and never written back here: the passcode's change reads them too, as it moves them
async function readSlots() {
  const userIds = await Promise.all(ACCOUNT_NUMBERS.map(readSlotUser));
  return {userIds, keepsOf: (accountNumber: ActiveAccountNumber) => (owner: PeerId) => owner === userIds[accountNumber - 2]};
}

async function readSlotUser(accountNumber: ActiveAccountNumber) {
  const data = await AccountController.get(accountNumber, true, true);
  return AccountController.getSignedInUserId(data)?.toPeerId(false);
}

function readStoreOwner(accountNumber: ActiveAccountNumber, storeName: BotStoreName) {
  return new IDBStorage(getDatabaseState(accountNumber), storeName).get<PeerId>(STORE_OWNER_KEY);
}

/**
 * The site's MTProto workers tell each other on it that a bot's store of a slot was taken from the user it was kept
 * for: each asks again whether it is its managers' user's (settleBotStore). A worker that still acts for the user before
 * - Web A gave the slot to another, or a sign-out in another tab moved or wiped the slots, while it went on in a tab with
 * no SharedWorker - reads nothing of the next one's from then on, nor writes into it
 */
const BOT_STORES_CHANNEL = 'tweb-bot-stores';
type BotStoresChannelEvents = {taken: {accountNumber: ActiveAccountNumber, storeName: BotStoreName, owner?: PeerId}};
let botStoresTeller: BroadcastChannelWrapper<BotStoresChannelEvents> | undefined;

function tellBotStoreTaken(accountNumber: ActiveAccountNumber, storeName: BotStoreName, owner?: PeerId) {
  (botStoresTeller ??= createBroadcastChannelWrapper(BOT_STORES_CHANNEL)).emit('taken', {accountNumber, storeName, owner});
}

/** A bot's store of the slot made `owner`'s in one transaction: one kept for another user is emptied unless `keeps` says it is that user's still, and every worker is told (`BOT_STORES_CHANNEL`). Resolves with whose it is then */
async function claimSlotBotStore(accountNumber: ActiveAccountNumber, storeName: BotStoreName, owner: PeerId | undefined, keeps: (owner: PeerId) => boolean) {
  const {was, is} = await new IDBStorage(getDatabaseState(accountNumber), storeName).claim(STORE_OWNER_KEY, owner, keeps);
  if(was !== undefined && was !== is) {
    tellBotStoreTaken(accountNumber, storeName, is);
  }

  return is;
}

export class AppStoragesManager extends AppManager {
  private storages: ReturnType<typeof createStorages>;
  private resetStoragesPromise: ResetStoragesPromise;
  private loadStoragesPromise: ReturnType<typeof loadStorages>;

  private _accountNumber: ActiveAccountNumber;

  private botStores: Partial<Record<BotStoreName, AppStorage<any, AccountDatabase>>> = {};
  private stickerSetsStore: AppStorage<Record<string, any>, AccountDatabase>;
  private botStoresSettled: Partial<Record<BotStoreName, Promise<boolean>>> = {};
  private botStoresSettledWith: boolean | undefined;
  private botStoresSettledFor: PeerId;
  private botStoresReadFor: Partial<Record<BotStoreName, PeerId>> = {};
  private botStoresListener: BroadcastChannelWrapper<BotStoresChannelEvents>;

  constructor(accountNumber: ActiveAccountNumber, resetStoragesPromise: ResetStoragesPromise) {
    super();

    this.resetStoragesPromise = resetStoragesPromise;
    this.name = 'STORAGES';
    this.storages = createStorages(accountNumber);
    this._accountNumber = accountNumber;
    // * every store the passcode encrypts is registered now: its managers may never be made, and what it kept is re-keyed all the same (AppStorage.toggleEncryptedForAll)
    this.stickerSetsStore = new AppStorage(getDatabaseState(accountNumber), 'stickerSets');
    BOT_STORE_NAMES.forEach((storeName) => this.getBotStore(storeName));
  }

  public loadStorages() {
    return (this.loadStoragesPromise ??= loadStorages(this._accountNumber, this.storages, this.resetStoragesPromise));
  }

  public async loadStorage<T extends keyof AppStoragesManager['storages']>(name: T) {
    return this.loadStorages().then(({results, unreadable}) => {
      return {
        storage: this.storages[name],
        results: results[name],
        unreadable
      };
    });
  }

  public getStickerSetsStore<T extends Record<string, any>>() {
    return this.stickerSetsStore as AppStorage<T, AccountDatabase>;
  }

  public static allStoreNames = getDatabaseState(1).stores.map((store) => store.name);

  public static async moveAccountStorages(fromAccount: ActiveAccountNumber, toAccount: ActiveAccountNumber) {
    const promises = this.allStoreNames.map(async(storeName) => {
      const sourceStorage = new AppStorage(getDatabaseState(fromAccount), storeName);
      const targetStorage = new AppStorage(getDatabaseState(toAccount), storeName);

      // Read from disk because another worker may have moved the encrypted slot stores since this worker cached them.
      const sourceEntries = await sourceStorage.getAllEntries(true);

      // * on the disk before the slots are let go (`whileShiftingSlots`): a reader let in next reads it there. A copy
      // * the disk refuses is lost, as it was, and the sign-out goes on
      if(sourceEntries.length) {
        targetStorage.set(Object.fromEntries(sourceEntries));
        await targetStorage.whenSaved().catch(noop);
      }
    });

    await Promise.all(promises);
  }

  /** Every store of the slot goes (a sign-out moves or wipes the slots): the workers are told first of its bots' stores (`BOT_STORES_CHANNEL`) */
  public static async clearAllStoresForAccount(accountNumber: ActiveAccountNumber) {
    BOT_STORE_NAMES.forEach((storeName) => tellBotStoreTaken(accountNumber, storeName));
    const promises = this.allStoreNames.map((storeName) => {
      const storage = new AppStorage(getDatabaseState(accountNumber), storeName);
      return storage.clear();
    });

    await Promise.all(promises);
  }

  /** Populated for all accounts even with nobody logged in, so a passcode leaves no encrypted data there */
  public static async clearSessionStores() {
    const promises = ([/* 1, */2, 3, 4] as ActiveAccountNumber[]).map(async(accountNumber) => {
      const storage = new AppStorage(getDatabaseState(accountNumber), 'session');
      await storage.clear();
    });

    await Promise.all(promises);
  }

  public getBotStore<T extends Record<string, any>>(storeName: BotStoreName) {
    return (this.botStores[storeName] ??= new AppStorage(getDatabaseState(this._accountNumber), storeName)) as AppStorage<T, AccountDatabase>;
  }

  /** The user the managers act for: bot stores stay theirs once another user is signed in to the slot through the same managers - refused then (settleBotStore) */
  public getBotStoresUser(): PeerId {
    return this.rootScope.myId;
  }

  public settleBotStore(storeName: BotStoreName, userId = this.getBotStoresUser(), slotsHeld?: boolean): Promise<boolean> {
    if(userId !== this.getBotStoresUser()) return Promise.resolve(false);
    this.botStoresListener ??= this.listenBotStoresTaken();
    const isUsingPasscode = DeferredIsUsingPasscode.isUsingPasscodeUndeferred();
    if(this.botStoresSettledWith !== isUsingPasscode || this.botStoresSettledFor !== userId) this.botStoresSettled = {};
    this.botStoresSettledWith = isUsingPasscode;
    this.botStoresSettledFor = userId;
    const settling = this.botStoresSettled[storeName] ??= this.claimBotStoreOnce(storeName, userId, slotsHeld);
    if(!slotsHeld) return settling;
    // Recheck ownership under the slot lock because another worker can reassign the slot before its notification reaches this one.
    return settling.then(async(settled) => {
      if(!settled || await readSlotUser(this._accountNumber).catch(noop) !== userId) return false;
      if(isUsingPasscode || await readStoreOwner(this._accountNumber, storeName).catch(noop) === userId) return true;
      if(this.botStoresSettled[storeName] === settling) delete this.botStoresSettled[storeName];
      delete this.botStoresReadFor[storeName];
      return this.botStoresSettled[storeName] ??= this.claimBotStoreOnce(storeName, userId, slotsHeld);
    });
  }

  private claimBotStoreOnce(storeName: BotStoreName, userId: PeerId, slotsHeld?: boolean) {
    const settling: Promise<boolean> = this.claimBotStore(storeName, userId, slotsHeld).catch((err) => {
      log.error('the bot\'s store was not settled', this._accountNumber, storeName, err);
      return false;
    }).then((settled) => {
      if(!settled && this.botStoresSettled[storeName] === settling) delete this.botStoresSettled[storeName];
      return settled;
    });

    return settling;
  }

  /** Runs `task` while no sign-out moves the slots or their stores and the passcode stays; the store's own lock is taken inside, never around it. */
  public whileBotStoreStays<T>(task: () => Promise<T>) {
    return whilePasscodeStays(() => whileSlotsStay(task));
  }

  /** Throws while the store is not the slot's user's for `userId` (settleBotStore) - not one that keeps nothing */
  public async assertBotStoreSettled(storeName: BotStoreName, userId?: PeerId) {
    if(!await this.settleBotStore(storeName, userId)) throw makeError('STORAGE_OFFLINE');
  }

  private listenBotStoresTaken() {
    const channel = createBroadcastChannelWrapper<BotStoresChannelEvents>(BOT_STORES_CHANNEL);
    channel.on('taken', ({accountNumber, storeName, owner}) => {
      if(accountNumber !== this._accountNumber) return;
      delete this.botStoresSettled[storeName];
      // * emptied for another user, or for nobody: what this worker read of it is gone from the disk, even if it is made
      // * its user's again later
      if(owner !== this.botStoresReadFor[storeName]) delete this.botStoresReadFor[storeName];
    });

    return channel;
  }

  /**
   * Web A signs accounts in and out of the same slots and knows nothing of what is kept here: as the slot's user comes, a store kept for another user is emptied and becomes theirs (claimSlotBotStore).
   * With the passcode on it is only checked. No sign-out moves the slots meanwhile (`whileSlotsStay`), no other worker claims the store (`whileClaimingBotStore`)
   */
  private claimBotStore(storeName: BotStoreName, userId: PeerId, slotsHeld?: boolean) {
    const claim = async() => {
      // * where the slots and the stores are kept; a worker that has not read it yet, or that another one changed it
      // * under (it holds what it read at its start, and is done), is not the one to settle them
      const isUsingPasscode = await readIsUsingPasscode();
      if(isUsingPasscode === undefined || isUsingPasscode !== DeferredIsUsingPasscode.isUsingPasscodeUndeferred()) return false;
      // * nor one waiting for the passcode to be entered: an encrypted store opens only then, and a change waits for this
      if(isUsingPasscode && !EncryptionKeyStore.getUndeferred()) return false;

      return whileClaimingBotStore(this._accountNumber, storeName, async() => {
        const {userIds, keepsOf} = await readSlots();
        // * the slot as the managers know it: a worker that still acts for the user it had has nothing to do with the next
        if(!userId || userIds[this._accountNumber - 1] !== userId) return false;

        // Web A cannot see encrypted slots. Store ownership was settled when the passcode was enabled, so only check it here.
        const owner = isUsingPasscode ?
          await this.readEncryptedOwner(storeName) :
          await claimSlotBotStore(this._accountNumber, storeName, userId, keepsOf(this._accountNumber));
        const settled = owner === userId || (isUsingPasscode && owner === undefined);
        if(settled && this.botStoresReadFor[storeName] !== userId) {
          // * what this worker keeps of it in memory was read for another user: read from the disk from now on. Once it is
          // * theirs: a read for the one before that was on its way put what it read there before the claim was done
          this.getBotStore(storeName).forgetCache();
          this.botStoresReadFor[storeName] = userId;
        }

        return settled;
      });
    };

    // * the slots' lock is not taken again inside itself: a sign-out waiting for it would stand between the two
    return slotsHeld ? claim() : this.whileBotStoreStays(claim);
  }

  /** Whose a store is with the passcode on, read whole: one that cannot be read throws, rather than being taken for one kept for nobody */
  private async readEncryptedOwner(storeName: BotStoreName) {
    await this.getBotStore(storeName).get(STORE_OWNER_KEY);
    const db = getDatabaseState(this._accountNumber);
    const encryptedName = db.stores.find((store) => store.name === storeName)?.encryptedName;
    if(!encryptedName) {
      throw makeError('STORAGE_OFFLINE');
    }

    const entries = await EncryptedStorageLayer.getInstance(db, encryptedName).getAllEntries();
    return entries.find(([key]) => key === STORE_OWNER_KEY)?.[1] as PeerId | undefined;
  }

  /** Who is signed in to the slots, read with the passcode on as it is being turned off, before the slots are written back to where Web A sees them. Nothing while the slots cannot be read or the passcode state is unknown (the read would wait for good) */
  public static async readSlotsBeforeDecrypting(): Promise<Slots | undefined> {
    if(DeferredIsUsingPasscode.isUsingPasscodeUndeferred() === undefined) return;
    return readSlots().catch((err): Slots | undefined => {
      log.error('the slots were not read before the passcode went off', err);
      return undefined;
    });
  }

  /**
   * The passcode is being turned on (before anything is encrypted) or off (once decrypted), held alone by `toggleUsingPasscode`: the stores of every slot are made its user's, those of an empty one emptied.
   * Best effort: a store left as it was is not read with the passcode on (claimBotStore)
   */
  public static async settleBotStoresOfEverySlot(slots?: Slots) {
    // * the slots are read where the worker keeps them, in the clear until its flag says otherwise: not once it does, nor
    // * in a worker another one changed the passcode under (its read would wait for good, the change with it)
    if(DeferredIsUsingPasscode.isUsingPasscodeUndeferred() !== false) return;

    try {
      // * the change holds the passcode's lock already: the slots' one alone, which no sign-out holds meanwhile - one
      // * waits for the change, as the passcode's lock comes first. Taken all the same, as every reader of the slots does.
      // * No worker makes a store its user's meanwhile either (claimBotStore): each waits for the change
      await whileSlotsStay(async() => {
        const {userIds, keepsOf} = slots ?? await readSlots();
        // * the account turning the passcode on or off is in one: none read so is no reading of the slots to empty any by
        if(!userIds.some(Boolean)) return;
        await Promise.all(ACCOUNT_NUMBERS.flatMap((accountNumber, idx) => {
          return BOT_STORE_NAMES.map((storeName) => claimSlotBotStore(accountNumber, storeName, userIds[idx], keepsOf(accountNumber)));
        }));
      });
    } catch(err) {
      log.error('the bots\' stores were not settled as the passcode changed', err);
    }
  }

  public static async shiftStorages(upTo: ActiveAccountNumber) {
    for(let i = upTo; i <= MAX_ACCOUNTS; i++) {
      await this.clearAllStoresForAccount(i);
      if(i < MAX_ACCOUNTS) {
        await this.moveAccountStorages((i + 1) as ActiveAccountNumber, i as ActiveAccountNumber);
      }
    }
  }
}
