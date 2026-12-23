/**
 * A cubic Hermite step over `t` in [0, 1]: from `from`, leaving it at `fromSlope`, to `to`, arriving at `toSlope` (the
 * slopes per the whole step). With the defaults it comes to 1 at rest
 */
export default function hermite(t: number, from: number, fromSlope: number, to = 1, toSlope = 0) {
  const t2 = t * t, t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * from + (t3 - 2 * t2 + t) * fromSlope + (-2 * t3 + 3 * t2) * to + (t3 - t2) * toSlope;
}
