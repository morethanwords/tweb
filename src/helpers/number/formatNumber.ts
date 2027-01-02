import clamp from '@helpers/number/clamp';

export default function formatNumber(bytes: number, decimals = 2): string {
  if(bytes === 0) return '0';
  if(bytes < 0) return '-' + formatNumber(-bytes, decimals);

  const k = 1000;
  const dm = decimals < 0 ? 0 : decimals;
  const sizes = ['', 'K', 'M', 'B', 'T'];

  // * `i` is log-derived and otherwise unbounded at the top, so clamp it to the last
  // * available unit: an out-of-range magnitude would index past `sizes`, making
  // * `value + undefined` === NaN and breaking the declared `: string` return.
  // * And at the bottom: an average below 1 gives a negative `i`.
  let i = clamp(Math.floor(Math.log(bytes) / Math.log(k)), 0, sizes.length - 1);
  let value = parseFloat((bytes / Math.pow(k, i)).toFixed(dm));

  // Rounding can reach the next unit: 999999 is 1M, not 1000K
  if(value >= k && i < sizes.length - 1) {
    value /= k;
    ++i;
  }

  return value + sizes[i];
}
