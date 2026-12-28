import {Decompress, decompressSync} from 'fflate';

// fflate hands out what a push gave only once it has inflated all of it, up to ~1000 times the input
const LIMITED_CHUNK_SIZE = 16 * 1024;

export default function gzipUncompress(bytes: ArrayBuffer | Uint8Array, toString?: boolean, maxSize?: number): string | Uint8Array {
  let result: Uint8Array;

  if(maxSize === undefined) {
    result = decompressSync(new Uint8Array(bytes));
  } else {
    const chunks: Uint8Array[] = [];
    let total = 0;
    let exceeded = false;
    const decompressor = new Decompress((chunk) => {
      if(exceeded) return;
      total += chunk.length;
      if(total > maxSize) {
        exceeded = true;
        return;
      }
      chunks.push(chunk);
    });
    const input = new Uint8Array(bytes);
    let read = 0;
    do {
      const chunk = input.subarray(read, read += LIMITED_CHUNK_SIZE);
      decompressor.push(chunk, read >= input.length);
    } while(read < input.length && !exceeded);
    if(exceeded) throw new Error('GZIP_MAX_SIZE_EXCEEDED');

    result = new Uint8Array(total);
    let offset = 0;
    for(const c of chunks) {
      result.set(c, offset);
      offset += c.length;
    }
  }

  return toString ? new TextDecoder().decode(result) : result;
}
