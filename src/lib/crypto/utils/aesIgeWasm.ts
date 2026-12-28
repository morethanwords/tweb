import base64ToBytes from '@helpers/string/base64ToBytes';
import wasmDataUrl from '@lib/crypto/utils/aesIge.wasm?url&inline';

type AesIgeExports = {
  memory: WebAssembly.Memory,
  data: () => number,
  start: (encrypt: number) => void,
  update: (blocks: number) => void
};

const BLOCK_SIZE = 16;
const KEY_SIZE = 32;
const IV_SIZE = 32;
const CHUNK_SIZE = 65536; // * `buffer` of scripts/aes-ige/aesIge.c

let exports: AesIgeExports | undefined;
let isUnavailable = false;

function getExports() {
  if(exports || isUnavailable) {
    return exports;
  }

  try {
    const wasm = base64ToBytes(wasmDataUrl.slice(wasmDataUrl.indexOf(',') + 1));
    exports = new WebAssembly.Instance(new WebAssembly.Module(wasm)).exports as AesIgeExports;
  } catch(err) { // * Lockdown Mode on Apple's systems turns WebAssembly off
    isUnavailable = true;
    console.warn('AES-IGE goes without WebAssembly', err);
  }

  return exports;
}

/** AES-256-IGE of whole blocks; `undefined` when it is not for the module: no WebAssembly, or data of another shape. */
export default function aesIgeWasm(bytes: Uint8Array, key: Uint8Array, iv: Uint8Array, encrypt: boolean) {
  if(bytes.length % BLOCK_SIZE || key.length !== KEY_SIZE) {
    return;
  }

  const wasm = getExports();
  if(!wasm) {
    return;
  }

  // * the only step that may fail (out of memory) goes before the key is in the module, so the key never stays there
  const result = new Uint8Array(bytes.length);
  const data = new Uint8Array(wasm.memory.buffer, wasm.data(), CHUNK_SIZE);
  data.fill(0, 0, KEY_SIZE + IV_SIZE); // * a shorter IV (auth's one zero byte) counts as padded with zeroes
  data.set(key);
  data.set(iv, KEY_SIZE);
  wasm.start(+encrypt);

  for(let offset = 0; offset < bytes.length; offset += CHUNK_SIZE) {
    const chunk = bytes.subarray(offset, offset + CHUNK_SIZE);
    data.set(chunk);
    wasm.update(chunk.length / BLOCK_SIZE);
    result.set(data.subarray(0, chunk.length), offset);
  }

  // * the module's memory is never collected: the message goes from it, and starting with a zero key overwrites the last one
  data.fill(0, 0, Math.max(bytes.length, KEY_SIZE + IV_SIZE));
  wasm.start(1);

  return result;
}
