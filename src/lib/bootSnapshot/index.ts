/*
 * The chat list painted at once on a reload, from a snapshot the previous session kept (the "boot snapshot").
 *
 * The reader (./reader.inline.ts) is inlined into index.html at build and on the dev server, and runs before any
 * module; it shares its allowlist (./sanitize.ts) and what it checks a snapshot against (./common.ts) with the writer.
 * This module is what the app has of it: the hand-off once the real list has its first page, the writer started after
 * it, and the deletion of every snapshot when a sign-in ends or a passcode goes on.
 */

import {deleteBootSnapshots, getBootSnapshotApi, markPasscode, settleBootSnapshotPasscode, PREVIEW_REMOVAL_EVENTS} from '@lib/bootSnapshot/common';
import Modes from '@config/modes';
import rootScope from '@lib/rootScope';
import noop from '@helpers/noop';
import mapSetNewest from '@helpers/mapSetNewest';
import {hotListen} from '@helpers/hotModule';

export {deleteBootSnapshots, PREVIEW_REMOVAL_EVENTS};
export type {BootSnapshotRecord, BootSnapshotEnv} from '@lib/bootSnapshot/common';

/** What the inline reader puts on `window` */
export type BootSnapshotApi = Readonly<{
  /** the build's entry files, as the reader found them in the page, or the dev server's start */
  version: string,
  /** the snapshot is seen: revealed, not yet gone - not while it waits, transparent, to be revealed */
  isShown: () => boolean,
  /** the list on the screen has a page of `rows` rows; none yet (`undefined`): another list has taken its place */
  committed: (rows: number | undefined) => void,
  /** the folders are in, their strip laid out as the page uses it: shown, at the side, or none */
  foldersSettled: () => void,
  remove: (reason: string) => void,
  /** the one shown goes if it no longer fits the page: its slot, its stored copy, the window, a passcode */
  recheck: () => void,
  /** called once as the snapshot goes, with why (`handoff`, `timeout`, `error`, `abort`…); never if none is shown */
  onRemove: (callback: (reason: string) => void) => void
}>;

declare global {
  interface Window {
    tgBootSnapshot?: BootSnapshotApi;
  }
}

/** The list the last session left is seen on the screen, for the real one to take its place */
export function isBootSnapshotShown() {
  return !!getBootSnapshotApi()?.isShown();
}

/**
 * `callback` is called once the snapshot shown now goes, with why - `handoff` when the real list took its place, else
 * without it (`timeout`, `error`, `abort`): nothing is called if there is none, seen or waiting to be revealed
 */
export function onSnapshotGone(callback: (reason: string) => void) {
  // * of one still unseen too (`isShown`): what its going brings back may already be due
  getBootSnapshotApi()?.onRemove(callback);
}

/**
 * The list on the screen is another now - the start may open a folder other than the one it showed first: the snapshot
 * waits for this one's page, unless it has had one (`rows`)
 */
export function onChatListSwitch(rows: number | undefined) {
  getBootSnapshotApi()?.committed(rows);
}

/** The folders are in and laid out: a strip the snapshot shows is not waited for if the page does not show it */
export function onFolderLayoutSettled() {
  getBootSnapshotApi()?.foldersSettled();
}

const WRITER_START_DELAY = 3000;

let started = false;

/** The tab is switching to another account: the snapshot of the one it leaves goes at once */
export function onAccountSwitchStart() {
  getBootSnapshotApi()?.remove('switch');
  deletedPreviews.clear();
}

const MAX_DELETED_PREVIEWS = 100;
// * the messages of each chat deleted lately (`history_delete`), as long as its row may still show one in its preview:
// * the one before a chat's deleted last message may take the server a while, and a snapshot taken meanwhile would keep
// * the deleted one (./writer.ts, `isDeletedPreviewShown`) - the oldest let go of past `MAX_DELETED_PREVIEWS` chats
const deletedPreviews = new Map<PeerId, Set<number>>();

// * kept only for a writer, which runs with the snapshot on (Modes.snapshot)
if(Modes.snapshot) {
  hotListen(import.meta.hot, rootScope, 'history_delete', ({peerId, msgs}) => {
    const mids = deletedPreviews.get(peerId) ?? new Set<number>();
    msgs.forEach((mid) => mids.add(mid));
    // * the latest last
    mapSetNewest(deletedPreviews, peerId, mids, MAX_DELETED_PREVIEWS);
  });
}

/** The messages of the chats deleted lately whose rows may still show one, by chat: the writer lets go of a chat's */
export function getDeletedPreviews() {
  return deletedPreviews;
}

// * from the start on, before any list has a page: what ends a sign-in or clears the cache takes every snapshot as its
// * event comes (apiManagerProxy, `dropBootSnapshotsOnEvent`), a language of the other direction as it is applied
// * (src/index.ts, `dropBootSnapshotsOfOtherDirection`), what puts a passcode on takes them here. With the snapshot off
// * (Modes.snapshot: by default, and always on the test servers, whose accounts are kept apart) only what one left goes:
// * at the start and on those events, only when one is kept (`deleteLeftBootSnapshots`)
if(Modes.snapshot) {
  // * on: none is shown or written till a start finds it off again; off: as the setting is stored now (lib/bootSnapshot/common)
  hotListen(import.meta.hot, rootScope, 'toggle_using_passcode', (isUsingPasscode) => {
    if(isUsingPasscode) markPasscode();
    else import('@lib/commonStateStorage').then(({readIsUsingPasscode}) => settleBootSnapshotPasscode(readIsUsingPasscode)).catch(noop);
  });
}

/**
 * The chat list on the screen has a page, of `rows` rows: it takes the snapshot's place in the frame it is painted -
 * the last list to have one, as the start may open another folder's after it - and from the first on, the list is
 * what the next start shows
 */
export function onChatListFirstPage(rows: number) {
  const api = getBootSnapshotApi();
  if(!api) return;
  api.committed(rows);
  if(started) return;
  started = true;

  if(!Modes.snapshot || !api.version) return;
  setTimeout(() => {
    import('@lib/bootSnapshot/writer').then(({startBootSnapshotWriter}) => startBootSnapshotWriter(api)).catch(noop);
  }, WRITER_START_DELAY);
}
