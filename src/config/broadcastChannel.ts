import deferredPromise from '@helpers/cancellablePromise';
import noop from '@helpers/noop';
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
  // * there, as one before this field reads it unchecked)
  reload: void | {dropFlags: string[], olderThan?: number};
  // * for the MTProto workers, not the tabs: one of them is turning the passcode on, changing it or turning it off, and
  // * is done with it. The site has more than one when its tabs are of other URLs (a SharedWorker is one per URL) or
  // * have no SharedWorker, and each reads the passcode once, at its start (see listenPasscodeChangesElsewhere)
  passcode: 'changing' | 'changed';
  // * for the MTProto workers: one of them has signed an account out of its slot and moved the slots after it, or left
  // * none. Each worker reads the slots and what is kept of them by their numbers once, as it starts. `from` marks the
  // * thread that tells it, `test` the slots it moved: those of the test servers are kept apart (`announceSlotsMoved`)
  slotsMoved: {from: string, test: boolean};
};

// * held by the worker that changes the passcode for as long as it does, alone: whether it is on (the setting) and
// * where the accounts and their states are kept (in the clear or encrypted, with which key) change under it only. The
// * others' tabs start again once it is let go - the change is done, or that worker is gone with its last tab. Whoever
// * reads where the accounts are holds it beside other readers (`whilePasscodeStays`), and so does a tab writing the
// * chat list it keeps in the clear for a quick start, only while it is free (lib/bootSnapshot/lock); its name is
// * where the snapshot's reader, which runs before any module, has it too
export {PASSCODE_CHANGE_LOCK};
// * without Web Locks, how long another worker's change may take before this one's tabs start again all the same
export const PASSCODE_CHANGE_WAIT = 30e3;

// * held by a sign-out that moves the accounts' slots (`account1-4`) and their storages, alone: every slot after the
// * one signed out moves down by one, the records first and then the storages. Whoever reads which account a slot holds
// * and acts on the slot's storages by it holds it beside others. Always taken inside the passcode's lock - a reader in
// * `whilePasscodeStays` or in a change of the passcode, a sign-out in `whilePasscodeStays` - and never around it: a
// * change waits for the passcode's readers, and one that waited for the slots of a worker it has stopped (that worker
// * reads nothing till the change is over) would wait for good. Web A, which signs its accounts in and out of the same
// * slots, takes neither
export const SLOTS_SHIFT_LOCK = 'tweb-slots-shift';

// * aborted once this worker has heard another one change the passcode (`listenPasscodeChangesElsewhere`): it reads
// * nothing more till its tabs start it again - what it would read waits for a start that never comes - so it takes no
// * lock of the slots either, which it would hold for good
const stoppedByPasscodeChange = new AbortController();

const getLocks = () => typeof(navigator) !== 'undefined' ? navigator.locks : undefined;

// * `task` under the lock `name`, or at once without Web Locks. `signal` drops it while it waits for its turn
export function underLock<T>(name: string, mode: LockMode, task: () => Promise<T>, signal?: AbortSignal) {
  const locks = getLocks();
  return locks ? locks.request(name, {mode, signal}, task) as Promise<T> : task();
}

/**
 * `task` runs while no MTProto worker of the site turns the passcode on, changes it or turns it off: one under way is
 * waited for, and none starts before `task` is done. Throughout it, whether the passcode is on, as stored, says where
 * the accounts and their states are, and they stay there. Readers run side by side. `task` must not wait for a change
 * of the passcode (the worker's `toggleUsingPasscode`, `changePasscode`): that waits for `task`
 */
export function whilePasscodeStays<T>(task: () => Promise<T>): Promise<T> {
  return underLock(PASSCODE_CHANGE_LOCK, 'shared', task);
}

/**
 * `task` runs while no sign-out moves the accounts' slots: the account a slot's record holds and what the slot's
 * storages keep stay together till it is done. Readers run side by side. Taken inside `whilePasscodeStays`, or inside a
 * change of the passcode, never around them (`SLOTS_SHIFT_LOCK`); `task` must not wait for a sign-out. Refused with
 * `CANCELED` in a worker another worker's change of the passcode has stopped
 */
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

/**
 * A sign-out that moves the accounts' slots, alone: no reader of them (`whileSlotsStay`) sees them half way, and no
 * other sign-out moves them meanwhile. Inside `whilePasscodeStays`, as the slots' lock always is: where the records are
 * kept stays as it is till `task` is done. Not to be called inside a change of the passcode or a reader of the slots
 */
export function whileShiftingSlots<T>(task: () => Promise<T>): Promise<T> {
  return whilePasscodeStays(() => underSlotsLock('exclusive', task));
}

/**
 * `task` reads which account a slot holds and makes a bots' store of the slot that account's by it, alone for that store:
 * two workers that read the slot apart - Web A gave it to another account in between - would each make the store the
 * account it read, the later one emptying what the other one's user kept meanwhile. Taken inside `whileSlotsStay`, never
 * around it or the passcode's lock
 */
export function whileClaimingBotStore<T>(accountNumber: ActiveAccountNumber, storeName: string, task: () => Promise<T>): Promise<T> {
  return underLock(`tweb-bot-store-claim-${accountNumber}-${storeName}`, 'exclusive', task);
}

/** `name` told once on the site's main channel, by a thread that does not listen on it */
export function emitOnMainChannel<E extends keyof MainBroadcastChannelEvents>(name: E, payload: MainBroadcastChannelEvents[E]) {
  const channel = createBroadcastChannelWrapper<MainBroadcastChannelEvents>(unversionedMainBroadcastChannelName);
  channel.emit(name, payload);
  channel.close();
}

// * this thread's mark on what it tells the others: a channel does not hear what it sends itself, but another one of
// * the same thread does
const THREAD_MARK = Math.random().toString(36).slice(2);

/**
 * A sign-out has moved the slots - every one after the slot it signed out of is down by one - or emptied the last one.
 * The other workers of the site are told: they hold the accounts by the slots' numbers as they were
 */
export function announceSlotsMoved() {
  emitOnMainChannel('slotsMoved', {from: THREAD_MARK, test: Modes.test});
}

/**
 * Another worker of the site has moved the slots this one keeps (`announceSlotsMoved`): its accounts are where they were
 * no more
 */
export function listenSlotsMovedElsewhere(
  channel: BroadcastChannelWrapper<MainBroadcastChannelEvents>,
  onMoved: () => void
) {
  return channel.on('slotsMoved', ({from, test}) => from !== THREAD_MARK && test === Modes.test && onMoved());
}

/** Whether another worker's change of the passcode has stopped this one: it does nothing more till it starts again */
export function isStoppedByPasscodeChange() {
  return stoppedByPasscodeChange.signal.aborted;
}

// * the channels of the workers that heard another one change the passcode (`listenPasscodeChangesElsewhere`)
const changedElsewhere = new WeakSet<BroadcastChannelWrapper<MainBroadcastChannelEvents>>();

/**
 * Turning the passcode on, off or changing it (`change`), with the other MTProto workers of the site told: they stop
 * before anything is encrypted, decrypted or encrypted anew, and start again once it is done. A worker that heard
 * another one change it - before it asked, or while it waited for its turn - makes none: it starts from what it read
 * before that change, its passcode and key forgotten till it starts again (`CANCELED`). `signal` drops it while it still
 * waits for its turn (with the signal's reason); one that has begun goes to its end
 */
export async function announcePasscodeChange(
  channel: BroadcastChannelWrapper<MainBroadcastChannelEvents>,
  change: () => Promise<void>,
  signal?: AbortSignal
) {
  const run = async() => {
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
 * The changes of the passcode a thread has under way (a tab's asked of its worker, a worker's made for its tabs): what
 * would cut one - the tab starting again, the worker closing - waits for them all (`whenDone`, nothing with none).
 * A worker that stops serving its tabs lets them go (`letGo`): one still waiting for its turn is not made (`signal`, for
 * `announcePasscodeChange`) - a page that holds the lock, frozen as it reads, would hold the worker for as long - and one
 * under way tells the tabs nothing more (`tell`): a frozen page answers only once it is back, and they start again anyway
 */
export function trackPasscodeChanges() {
  let all: Promise<unknown>;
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

// * the settings as a thread of the site has written them (`commonStateStorage`), for the others: each by its key in
// * them (`joinDeepPath`; '' for all of them), with its value as written. One channel per database they are in
export const SETTINGS_CHANNEL = 'tweb-settings';
export type SettingsWritten = [key: string, value: any][];
export type SettingsChannelEvents = {written: SettingsWritten};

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
