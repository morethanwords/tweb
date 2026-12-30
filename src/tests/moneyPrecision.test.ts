import formatStarsAmount, {starsAmountNanounits} from '@appManagers/utils/payments/formatStarsAmount';
import {AmountEntry, parseTypedAmount} from '@components/wallet/visual/amount/entry';
import Currencies from '@config/currencies';
import {parseNanotonFromDecimal} from '@helpers/nanoton';

// Desktop normalizes negative remainders by borrowing a whole Star. Compare the signed total.
test('a debit keeps all nine digits in Stars and TON', () => {
  const stars = formatStarsAmount(-23.000000019);
  const ton = formatStarsAmount(-23.000000019, true);
  expect(stars._).toBe('starsAmount');
  expect(starsAmountNanounits(stars).toString()).toBe('-23000000019');
  expect(ton._).toBe('starsTonAmount');
  expect(String(ton.amount)).toBe('-23000000019');
});

test('paying three whole Stars leaves the fractional balance intact', () => {
  const balance = formatStarsAmount({_: 'starsAmount', amount: '10', nanos: 200_000_000});
  expect(starsAmountNanounits(formatStarsAmount(balance - 3)).toString()).toBe('7200000000');
});

test('pasting a Gram amount above the safe integer range in nanograms keeps the last digit', () => {
  const decimal = parseTypedAmount('12.345.678,000000001');
  const entry = decimal === null ? null : new AmountEntry('0', null, 9).typed(decimal);
  expect(entry?.decimal).toBe('12345678.000000001');
  expect(parseNanotonFromDecimal(entry!.decimal).toString()).toBe('12345678000000001');
});

test('yen reject the decimal point and dinars accept exactly three decimal places', () => {
  const yen = new AmountEntry('125', null, Currencies.JPY.exp);
  expect(yen.typed('.')).toBeNull();
  expect(yen.typed('.5')).toBeNull();
  const dinars = new AmountEntry('0', null, Currencies.BHD.exp);
  expect(dinars.typed('10.005')?.decimal).toBe('10.005');
  expect(dinars.typed('10.0051')).toBeNull();
});
