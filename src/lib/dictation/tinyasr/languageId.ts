/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import {getBases} from '@lib/dictation/tinyasr/catalog';
import {concatPcm, TINYASR_SAMPLE_RATE} from '@lib/dictation/tinyasr/resampler';

/** Automatic: tinylid tells which language the speech is in whenever more than one could be spoken (Android's DictationRecognizer runs it with Auto-Detect on, inside one pack too). It picks among the person's candidates and the installed models' languages, minus a sibling only there because of a candidate (en, ru + en-ru-uk: no uk). It hears only speech (pauses and room noise trimmed), the first 30 s, needing certainty .85, .75, .60, .50 from 1, 2, 5, 10 s of it; "other" and "nospeech" never count. The recognition starts at once in the likeliest language; a confirmed language moves only at .80 or more. */

export const LID_STEPS = [1, 2, 5, 10];
// * a confirmed language moves to another only when tinylid is this sure of it (no ru / uk flip-flop)
export const LID_SWITCH_CONFIDENCE = 0.8;
export const LID_MIN_FINAL_SECONDS = 0.5;
export const LID_FINAL_CONFIDENCE = 0.6;
const LID_MAX_SECONDS = 30;
export const LID_PAUSE_GROWTH = 0.1;
// Android looks every 700 ms (`LID_PERIOD`) once half a second of audio came since its last look; here by the audio itself, which is live
export const LID_PERIOD = 0.7;
const NOT_SPEECH = new Set(['other', 'nospeech']);

export function getLidMinConfidence(speechSeconds: number) {
  if(speechSeconds < 1) return 2;
  if(speechSeconds < 2) return 0.85;
  if(speechSeconds < 5) return 0.75;
  if(speechSeconds < 10) return 0.6;
  return 0.5;
}

export function getLidAllowedLanguages(candidates: string[], installed: {languages: string[]}[]) {
  const bases = getBases(candidates);
  const out = [...bases];
  for(const model of installed) {
    const modelBases = getBases(model.languages);
    const sibling = bases.some((base) => base !== 'en' && modelBases.includes(base));
    for(const base of modelBases) {
      if(out.includes(base)) continue;
      if(base === 'en' || !sibling) out.push(base);
    }
  }

  return out;
}

export type LidVerdict = {lang: string, p: number, sure: boolean};

export function getLidVerdict(probabilities: Map<string, number>, minP: number, accepts: (lang: string) => boolean = () => true): LidVerdict {
  let lang: string, p = -1;
  probabilities.forEach((value, key) => {
    if(value > p) {
      lang = key;
      p = value;
    }
  });

  return lang === undefined ? undefined : {lang, p, sure: !NOT_SPEECH.has(lang) && p >= minP && accepts(lang)};
}

const FRAME = 480;
const PAD_FRAMES = Math.round(0.2 / 0.03);

function frameDb(energy: number) {
  return 10 * Math.log10(energy / FRAME + 1e-12);
}

/**
 * Which 30 ms frames are speech: louder than the microphone's own noise floor (the quietest tenth, +12 dB, at least
 * -55 dBFS), with 200 ms around them.
 */
function findSpeech(db: Float32Array, frames: number) {
  const keep = new Uint8Array(frames);
  let kept = 0;
  if(!frames) return {keep, kept};
  const floor = db.slice(0, frames).sort()[Math.floor(frames * 0.1)];
  const threshold = Math.max(floor + 12, -55);
  for(let f = 0; f < frames; ++f) {
    if(db[f] <= threshold) continue;
    for(let g = Math.max(0, f - PAD_FRAMES); g <= Math.min(frames - 1, f + PAD_FRAMES); ++g) keep[g] = 1;
  }

  for(let f = 0; f < frames; ++f) kept += keep[f];
  return {keep, kept};
}

export function trimToSpeech(pcm: Float32Array) {
  const frames = Math.floor(pcm.length / FRAME);
  const db = new Float32Array(frames);
  for(let f = 0; f < frames; ++f) {
    let energy = 0;
    for(let i = f * FRAME; i < (f + 1) * FRAME; ++i) energy += pcm[i] * pcm[i];
    db[f] = frameDb(energy);
  }

  const {keep, kept} = findSpeech(db, frames);
  const out = new Float32Array(kept * FRAME);
  let o = 0;
  for(let f = 0; f < frames; ++f) {
    if(!keep[f]) continue;
    out.set(pcm.subarray(f * FRAME, (f + 1) * FRAME), o);
    o += FRAME;
  }

  return out;
}

const DB_FLOOR = -120;
const DB_BINS = 4 * 130;

const MAX_SPEECH_FRAMES = Math.floor(LID_MAX_SECONDS * TINYASR_SAMPLE_RATE / FRAME);

type TrackFrame = {pcm: Float32Array, db: number, speech?: boolean};

class SpeechTrack {
  public samples = 0;
  private histogram = new Uint32Array(DB_BINS);
  private measured = 0;
  private floor = Infinity;
  private frame = new Float32Array(FRAME);
  private inFrame = 0;
  private energy = 0;
  private fresh: TrackFrame[] = [];
  private tail: TrackFrame[] = [];
  private padAfter = 0;
  private speechFrames: Float32Array[] = [];

  public push(chunk: Float32Array) {
    this.samples += chunk.length;
    for(let i = 0; i < chunk.length;) {
      const take = Math.min(FRAME - this.inFrame, chunk.length - i);
      for(let j = 0; j < take; ++j) {
        const sample = chunk[i + j];
        this.frame[this.inFrame + j] = sample;
        this.energy += sample * sample;
      }

      i += take;
      this.inFrame += take;
      if(this.inFrame < FRAME) continue;
      const db = frameDb(this.energy);
      this.histogram[Math.min(DB_BINS - 1, Math.max(0, Math.floor((db - DB_FLOOR) * 4)))]++;
      ++this.measured;
      this.fresh.push({pcm: this.frame, db});
      this.frame = new Float32Array(FRAME);
      this.inFrame = 0;
      this.energy = 0;
    }
  }

  private getFloor() {
    const index = Math.floor(this.measured * 0.1);
    let count = 0, floor = DB_FLOOR;
    for(let bin = 0; bin < DB_BINS; ++bin) {
      count += this.histogram[bin];
      if(count > index) {
        floor = DB_FLOOR + bin / 4;
        break;
      }
    }

    // The noise floor can only fall because a long stretch of speech would otherwise raise it.
    return this.floor = Math.min(this.floor, floor);
  }

  public measure() {
    if(this.fresh.length) {
      const threshold = Math.max(this.getFloor() + 12, -55);
      for(const frame of this.fresh) {
        this.tail.push(frame);
        if(frame.db > threshold) {
          for(let i = Math.max(0, this.tail.length - 1 - PAD_FRAMES); i < this.tail.length; ++i) this.tail[i].speech = true;
          this.padAfter = PAD_FRAMES;
        } else if(this.padAfter > 0) {
          frame.speech = true;
          --this.padAfter;
        }
      }

      this.fresh = [];
      // A later loud frame can still make the last PAD_FRAMES count as speech.
      while(this.tail.length > PAD_FRAMES) {
        const frame = this.tail.shift();
        if(frame.speech && this.speechFrames.length < MAX_SPEECH_FRAMES) this.speechFrames.push(frame.pcm);
      }
    }

    let kept = this.speechFrames.length;
    for(const frame of this.tail) if(frame.speech) ++kept;
    return {kept: Math.min(kept, MAX_SPEECH_FRAMES)};
  }

  public speech(limit: number) {
    const frames = [...this.speechFrames, ...this.tail.filter((frame) => frame.speech).map((frame) => frame.pcm)];
    return concatPcm(frames.slice(0, Math.floor(limit / FRAME)));
  }
}

export type Predict = (speech: Float32Array) => Map<string, number> | null;

export class LanguageDecider {
  private audio = new SpeechTrack();
  private step = 0;
  private nextLookAt = LID_PERIOD * TINYASR_SAMPLE_RATE;
  private lookedAt = 0;
  private answeredAt = 0;
  public confirmed = false;

  constructor(
    public language: string,
    private predict: Predict,
    private accepts: (lang: string) => boolean = () => true
  ) {}

  public get settled() {
    return this.step >= LID_STEPS.length;
  }

  public get done() {
    return this.settled && this.answeredAt * TINYASR_SAMPLE_RATE >= MAX_SPEECH_FRAMES * FRAME;
  }

  private take(verdict: LidVerdict) {
    if(!verdict?.sure) return;
    if(this.confirmed && (verdict.lang === this.language || verdict.p < LID_SWITCH_CONFIDENCE)) return;
    this.confirmed = true;
    return this.language = verdict.lang;
  }

  private verdict(minP: number) {
    const probabilities = this.predict(this.audio.speech(LID_MAX_SECONDS * TINYASR_SAMPLE_RATE));
    return probabilities ? getLidVerdict(probabilities, minP, this.accepts) : undefined;
  }

  public push(chunk: Float32Array): string | undefined {
    this.audio.push(chunk);
    const {samples} = this.audio;
    const stepDue = !this.settled && samples >= LID_STEPS[this.step] * TINYASR_SAMPLE_RATE;
    const lookDue = samples >= this.nextLookAt;
    if(!stepDue && !lookDue) return;

    const seconds = this.audio.measure().kept * FRAME / TINYASR_SAMPLE_RATE;
    const atStep = !this.settled && seconds >= LID_STEPS[this.step];
    if(!atStep && !lookDue) return;

    this.nextLookAt = samples + LID_PERIOD * TINYASR_SAMPLE_RATE;
    const grown = seconds >= LID_STEPS[0] && seconds - this.answeredAt >= LID_PAUSE_GROWTH;
    const asks = grown && (!this.confirmed || seconds - this.lookedAt < LID_PAUSE_GROWTH);
    this.lookedAt = seconds;
    if(!atStep && !asks) return;

    this.answeredAt = seconds;
    while(!this.settled && LID_STEPS[this.step] <= seconds) ++this.step;
    return this.take(this.verdict(getLidMinConfidence(seconds)));
  }

  public finish(): string | undefined {
    this.step = LID_STEPS.length;
    if(this.confirmed) return;
    const speech = this.audio.measure();
    const seconds = speech.kept * FRAME / TINYASR_SAMPLE_RATE;
    if(seconds < LID_MIN_FINAL_SECONDS) return;
    return this.take(this.verdict(Math.min(LID_FINAL_CONFIDENCE, getLidMinConfidence(seconds))));
  }
}

export const FILE_LID_HEAD_SECONDS = 90;

export type FileLanguageDecision = {route: 'language', lang: string} | {route: 'default'} | {route: 'none', lang: string};

export function getFileLidSpeech(pcm: Float32Array) {
  const speech = trimToSpeech(pcm.subarray(0, FILE_LID_HEAD_SECONDS * TINYASR_SAMPLE_RATE))
  .subarray(0, LID_MAX_SECONDS * TINYASR_SAMPLE_RATE);
  return {speech, seconds: speech.length / TINYASR_SAMPLE_RATE};
}

export function decideFileLanguage(
  probabilities: Map<string, number> | null | undefined,
  speechSeconds: number,
  routes: (lang: string) => boolean
): FileLanguageDecision {
  if(!probabilities?.size || speechSeconds < LID_MIN_FINAL_SECONDS) return {route: 'default'};
  const ranked = [...probabilities].sort((a, b) => b[1] - a[1]);
  const [top, p] = ranked[0];
  if(top === 'nospeech') return {route: 'default'};
  if(p >= LID_FINAL_CONFIDENCE) {
    return !NOT_SPEECH.has(top) && routes(top) ? {route: 'language', lang: top} : {route: 'none', lang: top};
  }

  const routed = ranked.find(([lang]) => !NOT_SPEECH.has(lang) && routes(lang));
  return routed ? {route: 'language', lang: routed[0]} : {route: 'none', lang: top};
}
