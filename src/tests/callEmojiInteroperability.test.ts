import {expect, test, vi} from 'vitest';
import '@lib/polyfill';
import bytesFromHex from '@helpers/bytes/bytesFromHex';
import getEmojisFingerprint from '@lib/calls/helpers/getEmojisFingerprint';
import {emojiFromCodePoints} from '@vendor/emoji';

const invokeCrypto = vi.hoisted(() => vi.fn());
vi.mock('@lib/crypto/cryptoMessagePort', () => ({default: {invokeCrypto}}));

// TDLib CallActor.cpp:975–979 and misc.cpp:324–389, Android EncryptionKeyEmojifier.java:46–48,63–68.
test.each([{
  name: 'four big-endian words in call order',
  digest: '0001020304050607 08090a0b0c0d0e0f 1011121314151617 18191a1b1c1d1e1f',
  expected: ['💍', '☔', '📅', '🍞']
}, {
  name: 'the high bit set in every word',
  digest: '800000000000002b 8081828384858687 fedcba9876543210 ffffffffffffffff',
  expected: ['✌', '🔋', '🏇', '💍']
}, {
  name: 'adjacent values beyond safe integer precision',
  digest: '0020000000000000 0020000000000001 7ffffffffffffffe 7fffffffffffffff',
  expected: ['👾', '🎮', '💚', '💍']
}, {
  name: 'wraparound and repeated emoji at multiples of 333',
  digest: '000000000000014c 000000000000014d 000000000000014e 000000000000029a',
  expected: ['🔷', '😉', '😍', '😉']
}, {
  name: 'flags and keycaps as one emoji per slot',
  digest: '000000000000012d 0000000000000136 0000000000000137 0000000000000140',
  expected: ['🇯🇵', '🇬🇧', '1\u20e3', '0\u20e3']
}])('call fingerprint matches TDLib and Android for $name', async({digest, expected}) => {
  const key = new Uint8Array(256).fill(0x12);
  const gA = new Uint8Array(256).fill(0xab);
  invokeCrypto.mockReset().mockResolvedValueOnce(bytesFromHex(digest.replace(/ /g, '')));

  const codePoints = await getEmojisFingerprint(key, gA);

  expect(invokeCrypto).toHaveBeenCalledWith('sha256', new Uint8Array([...key, ...gA]));
  expect(codePoints.map(emojiFromCodePoints)).toEqual(expected);
});
