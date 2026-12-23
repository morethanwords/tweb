import aesjs from 'aes-js';
import sodium from 'libsodium-wrappers';
import subtle from '@lib/crypto/subtle';

let sodiumReady: Promise<void> | undefined;

// Must be awaited once before any libsodium-backed call (sign/verify/ECDH).
export function ensureCryptoReady(): Promise<void> {
  return sodiumReady ??= sodium.ready;
}

export function randomBytes(size: number): Uint8Array {
  const out = new Uint8Array(size);
  crypto.getRandomValues(out);
  return out;
}

export async function sha256(data: Uint8Array): Promise<Uint8Array> {
  const digest = await subtle.digest('SHA-256', data as BufferSource);
  return new Uint8Array(digest);
}

// Import a raw HMAC key once and sign with `hmacSign`: every Web Crypto call is a round trip to another thread, and the per-frame path cannot afford spare ones.
export function importHmacKey(key: Uint8Array, hash: 'SHA-256' | 'SHA-512'): Promise<CryptoKey> {
  return subtle.importKey('raw', key as BufferSource, {name: 'HMAC', hash}, false, ['sign']);
}

export async function hmacSign(key: CryptoKey, data: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await subtle.sign('HMAC', key, data as BufferSource));
}

export async function hmacSha512(key: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  return hmacSign(await importHmacKey(key, 'SHA-512'), data);
}

// TdE2E pads its plaintexts itself, so every input is 16-byte aligned and the cipher must add nothing (output length == input length, as tdlib's AesCbcState).
// Web Crypto's AES-CBC always applies PKCS#7: encryption appends one extra block at the END, which is dropped (CBC chains forwards); decryption appends the one
// block that decrypts to valid padding, which Web Crypto strips. That block exists for ANY ciphertext, so decryption never fails on content (no padding oracle);
// authenticity stays the MAC's job.
//
// Below AES_CBC_SUBTLE_MIN_BYTES the cipher stays on aes-js: a Web Crypto round trip costs more than the cipher (measured in a worker: ~40-130 us per call in
// Firefox and Safari against ~10-30 us of aes-js; a wash in Chrome). Above it the pure-JS cipher stalled the shared media worker: 3 ms (Chrome) to 9-11 ms
// (Safari, Firefox) for a 60 KB keyframe.
export const AES_CBC_SUBTLE_MIN_BYTES = 512;

const PKCS7_FULL_BLOCK = new Uint8Array(16).fill(16);

function assertBlockAligned(data: Uint8Array, what: 'plaintext' | 'ciphertext'): void {
  if(data.length % 16 !== 0) {
    throw new Error(`AES-CBC ${what} length not 16-aligned: ${data.length}`);
  }
}

// Not cached: every AES key on the media path comes from one frame's msg_id
// and is never used again.
function importAesCbcKey(key: Uint8Array): Promise<CryptoKey> {
  return subtle.importKey('raw', key as BufferSource, {name: 'AES-CBC'}, false, ['encrypt', 'decrypt']);
}

function aesCbcEncryptJs(key: Uint8Array, iv: Uint8Array, data: Uint8Array): Uint8Array {
  assertBlockAligned(data, 'plaintext');
  return new aesjs.ModeOfOperation.cbc(key, iv).encrypt(data);
}

function aesCbcDecryptJs(key: Uint8Array, iv: Uint8Array, data: Uint8Array): Uint8Array {
  assertBlockAligned(data, 'ciphertext');
  return new aesjs.ModeOfOperation.cbc(key, iv).decrypt(data);
}

export async function aesCbcEncryptSubtle(key: Uint8Array, iv: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  assertBlockAligned(data, 'plaintext');
  if(!data.length) return new Uint8Array(0);
  const cryptoKey = await importAesCbcKey(key);
  const padded = await subtle.encrypt({name: 'AES-CBC', iv: iv as BufferSource}, cryptoKey, data as BufferSource);
  return new Uint8Array(padded, 0, data.length);
}

export async function aesCbcDecryptSubtle(key: Uint8Array, iv: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  assertBlockAligned(data, 'ciphertext');
  if(!data.length) return new Uint8Array(0);
  const cryptoKey = await importAesCbcKey(key);
  const lastBlock = data.subarray(data.length - 16);
  const padBlock = await subtle.encrypt({name: 'AES-CBC', iv: lastBlock as BufferSource}, cryptoKey, PKCS7_FULL_BLOCK);
  const input = new Uint8Array(data.length + 16);
  input.set(data);
  input.set(new Uint8Array(padBlock, 0, 16), data.length);
  return new Uint8Array(await subtle.decrypt({name: 'AES-CBC', iv: iv as BufferSource}, cryptoKey, input));
}

export async function aesCbcEncrypt(key: Uint8Array, iv: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  return data.length < AES_CBC_SUBTLE_MIN_BYTES ?
    aesCbcEncryptJs(key, iv, data) :
    aesCbcEncryptSubtle(key, iv, data);
}

export async function aesCbcDecrypt(key: Uint8Array, iv: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  return data.length < AES_CBC_SUBTLE_MIN_BYTES ?
    aesCbcDecryptJs(key, iv, data) :
    aesCbcDecryptSubtle(key, iv, data);
}

// MUST be used for MAC verification: XOR over all bytes with no short-circuit, so no timing leak about which byte mismatched.

export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if(a.length !== b.length) return false;
  let diff = 0;
  for(let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

// Ed25519 secret-key per libsodium = seed(32) || public(32) — 64 bytes.
// Telegram's wire format passes only the 32-byte seed; expand on import.
export function ed25519KeyPairFromSeed(seed: Uint8Array): {
  publicKey: Uint8Array;
  secretKey: Uint8Array;
} {
  if(seed.length !== 32) throw new Error(`ed25519 seed must be 32 bytes, got ${seed.length}`);
  const kp = sodium.crypto_sign_seed_keypair(seed);
  return {publicKey: kp.publicKey, secretKey: kp.privateKey};
}

export function ed25519GenerateKeyPair(): {publicKey: Uint8Array; secretKey: Uint8Array} {
  return ed25519KeyPairFromSeed(randomBytes(32));
}

export function ed25519Sign(secretKey: Uint8Array, message: Uint8Array): Uint8Array {
  return sodium.crypto_sign_detached(message, secretKey);
}

export function ed25519Verify(
  publicKey: Uint8Array,
  message: Uint8Array,
  signature: Uint8Array
): boolean {
  try {
    return sodium.crypto_sign_verify_detached(signature, message, publicKey);
  } catch{
    return false;
  }
}

export function ed25519PkToCurve25519(publicKey: Uint8Array): Uint8Array {
  return sodium.crypto_sign_ed25519_pk_to_curve25519(publicKey);
}

export function ed25519SkToCurve25519(secretKey: Uint8Array): Uint8Array {
  return sodium.crypto_sign_ed25519_sk_to_curve25519(secretKey);
}

export function x25519Ecdh(curve25519Sk: Uint8Array, curve25519Pk: Uint8Array): Uint8Array {
  return sodium.crypto_scalarmult(curve25519Sk, curve25519Pk);
}

export function x25519GenerateKeyPair(): {publicKey: Uint8Array; secretKey: Uint8Array} {
  const kp = sodium.crypto_box_keypair();
  return {publicKey: kp.publicKey, secretKey: kp.privateKey};
}

export function x25519DerivePublic(curve25519Sk: Uint8Array): Uint8Array {
  return sodium.crypto_scalarmult_base(curve25519Sk);
}

// RAW ECDH output, no domain-separation HMAC: use `computeSharedSecret` for the TdE2E-compliant secret.
export function ecdhFromEd25519(
  ourEd25519Sk: Uint8Array,
  theirEd25519Pk: Uint8Array
): Uint8Array {
  const sk = ed25519SkToCurve25519(ourEd25519Sk);
  const pk = ed25519PkToCurve25519(theirEd25519Pk);
  return x25519Ecdh(sk, pk);
}

// TdE2E's `compute_shared_secret` (see tdlib/tde2e/td/e2e/Keys.cpp:137) mixes
// the raw X25519 ECDH output with a static domain-separation tag via HMAC:
//   shared_secret = HMAC-SHA512("tde2e_shared_secret", x25519_ecdh)[0:32]
// All callers in tdlib (SharedKey derivation, etc.) use this mixed form. Raw
// ECDH without this HMAC will NOT interoperate with official clients.
const SHARED_SECRET_DOMAIN_TAG = (() => {
  const tag = 'tde2e_shared_secret';
  const out = new Uint8Array(tag.length);
  for(let i = 0; i < tag.length; i++) out[i] = tag.charCodeAt(i);
  return out;
})();

export async function computeSharedSecret(
  ourEd25519Sk: Uint8Array,
  theirEd25519Pk: Uint8Array
): Promise<Uint8Array> {
  const raw = ecdhFromEd25519(ourEd25519Sk, theirEd25519Pk);
  const mixed = await hmacSha512(SHARED_SECRET_DOMAIN_TAG, raw);
  return mixed.subarray(0, 32);
}

// Used when SharedKey.ek carries an X25519 public key directly (tests; real TdE2E stores Ed25519 in ek).
export async function computeSharedSecretWithCurve25519(
  ourEd25519Sk: Uint8Array,
  theirCurve25519Pk: Uint8Array
): Promise<Uint8Array> {
  const ourCurveSk = ed25519SkToCurve25519(ourEd25519Sk);
  const raw = x25519Ecdh(ourCurveSk, theirCurve25519Pk);
  const mixed = await hmacSha512(SHARED_SECRET_DOMAIN_TAG, raw);
  return mixed.subarray(0, 32);
}

export function concatBytes(...parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for(const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for(const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

export function hexToBytes(hex: string): Uint8Array {
  if(hex.length % 2 !== 0) throw new Error('odd-length hex string');
  const out = new Uint8Array(hex.length / 2);
  for(let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.substr(i * 2, 2), 16);
  }
  return out;
}

export function bytesToHex(bytes: Uint8Array): string {
  let s = '';
  for(let i = 0; i < bytes.length; i++) s += bytes[i].toString(16).padStart(2, '0');
  return s;
}

export function int32LeToBytes(n: number): Uint8Array {
  const out = new Uint8Array(4);
  out[0] = n & 0xff;
  out[1] = (n >>> 8) & 0xff;
  out[2] = (n >>> 16) & 0xff;
  out[3] = (n >>> 24) & 0xff;
  return out;
}
