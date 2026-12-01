// SolidJS in worker script 🤯 #ReactSucks
import {createEffect, createRoot, createSignal, onCleanup} from 'solid-js';

import accumulate from '@helpers/array/accumulate';
import DEBUG from '@config/debug';

import commonStateStorage from '@lib/commonStateStorage';

import type MTProtoMessagePort from '@lib/mainWorker/mainMessagePort';


type UseAutoLockArgs = {
  getPort: () => MTProtoMessagePort<false>;
  onLock: () => void;
};

export const useAutoLock = ({getPort, onLock}: UseAutoLockArgs) => createRoot((dispose) => {
  const [areAllIdle, setAreAllIdle] = createSignal(false);
  // * a signal, not a flag: the tabs can be idle already when the client is unlocked (a page that has just
  // * started counts as idle until it is used), and the unlock itself has to start the countdown then
  const [isLocked, setIsLocked] = createSignal(true);
  const [uninteruptableActivities, setUninteruptableActivities] = createSignal(0);

  const uninteruptableActivitiesMap = new Map<MessageEventSource, Set<string>>();

  let autoLockTimeout: number;

  createEffect(() => {
    const hasActiveTabs = !areAllIdle();
    const activities = uninteruptableActivities();
    const locked = isLocked();

    let cleaned = false;
    onCleanup(() => {
      cleaned = true;
      self.clearTimeout(autoLockTimeout);
    });

    (async() => {
      const settings = await commonStateStorage.get('settings', false);
      if(cleaned) return;

      const passcodeEnabled = settings?.passcode?.enabled || false;
      const timeoutMins = settings?.passcode?.autoLockTimeoutMins || null;

      if(!timeoutMins || !passcodeEnabled) return;

      if(hasActiveTabs || activities > 0 || locked) return;

      autoLockTimeout = self.setTimeout(() => {
        if(!areAllIdle() || isLocked()) return;

        onLock();
      }, timeoutMins * 1000 * 60);
      // }, timeoutMins * 1000 * 10); // Please don't forget to comment this back))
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
