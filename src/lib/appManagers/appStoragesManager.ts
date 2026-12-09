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

/**
 * Who is signed in to each slot, as the slots are stored now, past what the tab answering keeps of them (Web A writes
 * them in another); and what of a slot's stores is not to be emptied for its user (`keepsOf`): a store on its way up to
 * the slot above, kept for the user signed in there - a log out here moves the slots up one, the records before the
 * stores. Web A moves no store: one kept for a user it signed in to another slot is left behind
 */
type Slots = Awaited<ReturnType<typeof readSlots>>;

// * as they are stored now, past what the tab answering keeps (Web A writes them in another), and only read: nothing of
// * a record is filled in and written back here - the passcode's change reads them too, as it moves them
async function readSlots() {
  const accounts = await Promise.all(ACCOUNT_NUMBERS.map((accountNumber) => AccountController.get(accountNumber, true, true)));
  const userIds = accounts.map((data) => AccountController.getSignedInUserId(data)?.toPeerId(false));
  return {userIds, keepsOf: (accountNumber: ActiveAccountNumber) => (owner: PeerId) => owner === userIds[accountNumber - 2]};
}

/**
 * The site's MTProto workers tell each other on it that a bot's store of a slot was taken from the user it was kept
 * for: each asks again whether it is its managers' user's (settleBotStore). A worker that still acts for the user before
 * - Web A gave the slot to another, or a sign-out in another tab moved or wiped the slots, while it went on in a tab with
 * no SharedWorker - reads nothing of the next one's from then on, nor writes into it
 */
const BOT_STORES_CHANNEL = 'tweb-bot-stores';
// * `owner`: whose it is now, none once it was emptied (a sign-out)
type BotStoresChannelEvents = {taken: {accountNumber: ActiveAccountNumber, storeName: BotStoreName, owner?: PeerId}};
let botStoresTeller: BroadcastChannelWrapper<BotStoresChannelEvents>;

function tellBotStoreTaken(accountNumber: ActiveAccountNumber, storeName: BotStoreName, owner?: PeerId) {
  (botStoresTeller ??= createBroadcastChannelWrapper(BOT_STORES_CHANNEL)).emit('taken', {accountNumber, storeName, owner});
}

/**
 * A bot's store of the slot made `owner`'s in one transaction: one kept for another user is emptied - unless `keeps` says
 * it is that user's still - and every worker of the site is told (`BOT_STORES_CHANNEL`). One kept for nobody yet (before
 * they were marked) is only marked. With no `owner` (an empty slot) nothing is marked. Resolves with whose it is then
 */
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
  // * whether the passcode was on for the worker when they were settled, and the user the managers acted for
  private botStoresSettledWith: boolean;
  private botStoresSettledFor: PeerId;
  // * the user each was last settled for in this worker: what it keeps of one in memory was read for them
  private botStoresReadFor: Partial<Record<BotStoreName, PeerId>> = {};
  // * hears that one was taken from the user it was kept for, by a worker of the site (`BOT_STORES_CHANNEL`)
  private botStoresListener: BroadcastChannelWrapper<BotStoresChannelEvents>;

  constructor(accountNumber: ActiveAccountNumber, resetStoragesPromise: ResetStoragesPromise) {
    super();

    this.resetStoragesPromise = resetStoragesPromise;
    this.name = 'STORAGES';
    this.storages = createStorages(accountNumber);
    this._accountNumber = accountNumber;
    // * every store of the slot the passcode encrypts is registered now, as the slot's are taken in: its managers may
    // * never be made (a slot nobody is signed in to), and what it kept from before is encrypted, and re-keyed, all the
    // * same (AppStorage.toggleEncryptedForAll). Its state's store is the state manager's
    this.stickerSetsStore = new AppStorage(getDatabaseState(accountNumber), 'stickerSets');
    BOT_STORE_NAMES.forEach((storeName) => this.getBotStore(storeName));
    // this.loadPromise = deferredPromise();
  }

  public loadStorages() {
    return (this.loadStoragesPromise ??= loadStorages(this._accountNumber, this.storages, this.resetStoragesPromise));
    // loadStorages(this.storages).then((storagesResults) => {
    // this.loadPromise.resolve(storagesResults);
    // });

    // return this.loadPromise;
  }

  // public setStoragesResults(storagesResults: StoragesResults) {
  //   this.loadPromise.resolve(storagesResults);
  // }

  public async loadStorage<T extends keyof AppStoragesManager['storages']>(name: T) {
    return this.loadStorages().then((storagesResults) => {
      return {
        storage: this.storages[name],
        results: storagesResults[name]
      };
    });
  }

  /** The store of the account's sticker sets, for its managers */
  public getStickerSetsStore<T extends Record<string, any>>() {
    return this.stickerSetsStore as AppStorage<T, AccountDatabase>;
  }

  public static allStoreNames = getDatabaseState(1).stores.map((store) => store.name);

  public static async moveAccountStorages(fromAccount: ActiveAccountNumber, toAccount: ActiveAccountNumber) {
    const promises = this.allStoreNames.map(async(storeName) => {
      const sourceStorage = new AppStorage(getDatabaseState(fromAccount), storeName);
      const targetStorage = new AppStorage(getDatabaseState(toAccount), storeName);

      // * as the disk keeps them: another worker of the site may have moved the slots' stores since this one read its
      // * copy of them (with the passcode on)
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

  /**
   * Every store of the slot goes: as a sign-out moves the slots, or wipes them. The workers of the site are told first,
   * of its bots' stores (`BOT_STORES_CHANNEL`): one this sign-out does not reach (another tab with no SharedWorker) asks
   * again, and waits for the slots to stay
   */
  public static async clearAllStoresForAccount(accountNumber: ActiveAccountNumber) {
    BOT_STORE_NAMES.forEach((storeName) => tellBotStoreTaken(accountNumber, storeName));
    const promises = this.allStoreNames.map((storeName) => {
      const storage = new AppStorage(getDatabaseState(accountNumber), storeName);
      return storage.clear();
    });

    await Promise.all(promises);
  }

  /**
   * The session storage is populated by default for all accounts even if there is no user logged for them
   *
   * It's more for the case when there was a passcode activated so we don't leave the encrypted data there
   */
  public static async clearSessionStores() {
    const promises = ([/* 1, */2, 3, 4] as ActiveAccountNumber[]).map(async(accountNumber) => {
      const storage = new AppStorage(getDatabaseState(accountNumber), 'session');
      await storage.clear();
    });

    await Promise.all(promises);
  }

  /**
   * A store of what the account's bots keep on this device (`BOT_STORE_NAMES`), for its managers: they read and write it
   * once it is settled (settleBotStore)
   */
  public getBotStore<T extends Record<string, any>>(storeName: BotStoreName) {
    return (this.botStores[storeName] ??= new AppStorage(getDatabaseState(this._accountNumber), storeName)) as AppStorage<T, AccountDatabase>;
  }

  /**
   * The user the managers act for: what is asked of the bots' stores is theirs, and stays theirs once another user is
   * signed in to the slot through the same managers (Add Account here, after Web A signed the one before out) - refused
   * then (settleBotStore)
   */
  public getBotStoresUser(): PeerId {
    return this.rootScope.myId;
  }

  /**
   * Whether a bot's store is the slot's user's, for the managers to read and write it for `userId` (the user they act
   * for, as an operation was asked): made theirs as the managers first ask for it in this worker (claimBotStore), and
   * again once the passcode is turned on or off in it, or another user is signed in to the slot through the same
   * managers - never for one they no longer act for. Not while nobody is signed in to the slot, nor while it cannot be
   * made theirs - left as it is then, and asked again next time; nor once a worker of the site took it from the user it
   * was kept for (`BOT_STORES_CHANNEL`): asked again then too. Each on its own: one is not opened for the other
   */
  public settleBotStore(storeName: BotStoreName, userId = this.getBotStoresUser()): Promise<boolean> {
    if(userId !== this.getBotStoresUser()) return Promise.resolve(false);
    this.botStoresListener ??= this.listenBotStoresTaken();
    const isUsingPasscode = DeferredIsUsingPasscode.isUsingPasscodeUndeferred();
    if(this.botStoresSettledWith !== isUsingPasscode || this.botStoresSettledFor !== userId) this.botStoresSettled = {};
    this.botStoresSettledWith = isUsingPasscode;
    this.botStoresSettledFor = userId;
    const settling: Promise<boolean> = this.botStoresSettled[storeName] ??= this.claimBotStore(storeName, userId).catch((err) => {
      log.error('the bot\'s store was not settled', this._accountNumber, storeName, err);
      return false;
    }).then((settled) => {
      if(!settled && this.botStoresSettled[storeName] === settling) delete this.botStoresSettled[storeName];
      return settled;
    });

    return settling;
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
   * Web A signs accounts in and out of the same slots and knows nothing of what is kept of them here. What the bots kept
   * on this device is the user's it was kept for: as the slot's user comes to it, a store kept for another user is
   * emptied and becomes theirs (claimSlotBotStore). Resolves with whether it is `userId`'s, the user the managers act
   * for.
   * With the passcode on Web A sees none of the slots, and they were settled as it went on (settleBotStoresOfEverySlot):
   * it is only checked then - kept for that user, or for nobody yet. No sign-out here moves the slots and their stores
   * from when the slots are read till the store is (`whileSlotsStay`), and no other worker makes the store its user's
   * meanwhile (`whileClaimingBotStore`)
   */
  private claimBotStore(storeName: BotStoreName, userId: PeerId) {
    return whilePasscodeStays(() => whileSlotsStay(async() => {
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
    }));
  }

  /**
   * Whose a store is with the passcode on, opened as the managers open it (what was left in the clear folded in) and read
   * whole: one that cannot be read throws, rather than being taken for one kept for nobody - a write would read it again
   * later, and what it keeps would come back under that (EncryptedStorageLayer.getAllEntries)
   */
  private async readEncryptedOwner(storeName: BotStoreName) {
    await this.getBotStore(storeName).get(STORE_OWNER_KEY);
    const db = getDatabaseState(this._accountNumber);
    const {encryptedName} = db.stores.find((store) => store.name === storeName);
    const entries = await EncryptedStorageLayer.getInstance(db, encryptedName).getAllEntries();
    return entries.find(([key]) => key === STORE_OWNER_KEY)?.[1] as PeerId;
  }

  /**
   * Who is signed in to the slots as this client keeps them, read with the passcode on as it is being turned off, before
   * the slots are written back to where Web A sees them: what was kept with it on is theirs, whoever Web A puts in a slot
   * then (settleBotStoresOfEverySlot). Nothing while the slots cannot be read, or while the worker does not know whether
   * the passcode is on (its read would wait for good)
   */
  public static async readSlotsBeforeDecrypting(): Promise<Slots> {
    if(DeferredIsUsingPasscode.isUsingPasscodeUndeferred() === undefined) return;
    return readSlots().catch((err): Slots => {
      log.error('the slots were not read before the passcode went off', err);
      return undefined;
    });
  }

  /**
   * The passcode is being turned on, before anything is encrypted, or off, once everything is decrypted
   * (`toggleUsingPasscode` of the worker, which holds the change alone): the last moment Web A sees the slots before it,
   * and the first after. With the passcode on a slot changes hands only here - a log out moves the stores with the slots,
   * a sign-in takes a slot this client has empty - so the stores of every slot are made its user's as it goes on, and
   * those of an empty one kept for nobody signed in are emptied; as it goes off, so is what was kept with it on in a
   * store nobody's yet, for the users the slots were read with before they were written back (`slots`,
   * readSlotsBeforeDecrypting; read here without them). Best effort: the passcode goes on or off whatever happens here, and
   * a store left as it was is not read with it on (claimBotStore)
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
