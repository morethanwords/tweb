import {IGE} from '@cryptography/aes';
import addPadding from '@helpers/bytes/addPadding';
import bytesFromWordss from '@helpers/bytes/bytesFromWordss';
import bytesToWordss from '@helpers/bytes/bytesToWordss';
import aesIgeWasm from '@lib/crypto/utils/aesIgeWasm';

function aesSyncJs(bytes: Uint8Array, keyBytes: Uint8Array, ivBytes: Uint8Array, encrypt: boolean) {
  const cipher = new IGE(bytesToWordss(keyBytes), bytesToWordss(ivBytes));
  const performedBytes = cipher[encrypt ? 'encrypt' : 'decrypt'](bytesToWordss(bytes));

  return bytesFromWordss(performedBytes);
}

export default function aesSync(bytes: Uint8Array, keyBytes: Uint8Array, ivBytes: Uint8Array, encrypt = true) {
  return aesIgeWasm(bytes, keyBytes, ivBytes, encrypt) || aesSyncJs(bytes, keyBytes, ivBytes, encrypt);
}

export function aesEncryptSync(bytes: Uint8Array, keyBytes: Uint8Array, ivBytes: Uint8Array) {
  return aesSync(addPadding(bytes), keyBytes, ivBytes, true);
}

export function aesDecryptSync(bytes: Uint8Array, keyBytes: Uint8Array, ivBytes: Uint8Array) {
  return aesSync(bytes, keyBytes, ivBytes, false);
}
