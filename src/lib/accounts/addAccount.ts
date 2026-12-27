import Modes from '@config/modes';
import animationIntersector from '@components/animationIntersector';
import appNavigationController, {NavigationItem} from '@components/appNavigationController';
import {closeAllMediaEditors} from '@components/mediaEditor/openEditors';
import PopupElement from '@components/popups/indexTsx';
import contextMenuController from '@helpers/contextMenuController';
import blurActiveElement from '@helpers/dom/blurActiveElement';
import idleController from '@helpers/idleController';
import ListenerSetter from '@helpers/listenerSetter';
import liteMode from '@helpers/liteMode';
import noop from '@helpers/noop';
import overlayCounter from '@helpers/overlayCounter';
import {doubleRaf} from '@helpers/schedulers';
import pause from '@helpers/schedulers/pause';
import {STATE_INIT} from '@config/state';
import {getAccountSwitchingTo} from '@lib/accounts/getCurrentAccount';
import {ActiveAccountNumber} from '@lib/accounts/types';
import {createProxiedManagersForAccount, getAccountManagers} from '@lib/getProxiedManagers';
import isSlotServed, {takeAddAccountAfterStart} from '@lib/accounts/slotManagers';
import rootScope from '@lib/rootScope';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import type {AuthFlowHost, MountAuthFlowState} from '@/pages/mountAuthFlow';

let adding: {close: (instantly?: boolean) => void} | undefined;

/** What the user asked for from outside (a notification, a call's screen) is shown: the screens give way to it, and a navigation begun before they came finishes under them. */
export function closeAddAccount(instantly?: boolean) {
  adding?.close(instantly);
}

/** Nothing of the app behind what covers it takes focus or a click; the skip link stands before it */
export function setAppCovered(covered: boolean) {
  overlayCounter.isOverlayActive = covered;
  for(const id of ['page-chats', 'skip-to-content']) {
    const element = document.getElementById(id);
    if(element) element.inert = covered;
  }
}

/**
 * Signs in to another account over the app, in the tab without reloading it, as Android and iOS do: the app stays
 * underneath as it was. Until signed in the tab stays on its account (the sign-in goes through managers of its own);
 * signed in, it switches behind the screens (switchAccount).
 */
export default async function addAccount(accountNumber: ActiveAccountNumber) {
  if(adding || getAccountSwitchingTo() !== undefined) {
    return;
  }

  const self = adding = {close: (instantly) => signingIn || close(instantly, false)};
  const page = document.getElementById('page-chats');
  // the menu the item was picked from has given the focus back to its button by now
  const opener = document.activeElement as HTMLElement;
  const listenerSetter = new ListenerSetter();
  // what comes up after this stands over the screens: theirs (a card's confirmation) or a call's
  const popupsBefore = new Set(PopupElement.POPUPS);
  let open = true, signingIn = false, authFlow: AuthFlowHost & {dispose: () => void};
  const managers = createProxiedManagersForAccount(accountNumber, () => open, true);

  // a popup to the app: its shortcuts stay off as under one
  const navigationItem: NavigationItem = {
    type: 'popup',
    onPop: () => {
      authFlow ? authFlow.back() : close();
    }
  };

  // the chat underneath is out of sight: what arrives in it is not read until it is back
  let releaseFocus: () => void, releaseAnimations: () => void;
  const cover = (covered: boolean) => {
    setAppCovered(covered);
    if(covered) {
      releaseFocus = idleController.holdFocus();
    } else {
      releaseFocus();
    }
  };

  // the screens' own overlays go with them; a call's panels stay: closed from elsewhere they would be left over the app
  const closeOwnOverlays = () => {
    closeAllMediaEditors();
    PopupElement.POPUPS
    .filter((popup) => !popupsBefore.has(popup) && !popup.keepOnAccountSwitch)
    .forEach((popup) => popup.destroy());
  };

  const hideApp = async() => {
    page?.classList.add('main-screen-exit');
    if(!liteMode.isAvailable('animations')) {
      page?.classList.add('main-screen-exiting');
      return;
    }

    await doubleRaf();
    open && page?.classList.add('main-screen-exiting');
    await pause(200);
  };

  const showApp = async(instantly?: boolean) => {
    page?.classList.remove('main-screen-exiting');
    if(!instantly && liteMode.isAvailable('animations')) {
      await pause(200);
    }

    page?.classList.remove('main-screen-exit');
    releaseAnimations?.();
  };

  // the tabs start again for the slot (isSlotServed): the account is added once they are back, unless the screens were closed before
  let startingAgain = false;
  // back where it was opened from, the focus too, unless what closed it opens something of its own
  const close = async(instantly?: boolean, focusOpener = true) => {
    if(!open) {
      return;
    }

    open = false;
    startingAgain || takeAddAccountAfterStart();
    if(adding === self) adding = undefined;
    listenerSetter.removeAll();
    appNavigationController.removeItem(navigationItem);
    closeOwnOverlays();
    if(authFlow && !instantly) {
      await authFlow.leave();
    }

    authFlow?.dispose();
    cover(false);
    if(focusOpener && Modes.a11y && opener?.isConnected && opener !== document.body) {
      opener.focus({preventScroll: true});
    }

    await showApp(instantly);
  };

  // a newly signed-in account, or one signed in already (a passkey of it): the tab switches behind the screens
  const openAccount = async(to: ActiveAccountNumber) => {
    if(!open || signingIn) {
      return;
    }

    signingIn = true;
    appNavigationController.removeItem(navigationItem);
    // goes with the screens: the switch would hand the focus back to what had it
    blurActiveElement();
    try {
      await hotReloadGuard.switchAccount(to, {underCover: true});
    } finally {
      await close();
    }
  };

  contextMenuController.close();
  cover(true);
  appNavigationController.pushItem(navigationItem);
  // the app's account is switched from elsewhere: the screens go at once, the switch shows its own way
  listenerSetter.add(rootScope)('account_switched', () => {
    signingIn || close(true, false);
  });

  try {
    const [served, state, {mountAuthFlow}] = await Promise.all([
      // the worker's managers of the slot may still hold an account Web A signed out of it: they go, every tab of the
      // worker starts again, and the account is added once the app is back. Asked through its managers for good: what the
      // worker answers late still counts once the screens have closed
      isSlotServed(accountNumber, getAccountManagers(accountNumber), {addAccount: () => open}),
      managers.appStateManager.getState(),
      import('@/pages/mountAuthFlow'),
      hideApp()
    ]);

    if(!open) {
      return;
    }

    if(!served) {
      startingAgain = true;
      close(true);
      return;
    }

    if(page) {
      releaseAnimations = animationIntersector.holdUnder(page);
    }

    // starts where the last sign-in of the slot stopped, but for a web-token import: that belongs to the page opened with
    // it and would route its destination through the app of this account
    const resumed = state.authState;
    const authState: MountAuthFlowState = !resumed || resumed._ === 'authStateSignedIn' || resumed._ === 'authStateSignImport' ?
      STATE_INIT.authState as MountAuthFlowState :
      resumed;

    authFlow = mountAuthFlow(authState, {
      accountNumber,
      managers,
      overApp: true,
      animateEnter: true,
      back: () => close(),
      toIm: async() => {
        await managers.appStateManager.pushToState('authState', {_: 'authStateSignedIn'}).catch(noop);
        await openAccount(accountNumber);
      },
      openAccount
    });
  } catch(err) {
    console.error('add account: the sign-in screens did not open', err);
    close(true);
  }
}
