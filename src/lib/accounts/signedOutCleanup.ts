import AccountController from '@lib/accounts/accountController';
import telegramMeWebManager from '@lib/telegramMeWebManager';
import webPushApiManager from '@lib/webPushApiManager';

// * as the stored accounts say right now, not the tab's copy of them: another tab or Web A may have signed in meanwhile
async function isNobodySignedIn() {
  return !(await AccountController.getTotalAccounts(true));
}

/**
 * The push subscription and what t.me knows of the sign-in are the browser's, shared by every slot: they end with the
 * last account. Settles once both are done - a sign-out waits for that (a while) before the page reloads
 * @param stillNobody asked right before the push subscription goes - a sign-in that finishes meanwhile (the service
 * worker is awaited first) registers that very subscription; none: the caller knows the last account has just gone
 */
export function cleanUpLastAccount(stillNobody?: () => Promise<boolean>) {
  return Promise.all([
    telegramMeWebManager.setAuthorized(false),
    webPushApiManager.unsubscribe(stillNobody)
  ]);
}

/** A tab opened with nobody signed in: the push subscription goes only if nobody is signed in right before it */
export default function cleanUpSignedOut() {
  return cleanUpLastAccount(isNobodySignedIn);
}
