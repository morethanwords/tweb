import noop from '@helpers/noop';
import AccountController from '@lib/accounts/accountController';
import telegramMeWebManager from '@lib/telegramMeWebManager';
import webPushApiManager from '@lib/webPushApiManager';

// as stored right now, not the tab's copy: another tab or Web A may have signed in meanwhile
async function isNobodySignedIn() {
  return !(await AccountController.getTotalAccounts(true));
}

/**
 * Settles once both are done: a sign-out waits for that before the page reloads
 * @param stillNobody asked right before the push subscription goes: a sign-in finishing meanwhile (the service worker is
 * awaited first) registers that very subscription; none: the caller knows the last account has just gone
 */
export function cleanUpLastAccount(stillNobody?: () => Promise<boolean>) {
  return Promise.all([
    telegramMeWebManager.setAuthorized(false),
    webPushApiManager.unsubscribe(stillNobody)
  ]);
}

export default function cleanUpSignedOut() {
  // the browser keeps the last account's count: what sets it (UiNotificationsManager) starts with a signed-in app only
  (navigator as any).setAppBadge?.(0).catch(noop);
  return cleanUpLastAccount(isNobodySignedIn);
}
