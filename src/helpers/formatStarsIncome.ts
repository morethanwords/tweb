/** What Stars bring when they are withdrawn. Rounded in whole cents: 0.495 has no exact float, and `toFixed` would drop it to 0.49 */
export default function formatStarsIncome(stars: number, withdrawRateX1000: number) {
  return '$' + (Math.round(stars * withdrawRateX1000 / 1000) / 100).toFixed(2);
}
