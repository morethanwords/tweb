import factorizeBrentPollardPQ from '@lib/crypto/utils/factorize/BrentPollard';
import bytesModPow from '@helpers/bytes/bytesModPow';
import {randomBytes} from '@helpers/random';
import {bigIntFromBytes, bigIntToBytes as toBytes} from '@helpers/bigInt/bigIntConversion';

// * the handshake's arithmetic on the engine's BigInt gives what big-integer gave

function randomPrime(bytes: number) {
  for(;;) {
    const candidate = randomBytes(bytes);
    candidate[0] |= 0x80;
    candidate[bytes - 1] |= 1;
    const value = bigIntFromBytes(candidate);
    if(value.isPrime(true)) {
      return value;
    }
  }
}

test('bytesModPow matches big-integer', () => {
  const cases: [Uint8Array, Uint8Array, Uint8Array][] = [
    [randomBytes(256), randomBytes(256), randomBytes(256)],
    [new Uint8Array([3]), randomBytes(256), randomBytes(256)],
    [randomBytes(255), new Uint8Array([1, 0, 1]), randomBytes(256)],
    [randomBytes(32), new Uint8Array([0]), randomBytes(16)],
    [randomBytes(1), randomBytes(1), new Uint8Array([7])],
    [new Uint8Array([0]), randomBytes(8), randomBytes(8)]
  ];

  for(const [base, exponent, modulus] of cases) {
    modulus[0] |= 0x80;
    const expected = bigIntFromBytes(base).modPow(bigIntFromBytes(exponent), bigIntFromBytes(modulus));
    expect([...bytesModPow(base, exponent, modulus)]).toEqual([...toBytes(expected)]);
  }
});

test('factorize splits a 64-bit semiprime into its primes, the smaller first', () => {
  for(let i = 0; i < 5; ++i) {
    const p = randomPrime(4), q = randomPrime(4);
    const [small, large] = p.lesser(q) ? [p, q] : [q, p];
    expect(factorizeBrentPollardPQ(toBytes(p.multiply(q)))).toEqual([toBytes(small), toBytes(large)]);
  }
});

test('factorize does not spin on a pq with no factors', () => {
  const prime = randomPrime(8);
  const [p, q] = factorizeBrentPollardPQ(toBytes(prime));
  expect([...p]).toEqual([...toBytes(prime)]);
  expect([...q]).toEqual([...toBytes(prime)]);
});
