import {bigIntFromBytes, bigIntToSigned} from '@helpers/bigInt/bigIntConversion';
import addPadding from '@helpers/bytes/addPadding';
import cryptoWorker from '@lib/crypto/cryptoMessagePort';
import {verifyDhPublicValue} from '@lib/crypto/dhValidation';

export default async function computeDhKey(g_b: Uint8Array, a: Uint8Array, p: Uint8Array) {
  verifyDhPublicValue(g_b, p);

  // Native clients and P2PEncryptor assume a fixed 256-byte key, but mod-pow gives the minimal encoding: a secret with a zero top
  // byte (~1 call in 200) must be padded or the fingerprint check fails against a native peer.
  const key = addPadding(await cryptoWorker.invokeCrypto('mod-pow', g_b, a, p), 256, true, true, true);
  const keySha1Hashed = await cryptoWorker.invokeCrypto('sha1', key);
  const key_fingerprint = keySha1Hashed.slice(-8).reverse();
  const key_fingerprint_long = bigIntToSigned(bigIntFromBytes(key_fingerprint)).toString(10);

  return {key, key_fingerprint: key_fingerprint_long};
}
