/*
 * With a passcode on, a push comes encrypted with the key of the account it is for, and whoever decrypts it - a tab,
 * for a click on its notification - holds the keys of every signed-in account. What it decrypts says whose key it
 * was, and the service worker finds that account by the place of the key's id, a slot nobody is signed in to
 * included.
 */
import '@helpers/peerIdPolyfill';
import bytesToHex from '@helpers/bytes/bytesToHex';
import bytesToBase64 from '@helpers/bytes/bytesToBase64';
import bufferConcats from '@helpers/bytes/bufferConcats';
import cryptoMessagePort from '@lib/crypto/cryptoMessagePort';
import {MessageKeyUtils} from '@lib/mtproto/messageKeyUtils';
import {registerInlineCrypto} from '@/tests/api/inlineCrypto';
import pushSingleManager from '@appManagers/pushSingleManager';

registerInlineCrypto();

const pushKeys: Record<number, Uint8Array> = {
  1: new Uint8Array(256).map((_, i) => i),
  3: new Uint8Array(256).map((_, i) => 255 - i)
};

// * accounts 1 and 3 are signed in, the slot between them is empty
vi.mock('@appManagers/appManagersManager', () => ({
  default: {
    getManagersByAccount: async() => ({
      1: {appPeersManager: {peerId: 100}},
      2: {appPeersManager: {peerId: 0}},
      3: {appPeersManager: {peerId: 300}},
      4: {appPeersManager: {peerId: 0}}
    })
  }
}));
vi.mock('@lib/accounts/accountController', () => ({
  default: {get: async(accountNumber: number) => ({push_key: bytesToHex(pushKeys[accountNumber])})}
}));
vi.mock('@lib/passcode/deferredIsUsingPasscode', () => ({default: {isUsingPasscode: async() => true}}));

// * as the server does it: the length and the JSON, encrypted as an MTProto 2.0 message from the server
async function encryptPush(push: object, key: Uint8Array) {
  const json = new TextEncoder().encode(JSON.stringify(push));
  const plain = new Uint8Array(Math.ceil((4 + json.length) / 16) * 16);
  new DataView(plain.buffer).setInt32(0, json.length, true);
  plain.set(json, 4);

  const keyId = (await cryptoMessagePort.invokeCrypto('sha1', key)).slice(-8);
  const msgKey = await MessageKeyUtils.getMsgKey(key, plain, true);
  const {aesKey, aesIv} = await MessageKeyUtils.getAesKeyIv(key, msgKey, true);
  const encrypted = await cryptoMessagePort.invokeCrypto('aes-encrypt', plain, aesKey, aesIv);
  return bytesToBase64(bufferConcats(keyId, msgKey, encrypted));
}

describe('a push encrypted for one of the accounts', () => {
  test('decrypted, says the account whose key it was, whatever it says itself', async() => {
    const keysIdsBase64 = await pushSingleManager.getKeysIdsBase64();
    const push = {loc_key: 'MESSAGE_TEXT', user_id: 100, custom: {from_id: '777', msg_id: '41'}};

    const forFirst = await encryptPush(push, pushKeys[1]);
    expect(await pushSingleManager.decryptPush(forFirst, keysIdsBase64[0])).toEqual({...push, accountNumber: 1});

    const forThird = await encryptPush({...push, user_id: 300, accountNumber: 1}, pushKeys[3]);
    expect(await pushSingleManager.decryptPush(forThird, keysIdsBase64[2])).toMatchObject({user_id: 300, accountNumber: 3});
  });

  test('has its key\'s id at the place of its account, past an empty slot', async() => {
    const keysIdsBase64 = await pushSingleManager.getKeysIdsBase64();
    expect(keysIdsBase64).toHaveLength(3);
    expect(keysIdsBase64[1]).toBeUndefined();

    // * an encrypted push starts with its key's id
    const forThird = await encryptPush({loc_key: 'MESSAGE_TEXT', user_id: 300}, pushKeys[3]);
    expect(forThird.startsWith(keysIdsBase64[2])).toBe(true);
    expect(forThird.startsWith(keysIdsBase64[0])).toBe(false);
  });
});
