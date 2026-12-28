// @vitest-environment ./src/tests/domEnv.ts
import paymentsWrapCurrencyAmount from '@helpers/paymentsWrapCurrencyAmount';

test('a currency the app does not know yet is named by its code', () => {
  expect(paymentsWrapCurrencyAmount(12345, 'XYZ', false, false, true)).toBe('XYZ 123.45');
});
