// Thanks to https://xn--2-umb.com/09/12/brent-pollard-rho-factorisation/

import {nextRandomUint} from '@helpers/random';
import {BIG_0, BIG_1, BIG_2, bigIntFromBytesNative, bigIntToBytesNative, gcdNative, modPowNative} from '@lib/crypto/utils/bigIntNative';

// Every loop below is unbounded by nature, and `pq` reaches them from the
// unauthenticated plaintext resPQ: a degenerate or oversized value can otherwise spin
// this synchronous code forever inside the crypto worker, which also carries all
// MTProto transport obfuscation. A real 64-bit semiprime needs a few tens of thousands
// of iterations, so this budget is far above any legitimate input.
const MAX_FACTORIZATION_ITERATIONS = 3e6;

// * products of |x - y| taken before each gcd
const GCD_BATCH = BigInt(128);

// * deterministic Miller-Rabin bases for every n < 3.3 * 10^24, 64-bit pq included
const MILLER_RABIN_BASES = [2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41].map((base) => BigInt(base));

function createIterationBudget() {
  let iterations = 0;
  return () => {
    if(++iterations > MAX_FACTORIZATION_ITERATIONS) {
      throw new Error('FACTORIZATION_BUDGET_EXCEEDED');
    }
  };
}

// * uniform enough in [1, n - 1] for the walk's start and constant
function randomBelow(n: bigint) {
  const random = (BigInt(nextRandomUint(32)) << BigInt(64)) |
    (BigInt(nextRandomUint(32)) << BigInt(32)) |
    BigInt(nextRandomUint(32));
  return random % (n - BIG_1) + BIG_1;
}

function isPrime(n: bigint) {
  if(n < BIG_2) {
    return false;
  }

  for(const base of MILLER_RABIN_BASES) {
    if(n === base) {
      return true;
    }

    if(!(n % base)) {
      return false;
    }
  }

  let d = n - BIG_1, s = 0;
  while(!(d & BIG_1)) {
    d >>= BIG_1;
    ++s;
  }

  const dBytes = bigIntToBytesNative(d);
  const nMinusOne = n - BIG_1;
  witnesses: for(const base of MILLER_RABIN_BASES) {
    let x = modPowNative(base, dBytes, n);
    if(x === BIG_1 || x === nMinusOne) {
      continue;
    }

    for(let i = 1; i < s; ++i) {
      x = x * x % n;
      if(x === nMinusOne) {
        continue witnesses;
      }
    }

    return false;
  }

  return true;
}

function BrentPollardFactor(n: bigint, spend: () => void): bigint {
  if(!(n & BIG_1)) {
    return BIG_2;
  }

  for(;;) {
    let y = randomBelow(n);
    const c = randomBelow(n);
    const walk = (v: bigint) => (v * v + c) % n;
    let x: bigint, ys: bigint, g = BIG_1, r = BIG_1, q = BIG_1;

    do {
      x = y;
      for(let i = BIG_0; i < r; ++i) {
        y = walk(y);
        spend();
      }

      let k = BIG_0;
      do {
        ys = y;
        const limit = GCD_BATCH < r - k ? GCD_BATCH : r - k;
        for(let i = BIG_0; i < limit; ++i) {
          y = walk(y);
          q = q * (x > y ? x - y : y - x) % n;
          spend();
        }

        g = gcdNative(q, n);
        k += GCD_BATCH;
      } while(k < r && g === BIG_1);

      r <<= BIG_1;
    } while(g === BIG_1);

    if(g === n) {
      do {
        ys = walk(ys);
        g = gcdNative(x > ys ? x - ys : ys - x, n);
        spend();
      } while(g === BIG_1);
    }

    // * a walk that closed on n itself found nothing: another one, with another constant
    if(g !== n) {
      return g;
    }
  }
}

function primeFactors(pqBytes: Uint8Array | number[]) {
  const n = bigIntFromBytesNative(pqBytes);
  const spend = createIterationBudget();

  const factors: bigint[] = [];
  const primes: bigint[] = [];

  if(isPrime(n)) {
    return [n];
  }

  // * a composite goes back on the stack as a divisor and its quotient
  const split = (m: bigint) => {
    const factor = BrentPollardFactor(m, spend);
    factors.push(m / factor, factor);
  };

  split(n);

  do {
    const m = factors.pop();
    spend();

    if(m === BIG_1) {
      continue;
    }

    if(isPrime(m)) {
      primes.push(m);

      // Remove the prime from the other factors
      for(let i = 0; i < factors.length; ++i) {
        let k = factors[i];
        while(!(k % m)) {
          k /= m;
          spend();
        }

        factors[i] = k;
      }
    } else {
      split(m);
    }
  } while(factors.length);

  return primes;
}

export default function factorizeBrentPollardPQ(pqBytes: Uint8Array | number[]): [Uint8Array, Uint8Array] {
  let factors = primeFactors(pqBytes);
  factors.sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
  if(factors.length > 2) {
    factors = [
      factors.splice(factors.length - 2, 1)[0],
      factors.reduce((acc, v) => acc * v, BIG_1)
    ];
  }

  const p = factors[0], q = factors[factors.length - 1];
  return (p < q ? [p, q] : [q, p]).map((b) => bigIntToBytesNative(b)) as [Uint8Array, Uint8Array];
}
