import type {AppSidebarLeft} from '@components/sidebarLeft';
import pause from '@helpers/schedulers/pause';
import {AccountSession, getAccountSession, isSessionLeaving} from '@lib/accounts/getCurrentAccount';

// * one at a time: a close still waiting for its tab's answer, or for the save it asked for, would close what a newer
// * action opened meanwhile - in its account's session: the next account's actions are not held by it
let closingIn: AccountSession;

/**
 * What a menu action opens takes the place of what is open in the left column, which closes first the way the back
 * arrow closes it: a tab holding unsaved changes asks, and kept, the action is dropped - so is one whose account
 * the tab has left while it asked. Resolves with whether the action ran
 */
export default async function closeInsideBefore(
  inside: Pick<AppSidebarLeft, 'hasTabsInNavigation' | 'closeEverythingInsideNaturally'>,
  action: () => void
) {
  if(closingIn && !isSessionLeaving(closingIn)) {
    return false;
  }

  const session = closingIn = getAccountSession();
  try {
    const hadTabs = inside.hasTabsInNavigation();
    if(!await inside.closeEverythingInsideNaturally()) {
      return false;
    }

    // * the tabs' closing animation
    if(hadTabs) await pause(200);
    if(isSessionLeaving(session)) {
      return false;
    }

    action();
    return true;
  } finally {
    if(closingIn === session) closingIn = undefined;
  }
}
