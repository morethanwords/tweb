import {MOUNT_CLASS_TO} from '@config/debug';
import App from '@config/app';
import Modes from '@config/modes';
import tsNow from '@helpers/tsNow';
import type {EmojiStatus, User} from '@layer';

import sessionStorage from '@lib/sessionStorage';
import DeferredIsUsingPasscode from '@lib/passcode/deferredIsUsingPasscode';
import StaticUtilityClass from '@lib/staticUtilityClass';

import {AccountSessionData, ActiveAccountNumber, SessionUserFields, StoredAccountSessionData} from '@lib/accounts/types';
import getAuthKeyFingerprint from '@lib/accounts/authKeyFingerprint';
import {ACCOUNT_NUMBERS, DC_IDS, MAX_ACCOUNTS, getAccountKey, isForeignAccount} from '@lib/accounts/constants';
import bytesToHex from '@helpers/bytes/bytesToHex';
import randomize from '@helpers/array/randomize';
import noop from '@helpers/noop';

const MAX_RECORD_WRITES = 10;
// also kept for Web A beside its slot, without a passcode only
const LEGACY_KEYS = DC_IDS.map((dcId) => [`dc${dcId}_auth_key`, `dc${dcId}_server_salt`] as const);
const SESSION_USER_FIELDS: (keyof SessionUserFields)[] = ['firstName', 'lastName', 'phone', 'color', 'isPremium', 'emojiStatusId'];

type AccountDataChanges = Partial<AccountSessionData> | ((data: AccountSessionData) => Partial<AccountSessionData> | undefined);
type Clears = Promise<number | undefined>;

export class AccountController extends StaticUtilityClass {
  // every update reads the whole data, merges and writes it back, so two at once would lose one
  private static updates: Map<ActiveAccountNumber, Promise<void>> = new Map();
  // Set once the slots start moving after a log out and never cleared (the worker is terminated right after); a skippable write (the temporary auth keys) checks it
  public static shifting: boolean;

  static async getTotalAccounts(fresh?: boolean) {
    return (await this.getAccounts(fresh)).length;
  }

  static async getUnencryptedTotalAccounts() {
    return sessionStorage.get('number_of_accounts');
  }

  /** Web A keeps its accounts in the same slots and leaves one empty when it signs out, so they are not always the first ones. `fresh`: as `get` has it */
  static async getAccounts(fresh?: boolean) {
    const accounts = await Promise.all(ACCOUNT_NUMBERS.map(async(accountNumber) => {
      return [accountNumber, await this.get(accountNumber, undefined, fresh)] as const;
    }));

    return accounts.filter(([, accountData]) => this.isSignedIn(accountData));
  }

  static async getAccountNumbers() {
    return (await this.getAccounts()).map(([accountNumber]) => accountNumber);
  }

  static async getUserIds() {
    return (await this.getAccounts()).map(([, accountData]) => accountData.userId);
  }

  static async findOtherSlotOf(accountNumber: ActiveAccountNumber, userId: UserId, fresh?: boolean) {
    return (await this.getAccounts(fresh)).find(([otherAccountNumber, accountData]) => {
      return otherAccountNumber !== accountNumber && accountData.userId === userId;
    });
  }

  /** The first slot nobody is signed in to, here or in Web A */
  static async getFreeAccountNumber() {
    for(const accountNumber of ACCOUNT_NUMBERS) {
      const accountData = await this.get(accountNumber);
      if(!accountData.userId && !accountData.isTest) {
        return accountNumber;
      }
    }
  }

  static hasAuthKey(accountData: Partial<AccountSessionData>) {
    return DC_IDS.some((dcId) => accountData[`dc${dcId}_auth_key`]);
  }

  static isSignedIn(accountData: AccountSessionData) {
    return !!accountData.userId && !this.isForeign(accountData);
  }

  /** None for Web A's account of the test servers, which this client can't use */
  static getSignedInUserId(accountData: AccountSessionData) {
    return this.isSignedIn(accountData) ? accountData.userId : undefined;
  }

  /** An account of Web A's on the test servers in a slot of production ones: unusable here and left as it is */
  static isForeign(accountData: AccountSessionData) {
    return isForeignAccount(accountData, Modes.test);
  }

  /** As Web A writes it to the slot from its own user (useMultiaccountInfo), for its menu of unopened accounts */
  static getSessionUserFields(user: User.user): SessionUserFields {
    const emojiStatus = user.emoji_status as EmojiStatus.emojiStatus | EmojiStatus.emojiStatusCollectible;
    return {
      firstName: user.first_name,
      lastName: user.last_name,
      phone: user.phone,
      color: user.color?._ === 'peerColor' ? user.color.color : undefined,
      isPremium: !!user.pFlags.premium,
      emojiStatusId: emojiStatus?.document_id ? '' + emojiStatus.document_id : undefined
    };
  }

  static isSameSessionUserFields(a: SessionUserFields, b: SessionUserFields) {
    return SESSION_USER_FIELDS.every((key) => a[key] === b[key]);
  }

  /** Web A may have written something newer to the slot */
  static getSessionUserFieldsChanges(fields: SessionUserFields, slot: SessionUserFields, onlyMissing?: boolean) {
    const changes: Record<string, SessionUserFields[keyof SessionUserFields]> = {};
    for(const key of SESSION_USER_FIELDS) {
      if(fields[key] !== slot[key] && (!onlyMissing || slot[key] === undefined)) {
        changes[key] = fields[key];
      }
    }

    return Object.keys(changes).length ? changes as SessionUserFields : undefined;
  }

  /** `fresh`: as it is stored now, past what the tab answering keeps of it - Web A writes it in another */
  static async get(accountNumber: ActiveAccountNumber, updating?: boolean, fresh?: boolean) {
    const key = getAccountKey(accountNumber);
    const stored: StoredAccountSessionData = await (fresh ? sessionStorage.get(key, false) : sessionStorage.get(key));
    const data = this.fromStored(stored);

    // made from the record as stored by then, not as read here: that may be the tab's copy or another account's by then
    if(!updating && !this.isForeign(data) && this.fillMissingData({...data})) {
      return this.update(accountNumber, (stored) => {
        const filled = {...stored};
        return this.fillMissingData(filled) ? filled : undefined;
      });
    }

    return data;
  }

  // Web A writes the user's id as a string
  private static fromStored(stored: StoredAccountSessionData) {
    const data = {...stored} as AccountSessionData;
    if(stored?.userId !== undefined) {
      data.userId = +stored.userId;
    }

    return data;
  }

  /** Only while the record is still the one `isIt` took: Web A writes the slots too and takes no lock. Whether it removed it */
  static removeIf(accountNumber: ActiveAccountNumber, isIt: (data: AccountSessionData) => boolean) {
    // after what is on its way to the slot: a write that read the record before would bring it back
    return this.queue(accountNumber, (clears) => this.removeNow(accountNumber, isIt, clears));
  }

  private static removeNow(accountNumber: ActiveAccountNumber, isIt: (data: AccountSessionData) => boolean, clears: Clears) {
    // compared again while it is still that session: Web A rewrites the same account's record as it goes on - a few times, no more
    return this.compareAndWrite<boolean>(accountNumber, clears, (stored, compares) => {
      // gone by a later compare: what was asked for is done
      if(!stored) return {answer: compares > 0};
      if(!isIt(this.fromStored(stored)) || compares === 3) return {answer: false};
      return {answer: true, writes: true, unwritten: false};
    });
  }

  /**
   * Writes what `decide` makes of the record as stored now only while the slot still holds it, else reads and decides
   * again: Web A takes no lock and another worker may have moved the slots (a sign-out). `decide` answers `{answer}` to
   * write nothing, `{answer, writes, value, unwritten}` to write `value` (none removes the record); `unwritten` is
   * answered when the store was cleared (the last account signed out) since the `clears` counted as the write was asked for.
   */
  private static async compareAndWrite<T>(
    accountNumber: ActiveAccountNumber,
    clears: Clears,
    decide: (stored: StoredAccountSessionData, attempt: number) =>
      {answer: T, writes?: false} |
      {answer: T, writes: true, value?: StoredAccountSessionData, unwritten: T}
  ): Promise<T> {
    const key = getAccountKey(accountNumber);
    const counted = await clears;
    for(let attempt = 0; ; ++attempt) {
      const stored: StoredAccountSessionData = await sessionStorage.get(key, false);
      const decision = decide(stored, attempt);
      if(!decision.writes) {
        return decision.answer;
      }

      const written = await sessionStorage.setIfEqual(key, decision.value, stored, counted);
      if(written || written === undefined) {
        return written ? decision.answer : decision.unwritten;
      }
    }
  }


  static fillMissingData(data: AccountSessionData) {
    return [
      this.fillFingerprint(data),
      this.fillPushKey(data)
    ].some(Boolean);
  }

  static fillFingerprint(data: AccountSessionData) {
    if(!data.auth_key_fingerprint) {
      const authKey = data[`dc${App.baseDcId}_auth_key`];
      if(!authKey) {
        return false;
      }

      data.auth_key_fingerprint = authKey ? getAuthKeyFingerprint(authKey) : undefined;
      return true;
    }

    return false;
  }

  static fillPushKey(data: AccountSessionData) {
    if(!data.push_key && data.userId) {
      data.push_key = bytesToHex(randomize(new Uint8Array(256)));
      return true;
    }

    return false;
  }

  /** One at a time per account. `changes` may be a function of the data at that moment, returning `undefined` to write nothing */
  static update(accountNumber: ActiveAccountNumber, changes: AccountDataChanges, overrideAll = false) {
    return this.queue(accountNumber, (clears) => this.write(accountNumber, changes, overrideAll, clears));
  }

  /** `task` in its turn, with the store's clears counted as it is asked for: a store cleared before its turn takes nothing of it */
  private static queue<T>(accountNumber: ActiveAccountNumber, task: (clears: Clears) => Promise<T>) {
    const clears: Clears = sessionStorage.clearsOf(getAccountKey(accountNumber)).catch((): undefined => undefined);
    const promise = (this.updates.get(accountNumber) || Promise.resolve()).then(() => task(clears));
    // what it answers (the account's keys) is not to be kept here
    this.updates.set(accountNumber, promise.then(noop, noop));
    return promise;
  }

  static async whenUpdated(accountNumber: ActiveAccountNumber) {
    await this.updates.get(accountNumber);
  }

  /** Written only while the record is still as read: what Web A wrote since stays, and another worker may have moved the slots or written the record - read and made again then, so `changes` sees whose it is */
  private static async write(accountNumber: ActiveAccountNumber, changes: AccountDataChanges, overrideAll: boolean, clears: Clears) {
    type Outcome = {data: AccountSessionData, written?: boolean};
    const {data: updatedData, written} = await this.compareAndWrite<Outcome>(accountNumber, clears, (stored, writes) => {
      const prevData = this.fromStored(stored);
      const data = this.isForeign(prevData) ? undefined : typeof(changes) === 'function' ? changes(prevData) : changes;
      // Web A's account of the other servers stays as it wrote it; a record written over all the time is left to them
      if(!data || writes === MAX_RECORD_WRITES) {
        return {answer: {data: prevData}};
      }

      const nextData: AccountSessionData = {
        ...(overrideAll ? {} : prevData),
        ...data
      };

      this.fillMissingData(nextData);

      const value: StoredAccountSessionData = {...nextData};
      if(nextData.userId !== undefined) {
        value.userId = '' + nextData.userId;
      }

      return {answer: {data: nextData, written: true}, writes: true, value, unwritten: {data: prevData}};
    });

    if(!written) {
      return updatedData;
    }

    if(accountNumber === 1) {
      await this.updateStorageForLegacy(updatedData);
    }

    (async() => {
      sessionStorage.set({
        number_of_accounts: await this.getTotalAccounts()
      });
    })();

    return updatedData;
  }

  /** Shifts 4 -> 3, 3 -> 2 ... after the account signed out of `upTo`, whose record is removed already (`removeIf`) */
  static async shiftAccounts(upTo: ActiveAccountNumber) {
    this.shifting = true;
    // what is already on its way to any of the moving slots lands first, then they move
    const slots: ActiveAccountNumber[] = [];
    for(let i = upTo; i <= MAX_ACCOUNTS; i++) {
      slots.push(i as ActiveAccountNumber);
    }

    await Promise.all(slots.map((accountNumber) => this.whenUpdated(accountNumber)));

    for(let i = upTo; i <= MAX_ACCOUNTS; i++) {
      // removed while it still held the account signed out: deleted again, it would take what Web A has put there since
      if(i > upTo) {
        await sessionStorage.delete(getAccountKey(i as ActiveAccountNumber));
      }

      if(i < MAX_ACCOUNTS) {
        const toMove = await this.get((i + 1) as ActiveAccountNumber, true, true);
        toMove.userId && (await this.update(i as ActiveAccountNumber, toMove, true));
      }
    }
  }

  /** `null` removes the values (e.g. when enabling passcode) */
  static async updateStorageForLegacy(accountData: Partial<AccountSessionData> | null) {
    if(accountData !== null && await DeferredIsUsingPasscode.isUsingPasscode()) return; // We can't expose keys if there's a passcode set

    if(accountData === null) accountData = {};

    const obj: Parameters<typeof sessionStorage['set']>[0] = {};
    const toClear: (keyof typeof obj)[] = [];

    const set = <T extends keyof typeof obj>(key: T, value: typeof obj[T]) => {
      if(value) obj[key] = value;
      else toClear.push(key);
    };

    for(const [authKeyKey, serverSaltKey] of LEGACY_KEYS) {
      set(authKeyKey, accountData[authKeyKey]);
      set(serverSaltKey, accountData[serverSaltKey]);
    }

    accountData['auth_key_fingerprint'] && set('auth_key_fingerprint', accountData['auth_key_fingerprint']);
    set('user_auth', accountData.userId ? {
      date: tsNow(true),
      id: accountData.userId,
      dcID: accountData.dcId || 0
    } : undefined);
    set('dc', accountData.dcId);

    await Promise.all([
      sessionStorage.set(obj),
      Promise.all(toClear.map((key) => sessionStorage.delete(key)))
    ]);
  }

  /**
   * The plain copy of the keys goes once the encrypted store has them; a turn-on that stopped before leaves it in
   * localStorage, so a start removes it. A key goes only while it is the first account's own in the encrypted store
   * (never the only copy); another is Web A's and stays with its salt.
   */
  static async removeLegacyCopyBehindPasscode() {
    if(!(await DeferredIsUsingPasscode.isUsingPasscode())) return;

    const copied = await Promise.all(LEGACY_KEYS.map((keys) => Promise.all(keys.map((key) => sessionStorage.get(key)))));
    if(!copied.flat().some(Boolean)) return;

    const accountData = await this.get(1);
    let hadCopy = false;
    await Promise.all(LEGACY_KEYS.map(([authKeyKey, serverSaltKey], idx) => {
      const [authKey, serverSalt] = copied[idx];
      if(authKey && authKey !== accountData[authKeyKey]) return;

      hadCopy ||= !!authKey;
      return Promise.all([
        authKey && sessionStorage.deleteIfEqual(authKeyKey, authKey),
        serverSalt && sessionStorage.deleteIfEqual(serverSaltKey, serverSalt)
      ]);
    }));

    if(hadCopy) {
      await Promise.all([sessionStorage.delete('user_auth'), sessionStorage.delete('dc')]);
    }
  }
}

MOUNT_CLASS_TO.AccountController = AccountController;

export default AccountController;
