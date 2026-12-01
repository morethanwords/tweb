// The notifications not read yet are shared by the tabs through the store the settings are in, which is read before the
// passcode is entered: with the passcode on, their keys (which name the chats and the messages) are kept encrypted and
// only how many there are is in the clear.
//
// The key is fake: it xors the payload.

import {decryptForTest, encryptForTest, fakeEncryptionKey} from '@/tests/helpers/fakeLocalEncryption';

// * the store the settings are in, as its database keeps it
const common = vi.hoisted(() => ({stored: {} as Record<string, any>}));
vi.mock('@lib/storage', () => ({
  default: class {
    async get(key: string) {
      return common.stored[key];
    }

    async set(values: Record<string, any>) {
      Object.assign(common.stored, values);
    }
  }
}));
vi.mock('@lib/crypto/cryptoMessagePort', async() => (await import('@/tests/helpers/fakeLocalEncryption')).fakeCryptoMessagePort);

import {getPendingNotificationsCount, modifyPendingNotifications} from '@lib/commonStateStorage';
import DeferredIsUsingPasscode from '@lib/passcode/deferredIsUsingPasscode';
import EncryptionKeyStore from '@lib/passcode/keyStore';

const KEY = fakeEncryptionKey(0x2b);
const ANOTHER_KEY = fakeEncryptionKey(0x5d);

beforeEach(() => {
  common.stored = {};
  DeferredIsUsingPasscode.resolveDeferred(true);
  EncryptionKeyStore.save(KEY);
});

test('with the passcode on, the keys are kept encrypted and only their count in the clear', async() => {
  await modifyPendingNotifications(1, (keys) => keys.concat('msg_1_777000_42'));
  await modifyPendingNotifications(1, (keys) => keys.concat('msg_1_777000_43'));

  expect(common.stored.pendingNotifications).toBeInstanceOf(Uint8Array);
  expect(JSON.stringify(Array.from(common.stored.pendingNotifications))).not.toContain('777000');
  expect(decryptForTest(common.stored.pendingNotifications, KEY)).toEqual({1: ['msg_1_777000_42', 'msg_1_777000_43']});
  expect(await getPendingNotificationsCount()).toEqual({1: 2});
});

test('keys left under another passcode\'s key are started anew, and their count with them', async() => {
  // * written by a tab that still had the key of before, when the passcode was being changed
  common.stored.pendingNotifications = encryptForTest({1: ['msg_1_777000_42', 'msg_1_777000_43']}, ANOTHER_KEY);
  common.stored.pendingNotificationsCount = {1: 2};

  // * the chat is read: there is nothing to cancel that could be read
  await modifyPendingNotifications(1, (keys) => keys.filter((key) => !key.startsWith('msg_1_777000_')));

  expect(await getPendingNotificationsCount()).toEqual({1: 0});
  expect(decryptForTest(common.stored.pendingNotifications, KEY)).toEqual({1: []});
});

test('with the passcode off, they are kept as they are', async() => {
  DeferredIsUsingPasscode.resolveDeferred(false);
  await modifyPendingNotifications(2, (keys) => keys.concat('msg_2_1_1'));

  expect(common.stored.pendingNotifications).toEqual({2: ['msg_2_1_1']});
  expect(await getPendingNotificationsCount()).toEqual({2: 1});
});
