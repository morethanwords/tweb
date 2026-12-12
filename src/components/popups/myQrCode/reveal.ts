import BezierEasing from '@vendor/bezierEasing';
import {smoothstepBetween} from '@helpers/number/smoothstep01';

export const SHEET_EASING = 'cubic-bezier(.16, 1, .3, 1)';
export const sheetEase = BezierEasing(0.16, 1, 0.3, 1);
export const SHEET_OPEN_MS = 420, SHEET_CLOSE_MS = 360;

export const OPEN_MS = 860;

export function revealSpring(t: number) {
  const z = 0.9, w0 = 2 * Math.PI / 0.62, wd = w0 * Math.sqrt(1 - z * z);
  return 1 - Math.exp(-z * w0 * t) * (Math.cos(wd * t) + z / Math.sqrt(1 - z * z) * Math.sin(wd * t));
}

/** The open's value at `v` (0 to 1 of its time): the spring over 0.86 s, blended into exactly 1 over the last 15% of the time, so its end has no step */
export function revealOpening(v: number) {
  if(v >= 1) return 1;
  const spring = revealSpring(v * 0.86);
  return spring + (1 - spring) * smoothstepBetween(0.85, 1, v);
}

export function sampledKeyframes(frame: (u: number) => Keyframe, steps = 30): Keyframe[] {
  const keyframes: Keyframe[] = [];
  for(let i = 0; i <= steps; ++i) {
    keyframes.push({...frame(i / steps), offset: i / steps});
  }

  return keyframes;
}
