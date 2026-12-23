import {formatTonAddress, parseTonAddress, toFriendlyTonAddress} from '@lib/wallet/tonAddress';
import {
  TON_EXAMPLE_BOUNCEABLE as BOUNCEABLE,
  TON_EXAMPLE_NON_BOUNCEABLE as NON_BOUNCEABLE,
  TON_EXAMPLE_RAW as RAW
} from '@/tests/helpers/tonAddresses';

describe('TON addresses', () => {
  test('parses a friendly address and checks its checksum', () => {
    const parts = parseTonAddress(BOUNCEABLE);
    expect(parts.bounceable).toBe(true);
    expect(parts.testnet).toBe(false);
    expect(parts.workchain).toBe(0);
    expect(formatTonAddress(parts)).toBe(BOUNCEABLE);
  });

  test('turns any form into the non-bounceable one', () => {
    expect(toFriendlyTonAddress(BOUNCEABLE)).toBe(NON_BOUNCEABLE);
    expect(toFriendlyTonAddress(NON_BOUNCEABLE)).toBe(NON_BOUNCEABLE);
    expect(toFriendlyTonAddress(RAW)).toBe(NON_BOUNCEABLE);
    expect(toFriendlyTonAddress(NON_BOUNCEABLE, true)).toBe(BOUNCEABLE);
  });

  test('refuses what is not an address', () => {
    expect(parseTonAddress('EQDKbjIcfM6ezt8KjKJJLshZJJSqX7XOA4ff-W72r5gqPrHG')).toBeUndefined();
    expect(parseTonAddress('wallet.ton')).toBeUndefined();
    expect(parseTonAddress('')).toBeUndefined();
    expect(toFriendlyTonAddress(undefined)).toBeUndefined();
  });
});
