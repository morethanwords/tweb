/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import GlowCanvases, {type GlowSurface} from '@components/chat/glowCanvases';
import {GLOW_SHADER_COMMON} from '@components/chat/glowShader';
import composerLightStyles from '@components/chat/composerLight.module.scss';
import animateHeld from '@helpers/dom/animateHeld';
import {drawSheenBand, LIGHT_LEAD_IN, makeGlassFill, PROCESSING_PASSES, toggleLight} from '@components/chat/composerLight';
import {getDictationPalette, readDictationField, type DictationFieldReading, type DictationPalette} from '@components/chat/dictation/dictationPalette';
import type {ColorRgb} from '@helpers/color';
import {lerpArray} from '@helpers/lerp';
import clamp from '@helpers/number/clamp';
import {CROSS_FADE_KEYFRAMES} from '@helpers/dom/crossfadeContent';
import fadeOutFromCurrent, {fadeOutAndRemove} from '@helpers/dom/fadeOutFromCurrent';
import removeWithAnimations from '@helpers/dom/removeWithAnimations';
import liteMode from '@helpers/liteMode';

const MARGIN = 34;
const LIGHT_HEIGHT = 13;
const WAVE = .85;
const LEVEL_RISE = 14;
const LEVEL_FALL = 3.5;
const PRESENCE_IN = 5;
const PRESENCE_OUT = 2.4;
const PROCESSING_RATE = 4;
const CARD_IN = 300;
const CARD_OUT = 500;
const STATIC_FADE = 150;
// * how long iOS's presence takes to fall from full to nothing (at 2.4 a second, to .002)
const STOP_AT_MOST = 2700;
const PLAIN_FLOOR = .45;
const PLAIN_EASE = 120;

const SHEEN_TIMING = PROCESSING_PASSES.flatMap(({period, crossing, delay, margin}) => [period / 1000, crossing / 1000, delay / 1000, margin]);
const SHEEN_SEEDS = [0, 2];
const SHEEN_SHAPE = PROCESSING_PASSES.flatMap(({lean, strength}, index) => [lean, strength, SHEEN_SEEDS[index], 0]);

type Light = {
  position: number,
  speed: number,
  distance: number,
  intensity: number,
  reach: number,
  colorIndex: number,
  delay: number,
  introDistance: number,
  introDuration: number
};

/**
 * A point on the outline of a rounded rectangle and the outline's outward direction there: `position` runs once round
 * for 0…1 (it wraps), clockwise on screen, from the middle of the right edge (`chatInputDictationOutlinePoint`)
 */
export function getOutlinePoint(rect: {x: number, y: number, width: number, height: number}, radius: number, position: number) {
  const r = Math.max(0, Math.min(radius, Math.min(rect.width, rect.height) / 2));
  const a = Math.max(0, rect.width - 2 * r), b = Math.max(0, rect.height - 2 * r);
  const c = Math.PI / 2 * r;
  const length = 2 * a + 2 * b + 4 * c;
  const maxX = rect.x + rect.width, maxY = rect.y + rect.height, midY = rect.y + rect.height / 2;
  if(length <= 0) return {x: rect.x + rect.width / 2, y: midY, nx: 1, ny: 0};
  let t = (position - Math.floor(position)) * length;
  const arc = (cx: number, cy: number, angle: number, distance: number) => {
    const theta = angle + (r > 0 ? distance / r : 0);
    const nx = Math.cos(theta), ny = Math.sin(theta);
    return {x: cx + nx * r, y: cy + ny * r, nx, ny};
  };
  if(t <= b / 2) return {x: maxX, y: midY + t, nx: 1, ny: 0};
  t -= b / 2;
  if(t <= c) return arc(maxX - r, maxY - r, 0, t);
  t -= c;
  if(t <= a) return {x: maxX - r - t, y: maxY, nx: 0, ny: 1};
  t -= a;
  if(t <= c) return arc(rect.x + r, maxY - r, Math.PI / 2, t);
  t -= c;
  if(t <= b) return {x: rect.x, y: maxY - r - t, nx: -1, ny: 0};
  t -= b;
  if(t <= c) return arc(rect.x + r, rect.y + r, Math.PI, t);
  t -= c;
  if(t <= a) return {x: rect.x + r + t, y: rect.y, nx: 0, ny: -1};
  t -= a;
  if(t <= c) return arc(maxX - r, rect.y + r, Math.PI * 1.5, t);
  t -= c;
  return {x: maxX, y: rect.y + r + t, nx: 1, ny: 0};
}

export function getNearestOutlinePosition(rect: Parameters<typeof getOutlinePoint>[0], radius: number, x: number, y: number) {
  let best = 0, bestDistance = Infinity;
  for(let i = 0; i < 96; ++i) {
    const point = getOutlinePoint(rect, radius, i / 96);
    const distance = (point.x - x) ** 2 + (point.y - y) ** 2;
    if(distance < bestDistance) {
      bestDistance = distance;
      best = i / 96;
    }
  }
  return best;
}

export class DictationGlowModel {
  public lights: Light[] = [];
  public time = 0;
  public targetLevel = 0;
  public level = 0;
  public isListening = false;
  public isProcessing = false;
  public presence = 0;
  public processing = 0;
  public processingTime = 0;
  private startTime = 0;
  private waveStart: number;
  public waveOrigin = {x: 0, y: 0};

  constructor(private mirrored = false) {
    this.resetLights(0);
  }

  public get isIdle() {
    return !this.isListening && !this.isProcessing && this.presence <= .001 && this.processing <= .001 && this.waveStart === undefined;
  }

  public start(origin: {x: number, y: number}, outlinePosition: number) {
    this.startTime = this.time;
    this.waveStart = this.time;
    this.waveOrigin = origin;
    this.resetLights(outlinePosition);
  }

  // * right to left they go the other way round: the first still up and along the top
  private resetLights(origin: number) {
    const way = this.mirrored ? -1 : 1;
    this.lights = [
      {position: origin, speed: -way / 8.6, distance: 9, intensity: 1, reach: 36, colorIndex: 0, delay: 0, introDistance: -.5 * way, introDuration: 1},
      {position: origin, speed: way / 7.4, distance: 9, intensity: .9, reach: 34, colorIndex: 1, delay: .05, introDistance: .5 * way, introDuration: 1.1},
      {position: origin + .5, speed: way / 13, distance: 15, intensity: .7, reach: 52, colorIndex: 2, delay: .9, introDistance: .08 * way, introDuration: 1.2}
    ];
  }

  public advance(delta: number) {
    const dt = Math.max(0, Math.min(.1, delta));
    this.time += dt;
    const levelRate = this.targetLevel > this.level ? LEVEL_RISE : LEVEL_FALL;
    this.level += (this.targetLevel - this.level) * Math.min(1, dt * levelRate);

    const presenceTarget = this.isListening || this.isProcessing ? 1 : 0;
    const presenceRate = presenceTarget > this.presence ? PRESENCE_IN : PRESENCE_OUT;
    this.presence += (presenceTarget - this.presence) * Math.min(1, dt * presenceRate);
    if(Math.abs(this.presence - presenceTarget) < .002) this.presence = presenceTarget;

    const processingTarget = this.isProcessing ? 1 : 0;
    this.processing += (processingTarget - this.processing) * Math.min(1, dt * PROCESSING_RATE);
    if(Math.abs(this.processing - processingTarget) < .002) this.processing = processingTarget;
    if(this.isProcessing) this.processingTime += dt;

    if(this.waveStart !== undefined && this.time - this.waveStart > WAVE) this.waveStart = undefined;

    const speedScale = 1 + .6 * this.level + 1.8 * this.processing;
    for(const light of this.lights) {
      if(this.time - this.startTime - light.delay > light.introDuration) light.position += light.speed * speedScale * dt;
    }
  }

  public getLights(rect: Parameters<typeof getOutlinePoint>[0], radius: number) {
    const voice = .78 + .62 * this.level;
    const pulse = 1 + .25 * this.processing * Math.sin(this.time * 7);
    const out = new Float32Array(16);
    this.lights.forEach((light, index) => {
      const elapsed = this.time - this.startTime - light.delay;
      let position = light.position;
      let intensity = light.intensity * voice * pulse;
      if(elapsed < 0) intensity = 0;
      else if(elapsed < light.introDuration) {
        // * out of a fast start, the last stretch at about the lap's speed
        const t = elapsed / light.introDuration;
        position += light.introDistance * (1 - Math.pow(1 - t, 2.6));
        intensity *= Math.min(1, elapsed / .18);
      } else position += light.introDistance;
      const point = getOutlinePoint(rect, radius, position);
      out.set([point.x + point.nx * light.distance, point.y + point.ny * light.distance, intensity, light.reach], index * 4);
    });
    out[15] = 1;
    return out;
  }

  public get wave() {
    return this.waveStart === undefined ? -1 : Math.min(1, (this.time - this.waveStart) / WAVE);
  }

  public settle() {
    this.presence = 1;
    this.waveStart = undefined;
    this.time = this.startTime + 2;
  }
}

const FRAGMENT = `#version 300 es
precision highp float;
out vec4 fragColor;

uniform vec2 boundsSize;   // the canvas, in points
uniform vec2 renderSize;   // in device pixels
uniform vec4 fieldRect;    // the field in it, in points
uniform vec4 lights[4];    // x, y, intensity, reach
uniform vec3 lightColors[4];
uniform vec4 haloColor;    // rgb, and its strength at rest
uniform vec4 innerColor;
uniform vec3 coreColor;
uniform vec3 sheenLeadColor;
uniform vec3 sheenWakeColor;
uniform vec4 sheenPassTiming[2];
uniform vec4 sheenPassShape[2];
uniform vec2 waveOrigin;
uniform float cornerRadius;
uniform float time;
uniform float level;
uniform float presence;
uniform float wave;
uniform float processing;
uniform float isDark;
uniform float pass;        // 0: on and round the glass, 1: in it, under the text
uniform float processingTime;
uniform float sheenDirection; // 1, or -1 right to left

${GLOW_SHADER_COMMON}

float roundRect(vec2 p, vec2 halfSize, float radius, out vec2 normal) {
  vec2 q = abs(p) - halfSize + radius;
  vec2 s = vec2(p.x < 0. ? -1. : 1., p.y < 0. ? -1. : 1.);
  if(q.x > 0. && q.y > 0.) normal = normalize(q) * s;
  else if(q.x > q.y) normal = vec2(s.x, 0.);
  else normal = vec2(0., s.y);
  return roundRectDistance(p, halfSize, radius);
}

vec3 edgeLight(vec2 edgePoint, vec2 facing, float spread, out float total) {
  vec3 result = vec3(0.);
  total = 0.;
  for(int i = 0; i < 4; i++) {
    vec4 light = lights[i];
    if(light.z <= 0.) continue;
    vec2 delta = light.xy - edgePoint;
    float distance = length(delta);
    float facingLight = smoothstep(-.2, .6, dot(facing, delta / max(distance, .001)));
    float reach = light.w + spread;
    float weight = facingLight * light.z * (light.w / reach) / (1. + distance * distance / (reach * reach));
    result += lightColors[i] * weight;
    total += weight;
  }
  return result;
}

vec3 glint(vec2 edgePoint, vec2 facing, float width, out float core) {
  vec3 result = vec3(0.);
  core = 0.;
  for(int i = 0; i < 4; i++) {
    vec4 light = lights[i];
    if(light.z <= 0.) continue;
    vec2 delta = light.xy - edgePoint;
    float distance = length(delta);
    float facingLight = smoothstep(0., .7, dot(facing, delta / max(distance, .001)));
    float streak = exp(-distance * distance / (2. * width * width)) * light.z * facingLight;
    float hot = exp(-distance * distance / (2. * .09 * width * width)) * light.z * facingLight;
    result += lightColors[i] * streak;
    core += hot;
  }
  return result;
}

vec3 farReflection(vec2 edgePoint, vec2 facing, float width) {
  vec2 tangent = vec2(-facing.y, facing.x);
  vec3 result = vec3(0.);
  for(int i = 0; i < 4; i++) {
    vec4 light = lights[i];
    if(light.z <= 0.) continue;
    vec2 delta = light.xy - edgePoint;
    float across = dot(-facing, delta);
    float along = dot(tangent, delta);
    result += lightColors[i] * exp(-along * along / (2. * width * width)) * light.z * smoothstep(0., 6., across);
  }
  return result;
}

float band(float d, float center, float halfWidth, float aa) {
  return smoothstep(center - halfWidth - aa, center - halfWidth + aa, d) * (1. - smoothstep(center + halfWidth - aa, center + halfWidth + aa, d));
}

vec4 premultiplied(vec3 color, float alpha) {
  float a = clamp(alpha, 0., 1.);
  return vec4(min(max(color, vec3(0.)), vec3(a)), a);
}

vec3 lightPools(vec2 p, float depth, float spread, vec2 center, vec2 halfSize, float radius, out float total) {
  vec3 result = vec3(0.);
  total = 0.;
  float edgeFalloff = exp(-depth / spread);
  for(int i = 0; i < 4; i++) {
    vec4 light = lights[i];
    if(light.z <= 0.) continue;
    vec2 lightNormal;
    float lightDistance = roundRect(light.xy - center, halfSize, radius, lightNormal);
    vec2 lightEdge = light.xy - lightNormal * max(lightDistance, 0.);
    vec2 poolCenter = lightEdge - lightNormal * (9. + 6. * level);
    float sigma = 13. + .2 * light.w + 7. * level;
    vec2 delta = p - poolCenter;
    float pool = exp(-dot(delta, delta) / (2. * sigma * sigma));
    float washReach = light.w * .9 + 10. * level;
    vec2 edgeDelta = p - lightEdge;
    float wash = exp(-dot(edgeDelta, edgeDelta) / (2. * washReach * washReach)) * edgeFalloff;
    float weight = (pool * .8 + wash * .9) * light.z;
    result += lightColors[i] * weight;
    total += weight;
  }
  return result;
}

vec3 sparkles(vec2 edgePoint, vec2 normal, float d, float illumination, out float total) {
  total = 0.;
  if(illumination <= .02 || d < -4.5 || d > 1.) return vec3(0.);
  bool horizontal = abs(normal.y) > abs(normal.x);
  float along = horizontal ? edgePoint.x : edgePoint.y;
  float side = horizontal ? (normal.y < 0. ? 0. : 1.) : (normal.x < 0. ? 2. : 3.);
  float cellSize = 6.;
  float cell = floor(along / cellSize);
  vec3 result = vec3(0.);
  for(int k = -1; k <= 1; k++) {
    float c = cell + float(k);
    vec2 seed = vec2(c, side * 17.);
    float h1 = hash(seed), h2 = hash(seed + 3.1), h3 = hash(seed + 7.7), h4 = hash(seed + 11.3);
    if(h4 < .35) continue;
    float position = (c + .15 + .7 * h1) * cellSize;
    float depth = .7 + 2. * h2;
    float rate = 1.4 + 2.2 * h3;
    float flare = pow(max(0., sin(time * rate * 6.2831 + h1 * 40.)), 14.);
    float dx = along - position;
    float dy = -d - depth;
    float size = .45 + .4 * h2;
    float w = exp(-(dx * dx + dy * dy) / (2. * size * size)) * flare;
    result += coreColor * w;
    total += w;
  }
  float lit = min(illumination, 1.2);
  total *= lit;
  return result * lit;
}

float sheenPass(vec2 q, vec2 size, float t, vec4 timing, vec4 shape, inout float chromaSum) {
  float local = t - timing.z;
  if(local < 0.) return 0.;
  float cycle = mod(local, timing.x);
  if(cycle > timing.y) return 0.;
  float progress = cycle / timing.y;
  float eased = sheenEase(progress);
  float bend = 9. * sin(q.y * .05 + t * 2.2 + shape.z) + 3. * sin(q.y * .11 - t * 3.4 + shape.z * 1.7);
  float front = -timing.w + (size.x + 2. * timing.w) * eased + shape.x * (size.y * .5 - q.y) + bend;
  float d = q.x - front;
  float intensity = sheenIntensity(d);
  intensity += .12 * exp(-d * d / (2. * 60. * 60.));
  float along = .72 + .28 * sin(q.y * .075 - t * 3.2 + shape.z * 2.3);
  float result = intensity * along * shape.y;
  chromaSum += result * clamp(d / 22., -1., 1.);
  return result;
}

float sheen(vec2 q, vec2 size, float t, out float chroma) {
  if(sheenDirection < 0.) q.x = size.x - q.x;
  float chromaSum = 0.;
  float total = sheenPass(q, size, t, sheenPassTiming[0], sheenPassShape[0], chromaSum);
  total += sheenPass(q, size, t, sheenPassTiming[1], sheenPassShape[1], chromaSum);
  chroma = total > .0001 ? chromaSum / total : 0.;
  return total;
}

vec3 sheenColor(float chroma) {
  return chroma >= 0. ? mix(haloColor.rgb, sheenLeadColor, chroma) : mix(haloColor.rgb, sheenWakeColor, -chroma);
}

float sheenGlitter(vec2 p, float t) {
  float cellSize = 7.;
  vec2 cell = floor(p / cellSize);
  float result = 0.;
  for(int y = -1; y <= 1; y++) {
    for(int x = -1; x <= 1; x++) {
      vec2 c = cell + vec2(float(x), float(y));
      float h1 = hash(c), h2 = hash(c + 3.1), h3 = hash(c + 7.7), h4 = hash(c + 11.3);
      if(h4 < .35) continue;
      vec2 position = (c + .15 + .7 * vec2(h1, h2)) * cellSize;
      float rate = 2.5 + 3. * h3;
      float flare = pow(max(0., sin(t * rate * 6.2831 + h1 * 40.)), 12.);
      float size = .8 + .5 * h2;
      vec2 delta = p - position;
      result += exp(-dot(delta, delta) / (2. * size * size)) * flare;
    }
  }
  return result;
}

void main() {
  vec2 pixel = vec2(gl_FragCoord.x, renderSize.y - gl_FragCoord.y);
  float pixelsPerPoint = renderSize.y / boundsSize.y;
  vec2 p = pixel / pixelsPerPoint;
  float aa = .6 / pixelsPerPoint;
  vec2 halfSize = fieldRect.zw * .5;
  vec2 center = fieldRect.xy + halfSize;
  float radius = min(cornerRadius, min(halfSize.x, halfSize.y));
  vec2 normal;
  float d = roundRect(p - center, halfSize, radius, normal);
  if(pass < .5 && d < -8.) {
    fragColor = vec4(0.);
    return;
  }

  float waveRing = 0.;
  if(wave >= 0. && wave < 1.) {
    float reach = length(fieldRect.zw) + 60.;
    float waveDistance = length(p - waveOrigin) - wave * reach;
    float waveWidth = 14. + 26. * wave;
    float fade = (1. - wave) * (1. - wave);
    waveRing = exp(-waveDistance * waveDistance / (waveWidth * waveWidth)) * fade * smoothstep(0., .08, wave);
  }

  vec2 edgePoint = p - normal * d;
  float illuminationTotal;
  vec3 illumination = edgeLight(edgePoint, normal, 0., illuminationTotal);

  if(pass > .5) {
    if(d > aa) {
      fragColor = vec4(0.);
      return;
    }
    float inside = 1. - smoothstep(-aa, aa, d);
    float depth = max(-d, 0.);
    float spread = 8. + 11. * level + 4. * processing;
    float edgeGlow = exp(-depth / spread);
    float restStrength = innerColor.a * (.85 + level);
    vec3 color = innerColor.rgb * restStrength * edgeGlow;
    float alpha = restStrength * edgeGlow;
    float poolTotal;
    vec3 pools = lightPools(p, depth, spread, center, halfSize, radius, poolTotal);
    pools = mix(pools, vec3(poolTotal), .32 * (1. - isDark));
    float poolStrength = .3 + .2 * level;
    color += pools * poolStrength;
    alpha += poolTotal * poolStrength;
    float shimmer = .9 + .1 * sin(p.x * .045 + time * 1.1) * sin(p.y * .07 - time * .8 + p.x * .015);
    color *= shimmer;
    alpha *= shimmer;
    float body = .16 + .84 * exp(min(d, 0.) / 22.);
    color += innerColor.rgb * waveRing * .6 * body;
    alpha += waveRing * .6 * body;
    if(processing > 0.) {
      float sheenChroma;
      float lit = sheen(p - fieldRect.xy, fieldRect.zw, processingTime, sheenChroma) * processing;
      if(lit > .001) {
        float strength = lit * (isDark > .5 ? .5 : .62);
        color += sheenColor(sheenChroma) * strength;
        alpha += strength;
        if(lit > .08) {
          float glitter = sheenGlitter(p, processingTime) * smoothstep(.08, .48, lit) * .9;
          color += coreColor * glitter;
          alpha += glitter;
        }
      }
    }
    float interiorStrength = isDark > .5 ? .6 : .82;
    fragColor = premultiplied(color * inside * presence * interiorStrength, alpha * inside * presence * interiorStrength);
    return;
  }

  vec3 color = vec3(0.);
  float alpha = 0.;
  float edgeSheen = 0.;
  float edgeSheenChroma = 0.;
  if(processing > 0.) edgeSheen = sheen(edgePoint - fieldRect.xy, fieldRect.zw, processingTime, edgeSheenChroma) * processing;
  vec3 edgeSheenColor = sheenColor(edgeSheenChroma);
  if(d > -2.) {
    float outward = max(d, 0.);
    float spread = 5. + 9. * level + 4. * processing;
    float outside = smoothstep(-2., 1., d);
    float haze = exp(-outward / spread) * outside;
    float hazeTotal;
    vec3 hazeLight = edgeLight(edgePoint, normal, outward * 1.6, hazeTotal);
    float restStrength = haloColor.a * (.5 + .6 * level + .4 * processing);
    float lit = .22 + .16 * level;
    vec3 hazeColor = haloColor.rgb * (restStrength + waveRing * .5) + edgeSheenColor * edgeSheen * .3 + hazeLight * lit;
    float hazeAlpha = restStrength + waveRing * .5 + edgeSheen * .3 + hazeTotal * lit;
    color += hazeColor * haze;
    alpha += hazeAlpha * haze;
  }
  {
    float bloomWidth = .9 + .5 * level;
    float bloom = exp(-(d + .7) * (d + .7) / (2. * bloomWidth * bloomWidth));
    float lit = .2 + .1 * level;
    color += (illumination * lit + haloColor.rgb * waveRing * .8 + edgeSheenColor * edgeSheen * .6) * bloom;
    alpha += (illuminationTotal * lit + waveRing * .8 + edgeSheen * .6) * bloom;
  }
  float outerLine = band(d, -.6, .3, aa);
  if(outerLine > 0.) {
    float core;
    vec3 glintLight = glint(edgePoint, normal, 26. + 8. * level, core) * (.42 + .2 * level);
    float strength = dot(glintLight, vec3(.299, .587, .114));
    color += (glintLight + coreColor * core * .16) * outerLine;
    alpha += (strength + core * .16) * outerLine;
    vec3 sheenGlint = mix(edgeSheenColor, coreColor, smoothstep(.6, 1.1, edgeSheen)) * edgeSheen * .9;
    color += sheenGlint * outerLine;
    alpha += edgeSheen * .9 * outerLine;
  }
  float innerLine = band(d, -2.6, .3, aa);
  if(innerLine > 0.) {
    vec3 reflection = farReflection(edgePoint, normal, 14.) * (.12 + .08 * level);
    color += reflection * innerLine;
    alpha += dot(reflection, vec3(.299, .587, .114)) * 1.6 * innerLine;
  }
  {
    float sparkleTotal;
    vec3 glitter = sparkles(edgePoint, normal, d, illuminationTotal, sparkleTotal);
    color += glitter * .6;
    alpha += sparkleTotal * .6;
  }
  {
    float line = band(d, -.45, .35, aa);
    float topLight = .55 + .45 * max(-normal.y, 0.);
    float lineStrength = (.12 + .1 * level) * topLight * (1. + isDark * .6);
    color += haloColor.rgb * lineStrength * line;
    alpha += lineStrength * line;
  }
  fragColor = premultiplied(color * presence, alpha * presence);
}`;

export type DictationGlowShape = 'composer' | 'card';

type DictationProcessing = {clock: () => number, rtl: boolean, field?: DictationFieldReading};

type GlowColors = {lights: ColorRgb[], halo: [ColorRgb, number], inner: [ColorRgb, number], core: ColorRgb, lead: ColorRgb, wake: ColorRgb};

// * iOS's colours of the glow (`ChatInputDictationGlowView.colors`)
function getGlowColors(palette: DictationPalette, dark: boolean): GlowColors {
  const white: ColorRgb = [255, 255, 255];
  const mix = (a: ColorRgb, b: ColorRgb, t: number) => lerpArray(a, b, t) as ColorRgb;
  const {base, deeper, ice, azure} = palette;
  return dark ? {
    lights: [azure, deeper.map((value) => Math.min(255, value * 1.1)) as ColorRgb, ice],
    halo: [base, .3],
    inner: [base, .22],
    core: mix(ice, white, .6),
    lead: palette.sheen.lead,
    wake: palette.sheen.wake
  } : {
    lights: [azure, deeper, mix(ice, base, .4)],
    halo: [base, .24],
    inner: [base, .16],
    core: mix(base, white, .55),
    lead: palette.sheen.lead,
    wake: palette.sheen.wake
  };
}

/**
 * `host` is the field the light goes round: positioned, its overflow visible (the haze reaches `MARGIN` points out);
 * a canvas goes first in it (under what it holds) and one last (round it). `start`'s `origin` is in client coordinates,
 * by default the composer's send button side or the card's foot.
 */
export default class DictationGlow {
  private canvases: GlowCanvases;
  private plain: HTMLElement;
  private model: DictationGlowModel;
  private level: number;
  private unit = 1;
  private radius: number;
  private rtl: boolean;
  private lastFrame: number;
  private stopping: Promise<void>;
  private stopTimer: number;
  private resolveStop: () => void;
  private disposed = false;
  private started = false;
  private lit = false;
  private shape: DictationGlowShape;
  private glass: HTMLElement;
  private clock: () => number;

  constructor(private host: HTMLElement, options: {shape: DictationGlowShape}) {
    this.shape = options.shape;
  }

  public start(origin?: {x: number, y: number}) {
    this.begin(origin);
  }

  /**
   * The light of AI working, with no listening before it: its passes on `clock` (ms) crossing the way `rtl` says. At the
   * reduced level the halo stands still; without the shader the passes cross the glass the plain way. `field`: the
   * host read already, when the caller has.
   */
  public startProcessing(options: DictationProcessing) {
    this.begin(undefined, options);
  }

  private begin(origin?: {x: number, y: number}, processing?: DictationProcessing) {
    if(this.disposed) return;
    if(this.started) {
      if(!processing) this.setListening(true);
      return;
    }

    this.started = true;
    const level = this.level = liteMode.getAnimationLevel();
    if(!level) return;
    if(processing && level < 2) {
      this.startPlain();
      return;
    }

    const {host} = this;
    const {rect, unit, accent, dark} = processing?.field ?? readDictationField(host);
    this.unit = unit;
    this.radius = (parseFloat(getComputedStyle(host).borderTopLeftRadius) || Infinity) / this.unit;
    this.rtl = getComputedStyle(host).direction === 'rtl';
    const palette = getDictationPalette(accent, dark);
    const colors = getGlowColors(palette, dark);
    const sheenRtl = processing ? processing.rtl : this.rtl;
    this.clock = processing?.clock;
    const model = this.model = new DictationGlowModel(this.rtl);
    const from = origin ?? this.getDefaultOrigin(rect);
    const fieldRect = {x: MARGIN, y: MARGIN, width: rect.width / unit, height: rect.height / unit};
    const waveOrigin = {x: (from.x - rect.left) / unit + MARGIN, y: (from.y - rect.top) / unit + MARGIN};
    model.start(waveOrigin, getNearestOutlinePosition(fieldRect, this.radius, waveOrigin.x, waveOrigin.y));
    if(processing) {
      model.settle();
      model.isProcessing = true;
      model.processing = 1;
    } else model.isListening = true;

    try {
      this.canvases = new GlowCanvases(host, {
        fragment: FRAGMENT,
        margin: MARGIN * this.unit,
        continuous: level > 1,
        onLayout: (surface) => this.layoutSurface(surface, colors, dark, sheenRtl),
        onFrame: this.onFrame
      });
    } catch{
      this.startPlain();
      if(processing) this.startGlass(rect, palette, dark, sheenRtl);
      return;
    }

    if(this.shape === 'composer') toggleLight(host, this.lit = true);

    const canvases = [this.canvases.exterior, this.canvases.interior];
    if(processing) for(const canvas of canvases) animateHeld(canvas, CROSS_FADE_KEYFRAMES, STATIC_FADE);
    else if(this.shape === 'card') for(const canvas of canvases) animateHeld(canvas, CROSS_FADE_KEYFRAMES, CARD_IN);
    if(level > 1) return;
    this.model.settle();
    this.canvases.render();
    for(const canvas of [this.canvases.exterior, this.canvases.interior]) animateHeld(canvas, CROSS_FADE_KEYFRAMES, STATIC_FADE);
  }

  public setListening(listening: boolean) {
    if(!this.model || this.disposed) return;
    this.model.isListening = listening;
    if(!listening) this.model.targetLevel = 0;
    if(this.shape === 'card' && this.canvases) {
      for(const canvas of [this.canvases.exterior, this.canvases.interior]) {
        canvas.animate([{opacity: getComputedStyle(canvas).opacity}, {opacity: listening ? 1 : 0}], {
          duration: listening ? CARD_IN : CARD_OUT,
          easing: 'ease-out',
          fill: 'forwards'
        });
      }
    }
    this.wake();
  }

  public setLevel(level: number | undefined) {
    if(!this.model || this.level < 2) return;
    const value = clamp(level ?? 0, 0, 1);
    this.model.targetLevel = value;
    if(this.plain) {
      this.plain.style.filter = level === undefined ? '' : `opacity(${(PLAIN_FLOOR + (1 - PLAIN_FLOOR) * value).toFixed(2)})`;
    }
  }

  public setProcessing(processing: boolean) {
    if(!this.model || this.disposed) return;
    if(processing && !this.model.isProcessing) this.model.processingTime = 0;
    this.model.isProcessing = processing;
    this.wake();
  }

  /** `fade`: out over so many ms, instead of as the light goes by itself */
  public stop(fade?: number) {
    if(this.stopping) return this.stopping;
    if((!this.model && !this.plain) || this.disposed) return this.stopping = Promise.resolve();
    if(this.model) {
      this.model.isListening = this.model.isProcessing = false;
      this.model.targetLevel = 0;
    }

    this.stopping = new Promise<void>((resolve) => this.resolveStop = resolve);
    if(this.plain) {
      const fades = [this.plain, this.glass].filter(Boolean).map((element) => fadeOutAndRemove(element, fade ?? STATIC_FADE));
      void Promise.all(fades).then(() => this.dispose());
    } else if(fade !== undefined || this.level < 2 || this.shape === 'card') {
      const duration = fade ?? (this.level < 2 ? STATIC_FADE : CARD_OUT);
      const fades = [this.canvases.exterior, this.canvases.interior].map((canvas) => {
        return fadeOutFromCurrent(canvas, duration).finished;
      });
      void Promise.all(fades).catch(() => {}).then(() => this.dispose());
    }
    else this.stopTimer = window.setTimeout(() => this.dispose(), STOP_AT_MOST);
    return this.stopping;
  }

  public dispose() {
    if(this.disposed) return;
    this.disposed = true;
    clearTimeout(this.stopTimer);
    this.canvases?.destroy();
    this.canvases = undefined;
    if(this.lit) toggleLight(this.host, this.lit = false);
    for(const element of [this.plain, this.glass]) if(element) removeWithAnimations(element);
    this.plain = this.glass = undefined;
    this.resolveStop?.();
  }

  private wake() {
    if(this.level > 1) this.canvases?.setContinuous(true);
  }

  private getDefaultOrigin(rect: DOMRect) {
    if(this.shape === 'card') return {x: rect.left + rect.width / 2, y: rect.bottom};
    const side = rect.height / 2;
    return {x: this.rtl ? rect.left - side : rect.right + side, y: rect.top + rect.height / 2};
  }

  private layoutSurface(surface: GlowSurface, colors: GlowColors, dark: boolean, sheenRtl: boolean) {
    const {gl, uniforms, interior, field} = surface;
    const unit = this.unit;
    gl.uniform2f(uniforms.boundsSize, surface.width / unit, surface.height / unit);
    gl.uniform2f(uniforms.renderSize, surface.canvas.width, surface.canvas.height);
    gl.uniform4f(uniforms.fieldRect, field.left / unit, field.top / unit, field.width / unit, field.height / unit);
    gl.uniform1f(uniforms.cornerRadius, this.radius);
    gl.uniform1f(uniforms.pass, interior ? 1 : 0);
    gl.uniform1f(uniforms.isDark, dark ? 1 : 0);
    const rgb = (color: ColorRgb) => color.map((value) => value / 255);
    gl.uniform3fv(uniforms.lightColors, [0, 1, 2, 2].flatMap((index) => rgb(colors.lights[index])));
    gl.uniform4f(uniforms.haloColor, ...rgb(colors.halo[0]) as [number, number, number], colors.halo[1]);
    gl.uniform4f(uniforms.innerColor, ...rgb(colors.inner[0]) as [number, number, number], colors.inner[1]);
    gl.uniform3fv(uniforms.coreColor, rgb(colors.core));
    gl.uniform3fv(uniforms.sheenLeadColor, rgb(colors.lead));
    gl.uniform3fv(uniforms.sheenWakeColor, rgb(colors.wake));
    gl.uniform4fv(uniforms.sheenPassTiming, SHEEN_TIMING);
    gl.uniform4fv(uniforms.sheenPassShape, SHEEN_SHAPE);
    gl.uniform1f(uniforms.sheenDirection, sheenRtl ? -1 : 1);
  }

  private onFrame = (surfaces: GlowSurface[]) => {
    const {model} = this;
    const now = performance.now();
    if(this.level > 1) {
      model.advance(this.lastFrame === undefined ? 1 / 60 : (now - this.lastFrame) / 1000);
      this.lastFrame = now;
    }

    if(this.clock) model.processingTime = this.clock() / 1000;

    for(const surface of surfaces) {
      const {gl, uniforms, field, interior} = surface;
      const unit = this.unit;
      const rect = interior ?
        {x: 0, y: 0, width: field.width / unit, height: field.height / unit} :
        {x: field.left / unit, y: field.top / unit, width: field.width / unit, height: field.height / unit};
      gl.uniform4fv(uniforms.lights, model.getLights(rect, this.radius));
      const {waveOrigin} = model;
      const shift = interior ? MARGIN : 0;
      gl.uniform2f(uniforms.waveOrigin, waveOrigin.x - shift, waveOrigin.y - shift);
      gl.uniform1f(uniforms.time, model.time);
      gl.uniform1f(uniforms.level, model.level);
      gl.uniform1f(uniforms.presence, model.presence);
      gl.uniform1f(uniforms.wave, model.wave);
      gl.uniform1f(uniforms.processing, model.processing);
      gl.uniform1f(uniforms.processingTime, model.processingTime);
    }

    if(this.level > 1 && model.isIdle && this.canvases) {
      this.canvases.setContinuous(false);
      this.lastFrame = undefined;
      if(this.stopping) queueMicrotask(() => this.dispose());
    }
  };

  private startGlass(rect: DOMRect, palette: DictationPalette, dark: boolean, rtl: boolean) {
    const glass = this.glass = document.createElement('div');
    glass.className = composerLightStyles.glass;
    for(const pass of PROCESSING_PASSES) {
      drawSheenBand(glass, {
        pass,
        width: rect.width,
        height: rect.height,
        offset: 0,
        unit: this.unit,
        rtl,
        palette,
        fill: makeGlassFill(dark),
        leadIn: LIGHT_LEAD_IN
      });
    }

    this.host.prepend(glass);
    if(this.shape === 'composer') toggleLight(this.host, this.lit = true);
  }

  private startPlain() {
    const halo = this.plain = document.createElement('div');
    halo.className = composerLightStyles.halo;
    halo.style.transition = `filter ${PLAIN_EASE}ms linear`;
    this.host.append(halo);
    animateHeld(halo, CROSS_FADE_KEYFRAMES, STATIC_FADE);
  }
}
