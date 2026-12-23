// Thanks to https://www.geeksforgeeks.org/pollards-rho-algorithm-prime-factorization/

function modPow(base: number, exponent: number, modulus: number) {
  let result = 1;

  while(exponent > 0) {
    if(exponent % 2 == 1)
      result = (result * base) % modulus;

    exponent = exponent >> 1;

    base = (base * base) % modulus;
  }
  return result;
}

export default function factorizePollardRhoPQ(n: number): number {
  if(n === 1)
    return n;

  if(n % 2 === 0)
    return 2;

  let x = Math.floor(Math.random() * (-n + 1));
  let y = x;

  const c = Math.floor(Math.random() * (-n + 1));

  let d = 1;
  while(d == 1) {
    x = (modPow(x, 2, n) + c + n) % n;

    y = (modPow(y, 2, n) + c + n) % n;
    y = (modPow(y, 2, n) + c + n) % n;

    d = gcd(Math.abs(x - y), n);

    if(d === n) return factorizePollardRhoPQ(n);
  }

  return d;
}

function gcd(a: number, b: number): number {
  return b == 0? a : gcd(b, a % b);
}
