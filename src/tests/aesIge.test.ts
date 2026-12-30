import {createCipheriv, createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {IGE} from '@cryptography/aes';
import bytesFromWordss from '@helpers/bytes/bytesFromWordss';
import bytesToWordss from '@helpers/bytes/bytesToWordss';
import bytesXor from '@helpers/bytes/bytesXor';
import aesSync from '@lib/crypto/utils/aesIGE';
import aesIgeWasm from '@lib/crypto/utils/aesIgeWasm';
import createSeededRandom from '@/tests/helpers/seededRandom';

const makeBytes = (length: number, seed: number) => {
  const random = createSeededRandom(seed);
  return Uint8Array.from({length}, () => random(256));
};

// the definition: C[i] = E(P[i] ^ C[i-1]) ^ P[i-1], the IV being C[-1] then P[-1]
function igeByDefinition(plain: Uint8Array, key: Uint8Array, iv: Uint8Array) {
  const cipher = createCipheriv('aes-256-ecb', key, null).setAutoPadding(false);
  const out = new Uint8Array(plain.length);
  let previousOut = iv.subarray(0, 16), previousIn = iv.subarray(16, 32);
  for(let i = 0; i < plain.length; i += 16) {
    const block = plain.subarray(i, i + 16);
    const encrypted = cipher.update(bytesXor(block, previousOut));
    out.set(bytesXor(encrypted, previousIn), i);
    previousOut = out.subarray(i, i + 16);
    previousIn = block;
  }
  return out;
}

const key = makeBytes(32, 1);
const iv = makeBytes(32, 2);

describe('AES-IGE in WebAssembly', () => {
  test('the module is the one README.md describes', () => {
    const wasm = readFileSync(resolve('src/lib/crypto/utils/aesIge.wasm'));
    const readme = readFileSync(resolve('scripts/aes-ige/README.md'), 'utf8');
    expect(readme).toContain(createHash('sha256').update(wasm).digest('hex'));
  });

  // 64 KiB is what the module takes at once
  test.each([0, 16, 32, 1040, 65520, 65536, 65552, 200000])('%i bytes there and back', (length) => {
    const plain = makeBytes(length, length + 3);
    const encrypted = igeByDefinition(plain, key, iv);
    expect(aesIgeWasm(plain, key, iv, true)).toEqual(encrypted);
    expect(aesIgeWasm(encrypted, key, iv, false)).toEqual(plain);
  });

  test('the same bytes as the library before it, at any length and offset', () => {
    const random = createSeededRandom(4);
    for(let i = 0; i < 100; ++i) {
      const key = makeBytes(32, i + 100), iv = makeBytes(32, i + 1000);
      const offset = random(64);
      const plain = makeBytes(offset + random(300) * 16, i).subarray(offset);
      const byLibrary = (bytes: Uint8Array, method: 'encrypt' | 'decrypt') => (
        bytesFromWordss(new IGE(bytesToWordss(key), bytesToWordss(iv))[method](bytesToWordss(bytes)))
      );
      const encrypted = igeByDefinition(plain, key, iv);
      expect(aesIgeWasm(plain, key, iv, true)).toEqual(encrypted);
      expect(byLibrary(plain, 'encrypt')).toEqual(encrypted);
      expect(aesIgeWasm(encrypted, key, iv, false)).toEqual(byLibrary(encrypted, 'decrypt'));
    }
  });

  test('neither the key nor the message stays in the memory of the module', async() => {
    const instances: WebAssembly.Instance[] = [];
    const {Instance} = WebAssembly;
    vi.resetModules();
    const spy = vi.spyOn(WebAssembly, 'Instance').mockImplementation(function(module: WebAssembly.Module) {
      const instance = new Instance(module);
      instances.push(instance);
      return instance;
    } as any);
    try {
      const {default: aesIgeWasm} = await import('@lib/crypto/utils/aesIgeWasm');
      const plain = makeBytes(70000, 14);
      const encrypted = igeByDefinition(plain, key, iv);
      expect(aesIgeWasm(encrypted, key, iv, false)).toEqual(plain);
      expect(aesIgeWasm(plain, key, iv, true)).toEqual(encrypted);

      expect(instances).toHaveLength(1);
      const memory = Buffer.from((instances[0].exports.memory as WebAssembly.Memory).buffer);
      const secrets = {key, iv, plain, encrypted};
      for(const [name, bytes] of Object.entries(secrets)) {
        for(let i = 0; i + 8 <= bytes.length; i += 8) {
          if(memory.includes(bytes.subarray(i, i + 8))) throw new Error(`${name} is left at ${i}`);
        }
      }
    } finally {
      spy.mockRestore();
    }
  });

  test('a view into a larger buffer is taken as it is and left as it was', () => {
    const buffer = makeBytes(100, 11);
    const before = buffer.slice();
    expect(aesIgeWasm(buffer.subarray(5, 53), key, iv, true)).toEqual(igeByDefinition(before.slice(5, 53), key, iv));
    expect(buffer).toEqual(before);
  });

  test('a one-byte IV, as the sign-in sends it, is a zero one', () => {
    const plain = makeBytes(64, 12);
    expect(aesSync(plain, key, new Uint8Array([0]), true)).toEqual(igeByDefinition(plain, key, new Uint8Array(32)));
  });
});

test('without WebAssembly the messages still go through', async() => {
  vi.resetModules();
  vi.stubGlobal('WebAssembly', undefined);
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    const {default: aesSync} = await import('@lib/crypto/utils/aesIGE');
    const plain = makeBytes(160, 13);
    const encrypted = igeByDefinition(plain, key, iv);
    expect(aesSync(plain, key, iv, true)).toEqual(encrypted);
    expect(aesSync(encrypted, key, iv, false)).toEqual(plain);
    expect(aesSync(plain, key, new Uint8Array([0]), true)).toEqual(igeByDefinition(plain, key, new Uint8Array(32)));
    expect(warn).toHaveBeenCalledTimes(1);
  } finally {
    warn.mockRestore();
    vi.unstubAllGlobals();
  }
});
