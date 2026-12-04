import deferredPromise from '@helpers/cancellablePromise';
import noop from '@helpers/noop';
import {createBroadcastChannelWrapper} from '@lib/broadcastChannelWrapper';
import type {BroadcastChannelWrapper} from '@lib/broadcastChannelWrapper';
import App from '@config/app';

export const unversionedMainBroadcastChannelName = 'webk-main-broadcast-channel';

/**
 * Make sure to add handling of different versions of the app open in different tabs when adding more complex events
 */
export type MainBroadcastChannelEvents = {
  // * `dropFlags`: flags switched off in Settings → Experimental, which leave every tab's URL too, or that URL would
  // * turn them on again; a version without it reloads as it is.
  // * `olderThan`: only the tabs of a build older than this reload — a newer version asks them to, as their
  // * connections keep a database it upgrades at their version (every version reloads on it; `dropFlags` is always
  // * there, as one before this field reads it unchecked)
  reload: void | {dropFlags: string[], olderThan?: number};
  // * for the MTProto workers, not the tabs: one of them is turning the passcode on, changing it or turning it off, and
  // * is done with it. The site has more than one when its tabs are of other URLs (a SharedWorker is one per URL) or
  // * have no SharedWorker, and each reads the passcode once, at its start (see listenPasscodeChangesElsewhere)
  passcode: 'changing' | 'changed';
};

// * held by the worker that changes the passcode for as long as it does: the others' tabs start again once it is let go
// * - the change is done, or that worker is gone with its last tab
const PASSCODE_CHANGE_LOCK = 'tweb-passcode-change';
// * without Web Locks, how long another worker's change may take before this one's tabs start again all the same
export const PASSCODE_CHANGE_WAIT = 30e3;

const getLocks = () => typeof(navigator) !== 'undefined' ? navigator.locks : undefined;

/** Once no MTProto worker of the site is turning the passcode on, changing it or turning it off: what is stored is whole */
export function waitForPasscodeChange(): Promise<void> {
  const locks = getLocks();
  return locks ? locks.request(PASSCODE_CHANGE_LOCK, () => {}) : Promise.resolve();
}

/**
 * Turning the passcode on, off or changing it (`change`), with the other MTProto workers of the site told: they stop
 * before anything is encrypted, decrypted or encrypted anew, and start again once it is done
 */
export async function announcePasscodeChange(channel: BroadcastChannelWrapper<MainBroadcastChannelEvents>, change: () => Promise<void>) {
  const run = async() => {
    channel.emit('passcode', 'changing');
    try {
      await change();
    } finally {
      channel.emit('passcode', 'changed');
    }
  };

  const locks = getLocks();
  return locks ? locks.request(PASSCODE_CHANGE_LOCK, run) : run();
}

/**
 * Another MTProto worker of the site turns the passcode on, changes it or turns it off. This one stops at once
 * (`onChanging`): it holds what it read at its start, and would write it back where nothing reads it. Its tabs start
 * again only once that worker is done (`onChanged`): a worker started meanwhile would read the storages half way
 * through - the accounts gone from localStorage and not in the encrypted store yet, or encrypted with the old key. Done
 * is when it says so, or when it lets its lock go - by then it is done or gone, however long the change took
 */
export function listenPasscodeChangesElsewhere(
  channel: BroadcastChannelWrapper<MainBroadcastChannelEvents>,
  {onChanging, onChanged}: {onChanging: () => void, onChanged: () => void}
) {
  let waiting = false, timeout: ReturnType<typeof setTimeout>;
  const changed = () => {
    clearTimeout(timeout);
    waiting = false;
    onChanged();
  };

  return channel.on('passcode', (stage) => {
    if(stage === 'changed') {
      changed();
      return;
    }

    onChanging();
    if(waiting) {
      return;
    }

    waiting = true;
    const locks = getLocks();
    if(locks) {
      locks.request(PASSCODE_CHANGE_LOCK, () => waiting && changed());
    } else {
      timeout = setTimeout(changed, PASSCODE_CHANGE_WAIT);
    }
  });
}

/** A `reload` is for this build unless a newer one sent it for the builds older than itself */
export function isReloadForThisBuild(payload: MainBroadcastChannelEvents['reload']) {
  return !(payload && payload.olderThan !== undefined && App.build >= payload.olderThan);
}

/**
 * Holds the Web Lock `name` in `mode` until the call it returns, which also drops the request while it still waits.
 * Without Web Locks there is nothing to hold
 */
export function holdWebLock(name: string, mode: LockMode): () => void {
  const locks = getLocks();
  if(!locks) {
    return noop;
  }

  const controller = new AbortController();
  const held = deferredPromise<void>();
  locks.request(name, {mode, signal: controller.signal}, () => held).catch(noop);
  return () => {
    controller.abort();
    held.resolve();
  };
}

// * the site's MTProto workers check on it how long they still hold the site against the auto-lock time as it is
// * stored now: a worker's own time is up, or the time has been changed in a tab
export const AUTO_LOCK_CHANNEL = 'tweb-auto-lock';
export type AutoLockChannelEvents = {checkHold: void};

/** The auto-lock time has been stored anew: every MTProto worker of the site checks its hold of the site against it */
export function announceAutoLockTime() {
  const channel = createBroadcastChannelWrapper<AutoLockChannelEvents>(AUTO_LOCK_CHANNEL);
  channel.emitVoid('checkHold');
  channel.close();
}
