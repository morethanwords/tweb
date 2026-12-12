import type {AppManagers} from '@lib/managers';
import bindManagersToAccount from '@lib/accounts/bindManagersToAccount';
import {getManagersSession} from '@lib/accounts/getCurrentAccount';
import {hotEffect} from '@helpers/hotModule';
import throttleWith from '@helpers/schedulers/throttleWith';
import {getStoredWidgetHeights, MAX_REMEMBERED_HEIGHTS, onWidgetHeightRemembered, restoreWidgetHeights} from '@lib/widgetSandbox/sizing';
// its listeners forget what goes with the messages, the heights read here included, before any widget has run
import '@lib/widgetSandbox/storage';

const SAVE_DELAY = 2000;

const saves = new Map<number, () => void>();

export function keepWidgetHeights(chatManagers: AppManagers) {
  const {accountNumber} = getManagersSession(chatManagers);
  if(saves.has(accountNumber)) return;
  const managers = bindManagersToAccount(chatManagers, accountNumber);
  saves.set(accountNumber, throttleWith(
    (write) => window.setTimeout(write, SAVE_DELAY),
    // when they were taken: one of a message a deletion took after it is not put back (appWidgetsManager)
    () => managers.appWidgetsManager.setWidgetHeights(getStoredWidgetHeights(accountNumber), MAX_REMEMBERED_HEIGHTS, Date.now())
  ));
  managers.appWidgetsManager.getWidgetHeights().then((stored) => {
    if(stored?.length) restoreWidgetHeights(accountNumber, stored);
  });
}

hotEffect(import.meta.hot, () => onWidgetHeightRemembered((key) => {
  if(key) saves.get(parseInt(key))?.();
}));
