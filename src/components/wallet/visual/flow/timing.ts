import {spring, impact} from '@components/wallet/visual/motion';
import {Vec2} from '@components/wallet/visual/math';

/** The flight from the screen into the row, seconds. */
export const TRAVEL = 0.5;
export const PENDING = 3.0;
export const MORPH_AT = 0.32;
export const STAR_SPAN = 1.25;
export const ROW_SPIN = 6.5;
export const PENDING_GEM = 34;
export const GEM_INK = 1.06;
export const LIFT_SCALE = 0.035;
export const LIFT_RISE = 2;
export const PLATE_OUT_X = 8.5;
export const PLATE_OUT_Y = 3;
export const BIG_SCALE = 0.33;
export const ROW_HEIGHT = 76;
export const FLY_CANVAS = 150;
export const ROW_DELAY = 0.1;

export function toss(a: Vec2, b: Vec2, apex: number, t: number): Vec2 {
  const d = b[1] - a[1];
  const rise = apex + Math.max(0, -d);
  const B = -2 * rise - 2 * Math.sqrt(rise * rise + rise * d);
  const C = d - B;
  return [a[0] + (b[0] - a[0]) * t, a[1] + B * t + C * t * t];
}

export function rowLift(now: number, liftStart: number, settleStart: number): number {
  let v = spring(now - liftStart);
  if(settleStart !== null) v *= 1 - spring(now - settleStart, 8, 13);
  return v;
}

export function rowBig(now: number, settleStart: number): number {
  if(settleStart === null) return 1;
  const u = Math.min(1, Math.max(0, (now - settleStart) / 0.3));
  return Math.pow(1 - u, 3);
}

export function rowDip(now: number, landStart: number): number {
  return 5 * impact(now - landStart);
}

export function gemSlot(rowWidth: number, big: number, rowHeight = ROW_HEIGHT, rtl?: boolean): Vec2 {
  const w = rowWidth;
  const pending: Vec2 = [w - 12 - PENDING_GEM / 2, rowHeight / 2];
  const normal: Vec2 = [w - 12 - 7 + 0.4, 8 + 10.5];
  const x = normal[0] + (pending[0] - normal[0]) * big;
  return [rtl ? w - x : x, normal[1] + (pending[1] - normal[1]) * big];
}
