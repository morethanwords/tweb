/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import {gemBreath, gemSendEnergy, gemSendHit} from '@components/wallet/visual/gem/send';

export type BumpCurve = {
  rise: number,
  hold: number,
  fall: number,
  settle: number,
  fallEase: number,
  undershoot: number
};

export const GEM_TURN = 2 * Math.PI / 18 * 1.70775;

export const SETTLE_BUMP: BumpCurve ={rise: 150, hold: 33, fall: 200, settle: 200, fallEase: 1.2, undershoot: .043};
export const READ_PRESS: BumpCurve = {rise: 33, hold: 0, fall: 167, settle: 300, fallEase: 1.2, undershoot: .64};
export const SETTLE_AMPLITUDE = .07;
export const READ_POP_AMPLITUDE = .03;
export const READ_PRESS_DEPTH = .025;

export const GLARE_DURATION = 1100;
export const GLARE_PAUSE = 400;
export const SPIN_DURATION = 1700;
export const SENDING_SPEED = 90;
export const READ_ROLL_FIRST = 876;
export const READ_ROLL_DURATION = 1000;
const READ_ROLL_EASE = 1.5;
const READ_ROLL_CYCLE = 10;
export const READ_SPACING = 900;
export const REVEAL_FILL = 160;
export const REVEAL_COLOR_DELAY = 20;
export const REVEAL_COLOR = 200;
export const REVEAL_WORD_DELAY = 33;
export const REVEAL_WORD = 140;
export const REVEAL_CLOCK = 43;

export function bumpDuration(curve: BumpCurve) {
  return curve.rise + curve.hold + curve.fall + curve.settle;
}

export function bumpShape(curve: BumpCurve, elapsed: number) {
  if(elapsed <= 0 || elapsed >= bumpDuration(curve)) {
    return 0;
  } else if(elapsed < curve.rise) {
    return elapsed / curve.rise;
  }

  const fall = elapsed - curve.rise - curve.hold;
  if(fall < 0) {
    return 1;
  } else if(fall < curve.fall) {
    return Math.pow(1 - fall / curve.fall, curve.fallEase);
  }

  const settle = (fall - curve.fall) / curve.settle;
  return -curve.undershoot * Math.sin(Math.PI * settle);
}

export type GemTransferPhase = 'sending' | 'receiving' | 'completion';
export const GEM_COMPLETION = 1.8;

export function gemTransferPresentation(phase: GemTransferPhase, t: number) {
  t = Math.max(0, t);
  let energy: number, hit = 0, breath = 0, blow = 0;
  if(phase === 'completion') {
    energy = Math.pow(1 - Math.min(t / .7, 1), 2.2);
    blow = t < .9 ? Math.sin(2 * Math.PI * 1.6 * t) * Math.exp(-t / .2) : 0;
  } else {
    energy = gemSendEnergy(t);
    hit = phase === 'sending' ? gemSendHit(t) : 0;
    breath = gemBreath(t);
  }

  return {
    energy,
    scale: 1 + .32 * hit + .07 * energy * breath + blow,
    offset: phase === 'completion' ? 0 : -1.6 * energy * gemBreath(t - .18)
  };
}

export function sampleKeyframes(duration: number, at: (elapsed: number) => Keyframe, step = 1000 / 60) {
  const frames: Keyframe[] = [];
  for(let elapsed = 0; elapsed < duration; elapsed += step) {
    frames.push({...at(elapsed), offset: elapsed / duration});
  }

  frames.push({...at(duration), offset: 1});
  return frames;
}

export function readRollSteps(text: string) {
  const steps: number[] = [];
  let rolling = 0;
  for(const char of text) {
    if(char < '0' || char > '9') {
      steps.push(-1);
      continue;
    }

    const digit = +char;
    if(!digit && !rolling) {
      steps.push(0);
    } else {
      steps.push(READ_ROLL_CYCLE + digit);
      ++rolling;
    }
  }

  return {steps, rolling};
}

export function readRollLands(index: number, rolling: number) {
  const early = (rolling - 1 - index) / Math.max(rolling - 1, 1);
  return READ_ROLL_DURATION - (READ_ROLL_DURATION - READ_ROLL_FIRST) * early;
}

export function readRollProgress(progress: number) {
  return 1 - Math.pow(1 - progress, READ_ROLL_EASE);
}

const turns: number[] = [];

export function joinReadLine(now = performance.now()) {
  if(turns.length && now >= turns[turns.length - 1] + READ_SPACING) {
    turns.length = 0;
  }

  const at = turns.length ? turns[turns.length - 1] + READ_SPACING : now;
  turns.push(at);
  return {
    at,
    leave: (when = performance.now()) => {
      const index = turns.indexOf(at);
      if(at > when && index !== -1) {
        turns.splice(index, 1);
      }
    }
  };
}
