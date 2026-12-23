import {describe, expect, it} from 'vitest';
import '../lib/crypto/crypto.worker';
import cryptoWorker from '@lib/crypto/cryptoMessagePort';
import computeDhKey from '@lib/crypto/computeDhKey';
import {bigIntFromBytes, bigIntToSigned} from '@helpers/bigInt/bigIntConversion';
import {p} from '../mock/srp';

function fingerprintOf(sha1: Uint8Array): string {
  return bigIntToSigned(bigIntFromBytes(sha1.slice(-8).reverse())).toString(10);
}

describe('computeDhKey', () => {
  // An exponent of 1 fixes the shared secret to this peer value, whose leading zero still leaves it inside the DH validation window.
  const peerValue = new Uint8Array(256);
  peerValue[1] = 0x80;
  for(let i = 2; i < 256; ++i) peerValue[i] = (i * 37) & 0xff;
  const a = new Uint8Array([1]);

  it('left-pads the shared key to 256 bytes', async() => {
    const {key} = await computeDhKey(peerValue, a, p);
    expect(key.length).toBe(256);
    expect(key[0]).toBe(0);
    expect(Array.from(key)).toEqual(Array.from(peerValue));
  });

  it('fingerprints the padded key, the way native clients do', async() => {
    const {key, key_fingerprint} = await computeDhKey(peerValue, a, p);
    const padded = await cryptoWorker.invokeCrypto('sha1', key);
    const minimal = await cryptoWorker.invokeCrypto('sha1', key.subarray(1));
    expect(key_fingerprint).toBe(fingerprintOf(padded));
    expect(key_fingerprint).not.toBe(fingerprintOf(minimal));
  });
});
