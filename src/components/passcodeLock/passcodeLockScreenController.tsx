import {render} from 'solid-js/web';
import {getOverlayRoot} from '@helpers/appWindow';

import appNavigationController from '@components/appNavigationController';
import {MOUNT_CLASS_TO} from '@config/debug';
import deferredPromise, {CancellablePromise} from '@helpers/cancellablePromise';
import noop from '@helpers/noop';
import {doubleRaf} from '@helpers/schedulers';
import pause from '@helpers/schedulers/pause';
import apiManagerProxy from '@lib/apiManagerProxy';
import {takeEncryptionKeyHandoff} from '@lib/passcode/keyHandoff';
import EncryptionKeyStore, {importEncryptionKey} from '@lib/passcode/keyStore';
import sessionStorage from '@lib/sessionStorage';
import rootScope from '@lib/rootScope';
import StaticUtilityClass from '@lib/staticUtilityClass';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';


export default class PasscodeLockScreenController extends StaticUtilityClass {
  private static mountedElement: HTMLDivElement | undefined;
  private static dispose?: () => void;
  private static isLocking?: boolean;
  private static isUnlocking?: boolean;

  private static appStartupDeferred: CancellablePromise<void> | undefined = deferredPromise<void>();

  private static isLocked?: boolean;
  private static savedHash: string = '';

  public static getIsLocked() {
    return this.isLocked;
  }

  private static async tryGetStoredEncryptionHash() {
    const storedBase64Key = takeEncryptionKeyHandoff();

    if(storedBase64Key) {
      const isValid = typeof storedBase64Key === 'string';
      if(!isValid) return false;

      const keyAsBuffer = new Uint8Array(atob(storedBase64Key).split('').map(c => c.charCodeAt(0)));
      const importedKey = await importEncryptionKey(keyAsBuffer);
      if(!await sessionStorage.isEncryptedWith(importedKey)) return false;

      await apiManagerProxy.invoke('saveEncryptionKey', keyAsBuffer);
      EncryptionKeyStore.save(importedKey);
      // The service worker may have been told the state before the key was taken: without it, it holds every notification click as locked.
      // Not awaited: the app's start must not depend on the service worker answering.
      apiManagerProxy.tellServiceWorker('toggleUsingPasscode', {type: 'full', isUsingPasscode: true, encryptionKey: importedKey}).catch(noop);

      return true;
    }

    return false;
  }

  private static async checkLockState(isLockedCallback: () => Promise<void>) {
    const hasStoredEncryptionHash = await this.tryGetStoredEncryptionHash();

    const isLocked = hasStoredEncryptionHash ?
      false :
      await apiManagerProxy.invoke('isLocked', undefined);

    this.isLocked = isLocked;

    if(isLocked) {
      await isLockedCallback();
      await this.lock();
    } else {
      this.appStartupDeferred?.resolve();
      this.appStartupDeferred = undefined;
    }
  }

  public static async waitForUnlock(isLockedCallback: () => Promise<void>) {
    this.checkLockState(isLockedCallback);
    await this.appStartupDeferred;
    this.isLocked = false;
  }

  public static async lockOtherTabs() {
    await apiManagerProxy.invoke('toggleLockOthers', true);
  }

  public static async lock(fromLockIcon?: HTMLElement | boolean, onAnimationEnd?: () => void) {
    if((this.mountedElement && this.isLocked) || this.isLocking) return;
    this.isLocking = true;

    this.isLocked = true;
    // * locked again while the app was being opened behind the screen: that unlock is over
    this.isUnlocking = false;
    rootScope.dispatchEventSingle('app_locked');

    if(this.appStartupDeferred) {
      this.savedHash = window.location.hash;
      window.location.hash = '';
    }

    const shouldAnimateIn = !!fromLockIcon;

    const lockScreenImport = Promise.all([
      import('./passcodeLockScreen'),
      import('@lib/solidjs/lockScreenHotReloadGuardProvider')
    ]);

    try {
      await Promise.race([pause(100), lockScreenImport]);
    } finally {
      this.isLocking = false;
    }

    const {mountedElement: previousElement, dispose: disposePrevious} = this;
    this.dispose = undefined;
    const mountedElement = this.mountedElement = document.createElement('div');
    mountedElement.classList.add('passcode-lock-screen');


    const clonedLockIcon = fromLockIcon instanceof HTMLElement ? this.cloneLockIcon(fromLockIcon) : undefined;
    if(clonedLockIcon) mountedElement.append(clonedLockIcon);

    if(shouldAnimateIn) {
      mountedElement.classList.add('passcode-lock-screen--hidden');
    }
    getOverlayRoot().append(mountedElement);
    // with the passcode entered in it
    disposePrevious?.();
    previousElement?.remove();

    const [{default: PasscodeLockScreen}, {default: LockScreenHotReloadGuardProvider}] = await lockScreenImport;
    if(this.mountedElement !== mountedElement) return;

    this.dispose = render(() => (
      <LockScreenHotReloadGuardProvider>
        <PasscodeLockScreen
          onUnlock={() => this.unlock()}
          fromLockIcon={clonedLockIcon}
          onAnimationEnd={onAnimationEnd}
        />
      </LockScreenHotReloadGuardProvider>
    ), mountedElement);

    if(shouldAnimateIn) {
      doubleRaf().then(async() => {
        this.mountedElement?.classList.remove('passcode-lock-screen--hidden');

        if(!clonedLockIcon) pause(200).then(() => {
          onAnimationEnd?.();
        });
      });
    }
  }

  private static cloneLockIcon(icon: HTMLElement) {
    const clonedLockIcon = icon.cloneNode(true) as HTMLElement;
    clonedLockIcon.classList.add('passcode-lock-screen__animated-lock-icon');

    const rect = icon.getBoundingClientRect();

    clonedLockIcon.style.setProperty('--x', (rect.left + rect.width / 2) + 'px');
    clonedLockIcon.style.setProperty('--y', (rect.top + rect.height / 2) + 'px');

    return clonedLockIcon;
  }

  /** The app closed as the client was locked is opened again behind the lock screen. False when the page starts again instead */
  private static async openAfterLock() {
    try {
      if(await apiManagerProxy.openAfterLock()) {
        await hotReloadGuard.openAfterLock();
        return true;
      }
    } catch(err) {
      console.error('the app could not be opened after the lock', err);
    }

    apiManagerProxy.startAgainUnlocked();
    return false;
  }

  public static async unlock() {
    // * the tab the passcode is entered in is told by the worker too
    if(this.isUnlocking) return;
    if(apiManagerProxy.isLockedInPlace()) {
      this.isUnlocking = true;
      // * from here on, or a lock asked for meanwhile is taken for the one there is
      this.isLocked = false;
      // * not opened, the page is on its way to start again, however many more tell it
      if(!await this.openAfterLock() || this.isLocked) return;
      this.isUnlocking = false;
    }

    const element = this.mountedElement;
    this.mountedElement = undefined;
    const {dispose} = this;
    this.dispose = undefined;

    this.isLocked = false;
    if(this.savedHash) {
      appNavigationController.overrideHash(this.savedHash, true);
      this.savedHash = '';
    }

    if(element) (async() => {
      element.style.setProperty('transition-time', '.12s');
      await pause(120);

      const next = async() => {
        await pause(250);
        element.classList.add('passcode-lock-screen--hidden');
        await pause(120);

        dispose?.();
        element?.remove();
      };

      if(document.startViewTransition) document.startViewTransition(next);
      else next();
    })();

    this.appStartupDeferred?.resolve();
    this.appStartupDeferred = undefined;
  }
}

MOUNT_CLASS_TO['PasscodeLockScreenControler'] = PasscodeLockScreenController;

apiManagerProxy.onToggleLock = (isLocked) => {
  return isLocked ? PasscodeLockScreenController.lock() : PasscodeLockScreenController.unlock();
};
