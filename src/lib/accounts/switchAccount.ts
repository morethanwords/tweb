import {unwrap} from 'solid-js/store';
import {MOUNT_CLASS_TO} from '@config/debug';
import Modes from '@config/modes';
import {changeAccount} from '@lib/accounts/changeAccount';
import {createAppURLForAccount} from '@lib/accounts/createAppURLForAccount';
import {endAccountSession, getAccountSwitchingTo, getCurrentAccount, setAccountLocking, setAccountSwitchingTo} from '@lib/accounts/getCurrentAccount';
import AccountController from '@lib/accounts/accountController';
import isSlotServed from '@lib/accounts/slotManagers';
import {getAccountManagers} from '@lib/getProxiedManagers';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import {ActiveAccountNumber} from '@lib/accounts/types';
import apiManagerProxy from '@lib/apiManagerProxy';
import appImManager from '@lib/appImManager';
import appDialogsManager from '@lib/appDialogsManager';
import rootScope from '@lib/rootScope';
import {useAppSettings} from '@stores/appSettings';
import useHasFoldersSidebar from '@stores/foldersSidebar';
import singleInstance from '@lib/singleInstance';
import uiNotificationsManager from '@lib/uiNotificationsManager';
import appSidebarLeft from '@components/sidebarLeft';
import appSidebarRight from '@components/sidebarRight';
import appNavigationController, {NavigationItem} from '@components/appNavigationController';
import appMediaPlaybackController from '@components/appMediaPlaybackController';
import {hasCallInTab} from '@lib/calls/callAccount';
import PopupElement from '@components/popups/indexTsx';
import {AppMediaViewerRtmp} from '@components/mediaViewer/rtmp';
import {closeInAppBrowser} from '@components/browser';
import {forgetPdfFilesOfAccount} from '@components/pdfViewer/files';
import {hideToast} from '@components/toast';
import {closeAllMediaEditors} from '@components/mediaEditor/openEditors';
import {whenTabsDestroyed} from '@components/slider';
import contextMenuController from '@helpers/contextMenuController';
import tooltipController from '@helpers/tooltipController';
import DeferredIsUsingPasscode from '@lib/passcode/deferredIsUsingPasscode';
import {saveEncryptionKeyForHandoff} from '@lib/passcode/keyHandoff';
import getPeerTitle from '@components/wrappers/getPeerTitle';
import {i18n} from '@lib/langPack';
import {forgetBlurs} from '@helpers/blur';
import ChatBackgroundStore from '@lib/chatBackgroundStore';
import liteMode from '@helpers/liteMode';
import pause from '@helpers/schedulers/pause';
import withTimeout from '@helpers/schedulers/withTimeout';
import {doubleRaf} from '@helpers/schedulers';
import noop from '@helpers/noop';
import deferredPromise, {CancellablePromise} from '@helpers/cancellablePromise';
import idleController from '@helpers/idleController';
import {getAppWindow} from '@helpers/appWindow';
import {closeAddAccount, setAppCovered} from '@lib/accounts/addAccount';
import {onAccountSwitchStart} from '@lib/bootSnapshot';
import type AppMediaViewerBase from '@components/mediaViewer/base';

// a save that hangs must not keep the tab between accounts
const CLOSED_SCREENS_SAVE_TIMEOUT = 3000;
const PLACE_OPEN_TIMEOUT = 500;

export type SwitchAccountOptions = {
  // the app is out of sight behind the sign-in screens of the account switched to (see addAccount): its chats need not slide away and back
  underCover?: boolean
};

let switching: Promise<boolean> | undefined;
let lastRequestedTo: ActiveAccountNumber | undefined;

MOUNT_CLASS_TO && (MOUNT_CLASS_TO.switchAccount = (accountNumber: ActiveAccountNumber) => switchAccount(accountNumber));

/**
 * Shows another signed-in account in this tab without reloading it. A call goes on through the switch, its panels with
 * it (see callAccount). A slot nobody is signed in to still takes the reload, as does a switch that fails half-way,
 * rather than leave the tab between two accounts. Switches asked for while one runs follow it in order; the account
 * being switched to asked again is the same switch.
 *
 * Resolves with whether the tab shows the account then: not when the tab reloads into it, nor when the switch is
 * refused - managers of the slot that act for another account (isSlotServed). What is to be opened on the account is
 * not opened then.
 */
export default function switchAccount(accountNumber: ActiveAccountNumber, options?: SwitchAccountOptions) {
  if(switching && lastRequestedTo === accountNumber) {
    return switching;
  }

  lastRequestedTo = accountNumber;
  // where the switch running now goes, and only that one: a queued switch must not make the session it is leaving look like staying (isSessionLeaving)
  if(!switching) {
    setAccountSwitchingTo(accountNumber);
  }

  const promise: Promise<boolean> = (switching ? switching.catch(noop) : Promise.resolve())
  .then(() => {
    setAccountSwitchingTo(accountNumber);
    return _switchAccount(accountNumber, options);
  })
  .finally(() => {
    if(switching === promise) {
      switching = undefined;
      lastRequestedTo = undefined;
      setAccountSwitchingTo(undefined);
    }
  });

  return switching = promise;
}

async function _switchAccount(to: ActiveAccountNumber, options: SwitchAccountOptions = {}) {
  const from = getCurrentAccount();
  if(to === from) {
    return true;
  }

  // the list the last session left of the account it leaves goes now: not to be seen over the next account's, nor pressed on it
  onAccountSwitchStart();

  const accountData = await AccountController.get(to);
  if(!accountData.userId) {
    // the sign-in screen is a page of its own: a call here is not ended for it
    if(hasCallInTab()) {
      changeAccount(to, true);
      return false;
    }

    appImManager.goOffline();
    return reloadIntoAccount(to);
  }

  // the worker's managers of the slot may have been made for an account Web A has put another in place of since: they
  // go, every tab of the worker starts again, this one into the account - nothing is switched through them
  if(!await isSlotServed(to, getAccountManagers(to), {url: createAppURLForAccount(to)})) {
    return false;
  }

  try {
    await switchInPlace(from, to, options);
    return true;
  } catch(err) {
    console.error('account switch failed, reloading into the account', err);
    return await reloadIntoAccount(to);
  }
}

async function switchInPlace(from: ActiveAccountNumber, to: ActiveAccountNumber, {underCover}: SwitchAccountOptions) {
  // in the document before anything changes, or the first announcement is not read
  const announcement = getAnnouncementRegion();

  const screensClosed = closeScreens();
  // the menu the account was picked from has given the focus back to its button by now; rebuilding the screens blurs it, so it is handed back after
  const focused = document.activeElement as HTMLElement;
  await Promise.all([
    !underCover && toggleChatListShown(false),
    screensClosed
  ]);

  appImManager.closeForAccountSwitch(to);
  appDialogsManager.closeForAccountSwitch();

  await apiManagerProxy.switchAccount(to);

  appNavigationController.resetForAccountSwitch(createAppURLForAccount(to), [
    ...PopupElement.POPUPS.filter((popup) => popup.keepOnAccountSwitch).map((popup) => popup.navigationItem),
    AppMediaViewerRtmp.activeInstance?.getNavigationItem()
  ].filter((item): item is NavigationItem => !!item));
  openScreens(from, to);

  if(Modes.a11y && focused?.isConnected && focused !== document.body) {
    focused.focus({preventScroll: true});
  }

  // neither of these is worth a reload if it fails
  underCover || toggleChatListShown(true);
  getPeerTitle({peerId: rootScope.myId, plainText: true}).then((name) => {
    announcement.replaceChildren(i18n('MultiAccount.Switched', [name]));
  }, noop);
}

/** The screens of the account the tab has now, everything it had of one before let go of */
function openScreens(from: ActiveAccountNumber, to: ActiveAccountNumber) {
  rootScope.dispatchEventSingle('account_switched', {from, to});
  rootScope.dispatchEventSingle('premium_toggle', rootScope.premium);
  rootScope.dispatchEventSingle('notification_count_update');
  uiNotificationsManager.onAccountSwitch(to);
  singleInstance.onAccountSwitch();

  appImManager.openAfterAccountSwitch();
  appDialogsManager.openAfterAccountSwitch();
  appSidebarLeft.initNavigation();
}

/** Whether the app can be closed behind the lock screen and opened again in this page. The rest takes the reload: a switch under way, a call (it goes on the worker, which is about to go), a tab given up for another one, the client out in its Picture-in-Picture window (closed, it would take the lock screen with it) */
export function canCloseForLock() {
  return !!appImManager.chat &&
    !switching &&
    getAccountSwitchingTo() === undefined &&
    !hasCallInTab() &&
    !singleInstance.deactivatedReason &&
    getAppWindow() === window;
}

let closedForLock: {
  places: ReturnType<typeof appImManager.closeForLock>,
  navigationItem: NavigationItem,
  opened: CancellablePromise<boolean>
} | undefined;

/**
 * Closes the app behind the lock screen: the screens go as they do in a switch, what they held of the account with them,
 * and the session is over till `openAfterLock`. A switch asked for meanwhile waits for that. False when only the reload is left
 */
export async function closeForLock() {
  closeAddAccount(true);
  const opened = deferredPromise<boolean>();
  switching = opened;
  setAccountLocking(true);
  setAppCovered(true);
  uiNotificationsManager.closeForLock();

  const managers = bindManagersToSession(rootScope.managers);
  const paidSent = Promise.allSettled(appImManager.sendPendingPaid());
  const areScreensClosed = await closeScreens();
  // the worker goes right after: what is sent and typed has to be the server's by then, the text a closed popup has given back too
  await withTimeout(Promise.allSettled([
    // * of all accounts: one switched from may be sending still
    paidSent.then(() => managers.all.appMessagesManager.whenSent()),
    ...appImManager.chats.map(({input}) => input?.saveDraftOnLeaving())
  ]), CLOSED_SCREENS_SAVE_TIMEOUT);

  // a viewer's animation stands still in a tab out of sight, with what it shows; or a call has rung meanwhile
  if(!areScreensClosed || hasCallInTab()) return false;

  const accountNumber = getCurrentAccount();
  const places = appImManager.closeForLock();
  appSidebarRight.replaceSharedMediaTab();
  appDialogsManager.closeForLock();
  appNavigationController.resetForAccountSwitch(createAppURLForAccount(accountNumber));

  // a popup to the app: its shortcuts and Back stay off as under one
  const navigationItem: NavigationItem = {type: 'popup', onPop: () => false, onEscape: () => false};
  appNavigationController.pushItem(navigationItem);
  closedForLock = {places, navigationItem, opened};

  endAccountSession();
  setAccountLocking(false);
  singleInstance.onLock();
  apiManagerProxy.forgetAccounts();
  forgetBlurs();
  ChatBackgroundStore.setCachedWallPapers(undefined);
  idleController.dropFocusWaits();
  announcementRegion?.replaceChildren();
  rootScope.dispatchEventSingle('account_switched', {from: accountNumber, to: accountNumber});
  return true;
}

/** The account's data is in again (`apiManagerProxy.openAfterLock`): the app opens where it was */
export async function openAfterLock() {
  const {places, navigationItem, opened} = closedForLock!;
  closedForLock = undefined;
  appNavigationController.removeItem(navigationItem);
  setAppCovered(false);

  // what only the start takes from the settings: a tab of another worker may have changed them since
  const [appSettings] = useAppSettings();
  appMediaPlaybackController.setPlaybackParams(unwrap(appSettings.playbackParams));
  useHasFoldersSidebar()[1](!!appSettings.tabsInSidebar);

  const accountNumber = getCurrentAccount();
  openScreens(accountNumber, accountNumber);
  singleInstance.onUnlock();
  uiNotificationsManager.openAfterLock();

  if(switching === opened) switching = undefined;
  opened.resolve(true);
  // seen once the chat is there, but not kept behind the lock screen by one that is slow to come
  await withTimeout(appImManager.openAfterLock(places).catch(noop), PLACE_OPEN_TIMEOUT);
}

async function reloadIntoAccount(accountNumber: ActiveAccountNumber) {
  // the reloaded tab has to find the passcode key again, unless another tab is there to hand it over
  if(await DeferredIsUsingPasscode.isUsingPasscode() && apiManagerProxy.getOpenTabsCount() <= 1) {
    await saveEncryptionKeyForHandoff();
  }

  changeAccount(accountNumber);
  return false;
}

async function toggleChatListShown(shown: boolean) {
  const element = appSidebarLeft.sidebarEl.querySelector<HTMLElement>('.sidebar-slider');
  if(!element) {
    return;
  }

  if(!liteMode.isAvailable('animations')) {
    element.classList.remove('chatlist-exit', 'chatlist-exiting');
    return;
  }

  if(!shown) {
    element.classList.add('chatlist-exit');
    await doubleRaf();
    element.classList.add('chatlist-exiting');
  } else {
    element.classList.remove('chatlist-exiting');
  }

  await pause(200);
  shown && element.classList.remove('chatlist-exit');
}

// nothing a screen reader is on changes with the switch (the list does), so it is told
let announcementRegion: HTMLElement | undefined;
function getAnnouncementRegion() {
  if(!announcementRegion) {
    announcementRegion = document.createElement('span');
    announcementRegion.className = 'sr-only';
    announcementRegion.setAttribute('role', 'status');
    appSidebarLeft.sidebarEl.append(announcementRegion);
  }

  announcementRegion.replaceChildren();
  return announcementRegion;
}

/** Settles once what the screens saved on their way out has reached the account they belong to. False when some are not closed in time */
function closeScreens() {
  const overlaysClosed = closeOverlays();
  appSidebarRight.closeAllTabs();
  appSidebarRight.hide();
  appSidebarLeft.closeEverythingInside();
  // a closed tab or popup saves what it edited as it is destroyed, after its close transition: that has to reach this
  // account, so the account stays until those are settled (a popup's own tabs close after the popup)
  return withTimeout(overlaysClosed.then(whenTabsDestroyed).then(() => true), CLOSED_SCREENS_SAVE_TIMEOUT, false);
}

/** All but a call's panels, which belong to the call's account. Settles once the overlays are closed and the popups disposed, with what they saved on their way out. */
function closeOverlays() {
  contextMenuController.close();
  closeDropdowns();
  tooltipController.closeAll();
  hideToast();
  const browserClosed = closeInAppBrowser();
  forgetPdfFilesOfAccount(); // and its PDFs' tabs of their own, which the browser's closing leaves
  appMediaPlaybackController.resetForAccountSwitch();
  const animatedOverlaysClosed = closeAnimatedOverlays();
  // before the popups: an editor reports its closing to the popup it was opened from
  closeAllMediaEditors();

  return Promise.all([
    animatedOverlaysClosed,
    browserClosed,
    ...PopupElement.POPUPS.filter((popup) => !popup.keepOnAccountSwitch).map((popup) => popup.destroy())
  ]);
}

// a dropdown (one standing on its own too, the emoji status picker) is closed the way Escape closes it: it holds the previous account's managers, and the navigation reset would only drop its Escape
function closeDropdowns() {
  let dropdown: ReturnType<typeof appNavigationController.findItemByType>;
  while((dropdown = appNavigationController.findItemByType('dropdown'))) {
    appNavigationController.removeItem(dropdown.item);
    dropdown.item.onPop(false);
  }
}

// the media viewer and the stories refuse to close mid-animation (opening, paging; the stories before their first one
// shows): they close once it is over, or at once if nothing has shown. A live stream's viewer stays, as a call's panel does
function closeAnimatedOverlays() {
  const mediaViewer: AppMediaViewerBase<any, any, any> = (window as any).appMediaViewer;
  const stories = appNavigationController.findItemByType('stories')?.item;
  stories && appNavigationController.removeItem(stories);
  return Promise.all([
    stories?.closeOutright?.().catch(noop),
    !(mediaViewer instanceof AppMediaViewerRtmp) && mediaViewer?.closeWhenIdle().catch(noop)
  ]);
}
