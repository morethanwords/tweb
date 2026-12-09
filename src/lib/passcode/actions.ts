import bytesCmpConstTime from '@helpers/bytes/bytesCmpConstTime';
import noop from '@helpers/noop';

import AccountController from '@lib/accounts/accountController';
import {getCurrentAccount} from '@lib/accounts/getCurrentAccount';
import commonStateStorage, {type PasscodeStorageValue} from '@lib/commonStateStorage';
import CacheStorageController from '@lib/files/cacheStorage';
import {useLockScreenHotReloadGuard} from '@lib/solidjs/hotReloadGuard';

import DeferredIsUsingPasscode from '@lib/passcode/deferredIsUsingPasscode';
import EncryptionKeyStore, {exportEncryptionKey, type EncryptionKeyBytes} from '@lib/passcode/keyStore';
import {createEncryptionArtifactsForPasscode, deriveEncryptionKey, hashPasscode} from '@lib/passcode/utils';
import {isWalletReleased} from '@lib/wallet/release';
import {whileTurningPasscodeOn} from '@lib/bootSnapshot/lock';
import {rewrapWalletStorageKey, sealWalletStorage, unsealWalletStorageKey} from '@lib/wallet/vault';

export type PasscodeActions = ReturnType<typeof usePasscodeActions>;

export function usePasscodeActions() {
  const {rootScope, apiManagerProxy} = useLockScreenHotReloadGuard();
  // * the service worker is told what the tab and the worker are, when there is one (`tellServiceWorker`): the app runs
  // * without it (none in the browser, ?noServiceWorker=1, its registration failed), and every step below has to go
  // * through all the same


  async function disableCacheStorages() {
    CacheStorageController.temporarilyToggle(false);
    await apiManagerProxy.invoke('toggleCacheStorage', false);
    await apiManagerProxy.tellServiceWorker('toggleCacheStorage', false);
  }

  async function enableCacheStorages() {
    CacheStorageController.temporarilyToggle(true);
    await apiManagerProxy.invoke('toggleCacheStorage', true);
    await apiManagerProxy.tellServiceWorker('toggleCacheStorage', true);
  }

  async function clearCacheStorages() {
    await CacheStorageController.clearEncryptableStorages();

    CacheStorageController.resetOpenEncryptableCacheStorages();
    await Promise.all([
      apiManagerProxy.invoke('resetEncryptableCacheStorages', void 0),
      apiManagerProxy.tellServiceWorker('resetEncryptableCacheStorages', void 0)
    ]);
  }

  // * the worker turns the setting on as it moves the accounts, and off once they are in the clear (`whilePasscodeStays`)
  function toggleInWorker(isUsingPasscode: boolean, encryptionKey?: EncryptionKeyBytes, toStore?: PasscodeStorageValue) {
    return apiManagerProxy.changePasscodeInWorker(() => apiManagerProxy.invoke('toggleUsingPasscode', {
      isUsingPasscode,
      encryptionKey,
      toStore,
      accountNumber: getCurrentAccount()
    })).catch(async(error: ApiError) => {
      // * not made (made already, from another tab, say): the caches paused for it go on
      if(error?.type === 'CANCELED') await enableCacheStorages();
      throw error;
    });
  }

  // * what checks the passcode, kept to be read before it is entered, and the key it opens
  async function createArtifacts(passcode: string) {
    const {verificationHash, verificationSalt, encryptionSalt, encryptionKey} =
      await createEncryptionArtifactsForPasscode(passcode);
    const toStore: PasscodeStorageValue = {verificationHash, verificationSalt, encryptionSalt};
    return {toStore, encryptionKey};
  }

  function enablePasscode(passcode: string) {
    // * the chat lists kept in the clear for a quick start go before anything is asked of the worker, and none is
    // * written, in any tab, while the passcode goes on - nor while the worker still encrypts should this tab close
    return whileTurningPasscodeOn(() => turnPasscodeOn(passcode));
  }

  async function turnPasscodeOn(passcode: string) {
    const {toStore, encryptionKey} = await createArtifacts(passcode);
    passcode = ''; // forget

    await disableCacheStorages();
    await clearCacheStorages();

    // * what checks it is written by the worker, with the change, once it takes it: written here before, it stayed
    // * when the change was refused (another worker's went first), in place of that one's
    await toggleInWorker(true, await exportEncryptionKey(encryptionKey), toStore);
    // * as the worker wrote it, for this tab's reads
    await commonStateStorage.set({passcode: toStore}, true);

    // The session storage should first get encrypted in the mtproto worker, then we can use start using the encrypted proxy here
    DeferredIsUsingPasscode.resolveDeferred(true);
    EncryptionKeyStore.save(encryptionKey);

    // * the worker answers once the accounts are encrypted and written: the plain copy of their keys goes now, never
    // * before - and not after a step below either, which may not finish (the tab closed, the service worker failed),
    // * leaving it in localStorage, where nothing removes it with the passcode on until the next start
    // * (`AccountController.removeLegacyCopyBehindPasscode`)
    await AccountController.updateStorageForLegacy(null);

    // * what the wallet keeps on the device (a failure is retried at the next unlock)
    if(isWalletReleased()) await sealWalletStorage(encryptionKey, isPasscodeOn).catch(noop);

    await apiManagerProxy.tellServiceWorker('toggleUsingPasscode', {type: 'full', isUsingPasscode: true, encryptionKey});

    rootScope.dispatchEvent('toggle_using_passcode', true);

    await enableCacheStorages();
  }

  // * as stored: in this tab it may have changed since (another tab turned it off)
  async function isPasscodeOn() {
    return !!(await commonStateStorage.get('passcode', false));
  }

  async function isMyPasscode(passcode: string) {
    const passcodeData = await commonStateStorage.get('passcode', false);
    if(!passcodeData?.verificationHash || !passcodeData?.verificationSalt) return false;

    const hashed = await hashPasscode(passcode, passcodeData.verificationSalt);
    passcode = ''; // forget

    return bytesCmpConstTime(hashed, passcodeData.verificationHash);
  }

  async function disablePasscode() {
    // * the key the wallet's records are sealed under goes into the clear first, and nothing goes on if it fails: the
    // * passcode's key, the only one that opens it, is about to go
    if(isWalletReleased()) {
      return unsealWalletStorageKey(await EncryptionKeyStore.get(), turnPasscodeOff);
    }

    return turnPasscodeOff();
  }

  async function turnPasscodeOff() {
    await disableCacheStorages();
    await clearCacheStorages();

    await toggleInWorker(false);
    await apiManagerProxy.tellServiceWorker('toggleUsingPasscode', {type: 'full', isUsingPasscode: false});

    EncryptionKeyStore.save(null);
    DeferredIsUsingPasscode.resolveDeferred(false);
    rootScope.dispatchEvent('toggle_using_passcode', false);

    await enableCacheStorages();

    await commonStateStorage.delete('passcode');

    // * the reverse of the strip `enablePasscode` does
    await AccountController.updateStorageForLegacy(await AccountController.get(1));
  }

  /**
   * Note: Re-encrypts everything with a different hash even if the passcode is the same
   */
  async function changePasscode(passcode: string) {
    const {toStore, encryptionKey} = await createArtifacts(passcode);
    passcode = ''; // forget

    const change = async() => {
      await disableCacheStorages();
      await clearCacheStorages();

      const exportedKey = await exportEncryptionKey(encryptionKey);
      await apiManagerProxy.changePasscodeInWorker(() => apiManagerProxy.invoke('changePasscode', {
        toStore,
        encryptionKey: exportedKey
      }));
      await apiManagerProxy.tellServiceWorker('saveEncryptionKey', encryptionKey);

      EncryptionKeyStore.save(encryptionKey);

      await enableCacheStorages();
      // Just to set local cache, not really needed)
      await commonStateStorage.set({
        passcode: toStore
      }, true);
    };

    // * the key the wallet's records are sealed under, under both passcodes until the change is through: whichever
    // * way it ends, one of them opens it
    return isWalletReleased() ? rewrapWalletStorageKey(() => EncryptionKeyStore.get(), encryptionKey, change) : change();
  }

  /**
   * Warning! don't call on an unverified password
   */
  async function unlockWithPasscode(passcode: string) {
    const passcodeData = await commonStateStorage.get('passcode', false);
    if(!passcodeData?.encryptionSalt) throw new Error('No encryption salt found in storage');

    const encryptionKey = await deriveEncryptionKey(passcode, passcodeData.encryptionSalt);
    passcode = ''; // forget;

    EncryptionKeyStore.save(encryptionKey);
    await apiManagerProxy.invoke('saveEncryptionKey', await exportEncryptionKey(encryptionKey));
    // Make sure we resolve the DeferredIsUsingPasscode as there is no storage available in SW to get the value
    await apiManagerProxy.tellServiceWorker('toggleUsingPasscode', {type: 'full', isUsingPasscode: true, encryptionKey});

    apiManagerProxy.invokeVoid('toggleLockOthers', false);

    // * what the wallet stored in the clear meanwhile (turning the passcode on stopped half way, the key went into the
    // * clear for a passcode that was not turned off after all) is sealed now
    if(isWalletReleased()) sealWalletStorage(encryptionKey, isPasscodeOn).catch(noop);
  }

  return {
    enablePasscode,
    isMyPasscode,
    disablePasscode,
    changePasscode,
    unlockWithPasscode
  };
}
