import {createEffect, createMemo, createRoot, createSignal, on, onCleanup} from 'solid-js';

import accumulate from '@helpers/array/accumulate';
import noop from '@helpers/noop';
import pause from '@helpers/schedulers/pause';
import withTimeout from '@helpers/schedulers/withTimeout';
import DEBUG from '@config/debug';

import commonStateStorage from '@lib/commonStateStorage';
import {AUTO_LOCK_CHANNEL, AutoLockChannelEvents, holdWebLock} from '@config/broadcastChannel';
import {createBroadcastChannelWrapper} from '@lib/broadcastChannelWrapper';

import type MTProtoMessagePort from '@lib/mainWorker/mainMessagePort';


type UseAutoLockArgs = {
  getPort: () => MTProtoMessagePort<false>;
  onLock: () => void;
};

// The lock starts every tab of the site again, also those of its other MTProto workers (a SharedWorker is one per URL), so it waits while one of theirs is in use too. Each worker holds this Web Lock, shared, from one of its tabs coming in use until none has been for the auto-lock time; one whose time is up locks the site once it is given the lock to itself. Without the Locks API, and in a worker of an older build, only a worker's own tabs count
const SITE_IN_USE_LOCK = 'tweb-site-in-use';

const SETTINGS_READ_WAIT = 5e3;
// for the other workers to answer `checkHold`
const RELEASE_WAIT = 500;

// Both clocks, the longer time counts: `performance.now()` stands still in some systems while the computer sleeps, and `Date.now()` can be set back
type Moment = {date: number, ticks: number};
const getMoment = (): Moment => ({date: Date.now(), ticks: performance.now()});
const getElapsed = (from: Moment) => Math.max(Date.now() - from.date, performance.now() - from.ticks);

export const useAutoLock = ({getPort, onLock}: UseAutoLockArgs) => createRoot((dispose) => {
  const [areAllIdle, setAreAllIdle] = createSignal(true);
  // a signal, not a flag: tabs can be idle already when the client is unlocked, and the unlock itself has to start the countdown then
  const [isLocked, setIsLocked] = createSignal(true);
  const [uninteruptableActivities, setUninteruptableActivities] = createSignal(0);

  const uninteruptableActivitiesMap = new Map<MessageEventSource, Set<string>>();

  const isInUse = createMemo(() => !areAllIdle() || uninteruptableActivities() > 0);

  // the auto-lock time as stored, read anew each time: a tab of another worker may change it meanwhile. Settings that cannot be read in time (a database that hangs) leave it as last read
  let autoLockTimeoutRead: number | undefined;
  const getAutoLockTimeout = async() => {
    const settings = await withTimeout(commonStateStorage.get('settings', false), SETTINGS_READ_WAIT).catch(noop);
    if(settings) {
      const {passcode} = settings;
      autoLockTimeoutRead = passcode?.enabled && passcode.autoLockTimeoutMins ? passcode.autoLockTimeoutMins * 1000 * 60 : undefined;
    }

    return autoLockTimeoutRead;
  };
  getAutoLockTimeout();

  const timeLeft = (from: Moment, timeout: number | undefined) => timeout ? timeout - getElapsed(from) : 0;

  const waitAutoLockTime = (from: Moment, signal: AbortSignal) => new Promise<boolean>((resolve) => {
    if(signal.aborted) {
      resolve(false);
      return;
    }

    let timer: number | undefined;
    const onAbort = () => {
      self.clearTimeout(timer);
      resolve(false);
    };
    signal.addEventListener('abort', onAbort, {once: true});

    const check = async() => {
      const timeout = await getAutoLockTimeout();
      if(signal.aborted) return;

      const left = timeLeft(from, timeout);
      if(left > 0) {
        timer = self.setTimeout(check, left);
      } else {
        signal.removeEventListener('abort', onAbort);
        resolve(!!timeout);
      }
    };

    check();
  });

  const channel = createBroadcastChannelWrapper<AutoLockChannelEvents>(AUTO_LOCK_CHANNEL);

  // this worker's hold of SITE_IN_USE_LOCK: while one of its tabs is in use, and the auto-lock time after - whether it is locked itself or not, another worker may not be. Checked against the time as stored now on its own timer, and once told on AUTO_LOCK_CHANNEL: a time shortened in another worker's tab has to count here too
  let releaseInUse: (() => void) | undefined, leftAt: Moment | undefined, holdTimer: number | undefined, disposed = false;
  const checkHold = async() => {
    self.clearTimeout(holdTimer);
    let left = Infinity;
    if(!isInUse()) {
      if(leftAt === undefined) return;
      const timeout = await getAutoLockTimeout();
      if(disposed || isInUse() || leftAt === undefined) return;
      left = timeLeft(leftAt, timeout);
    }

    if(left <= 0) {
      releaseInUse?.();
      releaseInUse = undefined;
      return;
    }

    releaseInUse ??= holdWebLock(SITE_IN_USE_LOCK, 'shared');
    if(left !== Infinity) {
      self.clearTimeout(holdTimer);
      holdTimer = self.setTimeout(checkHold, left);
    }
  };

  createEffect(on(isInUse, (inUse) => {
    if(!inUse) {
      leftAt = getMoment();
    }

    checkHold();
  }, {defer: true}));
  channel.on('checkHold', checkHold);
  onCleanup(() => {
    disposed = true;
    channel.close();
    self.clearTimeout(holdTimer);
    releaseInUse?.();
  });

  const isUsedElsewhere = async() => {
    const {held = [], pending = []} = await navigator.locks?.query().catch(noop) || {};
    const count = held.concat(pending).filter((lock) => lock.name === SITE_IN_USE_LOCK && lock.mode === 'shared').length;
    return count > (releaseInUse ? 1 : 0);
  };

  // The computer slept through the countdown and its timer is late: a tab has come in use first
  const lockIfOverdue = async(from: Moment) => {
    const timeout = await getAutoLockTimeout();
    if(!timeout || timeLeft(from, timeout) > 0) return;

    if(await isUsedElsewhere()) {
      // the timers of the other workers are late as well
      channel.emitVoid('checkHold');
      await pause(RELEASE_WAIT);
      if(await isUsedElsewhere()) return;
    }

    if(!disposed && !isLocked()) onLock();
  };

  let countFrom: Moment | undefined;
  createEffect(() => {
    const countedFrom = countFrom;
    countFrom = undefined;
    if(isLocked()) return;
    if(isInUse()) {
      countedFrom && lockIfOverdue(countedFrom);
      return;
    }

    const controller = new AbortController();
    const {signal} = controller;
    onCleanup(() => controller.abort());

    const from = countFrom = getMoment();
    (async() => {
      while(await waitAutoLockTime(from, signal)) {
        channel.emitVoid('checkHold');
        const locks = navigator.locks;
        const locked = await locks?.request(SITE_IN_USE_LOCK, {signal}, async() => {
          // Another tab can change the timeout while this worker waits for the exclusive lock.
          const timeout = await getAutoLockTimeout();
          if(timeLeft(from, timeout) > 0 || !timeout) {
            return false;
          }

          // * a lock is given in turn, so a worker whose tab has come in use while this one waited waits behind it
          const {pending} = await locks.query();
          if(signal.aborted || pending?.some((lock) => lock.name === SITE_IN_USE_LOCK && lock.mode === 'shared')) {
            return false;
          }

          onLock();
          return true;
        }).catch(noop);

        if(signal.aborted || locked) return;
        if(locked === undefined) {
          onLock();
          return;
        }
      }
    })();
  });

  function updateActivities() {
    const activities = accumulate(Array.from(uninteruptableActivitiesMap.values()).map(set => set.size), 0);

    if(DEBUG) {
      const activitiesObject = Object.fromEntries(Array.from(uninteruptableActivitiesMap.entries()).map(([, value], idx) => [idx, Array.from(value.values())]));
      getPort().invokeVoid('log', activitiesObject);
    }

    setUninteruptableActivities(activities);
  }

  return {
    dispose,
    toggleUninteruptableActivity: (source: MessageEventSource, activity: string, active: boolean) => {
      let set = uninteruptableActivitiesMap.get(source);
      if(!set) {
        uninteruptableActivitiesMap.set(source, set = new Set());
      }

      if(active) set.add(activity);
      else set.delete(activity);

      updateActivities();
    },
    removeTab: (source: MessageEventSource) => {
      if(uninteruptableActivitiesMap.delete(source))
        updateActivities();
    },
    setAreAllIdle,
    isLocked,
    setIsLocked
  }
});
