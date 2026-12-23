// The server is the explicit adversary of an E2E call and supplies both {p, g} and the peer's public value: a prime with smooth (p-1)
// lets it recover the key by discrete log (the fingerprint and the emoji both miss it), a degenerate public value (0, 1, p-1)
// forces it. Mirrors tdesktop's MTP::IsPrimeAndGood / IsGoodModExpFirst and authorizer.ts verifyDhParams.
import bigInt from 'big-integer';
import {bigIntFromBytes} from '@helpers/bigInt/bigIntConversion';
import bytesToHex from '@helpers/bytes/bytesToHex';
import {KNOWN_DH_PRIME_HEX} from '@lib/crypto/dhPrime';

const DH_PRIME_BITS = 2048;

// The 64-bit margin matches tdesktop's `IsGoodModExpFirst` and the MTProto auth handshake.
const TWO_POW = bigInt(2).pow(DH_PRIME_BITS - 64);

// Only runs for a hypothetical server-rotated prime: the fast path pins the known one.
const PRIME_PRIMALITY_ITERATIONS = 30;

function isGoodGeneratorForPrime(g: number, p: bigInt.BigInteger): boolean {
  switch(g) {
    case 2: return p.mod(8).toJSNumber() === 7;
    case 3: return p.mod(3).toJSNumber() === 2;
    case 4: return true;
    case 5: {
      const m = p.mod(5).toJSNumber();
      return m === 1 || m === 4;
    }
    case 6: {
      const m = p.mod(24).toJSNumber();
      return m === 19 || m === 23;
    }
    case 7: {
      const m = p.mod(7).toJSNumber();
      return m === 3 || m === 5 || m === 6;
    }
    default: return false;
  }
}

// Deliberately NOT checked: the prime's encoded byte length. tdlib and tdesktop pin the numeric bit length only, and this validator
// also gates 2FA login (srp.ts); generateDh sizes its exponent from a constant, so a padded prime is harmless.
export function verifyDhPrimeAndGenerator(pBytes: Uint8Array, g: number): void {
  if(bytesToHex(pBytes) === KNOWN_DH_PRIME_HEX && (g === 3 || g === 4 || g === 5 || g === 7)) {
    return;
  }

  const p = bigIntFromBytes(pBytes);
  if(p.isNegative() || p.bitLength().notEquals(DH_PRIME_BITS)) {
    throw new Error('[DH] bad prime: wrong bit length');
  }
  if(!isGoodGeneratorForPrime(g, p)) {
    throw new Error('[DH] bad generator g=' + g);
  }
  if(!p.isProbablePrime(PRIME_PRIMALITY_ITERATIONS)) {
    throw new Error('[DH] bad prime: not prime');
  }
  if(!p.subtract(bigInt.one).divide(2).isProbablePrime(PRIME_PRIMALITY_ITERATIONS)) {
    throw new Error('[DH] bad prime: (p-1)/2 not prime');
  }
}

export function verifyDhPublicValue(xBytes: Uint8Array, pBytes: Uint8Array): void {
  if(xBytes.length > 256) {
    throw new Error('[DH] public value too large');
  }

  const x = bigIntFromBytes(xBytes);
  const p = bigIntFromBytes(pBytes);

  if(x.compare(bigInt.one) <= 0) {
    throw new Error('[DH] public value <= 1');
  }
  if(x.compare(p.subtract(bigInt.one)) >= 0) {
    throw new Error('[DH] public value >= p - 1');
  }
  if(x.compare(TWO_POW) < 0) {
    throw new Error('[DH] public value < 2^(2048-64)');
  }
  if(x.compare(p.subtract(TWO_POW)) >= 0) {
    throw new Error('[DH] public value > p - 2^(2048-64)');
  }
}
