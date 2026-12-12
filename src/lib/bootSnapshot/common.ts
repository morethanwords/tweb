/*
 * The passcode promise, kept from both sides: a snapshot is never shown while a passcode is set or being set, and never
 * outlives a completed passcode change past the next start. Written only under the locks of ./lock.ts, with the mark
 * off and the slot's record in the clear and the same user's (`storeBootSnapshot`); shown only when the same holds as
 * the page starts and no tab or worker holds or asks for either lock alone (`checkBootSnapshot`, `isPasscodeChanging`).
 * Accepted: a tab turning the passcode on that closes before the worker has taken its lock, with the mark not kept and
 * the browser closed before the next start - the next start deletes the snapshot. Imports nothing the reader cannot run.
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

export const SNAPSHOT_SKIP_CLASS = 'boot-snapshot-skip';

export function getBootSnapshotApi() {
  return typeof(window) !== 'undefined' ? window.tgBootSnapshot : undefined;
}

export function getBootSnapshotKey(accountNumber: ActiveAccountNumber) {
  return 'tweb-boot-snapshot-' + accountNumber;
}

type BootSnapshotFit = {
  version: string,
  userId: string,
  width: number,
  dpr: number,
  height: number,
  sidebar: string,
  forcedRtl: boolean,
  scheme: ColorScheme,
  background: string
};

export type BootSnapshotRecord = BootSnapshotFit & {
  format: number,
  mobile: boolean,
  /** `bottom` is the distance from the window's bottom */
  rect: {x: number, y: number, width: number, bottom: number},
  dir: 'ltr' | 'rtl',
  lang: string,
  htmlClass: string,
  htmlStyle: string,
  bodyClass: string,
  sheets: string[],
  fonts: string[],
  tabs: boolean,
  html: string
};

export type BootSnapshotEnv = BootSnapshotFit & {
  hash: boolean
};

export function checkBootSnapshot(record: BootSnapshotRecord, env: BootSnapshotEnv) {
  if(!isObject(record) || record.format !== SNAPSHOT_FORMAT ||
    typeof(record.html) !== 'string' || record.html.length > MAX_SNAPSHOT_HTML) return 'format';
  if(!env.version) return 'unknown';
  if(record.version !== env.version) return 'version';
  if(!env.userId || record.userId !== env.userId) return 'account';
  if(record.width !== env.width || record.dpr !== env.dpr || (record.sidebar || '') !== (env.sidebar || '')) return 'layout';
  // * a taller window would show a blank list below the last row (a lower one shows less of the same)
  if(!(env.height <= record.height)) return 'layout';
  if(!!record.forcedRtl !== !!env.forcedRtl) return 'direction';
  if(record.scheme !== env.scheme || (record.background || '') !== (env.background || '')) return 'theme';
  if(record.mobile && env.hash) return 'chat';
  return '';
}

export function getEntryStylesheet() {
  return document.querySelector<HTMLLinkElement>('head link[rel="stylesheet"]');
}

export function readSnapshotLayout(): Pick<BootSnapshotFit, 'width' | 'dpr' | 'height' | 'sidebar'> {
  return {
    width: innerWidth,
    dpr: devicePixelRatio || 1,
    height: innerHeight,
    sidebar: readStoredText(SIDEBAR_LEFT_WIDTH_KEY)
  };
}

const EPOCH_KEY = 'tweb-boot-snapshot-epoch';

/** '' with a passcode on (the record is encrypted) and for an account this client does not use (Web A's on the test servers may share the production id) */
export function readPlainAccountUserId(accountNumber: ActiveAccountNumber) {
  const account = readStoredJSON(getAccountKey(accountNumber));
  return isObject(account) && account.userId && !isForeignAccount(account, isTestDcMode()) ? String(account.userId) : '';
}

export function getBootSnapshotEpoch() {
  return readStoredText(EPOCH_KEY);
}

export function isBootSnapshotEpoch(made: string) {
  return made === getBootSnapshotEpoch();
}

export function isBootSnapshotWritable(accountNumber: ActiveAccountNumber, userId: string, epoch: string) {
  return isBootSnapshotEpoch(epoch) && readPlainAccountUserId(accountNumber) === userId;
}

function renewBootSnapshotEpoch() {
  storeChoice(EPOCH_KEY, Date.now().toString(36) + Math.random().toString(36).slice(2));
}

function dropBootSnapshots(accountNumbers: readonly ActiveAccountNumber[]) {
  renewBootSnapshotEpoch();
  for(const accountNumber of accountNumbers) {
    removeStored(getBootSnapshotKey(accountNumber));
  }
}

/**
 * Deletes at once, and again under `BOOT_SNAPSHOT_LOCK` held alone: a write holds it beside others from its last
 * checks through its `setItem`, so a write another tab had already checked lands before this deletion
 */
export function deleteBootSnapshots(accountNumbers: readonly ActiveAccountNumber[] = ACCOUNT_NUMBERS) {
  dropBootSnapshots(accountNumbers);
  try {
    navigator.locks.request(BOOT_SNAPSHOT_LOCK, () => dropBootSnapshots(accountNumbers)).catch(() => {});
  } catch(err) {
  }

  // Recheck here because the tab that deletes a snapshot does not receive its own storage event.
  getBootSnapshotApi()?.recheck();
}

/** With no snapshot kept no lock is taken: only a new epoch is written, as a tab with the snapshot on, on a worker that does not tell this one, may be taking its first */
export function deleteLeftBootSnapshots(accountNumbers: readonly ActiveAccountNumber[] = ACCOUNT_NUMBERS) {
  // * first: a write landing after the kept ones are read sees the new epoch and takes itself back
  renewBootSnapshotEpoch();
  const left = accountNumbers.filter((accountNumber) => readStoredText(getBootSnapshotKey(accountNumber)));
  left.length && deleteBootSnapshots(left);
}

/** Not `dialog_migrate`: it comes for every migrated group on each start; the row a migration takes away goes with a `dialog_drop` */
export const PREVIEW_REMOVAL_EVENTS = [
  'history_delete',
  'dialog_drop',
  'dialog_flush',
  'peer_deleted',
  'history_forbidden',
  'monoforum_dialogs_drop',
  'state_cleared'
] as const;

function isPreviewRemoval(event: string, args: readonly unknown[]) {
  const arg = args?.[0];
  return (PREVIEW_REMOVAL_EVENTS as readonly string[]).includes(event) ||
    (isObject<{drop?: unknown}>(arg) && arg.drop === true);
}

function isCacheCleared(event: string, args: readonly unknown[]) {
  if(event !== 'widget_storage_delete') return false;
  const {peerId, maxId, mids} = (args?.[0] || {}) as {peerId?: unknown, maxId?: unknown, mids?: unknown};
  return peerId === undefined && maxId === undefined && mids === undefined;
}

/** Runs in every tab, `isOn` or not: the tab that wrote a snapshot may be closed, and one capturing may be on another worker. With it off only a kept one is deleted (`deleteLeftBootSnapshots`) */
export function dropBootSnapshotsOnEvent(event: string, args: readonly unknown[], accountNumber: ActiveAccountNumber, isOn: boolean) {
  const drop = isOn ? deleteBootSnapshots : deleteLeftBootSnapshots;
  if(event === 'logging_out' || isCacheCleared(event, args)) {
    drop();
  } else if(isPreviewRemoval(event, args)) {
    drop([accountNumber]);
  }
}

/** The reader cannot know the language's direction before the app applies it, so this runs for every apply from the start's first on (src/index.ts) */
export function dropBootSnapshotsOfOtherDirection() {
  const dir = isDocumentRTL() ? 'rtl' : 'ltr';
  const other = ACCOUNT_NUMBERS.some((accountNumber) => {
    const record = readStoredJSON<BootSnapshotRecord>(getBootSnapshotKey(accountNumber));
    return isObject(record) && record.dir !== dir;
  });

  other && deleteBootSnapshots();
}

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

export const BOOT_SNAPSHOT_LOCK = 'tweb-boot-snapshot';
export const PASSCODE_CHANGE_LOCK = 'tweb-passcode-change';

// * the setting is in the IndexedDB the worker writes, which the reader cannot read before it paints
const PASSCODE_MARK_KEY = 'tweb-boot-snapshot-passcode';

export function isPasscodeMarked() {
  return !!readStoredText(PASSCODE_MARK_KEY);
}

export function markPasscode() {
  storeChoice(PASSCODE_MARK_KEY, '1');
  deleteBootSnapshots();
}

/** True where it cannot be told (no Web Locks: no snapshot is written without them either) */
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

/** Resolves `undefined` without running `task` when either lock is held or asked for alone (with `wait`, runs once neither is). Throws without Web Locks */
export function whileNoPasscodeChange<T>(task: () => T | Promise<T>, wait?: boolean): Promise<T | undefined> {
  const whenFree = <R>(name: string, task: () => R | Promise<R>) => {
    return navigator.locks.request(name, {mode: 'shared', ifAvailable: !wait}, (lock) => lock ? task() : undefined) as Promise<R | undefined>;
  };

  return whenFree(BOOT_SNAPSHOT_LOCK, () => whenFree(PASSCODE_CHANGE_LOCK, task));
}

/** Either lock held alone as the page starts is no word on the setting: `onHeldOff` is called and the setting is read once they are free. The mark is set by what turns the passcode on, never by the wait alone */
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

export function settleBootSnapshotOnStart(readIsUsingPasscode: () => Promise<boolean>, api: Pick<BootSnapshotApi, 'remove'> | undefined = getBootSnapshotApi()) {
  const remove = () => api?.remove('passcode');
  return settleBootSnapshotPasscode(readIsUsingPasscode, remove).then((canStay) => {
    canStay || remove();
    return canStay;
  });
}
