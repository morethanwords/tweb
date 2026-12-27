import deferredPromise from '@helpers/cancellablePromise';
import noop from '@helpers/noop';
import underLock, {getLocks} from '@helpers/underLock';
import {createBroadcastChannelWrapper} from '@lib/broadcastChannelWrapper';
import type {BroadcastChannelWrapper} from '@lib/broadcastChannelWrapper';
import App from '@config/app';
import Modes from '@config/modes';
import makeError from '@helpers/makeError';
import type {ActiveAccountNumber} from '@lib/accounts/types';
import {PASSCODE_CHANGE_LOCK} from '@lib/bootSnapshot/common';

export const unversionedMainBroadcastChannelName = 'webk-main-broadcast-channel';

/**
 * Make sure to add handling of different versions of the app open in different tabs when adding more complex events
 */
export type MainBroadcastChannelEvents = {
  // * `dropFlags`: flags switched off in Settings → Experimental, which leave every tab's URL too, or that URL would
  // * turn them on again; a version without it reloads as it is.
  // * `olderThan`: only the tabs of a build older than this reload — a newer version asks them to, as their
  // * connections keep a database it upgrades at their version (every version reloads on it; `dropFlags` is always
  // * there, as one before this field reads it unchecked).
  // * `lock`: the site is locked: the workers go, and a tab that can stays in its page, the app closed behind the lock
  // * screen. It names the workers that come after (`takeMainWorkerName`), a later lock's name being greater. A build
  // * without the field starts again, which locks it too
  reload: void | {dropFlags: string[], olderThan?: number, lock?: string};
  passcode: 'changing' | 'changed';
  slotsMoved: {from: string, test: boolean};
};

// Held by the worker that changes the passcode, alone; readers of where the accounts are kept hold it shared. The
// boot snapshot's reader, which runs before any module, has its name too.
export {PASSCODE_CHANGE_LOCK};
export const PASSCODE_CHANGE_WAIT = 30e3;

// Held alone by a sign-out that moves the accounts' slots. Always taken inside the passcode's lock and never around it:
// a change waits for the passcode's readers, and one that waited for the slots of a worker it has stopped would wait for good.
export const SLOTS_SHIFT_LOCK = 'tweb-slots-shift';

// Aborted once this worker has heard another change the passcode: it reads nothing more, so it takes no lock of the slots
// either, which it would hold for good.
const stoppedByPasscodeChange = new AbortController();


/** `task` must not wait for a change of the passcode (`toggleUsingPasscode`, `changePasscode`): that waits for `task` */
export function whilePasscodeStays<T>(task: () => Promise<T>): Promise<T> {
  return underLock(PASSCODE_CHANGE_LOCK, 'shared', task);
}

/** Taken inside `whilePasscodeStays`, never around it; `task` must not wait for a sign-out. Refused with `CANCELED` in a worker another one's change of the passcode has stopped */
// The passcode migration already holds its lock exclusively and can take this lock directly.
export function whileSlotsStay<T>(task: () => Promise<T>): Promise<T> {
  return underSlotsLock('shared', task);
}

// * refused (`CANCELED`) in a worker another one's change of the passcode has stopped, while it waits and once it is let
// * in alike
function underSlotsLock<T>(mode: LockMode, task: () => Promise<T>) {
  const {signal} = stoppedByPasscodeChange;
  return underLock(SLOTS_SHIFT_LOCK, mode, () => {
    signal.throwIfAborted();
    return task();
  }, signal);
}

/** Not to be called inside a change of the passcode or a reader of the slots */
export function whileShiftingSlots<T>(task: () => Promise<T>): Promise<T> {
  return whilePasscodeStays(() => underSlotsLock('exclusive', task));
}

/**
 * Alone for the store: two workers that read the slot apart (Web A gave it to another account in between) would each
 * make the store the account it read, the later one emptying what the other's user kept. Taken inside `whileSlotsStay`,
 * never around it or the passcode's lock
 */
export function whileClaimingBotStore<T>(accountNumber: ActiveAccountNumber, storeName: string, task: () => Promise<T>): Promise<T> {
  return underLock(`tweb-bot-store-claim-${accountNumber}-${storeName}`, 'exclusive', task);
}

export function emitOnMainChannel<E extends keyof MainBroadcastChannelEvents>(name: E, payload: MainBroadcastChannelEvents[E]) {
  const channel = createBroadcastChannelWrapper<MainBroadcastChannelEvents>(unversionedMainBroadcastChannelName);
  channel.emit(name, payload);
  channel.close();
}

// * this thread's mark on what it tells the others: a channel does not hear what it sends itself, but another one of
// * the same thread does
const THREAD_MARK = Math.random().toString(36).slice(2);

/** `lastLock`: a clock set back must not make this one look older than it, or no tab would take it */
export function announceLock(channel: BroadcastChannelWrapper<MainBroadcastChannelEvents>, lastLock: string) {
  const lock = Math.max(Date.now(), (parseInt(lastLock) || 0) + 1) + '-' + THREAD_MARK;
  channel.emit('reload', {dropFlags: [], lock});
  return lock;
}

export function announceSlotsMoved() {
  emitOnMainChannel('slotsMoved', {from: THREAD_MARK, test: Modes.test});
}

export function listenSlotsMovedElsewhere(
  channel: BroadcastChannelWrapper<MainBroadcastChannelEvents>,
  onMoved: () => void
) {
  return channel.on('slotsMoved', ({from, test}) => from !== THREAD_MARK && test === Modes.test && onMoved());
}

export function isStoppedByPasscodeChange() {
  return stoppedByPasscodeChange.signal.aborted;
}

const changedElsewhere = new WeakSet<BroadcastChannelWrapper<MainBroadcastChannelEvents>>();

export async function announcePasscodeChange(
  channel: BroadcastChannelWrapper<MainBroadcastChannelEvents>,
  change: () => Promise<void>,
  signal?: AbortSignal
) {
  const run = async() => {
    // Cancel a queued change if another worker changed the passcode. This worker still holds the old passcode state and key.
    if(changedElsewhere.has(channel)) {
      throw makeError('CANCELED');
    }

    channel.emit('passcode', 'changing');
    try {
      await change();
    } finally {
      channel.emit('passcode', 'changed');
    }
  };

  return underLock(PASSCODE_CHANGE_LOCK, 'exclusive', run, signal);
}

/**
 * This one stops at once (`onChanging`): it holds what it read at its start and would write it back where nothing reads
 * it. Its tabs start again only once that worker is done (`onChanged`): one started meanwhile would read the storages
 * half way through. Done is when it says so, or when it lets its lock go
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

    changedElsewhere.add(channel);
    stoppedByPasscodeChange.abort(makeError('CANCELED'));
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

/**
 * A worker that stops serving its tabs lets them go (`letGo`): one still waiting for its turn is not made (a page that
 * holds the lock, frozen as it reads, would hold the worker for as long), and one under way tells the tabs nothing more
 * (`tell`: a frozen page answers only once it is back, and they start again anyway)
 */
export function trackPasscodeChanges() {
  let all: Promise<unknown> | undefined;
  const letGo = deferredPromise<void>();
  const dropWaiting = new AbortController();
  return {
    add<T>(change: Promise<T>) {
      const together = all = Promise.all([all, change.catch(noop)]);
      together.then(() => {
        if(all === together) all = undefined;
      });

      return change;
    },
    whenDone: () => all,
    signal: dropWaiting.signal,
    tell: (tell: () => Promise<unknown>) => letGo.isFulfilled ? undefined : Promise.race([tell(), letGo]),
    letGo: () => {
      if(letGo.isFulfilled) return;
      letGo.resolve();
      dropWaiting.abort(makeError('CANCELED'));
    },
    isLetGo: () => letGo.isFulfilled
  };
}

export function isReloadForThisBuild(payload: MainBroadcastChannelEvents['reload']) {
  return !(payload && payload.olderThan !== undefined && App.build >= payload.olderThan);
}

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

export const SETTINGS_CHANNEL = 'tweb-settings';
export type SettingsWritten = [key: string, value: any][];
export type SettingsChannelEvents = {written: SettingsWritten};

export const AUTO_LOCK_CHANNEL = 'tweb-auto-lock';
export type AutoLockChannelEvents = {checkHold: void};

export function announceAutoLockTime() {
  const channel = createBroadcastChannelWrapper<AutoLockChannelEvents>(AUTO_LOCK_CHANNEL);
  channel.emitVoid('checkHold');
  channel.close();
}
