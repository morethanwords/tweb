/** One percent of `height` in pixels, rounded to two decimals: what `--vh` is (the viewport's height on a phone) */
export default function toViewportUnit(height: number) {
  return +(height * 0.01).toFixed(2);
}
