import bytesCmpConstTime from '@helpers/bytes/bytesCmpConstTime';
import makeError from '@helpers/makeError';
import noop from '@helpers/noop';

import AccountController from '@lib/accounts/accountController';
import {getCurrentAccount} from '@lib/accounts/getCurrentAccount';
import commonStateStorage, {type PasscodeStorageValue} from '@lib/commonStateStorage';
import CacheStorageController from '@lib/files/cacheStorage';
import {getMainWorkerName} from '@lib/mainWorker/startMainWorker';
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
  // the app runs without the service worker (none in the browser, ?noServiceWorker=1, registration failed): every step below has to go through all the same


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

  function changeInWorker(invoke: () => Promise<unknown>) {
    return apiManagerProxy.changePasscodeInWorker(invoke).catch(async(error: ApiError) => {
      if(error?.type === 'CANCELED') await enableCacheStorages();
      throw error;
    });
  }

  function toggleInWorker(isUsingPasscode: boolean, encryptionKey?: EncryptionKeyBytes, toStore?: PasscodeStorageValue) {
    return changeInWorker(() => apiManagerProxy.invoke('toggleUsingPasscode', {
      isUsingPasscode,
      encryptionKey,
      toStore,
      accountNumber: getCurrentAccount()
    }));
  }

  async function createArtifacts(passcode: string) {
    const {verificationHash, verificationSalt, encryptionSalt, encryptionKey} =
      await createEncryptionArtifactsForPasscode(passcode);
    const toStore: PasscodeStorageValue = {verificationHash, verificationSalt, encryptionSalt};
    return {toStore, encryptionKey};
  }

  function enablePasscode(passcode: string) {
    // the chat lists kept in the clear for a quick start go before anything is asked of the worker, and none is written, in any tab, while the passcode goes on
    return whileTurningPasscodeOn(() => turnPasscodeOn(passcode));
  }

  async function turnPasscodeOn(passcode: string) {
    const {toStore, encryptionKey} = await createArtifacts(passcode);
    passcode = '';

    await disableCacheStorages();
    await clearCacheStorages();

    // what checks it is written by the worker with the change: written here before, it stayed when the change was refused (another worker's went first), in place of that one's
    await toggleInWorker(true, await exportEncryptionKey(encryptionKey), toStore);
    await commonStateStorage.set({passcode: toStore}, true);

    // The session storage should first get encrypted in the mtproto worker, then we can use start using the encrypted proxy here
    DeferredIsUsingPasscode.resolveDeferred(true);
    EncryptionKeyStore.save(encryptionKey);

    // the plain copy of the accounts' keys goes once the worker answers, never before, and not after a step below either, which may not finish and would leave it in localStorage (`AccountController.removeLegacyCopyBehindPasscode`)
    await AccountController.updateStorageForLegacy(null);

    if(isWalletReleased()) await sealWalletStorage(encryptionKey, isPasscodeOn).catch(noop);

    await apiManagerProxy.tellServiceWorker('toggleUsingPasscode', {type: 'full', isUsingPasscode: true, encryptionKey});

    rootScope.dispatchEvent('toggle_using_passcode', true);

    await enableCacheStorages();
  }

  async function isPasscodeOn() {
    return !!(await commonStateStorage.get('passcode', false));
  }

  async function isMyPasscode(passcode: string) {
    const passcodeData = await commonStateStorage.get('passcode', false);
    if(!passcodeData?.verificationHash || !passcodeData?.verificationSalt) return false;

    const hashed = await hashPasscode(passcode, passcodeData.verificationSalt);
    passcode = '';

    return bytesCmpConstTime(hashed, passcodeData.verificationHash);
  }

  async function disablePasscode() {
    // the key the wallet's records are sealed under goes into the clear first, and nothing goes on if it fails: the passcode's key, the only one that opens it, is about to go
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

    await AccountController.updateStorageForLegacy(await AccountController.get(1));
  }

  /** Re-encrypts everything with a different hash even if the passcode is the same */
  async function changePasscode(passcode: string) {
    const {toStore, encryptionKey} = await createArtifacts(passcode);
    passcode = '';

    const change = async() => {
      await disableCacheStorages();
      await clearCacheStorages();

      const exportedKey = await exportEncryptionKey(encryptionKey);
      await changeInWorker(() => apiManagerProxy.invoke('changePasscode', {
        toStore,
        encryptionKey: exportedKey
      }));
      await apiManagerProxy.tellServiceWorker('saveEncryptionKey', encryptionKey);

      EncryptionKeyStore.save(encryptionKey);

      await enableCacheStorages();
      await commonStateStorage.set({
        passcode: toStore
      }, true);
    };

    // the key the wallet's records are sealed under, under both passcodes until the change is through: whichever way it ends, one of them opens it
    return isWalletReleased() ? rewrapWalletStorageKey(async() => {
      const currentKey = await EncryptionKeyStore.get();
      if(!currentKey) throw new Error('PASSCODE_DISABLED');
      return currentKey;
    }, encryptionKey, change) : change();
  }

  /**
   * Warning! don't call on an unverified password
   */
  async function unlockWithPasscode(passcode: string) {
    // a lock of another worker of the site that comes meanwhile is not this passcode's to undo
    const lock = getMainWorkerName();
    const checkLock = () => {
      if(getMainWorkerName() !== lock) throw makeError('CANCELED');
    };

    const passcodeData = await commonStateStorage.get('passcode', false);
    if(!passcodeData?.encryptionSalt) throw new Error('No encryption salt found in storage');

    const encryptionKey = await deriveEncryptionKey(passcode, passcodeData.encryptionSalt);
    passcode = '';

    const exportedKey = await exportEncryptionKey(encryptionKey);
    checkLock();
    EncryptionKeyStore.save(encryptionKey);
    await apiManagerProxy.invoke('saveEncryptionKey', exportedKey);
    // Make sure we resolve the DeferredIsUsingPasscode as there is no storage available in SW to get the value
    await apiManagerProxy.tellServiceWorker('toggleUsingPasscode', {type: 'full', isUsingPasscode: true, encryptionKey});
    checkLock();

    apiManagerProxy.invokeVoid('toggleLockOthers', false);

    // Retry on unlock if a passcode change stopped before sealing the wallet data left in the clear.
    if(isWalletReleased()) sealWalletStorage(encryptionKey, isPasscodeOn).catch(noop);
  }

  const whole = <Args extends any[]>(change: (...args: Args) => Promise<unknown>) => {
    return (...args: Args) => apiManagerProxy.whilePasscodeChanges(() => change(...args));
  };

  return {
    enablePasscode: whole(enablePasscode),
    isMyPasscode,
    disablePasscode: whole(disablePasscode),
    changePasscode: whole(changePasscode),
    unlockWithPasscode
  };
}
