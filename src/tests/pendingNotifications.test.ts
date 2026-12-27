import {decryptForTest, encryptForTest, fakeEncryptionKey} from '@/tests/helpers/fakeLocalEncryption';
import {clearStored, stored} from '@/tests/helpers/appStorageFake';

vi.mock('@lib/crypto/cryptoMessagePort', async() => (await import('@/tests/helpers/fakeLocalEncryption')).fakeCryptoMessagePort);

import commonStateStorage, {getPendingNotificationsCount, modifyPendingNotifications} from '@lib/commonStateStorage';
import DeferredIsUsingPasscode from '@lib/passcode/deferredIsUsingPasscode';
import EncryptionKeyStore from '@lib/passcode/keyStore';
import pause from '@helpers/schedulers/pause';
import deferred from '@/tests/helpers/deferred';

const KEY = fakeEncryptionKey(0x2b);
const ANOTHER_KEY = fakeEncryptionKey(0x5d);

beforeEach(() => {
  clearStored();
  DeferredIsUsingPasscode.resolveDeferred(true);
  EncryptionKeyStore.save(KEY);
});

test('with the passcode on, the keys are kept encrypted and only their count in the clear', async() => {
  await modifyPendingNotifications(1, (keys) => keys.concat('msg_1_777000_42'));
  await modifyPendingNotifications(1, (keys) => keys.concat('msg_1_777000_43'));

  expect(stored.pendingNotifications).toBeInstanceOf(Uint8Array);
  expect(JSON.stringify(Array.from(stored.pendingNotifications))).not.toContain('777000');
  expect(decryptForTest(stored.pendingNotifications, KEY)).toEqual({1: ['msg_1_777000_42', 'msg_1_777000_43']});
  expect(await getPendingNotificationsCount()).toEqual({1: 2});
});

test('keys left under another passcode\'s key are started anew, and their count with them', async() => {
  stored.pendingNotifications = encryptForTest({1: ['msg_1_777000_42', 'msg_1_777000_43']}, ANOTHER_KEY);
  stored.pendingNotificationsCount = {1: 2};

  await modifyPendingNotifications(1, (keys) => keys.filter((key) => !key.startsWith('msg_1_777000_')));

  expect(await getPendingNotificationsCount()).toEqual({1: 0});
  expect(decryptForTest(stored.pendingNotifications, KEY)).toEqual({1: []});
});

test('with the passcode off, they are kept as they are', async() => {
  DeferredIsUsingPasscode.resolveDeferred(false);
  await modifyPendingNotifications(2, (keys) => keys.concat('msg_2_1_1'));

  expect(stored.pendingNotifications).toEqual({2: ['msg_2_1_1']});
  expect(await getPendingNotificationsCount()).toEqual({2: 1});
});

test('the passcode turned on while they are read: nothing is written of them in the clear', async() => {
  DeferredIsUsingPasscode.resolveDeferred(false);
  const reading = vi.spyOn(commonStateStorage, 'get').mockImplementationOnce(async() => {
    DeferredIsUsingPasscode.resolveDeferred(true);
    return undefined;
  });
  onTestFinished(() => reading.mockRestore());

  expect(await modifyPendingNotifications(1, (keys) => keys.concat('msg_1_777000_42'))).toBe(false);
  expect(stored.pendingNotifications).toBeUndefined();
});

test('a locked client that waits for its key holds up nobody else', async() => {
  EncryptionKeyStore.resetDeferred();
  const clearing = modifyPendingNotifications(1, () => []);
  // locked by another worker as well, before it was unlocked
  EncryptionKeyStore.resetDeferred();
  await pause(20);
  expect((await navigator.locks.query()).held?.map(({name}) => name) ?? []).not.toContain('notificationsCount');

  EncryptionKeyStore.save(KEY);
  await clearing;
});

test('locked before its turn has come, a change is given up and not waited out under the lock', async() => {
  const held = deferred();
  const holding = navigator.locks.request('notificationsCount', () => held.promise);
  const adding = modifyPendingNotifications(1, (keys) => keys.concat('msg_1_777000_42'));
  await pause(20);
  EncryptionKeyStore.resetDeferred();

  held.resolve();
  await holding;
  expect(await adding).toBe(false);
  expect(stored.pendingNotifications).toBeUndefined();
});
