/*
 * What the boot snapshot's reader (./reader.inline.ts, run before any module) and the app (./index.ts, ./writer.ts)
 * both know of it: where it is kept, what it is, when it fits a page - and its deletion, which leaves nothing of it
 * to be written back. Imports nothing the reader cannot run.
 *
 * The promise it keeps with a passcode: a snapshot is never shown while a passcode is set or being set, and never
 * outlives a completed passcode change past the next start; while the account records are still plain text a snapshot
 * is no more exposed than they are. Kept from both sides:
 *  - written only under the locks of ./lock.ts, with the mark below off and the slot's record in the clear and the
 *    same user's (`storeBootSnapshot`);
 *  - shown only when, as the page starts, the slot's record is in the clear and the same user's (`checkBootSnapshot`),
 *    the mark is off (`isPasscodeMarked`) and no tab or worker holds or asks for either lock alone
 *    (`isPasscodeChanging`); the app's start settles the mark against the stored setting and takes a snapshot on the
 *    screen away at once if a change is under way or the passcode is on (`settleBootSnapshotPasscode`).
 * What is left: a tab turning the passcode on that closes before the worker has taken its lock, with the mark not
 * kept (the storage refused it) and the browser closed before the next start - a snapshot kept then is as exposed as
 * the records in the clear were at that moment, and the next start deletes it. Accepted.
 */

import type {ActiveAccountNumber} from '@lib/accounts/types';
import {ACCOUNT_NUMBERS, getAccountKey, isForeignAccount} from '@lib/accounts/constants';
import type {ColorScheme} from '@helpers/bootTheme';
import type {BootSnapshotApi} from '@lib/bootSnapshot';
import {parseStoredJSON, readStoredJSON, readStoredText, removeStored, storeChoice} from '@helpers/storedChoice';
import {SIDEBAR_LEFT_WIDTH_KEY} from '@helpers/sidebarLeftWidthKey';
import isObject from '@helpers/object/isObject';
import isDocumentRTL from '@helpers/dom/isDocumentRTL';
import {isTestDcMode} from '@config/flags';

export const SNAPSHOT_FORMAT = 2;
export const MAX_SNAPSHOT_HTML = 400000;

/**
 * On an element of the column that shows something for a moment only (a row previewing a bot's answer as it streams):
 * a snapshot leaves it out, as the next start does not show it
 */
export const SNAPSHOT_SKIP_CLASS = 'boot-snapshot-skip';

/** What the inline reader puts on `window` (./reader.inline.ts): none before it has run, nor where there is no window */
export function getBootSnapshotApi() {
  return typeof(window) !== 'undefined' ? window.tgBootSnapshot : undefined;
}

export function getBootSnapshotKey(accountNumber: ActiveAccountNumber) {
  return 'tweb-boot-snapshot-' + accountNumber;
}

/** What a snapshot is taken in and a page starts with: a snapshot is shown only in the same */
type BootSnapshotFit = {
  version: string,
  userId: string,
  /** the window's width and pixel ratio it was taken at: the same layout */
  width: number,
  dpr: number,
  /** the window's height it was taken at: it has the rows that fit it, none for a taller one */
  height: number,
  /** the left column's width as the user set it, as kept (`readSidebarLeftPreference`): its width, or collapsed */
  sidebar: string,
  forcedRtl: boolean,
  /** the theme: its scheme and the background the page starts with in it (the boot theme's), which names it */
  scheme: ColorScheme,
  background: string
};

export type BootSnapshotRecord = BootSnapshotFit & {
  format: number,
  mobile: boolean,
  /** the column's box: from the window's left and top, its width, and from the window's bottom */
  rect: {x: number, y: number, width: number, bottom: number},
  dir: 'ltr' | 'rtl',
  lang: string,
  htmlClass: string,
  /** the root's custom properties: the theme, the columns' widths */
  htmlStyle: string,
  bodyClass: string,
  /** the paths of the stylesheets the column needs besides the entry one, as the page loaded them */
  sheets: string[],
  /** `weight size family` of the column's text and icons */
  fonts: string[],
  /** the folders' tabs are over the list */
  tabs: boolean,
  html: string
};

/** The page's: nothing in `scheme` and `background` when no boot theme is kept; `hash` - the address opens a chat */
export type BootSnapshotEnv = BootSnapshotFit & {
  hash: boolean
};

/** '' when the snapshot fits this page, or why not */
export function checkBootSnapshot(record: BootSnapshotRecord, env: BootSnapshotEnv) {
  if(!isObject(record) || record.format !== SNAPSHOT_FORMAT ||
    typeof(record.html) !== 'string' || record.html.length > MAX_SNAPSHOT_HTML) return 'format';
  // * a page with no build of its own to tell cannot judge it
  if(!env.version) return 'unknown';
  if(record.version !== env.version) return 'version';
  if(!env.userId || record.userId !== env.userId) return 'account';
  // * the column resized or collapsed since: the window's width and pixel ratio are the same, the column's box not
  if(record.width !== env.width || record.dpr !== env.dpr || (record.sidebar || '') !== (env.sidebar || '')) return 'layout';
  // * taller than it was taken in: the list below its last row would be blank (a lower one shows less of the same)
  if(!(env.height <= record.height)) return 'layout';
  if(!!record.forcedRtl !== !!env.forcedRtl) return 'direction';
  // * painted in another theme than the one the page starts with (changed since, or the system's changed)
  if(record.scheme !== env.scheme || (record.background || '') !== (env.background || '')) return 'theme';
  // * on a phone the list is the whole screen, unless the address opens a chat over it
  if(record.mobile && env.hash) return 'chat';
  return '';
}

/** The build's entry stylesheet, which a snapshot is told by (the reader) and does not keep (the writer): the first linked */
export function getEntryStylesheet() {
  return document.querySelector<HTMLLinkElement>('head link[rel="stylesheet"]');
}

/** The layout a snapshot is taken in and a page starts with (`BootSnapshotFit`): the window's and the left column's */
export function readSnapshotLayout(): Pick<BootSnapshotFit, 'width' | 'dpr' | 'height' | 'sidebar'> {
  return {
    width: innerWidth,
    dpr: devicePixelRatio || 1,
    height: innerHeight,
    // * the left column's width as the user set it, as kept: a width, `0` for collapsed, '' for none (the default)
    sidebar: readStoredText(SIDEBAR_LEFT_WIDTH_KEY)
  };
}

// * every deletion writes a new one: a snapshot made before one is not written after it, in any tab of the site
const EPOCH_KEY = 'tweb-boot-snapshot-epoch';

/**
 * The id of the account in the slot's record as it is kept in the clear - none with a passcode on (it is encrypted
 * then), nor for an account this client does not use (`AccountController.isForeign`: Web A's on the test servers,
 * which may have the same id as the production one the snapshot is of)
 */
export function readPlainAccountUserId(accountNumber: ActiveAccountNumber) {
  const account = readStoredJSON(getAccountKey(accountNumber));
  return isObject(account) && account.userId && !isForeignAccount(account, isTestDcMode()) ? String(account.userId) : '';
}

/** What a snapshot made now is written against (`storeBootSnapshot`): the last deletion, in any tab */
export function getBootSnapshotEpoch() {
  return readStoredText(EPOCH_KEY);
}

/** Whether a snapshot made at `made` may still be written: no deletion since, in any tab */
export function isBootSnapshotEpoch(made: string) {
  return made === getBootSnapshotEpoch();
}

/**
 * Whether `userId`'s list in `accountNumber`'s slot, captured from `epoch` on, may still be written: no deletion since,
 * in any tab, and the slot's record still in the clear (no passcode) and the same user's
 */
export function isBootSnapshotWritable(accountNumber: ActiveAccountNumber, userId: string, epoch: string) {
  return isBootSnapshotEpoch(epoch) && readPlainAccountUserId(accountNumber) === userId;
}

// * a new epoch: what a capture begun before writes nothing, in any tab
function renewBootSnapshotEpoch() {
  storeChoice(EPOCH_KEY, Date.now().toString(36) + Math.random().toString(36).slice(2));
}

// * the records of `accountNumbers` gone, and a new epoch
function dropBootSnapshots(accountNumbers: readonly ActiveAccountNumber[]) {
  renewBootSnapshotEpoch();
  for(const accountNumber of accountNumbers) {
    removeStored(getBootSnapshotKey(accountNumber));
  }
}

/**
 * Every account's snapshot is gone (or those of `accountNumbers`), and none made before is written, in any tab - nor
 * shown: the one on this tab's screen goes too if it was among them (a tab hears no storage event of its own deletions).
 * The only way one goes. It goes at once, as the callers expect it gone when this returns, and again under
 * `BOOT_SNAPSHOT_LOCK` held alone: a write holds it beside others from its last checks through its `setItem`
 * (`storeBootSnapshot`), so a write another tab had checked before this one's epoch reached it lands before this, not
 * after it, and none starts while this waits for its turn
 */
export function deleteBootSnapshots(accountNumbers: readonly ActiveAccountNumber[] = ACCOUNT_NUMBERS) {
  dropBootSnapshots(accountNumbers);
  try {
    navigator.locks.request(BOOT_SNAPSHOT_LOCK, () => dropBootSnapshots(accountNumbers)).catch(() => {});
  } catch(err) {
    // * no Web Locks: no snapshot is written without them either
  }

  getBootSnapshotApi()?.recheck();
}

/**
 * A tab with the snapshot off (Modes.snapshot), as it starts and on what would take a snapshot away: a snapshot of
 * `accountNumbers` that a tab with it on left goes - nobody who turned it off keeps a chat list in the clear, and a tab
 * with it on may have closed since writing one. With none kept no lock is taken, nothing deleted: only a new epoch is
 * written, as a tab with it on, on a worker of its own that does not tell it of this, may be taking its first one
 */
export function deleteLeftBootSnapshots(accountNumbers: readonly ActiveAccountNumber[] = ACCOUNT_NUMBERS) {
  // * first: a write that lands after the kept ones are read sees it once written and takes itself back
  // * (`storeBootSnapshot`), one before is among them
  renewBootSnapshotEpoch();
  const left = accountNumbers.filter((accountNumber) => readStoredText(getBootSnapshotKey(accountNumber)));
  left.length && deleteBootSnapshots(left);
}

/**
 * What takes a chat's row, or the message its preview shows, off the list - besides any event that says so by `drop`
 * (a draft-only chat whose draft is cleared: `dialog_draft`) - and what takes all of them at once (`state_cleared`: the
 * gap since the last start too long to catch up on, the account's chats and messages are dropped and fetched anew).
 * Not `dialog_migrate`: it comes again for every migrated group the worker learns of on each start, and the row a
 * migration takes away goes with a `dialog_drop`
 */
export const PREVIEW_REMOVAL_EVENTS = [
  'history_delete',
  'dialog_drop',
  'dialog_flush',
  'peer_deleted',
  'history_forbidden',
  'monoforum_dialogs_drop',
  'state_cleared'
] as const;

// * `event`, with `args`, takes a row or a preview off a list
function isPreviewRemoval(event: string, args: readonly unknown[]) {
  const arg = args?.[0];
  return (PREVIEW_REMOVAL_EVENTS as readonly string[]).includes(event) ||
    (isObject<{drop?: unknown}>(arg) && arg.drop === true);
}

// * the whole of the cache cleared ("Clear cache"): what widgets keep goes with it, of no message or chat in particular
function isCacheCleared(event: string, args: readonly unknown[]) {
  if(event !== 'widget_storage_delete') return false;
  const {peerId, maxId, mids} = (args?.[0] || {}) as {peerId?: unknown, maxId?: unknown, mids?: unknown};
  return peerId === undefined && maxId === undefined && mids === undefined;
}

/**
 * The worker's `event`, of `accountNumber`'s, as it comes from the start on - before any list has a page, and whichever
 * account the tab shows: a sign-out ending (any account's: the slots may move) and Clear cache take every snapshot with
 * them, and what takes a row or a preview off a list takes its account's - none is to show it on a reload. In every tab,
 * the snapshot on or not (`isOn`, Modes.snapshot): the tab that wrote one may be closed, and one taking one may be on
 * another worker. A tab with it off deletes only one that is kept, and stops another tab's capture by the epoch alone
 * (`deleteLeftBootSnapshots`)
 */
export function dropBootSnapshotsOnEvent(event: string, args: readonly unknown[], accountNumber: ActiveAccountNumber, isOn: boolean) {
  const drop = isOn ? deleteBootSnapshots : deleteLeftBootSnapshots;
  if(event === 'logging_out' || isCacheCleared(event, args)) {
    drop();
  } else if(isPreviewRemoval(event, args)) {
    drop([accountNumber]);
  }
}

/**
 * The language applied lays the page out in another direction than a snapshot was painted in: they all go - the next
 * start comes in it, and one on the screen goes at once (`deleteBootSnapshots`). A snapshot says only whether right to
 * left was forced (`BootSnapshotFit`): the reader cannot know the language's direction before the app applies it. So
 * from the start's first apply on (src/index.ts), as it is called for every apply
 */
export function dropBootSnapshotsOfOtherDirection() {
  const dir = isDocumentRTL() ? 'rtl' : 'ltr';
  const other = ACCOUNT_NUMBERS.some((accountNumber) => {
    const record = readStoredJSON<BootSnapshotRecord>(getBootSnapshotKey(accountNumber));
    return isObject(record) && record.dir !== dir;
  });

  other && deleteBootSnapshots();
}

/**
 * The start, with the accounts' states read (`states`: the user signed into each slot, none for a slot signed out of): a snapshot of a slot signed out of, or signed into by another user, goes - whichever slot the address has, as a
 * sign-out made elsewhere (Web A, the tab closed) leaves the snapshots of the slots it emptied
 */
export function purgeBootSnapshotsOfOthers(states: Readonly<Record<ActiveAccountNumber, {userId?: UserId}>>) {
  const stale = ACCOUNT_NUMBERS.filter((accountNumber) => {
    const value = readStoredText(getBootSnapshotKey(accountNumber));
    if(!value) return false;
    const record = parseStoredJSON<BootSnapshotRecord>(value);
    const userId = states[accountNumber]?.userId;
    return !userId || !isObject(record) || record.userId !== String(userId);
  });

  stale.length && deleteBootSnapshots(stale);
}

// * held alone by a tab turning the passcode on (./lock.ts), and by the MTProto worker that changes it (config/broadcastChannel)
export const BOOT_SNAPSHOT_LOCK = 'tweb-boot-snapshot';
export const PASSCODE_CHANGE_LOCK = 'tweb-passcode-change';

// * the passcode is on, or being turned on, as this page's side last knew it: the setting is in the IndexedDB the
// * worker writes, which the reader cannot read before it paints
const PASSCODE_MARK_KEY = 'tweb-boot-snapshot-passcode';

/** A passcode is on or being turned on, as a tab last knew it: no snapshot is shown or written */
export function isPasscodeMarked() {
  return !!readStoredText(PASSCODE_MARK_KEY);
}

/** A passcode goes on, or is: snapshots go with it */
export function markPasscode() {
  storeChoice(PASSCODE_MARK_KEY, '1');
  deleteBootSnapshots();
}

/**
 * Whether a tab turns the passcode on or a worker changes it now: either lock held, or asked for, alone - and so where
 * it cannot be told (no Web Locks: no snapshot is written without them either)
 */
export async function isPasscodeChanging() {
  try {
    const {held, pending} = await navigator.locks.query();
    return [...held, ...pending].some(({name, mode}) => {
      return mode === 'exclusive' && (name === BOOT_SNAPSHOT_LOCK || name === PASSCODE_CHANGE_LOCK);
    });
  } catch(err) {
    return true;
  }
}

/**
 * `task` run while no tab turns the passcode on and no worker changes it, both locks held beside others till it is
 * done; nothing is run, and nothing given, if either is held or asked for alone now - or, with `wait`, run once neither
 * is any more. Throws without Web Locks
 */
export function whileNoPasscodeChange<T>(task: () => T | Promise<T>, wait?: boolean): Promise<T | undefined> {
  const whenFree = <R>(name: string, task: () => R | Promise<R>) => {
    return navigator.locks.request(name, {mode: 'shared', ifAvailable: !wait}, (lock) => lock ? task() : undefined) as Promise<R | undefined>;
  };

  return whenFree(BOOT_SNAPSHOT_LOCK, () => whenFree(PASSCODE_CHANGE_LOCK, task));
}

/**
 * The page's start, and the passcode turned off: the mark is set to the stored setting (`readIsUsingPasscode`, read
 * while neither lock is held alone). With the passcode on, or the setting unread, every snapshot goes (`markPasscode`)
 * and this resolves `false`: one on the screen is to go at once. Either lock held alone as it starts - a change under
 * way, or only another tab's deletion of a snapshot, a moment - is no word on the setting: `onHeldOff` is called (a
 * snapshot on the screen goes now, as a change may be under way) and the setting is read once they are free. The mark
 * is set by what turns the passcode on (`whileTurningPasscodeOn`), never by the wait alone
 */
export async function settleBootSnapshotPasscode(readIsUsingPasscode: () => Promise<boolean>, onHeldOff?: () => void) {
  const read = async() => {
    const isUsingPasscode = await readIsUsingPasscode();
    // * while it is still held off: a tab turning it on marks it first
    if(isUsingPasscode === false) {
      removeStored(PASSCODE_MARK_KEY);
    }

    return {isUsingPasscode};
  };

  let isUsingPasscode: boolean;
  try {
    let result = await whileNoPasscodeChange(read);
    if(!result) {
      onHeldOff?.();
      result = await whileNoPasscodeChange(read, true);
    }

    isUsingPasscode = result?.isUsingPasscode;
  } catch(err) {}

  if(isUsingPasscode === false) return true;
  markPasscode();
  return false;
}

/**
 * The app's start (src/index.ts): the passcode's mark settled (`settleBootSnapshotPasscode`), and the snapshot shown by
 * `api` taken away as soon as it cannot stay
 */
export function settleBootSnapshotOnStart(readIsUsingPasscode: () => Promise<boolean>, api: Pick<BootSnapshotApi, 'remove'> | undefined = getBootSnapshotApi()) {
  const remove = () => api?.remove('passcode');
  return settleBootSnapshotPasscode(readIsUsingPasscode, remove).then((canStay) => {
    canStay || remove();
    return canStay;
  });
}
