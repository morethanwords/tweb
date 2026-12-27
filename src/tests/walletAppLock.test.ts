// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import rootScope from '@lib/rootScope';
import WalletSession from '@lib/wallet/walletSession';

vi.mock('@lib/apiManagerProxy', () => ({default: {}}));

test('the wallet\'s keys go with the client\'s lock, of every account it was opened for', () => {
  const opened = [1, 2].map((userId) => WalletSession.get(userId as UserId));
  opened.forEach(({vault}) => (vault as any).setDeviceKey({} as CryptoKey, 'id', 0));
  const words = ['one', 'two'];
  (opened[0] as any).preparedRotation = {words};
  (opened[1] as any).parkedFunds.set('address', Promise.resolve({}));
  expect(opened.map(({vault}) => vault.isUnlocked())).toEqual([true, true]);

  rootScope.dispatchEventSingle('app_locked');
  expect(opened.map(({vault}) => vault.isUnlocked())).toEqual([false, false]);
  expect((opened[0] as any).preparedRotation).toBeUndefined();
  expect(words).toEqual(['', '']);
  expect((opened[1] as any).parkedFunds.size).toBe(0);
});
