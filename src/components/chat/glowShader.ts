/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

export const GLOW_SHADER_COMMON = `
// * the distance from a rounded rectangle centred at the origin, outside positive
float roundRectDistance(vec2 p, vec2 halfSize, float radius) {
  vec2 q = abs(p) - halfSize + radius;
  return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - radius;
}

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
}

// * how lit a point is so far ahead of a sheen's front (negative: in its wake)
float sheenIntensity(float ahead) {
  if(ahead >= 0.) return exp(-ahead * ahead / (2. * 11. * 11.));
  return .6 * exp(ahead / 55.) + .4 * exp(-ahead * ahead / (2. * 7. * 7.));
}

// * how far a crossing is along its way at a progress of 0 to 1: part linear, part smoothstep
float sheenEase(float progress) {
  return progress * .55 + progress * progress * (3. - 2. * progress) * .45;
}
`;
