/*
 * The keys the push worker tells apart pushes of the signed-in accounts by are read once and kept. A read that
 * failed must not be kept: every ping and every registration asks for the keys again.
 */
import {describe, expect, test, vi} from 'vitest';
import '@helpers/peerIdPolyfill';
import noop from '@helpers/noop';

const mocks = vi.hoisted(() => ({
  isUsingPasscode: vi.fn((): Promise<boolean> => Promise.resolve(false))
}));

vi.mock('@appManagers/appManagersManager', () => ({
  default: {getManagersByAccount: async() => ({1: {appPeersManager: {peerId: 100}}})}
}));
vi.mock('@lib/passcode/deferredIsUsingPasscode', () => ({default: {isUsingPasscode: mocks.isUsingPasscode}}));
vi.mock('@lib/crypto/cryptoMessagePort', () => ({default: {invokeCrypto: async() => new Uint8Array(20)}}));
vi.mock('@lib/accounts/accountController', () => ({default: {get: async() => ({push_key: ''})}}));
vi.mock('@lib/rootScope', () => ({default: {addEventListener: noop}}));

import {PushSingleManager} from '@appManagers/pushSingleManager';

describe('the push keys', () => {
  test('are read again after a read failed', async() => {
    const manager = new PushSingleManager();
    mocks.isUsingPasscode.mockImplementationOnce(() => Promise.reject(new Error('storage')));

    await expect(manager.getKeysIdsBase64()).rejects.toThrow('storage');
    await expect(manager.getKeysIdsBase64()).resolves.toHaveLength(1);
  });
});
