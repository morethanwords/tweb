import clamp from '@helpers/number/clamp';

export default function smoothstep01(value: number) {
  const t = clamp(value, 0, 1);
  return t * t * (3 - 2 * t);
}

export function smoothstepBetween(from: number, to: number, value: number) {
  return smoothstep01((value - from) / (to - from));
}
