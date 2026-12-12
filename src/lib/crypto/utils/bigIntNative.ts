// * Big integers of the handshake on the engine's own BigInt: big-integer's objects cost several times more for
// * the same arithmetic (a 2048-bit modPow ~32 ms against ~17 ms, a pq factorization ~100 ms against ~25 ms)

import bytesFromHex from '@helpers/bytes/bytesFromHex';
import bytesToHex from '@helpers/bytes/bytesToHex';

export const BIG_0 = BigInt(0);
export const BIG_1 = BigInt(1);
export const BIG_2 = BigInt(2);

export function bigIntFromBytesNative(bytes: Uint8Array | number[]) {
  return BigInt('0x0' + bytesToHex(bytes));
}

export function bigIntToBytesNative(value: bigint) {
  return bytesFromHex(value.toString(16));
}

const WINDOW = 5;

export function modPowNative(base: bigint, exponent: Uint8Array | number[], modulus: bigint) {
  if(modulus === BIG_1) {
    return BIG_0;
  }

  base %= modulus;

  const odd: bigint[] = [base];
  const square = base * base % modulus;
  for(let i = 1; i < (1 << (WINDOW - 1)); ++i) {
    odd[i] = odd[i - 1] * square % modulus;
  }

  const bitsLength = exponent.length * 8;
  const bit = (i: number) => (exponent[i >> 3] >> (7 - (i & 7))) & 1;

  let result = BIG_1;
  let i = 0;
  while(i < bitsLength && !bit(i)) {
    ++i;
  }

  let started = false;
  while(i < bitsLength) {
    if(!bit(i)) {
      result = result * result % modulus;
      ++i;
      continue;
    }

    let end = Math.min(i + WINDOW, bitsLength);
    while(!bit(end - 1)) {
      --end;
    }

    let value = 0;
    for(let k = i; k < end; ++k) {
      if(started) {
        result = result * result % modulus;
      }

      value = (value << 1) | bit(k);
    }

    result = started ? result * odd[value >> 1] % modulus : odd[value >> 1];
    started = true;
    i = end;
  }

  return result;
}

export function gcdNative(a: bigint, b: bigint) {
  while(b) {
    const t = a % b;
    a = b;
    b = t;
  }

  return a;
}
