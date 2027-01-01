import {deleteBootSnapshots, getBootSnapshotApi, markPasscode, settleBootSnapshotPasscode, PREVIEW_REMOVAL_EVENTS} from '@lib/bootSnapshot/common';
import Modes from '@config/modes';
import rootScope from '@lib/rootScope';
import noop from '@helpers/noop';
import mapSetNewest from '@helpers/mapSetNewest';
import {hotListen} from '@helpers/hotModule';

export {deleteBootSnapshots, PREVIEW_REMOVAL_EVENTS};
export type {BootSnapshotRecord, BootSnapshotEnv} from '@lib/bootSnapshot/common';

export type BootSnapshotApi = Readonly<{
  version: string,
  /** the snapshot is seen: revealed, not yet gone - not while it waits, transparent, to be revealed */
  isShown: () => boolean,
  /** the list on the screen has a page of `rows` rows; none yet (`undefined`): another list has taken its place */
  committed: (rows: number | undefined) => void,
  foldersSettled: () => void,
  remove: (reason: string) => void,
  recheck: () => void,
  /** called once as the snapshot goes, with why (`handoff`, `timeout`, `error`, `abort`…); never if none is shown */
  onRemove: (callback: (reason: string) => void) => void
}>;

declare global {
  interface Window {
    tgBootSnapshot?: BootSnapshotApi;
  }
}

export function isBootSnapshotShown() {
  return !!getBootSnapshotApi()?.isShown();
}

export function onSnapshotGone(callback: (reason: string) => void) {
  getBootSnapshotApi()?.onRemove(callback);
}

export function onChatListSwitch(rows: number | undefined) {
  getBootSnapshotApi()?.committed(rows);
}

export function onFolderLayoutSettled() {
  getBootSnapshotApi()?.foldersSettled();
}

const WRITER_START_DELAY = 3000;

let started = false;

export function onAccountSwitchStart() {
  getBootSnapshotApi()?.remove('switch');
  deletedPreviews.clear();
}

const MAX_DELETED_PREVIEWS = 100;
// * kept as long as a row may still show one in its preview: the server may take a while to send the message before a deleted last one, and a snapshot taken meanwhile would keep the deleted one (./writer.ts)
const deletedPreviews = new Map<PeerId, Set<number>>();

if(Modes.snapshot) {
  hotListen(import.meta.hot, rootScope, 'history_delete', ({peerId, msgs}) => {
    const mids = deletedPreviews.get(peerId) ?? new Set<number>();
    msgs.forEach((mid) => mids.add(mid));
    mapSetNewest(deletedPreviews, peerId, mids, MAX_DELETED_PREVIEWS);
  });
}

export function getDeletedPreviews() {
  return deletedPreviews;
}

if(Modes.snapshot) {
  hotListen(import.meta.hot, rootScope, 'toggle_using_passcode', (isUsingPasscode) => {
    if(isUsingPasscode) markPasscode();
    else import('@lib/commonStateStorage').then(({readIsUsingPasscode}) => settleBootSnapshotPasscode(readIsUsingPasscode)).catch(noop);
  });
}

export function onChatListFirstPage(rows: number) {
  const api = getBootSnapshotApi();
  if(!api) return;
  api.committed(rows);
  if(started) return;
  started = true;

  // * a page of ?langMarks=1 writes none: its chat list is marked, maybe in a pack of its own, and the next start shows it
  if(!Modes.snapshot || !api.version || Modes.langMarks) return;
  setTimeout(() => {
    import('@lib/bootSnapshot/writer').then(({startBootSnapshotWriter}) => startBootSnapshotWriter(api)).catch(noop);
  }, WRITER_START_DELAY);
}
