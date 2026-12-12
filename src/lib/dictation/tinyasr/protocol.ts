/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import type {TinyAsrEvent, TinyAsrWord} from '@lib/dictation/tinyasr/events';
import {TINYASR_SAMPLE_RATE} from '@lib/dictation/tinyasr/resampler';

/** The capture worklet sends the audio straight to the worker over a port of its own, in order, its end included, so whatever was heard before a stop is in the final decode. */

export const PCM_CAPTURE_PROCESSOR = 'tinyasr-pcm-capture';

// past this (2 minutes) the engine is too far behind and the dictation stops, finishing what is queued; nothing heard is dropped
export const MAX_AUDIO_BACKLOG = 3000;

export type PageToWorklet =
  {type: 'port', port: MessagePort} |
  {type: 'flush'} |
  {type: 'pause'} |
  {type: 'resume'};

export type WorkletToPage = {type: 'backlog'} | {type: 'flushed'};

// Cap audio kept for replay at ten minutes, as Android's DictationAudio does.
export const MAX_HEARD_SAMPLES = TINYASR_SAMPLE_RATE * 60 * 10;

export type WorkletToWorker =
  {type: 'audio', pcm: Float32Array} |
  {type: 'pause'} |
  {type: 'end'};

export type WorkerToWorklet = {type: 'taken', count: number};

export type TinyAsrStartOptions = {
  modelId: string,
  languages: string[],
  lid?: {modelIds: string[], candidates: string[], allowed?: string[]}
};

export type PageToWorker =
  {type: 'start', id: number, options: TinyAsrStartOptions, audio: MessagePort, keepHeard?: boolean, lidPending?: boolean} |
  {type: 'lidArrived', id: number, ok: boolean} |
  {type: 'finish', id: number} |
  {type: 'setLanguage', id: number, modelId: string, languages: string[]} |
  {type: 'abort', id: number} |
  // The first run on a worker sends PCM. Restarts reuse it by key until fileRelease.
  {type: 'file', id: number, options: TinyAsrStartOptions, key: number, pcm?: Float32Array} |
  {type: 'fileRelease', key: number} |
  {type: 'warm', modelId?: string, lid?: boolean};

export type EngineConnect = {type: 'connect', port: MessagePort};
export type EngineConnected = {type: 'connected'};

export type TinyAsrFileFailure = 'no-speech' | 'unsupported-language' | 'model' | 'engine';

export type WorkerToPage =
  {type: 'ready', id: number} |
  {type: 'events', id: number, events: TinyAsrEvent[]} |
  {type: 'progress', id: number} |
  // a call that blocks the worker starts: no word can come until it ends, so the silence deadline does not count meanwhile
  {type: 'busy', id: number} |
  {type: 'language', id: number, lang: string} |
  {type: 'finished', id: number} |
  {type: 'error', id: number, error: 'model' | 'engine', message: string} |
  {type: 'fileWords', id: number, words: TinyAsrWord[]} |
  {type: 'fileDone', id: number, language: string} |
  {type: 'fileError', id: number, error: TinyAsrFileFailure, message: string};
