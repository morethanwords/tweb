import {createCipheriv, createDecipheriv, createDiffieHellman, createHash, createPrivateKey, privateDecrypt, constants, randomBytes} from 'node:crypto';
import {KNOWN_DH_PRIME_HEX} from '../../../lib/crypto/dhPrime.ts';

// The server's crypto on Node's own primitives, none of the client's code

export const sha1 = (...parts: Uint8Array[]) => digest('sha1', parts);
export const sha256 = (...parts: Uint8Array[]) => digest('sha256', parts);

function digest(name: string, parts: Uint8Array[]) {
  const hash = createHash(name);
  parts.forEach((part) => hash.update(part));
  return hash.digest();
}

/** AES-256-IGE: OpenSSL 3 has no such cipher, so it is chained by hand over ECB */
export function ige(data: Buffer, key: Buffer, iv: Buffer, encrypt: boolean) {
  if(data.length % 16) throw new Error('IGE: not whole blocks: ' + data.length);
  const cipher = (encrypt ? createCipheriv : createDecipheriv)('aes-256-ecb', key, null);
  cipher.setAutoPadding(false);
  const result = Buffer.allocUnsafe(data.length);
  let before = iv.subarray(encrypt ? 0 : 16, encrypt ? 16 : 32), after = iv.subarray(encrypt ? 16 : 0, encrypt ? 32 : 16);
  const block = Buffer.allocUnsafe(16);
  for(let i = 0; i < data.length; i += 16) {
    for(let j = 0; j < 16; ++j) block[j] = data[i + j] ^ before[j];
    const out = cipher.update(block);
    for(let j = 0; j < 16; ++j) result[i + j] = out[j] ^ after[j];
    before = result.subarray(i, i + 16);
    after = data.subarray(i, i + 16);
  }
  return result;
}

export const ctr = (key: Buffer, iv: Buffer) => createCipheriv('aes-256-ctr', key, iv);

// * MTProto 2.0: x is 0 for what the client sends and 8 for what the server does

export function messageKey(authKey: Buffer, padded: Buffer, fromServer: boolean) {
  const x = fromServer ? 8 : 0;
  return sha256(authKey.subarray(88 + x, 120 + x), padded).subarray(8, 24);
}

export function messageAes(authKey: Buffer, msgKey: Buffer, fromServer: boolean) {
  const x = fromServer ? 8 : 0;
  const a = sha256(msgKey, authKey.subarray(x, x + 36)), b = sha256(authKey.subarray(40 + x, 76 + x), msgKey);
  return {
    key: Buffer.concat([a.subarray(0, 8), b.subarray(8, 24), a.subarray(24, 32)]),
    iv: Buffer.concat([b.subarray(0, 8), a.subarray(8, 24), b.subarray(24, 32)])
  };
}

/** MTProto 1.0, which only the binding of a temporary key still uses */
export function legacyAes(authKey: Buffer, msgKey: Buffer) {
  const a = sha1(msgKey, authKey.subarray(0, 32));
  const b = sha1(authKey.subarray(32, 48), msgKey, authKey.subarray(48, 64));
  const c = sha1(authKey.subarray(64, 96), msgKey);
  const d = sha1(msgKey, authKey.subarray(96, 128));
  return {
    key: Buffer.concat([a.subarray(0, 8), b.subarray(8, 20), c.subarray(4, 16)]),
    iv: Buffer.concat([a.subarray(8, 20), b.subarray(0, 8), c.subarray(16, 20), d.subarray(0, 8)])
  };
}

export function toLong(bytes: Uint8Array) {
  return Buffer.from(bytes).readBigInt64LE();
}

// * the key exchange

const DH_PRIME = Buffer.from(KNOWN_DH_PRIME_HEX, 'hex');

export function startExchange() {
  const exchange = createDiffieHellman(DH_PRIME, 3);
  exchange.generateKeys();
  return {
    g: 3, prime: DH_PRIME, gA: pad(exchange.getPublicKey(), 256),
    finish: (gB: Uint8Array) => pad(exchange.computeSecret(gB), 256)
  };
}

function pad(bytes: Buffer, length: number) {
  return Buffer.concat([Buffer.alloc(length - bytes.length), bytes]);
}

export function rsaDecrypt(jwk: any, data: Buffer) {
  const key = createPrivateKey({key: jwk, format: 'jwk'});
  return privateDecrypt({key, padding: constants.RSA_NO_PADDING}, data);
}

export {randomBytes};
