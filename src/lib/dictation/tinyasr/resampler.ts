/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

/** Down to mono 16 kHz in 40 ms pieces (640 samples); the microphone runs at the device's rate (a 16 kHz AudioContext on a 48 kHz input is silent on some setups). Runs in the AudioWorklet: no allocation per render quantum but the finished pieces, nothing imported but a pure helper. */

import {lerp} from '@helpers/lerp';

export const TINYASR_SAMPLE_RATE = 16000;
export const TINYASR_CHUNK_SAMPLES = 640;

export default class Resampler16k {
  private ratio: number;
  private smooth: boolean;
  private t = 0;
  private lastRaw = 0;
  private lastSmoothed = 0;
  private mono: Float32Array;
  private smoothed: Float32Array;
  private chunk = new Float32Array(TINYASR_CHUNK_SAMPLES);
  private filled = 0;

  constructor(inputRate: number, private onChunk: (chunk: Float32Array) => void) {
    this.ratio = inputRate / TINYASR_SAMPLE_RATE;
    this.smooth = this.ratio >= 2;
  }

  private ensure(n: number) {
    if(!this.mono || this.mono.length < n) {
      this.mono = new Float32Array(n);
      this.smoothed = new Float32Array(n);
    }
  }

  private push(sample: number) {
    this.chunk[this.filled++] = sample;
    if(this.filled === TINYASR_CHUNK_SAMPLES) this.emit(this.chunk);
  }

  private emit(piece: Float32Array) {
    this.chunk = new Float32Array(TINYASR_CHUNK_SAMPLES);
    this.filled = 0;
    this.onChunk(piece);
  }

  public process(channels: ArrayLike<Float32Array>) {
    const n = channels[0]?.length || 0;
    if(!n) return;
    this.ensure(n);
    const mono = this.mono, smoothed = this.smoothed, count = channels.length;
    for(let i = 0; i < n; ++i) {
      let sum = 0;
      for(let c = 0; c < count; ++c) sum += channels[c][i];
      mono[i] = sum / count;
    }

    for(let i = 0; i < n; ++i) {
      if(!this.smooth) {
        smoothed[i] = mono[i];
        continue;
      }

      const before = i > 0 ? mono[i - 1] : this.lastRaw;
      const after = i + 1 < n ? mono[i + 1] : mono[i];
      smoothed[i] = (before + mono[i] + after) / 3;
    }

    let t = this.t;
    while(t < n - 1) {
      const k = Math.floor(t), f = t - k;
      const a = k < 0 ? this.lastSmoothed : smoothed[k];
      this.push(lerp(a, smoothed[k + 1], f));
      t += this.ratio;
    }

    this.t = t - n;
    this.lastRaw = mono[n - 1];
    this.lastSmoothed = smoothed[n - 1];
  }

  public flush() {
    if(!this.filled) return;
    this.emit(this.chunk.slice(0, this.filled));
  }
}

export function concatPcm(pieces: Float32Array[]) {
  if(pieces.length === 1) return pieces[0];
  const out = new Float32Array(pieces.reduce((sum, pcm) => sum + pcm.length, 0));
  let offset = 0;
  for(const pcm of pieces) {
    out.set(pcm, offset);
    offset += pcm.length;
  }

  return out;
}
