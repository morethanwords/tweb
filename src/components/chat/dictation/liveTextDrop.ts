/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import smoothstep01 from '@helpers/number/smoothstep01';
import {lerp} from '@helpers/lerp';

const SWELL_DURATION = .1;
const SWELL_START = [12, 6];
const SWELL_END = [26, 20];
const SWELL_RISE = 11;
/** the speed it is thrown up with, points per second */
const LAUNCH_SPEED = 470;
/** it flies to a point this far above the card's middle, on a spring (response, damping fraction) */
const APEX_ABOVE = 22;
const FLIGHT_SPRING = [.4, 1] as const;
const DROP_SIDE = 30;
const MAX_STRETCH = .16;
/** opening out: each edge on a spring to the card's, the ends loosest */
const SIDE_SPRING = [.48, 1] as const;
const TOP_SPRING = [.36, 1] as const;
const BOTTOM_SPRING = [.4, 1] as const;
const MAX_DURATION = 1.6;
/** the simulation's step, and how often a frame of it is kept, s */
const STEP = 1 / 240;
const FRAME = 1 / 60;

export type LiveDropFrame = {
  t: number,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number
};

export type LiveDropPath = {
  frames: LiveDropFrame[],
  openAt: number,
  duration: number
};

function springForce(position: number, velocity: number, target: number, [response, damping]: readonly [number, number]) {
  const omega = 2 * Math.PI / response;
  return -omega * omega * (position - target) - 2 * damping * omega * velocity;
}

export function simulateLiveDrop(options: {width: number, height: number, gap: number, pt: number, maxRadius: number, originX?: number}): LiveDropPath {
  const {width, height, gap, pt, maxRadius} = options;
  const target = {left: 0, top: 0, right: width, bottom: height};
  const originX = Math.min(width - 24 * pt, Math.max(24 * pt, options.originX ?? width / 2));
  const originY = height + gap;
  const frames: LiveDropFrame[] = [];
  const push = (t: number, x: number, y: number, w: number, h: number) => {
    frames.push({t, x, y, width: w, height: h, radius: Math.min(maxRadius, Math.min(w, h) / 2)});
  };

  for(let t = 0; t < SWELL_DURATION; t += FRAME) {
    const u = t / SWELL_DURATION;
    const eased = smoothstep01(u);
    const w = lerp(SWELL_START[0], SWELL_END[0], eased) * pt;
    const h = lerp(SWELL_START[1], SWELL_END[1], eased) * pt;
    const y = originY + (3 - SWELL_RISE * u * u) * pt;
    push(t, originX - w / 2, y - h / 2, w, h);
  }

  let x = originX, y = originY + (3 - SWELL_RISE) * pt;
  let vx = 0, vy = -LAUNCH_SPEED * pt;
  const apexX = (target.left + target.right) / 2;
  const apexY = (target.top + target.bottom) / 2 - APEX_ABOVE * pt;
  let opening = false;
  let openAt: number;
  let edges: number[], edgeVelocities: number[];
  const goals = [target.left, target.top, target.right, target.bottom];
  const springs = [SIDE_SPRING, TOP_SPRING, SIDE_SPRING, BOTTOM_SPRING];
  let t = SWELL_DURATION;
  let nextFrame = t;
  let flyingFrame = {x: originX - DROP_SIDE * pt / 2, y: y - DROP_SIDE * pt / 2, w: DROP_SIDE * pt, h: DROP_SIDE * pt};
  while(t < MAX_DURATION) {
    if(!opening) {
      vy += springForce(y, vy, apexY, FLIGHT_SPRING) * STEP;
      vx += springForce(x, vx, apexX, FLIGHT_SPRING) * STEP;
      x += vx * STEP;
      y += vy * STEP;
      const stretch = MAX_STRETCH * Math.min(1, Math.abs(vy) / (600 * pt));
      const w = DROP_SIDE * pt * (1 - stretch / 2), h = DROP_SIDE * pt * (1 + stretch);
      flyingFrame = {x: x - w / 2, y: y - h / 2, w, h};
      if(vy > -60 * pt || t > SWELL_DURATION + .4) {
        opening = true;
        openAt = t;
        edges = [flyingFrame.x, flyingFrame.y, flyingFrame.x + flyingFrame.w, flyingFrame.y + flyingFrame.h];
        const spread = 200 * pt;
        edgeVelocities = [vx - spread, vy, vx + spread, vy];
      }
    } else {
      for(let i = 0; i < 4; ++i) {
        edgeVelocities[i] += springForce(edges[i], edgeVelocities[i], goals[i], springs[i]) * STEP;
        edges[i] += edgeVelocities[i] * STEP;
      }

      const settled = edges.every((edge, i) => Math.abs(edge - goals[i]) <= .3 * pt &&Math.abs(edgeVelocities[i]) <= 10 * pt);
      if(settled) break;
    }

    t += STEP;
    if(t >= nextFrame) {
      nextFrame += FRAME;
      if(opening) push(t, edges[0], edges[1], Math.max(2, edges[2] - edges[0]), Math.max(2, edges[3] - edges[1]));
      else push(t, flyingFrame.x, flyingFrame.y, flyingFrame.w, flyingFrame.h);
    }
  }

  const duration = Math.min(MAX_DURATION, t);
  push(duration, target.left, target.top, width, height);
  return {frames, openAt: openAt ?? duration, duration};
}

export function liveDropKeyframes(path: LiveDropPath, box: {left: number, top: number, right: number, bottom: number}): Keyframe[] {
  const {frames, duration} = path;
  const px = (value: number) => `${value.toFixed(2)}px`;
  let offset = 0;
  return frames.map((frame) => ({
    offset: offset = Math.max(offset, Math.min(1, frame.t / duration)),
    clipPath: `inset(${px(frame.y - box.top)} ${px(box.right - frame.x - frame.width)} ${px(box.bottom - frame.y - frame.height)} ${px(frame.x - box.left)} round ${px(Math.max(0, frame.radius))})`
  }));
}

/**
 * Plays `path` on `drop` (a layer of the card's glass, absolutely placed in the card): it is set over all the path
 * covers and cut to each frame's shape; and on `field` (the card, `width` × `height`), whatever it holds shown only
 * inside the drop (its text and its light never get ahead of the glass). Resolves true once it has settled.
 */
export function playLiveDrop(drop: HTMLElement, path: LiveDropPath, field?: HTMLElement, width?: number, height?: number) {
  const {frames, duration} = path;
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for(const frame of frames) {
    left = Math.min(left, frame.x);
    top = Math.min(top, frame.y);
    right = Math.max(right, frame.x + frame.width);
    bottom = Math.max(bottom, frame.y + frame.height);
  }

  Object.assign(drop.style, {left: `${left}px`, top: `${top}px`, width: `${right - left}px`, height: `${bottom - top}px`});
  const timing: KeyframeAnimationOptions = {duration: duration * 1000, easing: 'linear', fill: 'both'};
  const animations = [drop.animate(liveDropKeyframes(path, {left, top, right, bottom}), timing)];
  if(field) animations.push(field.animate(liveDropKeyframes(path, {left: 0, top: 0, right: width, bottom: height}), timing));
  return {animations, finished: animations[0].finished.then(() => true, () => false)};
}
