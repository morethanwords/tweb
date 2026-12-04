// SolidJS in worker script 🤯 #ReactSucks
import {createEffect, createMemo, createRoot, createSignal, on, onCleanup} from 'solid-js';

import accumulate from '@helpers/array/accumulate';
import noop from '@helpers/noop';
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

// * the lock starts every tab of the site again, also those of its other MTProto workers (a SharedWorker is one per
// * URL, a tab without one has its own), so it waits while one of theirs is in use too. Each worker holds this Web
// * Lock, shared, from one of its tabs coming in use until none has been for the auto-lock time; one whose time is up
// * locks the site once it is given the lock to itself - when no worker holds it any more. Without the Locks API, and
// * in a worker of an older build, which holds nothing, only a worker's own tabs count
const SITE_IN_USE_LOCK = 'tweb-site-in-use';

// * how long a read of the settings may take before it is taken for one that does not come
const SETTINGS_READ_WAIT = 5e3;

export const useAutoLock = ({getPort, onLock}: UseAutoLockArgs) => createRoot((dispose) => {
  // * a worker that has no tab yet has none in use
  const [areAllIdle, setAreAllIdle] = createSignal(true);
  // * a signal, not a flag: the tabs can be idle already when the client is unlocked (a page that has just
  // * started counts as idle until it is used), and the unlock itself has to start the countdown then
  const [isLocked, setIsLocked] = createSignal(true);
  const [uninteruptableActivities, setUninteruptableActivities] = createSignal(0);

  const uninteruptableActivitiesMap = new Map<MessageEventSource, Set<string>>();

  // * one of this worker's tabs is in use, or holds a call
  const isInUse = createMemo(() => !areAllIdle() || uninteruptableActivities() > 0);

  // * the auto-lock time as stored, in ms (none with the passcode or the auto-lock off): read anew each time, a tab of
  // * another worker may change it meanwhile. Settings that cannot be read, or not in time (a database that hangs),
  // * leave it as it was last read - first when this worker starts
  let autoLockTimeoutRead: number;
  const getAutoLockTimeout = async() => {
    const settings = await withTimeout(commonStateStorage.get('settings', false), SETTINGS_READ_WAIT).catch(noop);
    if(settings) {
      const {passcode} = settings;
      // * `* 1000 * 10` to try it out - please don't forget to put it back))
      autoLockTimeoutRead = passcode?.enabled && passcode.autoLockTimeoutMins ? passcode.autoLockTimeoutMins * 1000 * 60 : undefined;
    }

    return autoLockTimeoutRead;
  };
  getAutoLockTimeout();

  // * how long till the auto-lock time has passed since `from`: 0 with the auto-lock off
  const timeLeft = (from: number, timeout: number) => timeout ? from + timeout - performance.now() : 0;

  // * true once the auto-lock time has passed since `from` (the time as it is then), false with the auto-lock off or
  // * `signal` aborted first
  const waitAutoLockTime = (from: number, signal: AbortSignal) => new Promise<boolean>((resolve) => {
    if(signal.aborted) {
      resolve(false);
      return;
    }

    let timer: number;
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

  // * this worker's hold of SITE_IN_USE_LOCK: while one of its tabs is in use, and the auto-lock time after they were
  // * left (none if they never were) - whether it is locked itself or not, another worker may not be. It is checked
  // * against the time as stored now on its own timer, and once told on AUTO_LOCK_CHANNEL: a time shortened in a tab of
  // * another worker since then, which is waited for there, has to count here too
  let releaseInUse: () => void, leftAt: number, holdTimer: number, disposed = false;
  const checkHold = async() => {
    self.clearTimeout(holdTimer);
    let left = Infinity;
    if(!isInUse()) {
      if(leftAt === undefined) return;
      const timeout = await getAutoLockTimeout();
      if(disposed || isInUse()) return;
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
      leftAt = performance.now();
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

  createEffect(() => {
    if(isInUse() || isLocked()) return;

    const controller = new AbortController();
    const {signal} = controller;
    onCleanup(() => controller.abort());

    // * this worker's tabs are left, or it is unlocked, from now
    const countFrom = performance.now();
    (async() => {
      while(await waitAutoLockTime(countFrom, signal)) {
        // * and then the other workers' tabs: once theirs have not been in use for the time either, none holds the lock
        channel.emitVoid('checkHold');
        const locks = navigator.locks;
        const locked = await locks?.request(SITE_IN_USE_LOCK, {signal}, async() => {
          // * the time may have been changed meanwhile, in a tab whose hold this one has waited out
          const timeout = await getAutoLockTimeout();
          if(timeLeft(countFrom, timeout) > 0 || !timeout) {
            return false;
          }

          // * a lock is given in turn, so a worker whose tab has come in use while this one waited waits behind it
          const {pending} = await locks.query();
          if(signal.aborted || pending.some((lock) => lock.name === SITE_IN_USE_LOCK && lock.mode === 'shared')) {
            return false;
          }

          onLock();
          return true;
        }).catch(noop);

        if(signal.aborted || locked) return;
        // * without the Locks API, or with it failing: as with none, by this worker's own tabs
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
      if(!uninteruptableActivitiesMap.has(source)) uninteruptableActivitiesMap.set(source, new Set());

      if(active) uninteruptableActivitiesMap.get(source).add(activity);
      else uninteruptableActivitiesMap.get(source).delete(activity);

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
