/** A number to two decimals: coordinates and lengths written into markup */
export default function roundToHundredths(value: number) {
  return Math.round(value * 100) / 100;
}
