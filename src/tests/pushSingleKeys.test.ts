import {describe, expect, test, vi} from 'vitest';
import '@helpers/peerIdPolyfill';

const mocks = vi.hoisted(() => ({
  isUsingPasscode: vi.fn((): Promise<boolean> => Promise.resolve(false)),
  addEventListener: vi.fn(),
  dispatchEvent: vi.fn(),
  dispatchEventSingle: vi.fn()
}));

vi.mock('@appManagers/appManagersManager', () => ({
  default: {getManagersByAccount: async() => ({1: {appPeersManager: {peerId: 100}}})}
}));
vi.mock('@lib/passcode/deferredIsUsingPasscode', () => ({default: {isUsingPasscode: mocks.isUsingPasscode}}));
vi.mock('@lib/crypto/cryptoMessagePort', () => ({default: {invokeCrypto: async() => new Uint8Array(20)}}));
vi.mock('@lib/accounts/accountController', () => ({default: {get: async() => ({push_key: ''})}}));
vi.mock('@lib/rootScope', () => ({default: mocks}));

import {PushSingleManager} from '@appManagers/pushSingleManager';
import ApiManagerMethods from '@appManagers/apiManagerMethods';
import deferred from '@/tests/helpers/deferred';

describe('the push keys', () => {
  test('are read again after a read failed', async() => {
    const manager = new PushSingleManager();
    mocks.isUsingPasscode.mockImplementationOnce(() => Promise.reject(new Error('storage')));

    await expect(manager.getKeysIdsBase64()).rejects.toThrow('storage');
    await expect(manager.getKeysIdsBase64()).resolves.toHaveLength(1);
  });

  // * the account's key is made with its record
  test('are made anew for a signed in account only once it is recorded', async() => {
    mocks.addEventListener.mockClear();
    const manager = new PushSingleManager();
    const registerAgain = vi.spyOn(manager, 'registerAgain').mockImplementation(() => {});
    const dispatch = (name: string) => {
      mocks.addEventListener.mock.calls.forEach(([listened, listener]) => listened === name && listener());
    };
    mocks.dispatchEvent.mockImplementation(dispatch);
    mocks.dispatchEventSingle.mockImplementation(dispatch);

    const recorded = deferred<void>();
    const signedIn = ApiManagerMethods.prototype.setUser.call({
      appUsersManager: {saveApiUser: () => {}},
      getAccountNumber: () => 1,
      setUserAuth: () => recorded.promise
    } as any, {_: 'user', id: 100, pFlags: {}});
    expect(registerAgain).not.toHaveBeenCalled();

    recorded.resolve();
    await signedIn;
    expect(registerAgain).toHaveBeenCalledTimes(1);
  });
});
