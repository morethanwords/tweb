/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import {acquireEngine, listenToEngine, type TinyAsrEngineWorker} from '@lib/dictation/tinyasr/engineClient';
import {joinWords, type TinyAsrWord} from '@lib/dictation/tinyasr/events';
import type {PageToWorker, TinyAsrStartOptions, WorkerToPage} from '@lib/dictation/tinyasr/protocol';

export type TinyAsrFileErrorType = 'no-speech' | 'unsupported-language' | 'aborted' | 'engine';

export class TinyAsrFileError extends Error {
  constructor(public type: TinyAsrFileErrorType, message?: string) {
    super(message || type);
    this.name = 'TinyAsrFileError';
  }
}

export type TinyAsrFileResult = {text: string, language: string, words: TinyAsrWord[]};

export type TinyAsrFileAudio = {key: number, pcm: Float32Array, worker?: TinyAsrEngineWorker};

let lastFileKey = 0;
export function createFileAudio(pcm: Float32Array): TinyAsrFileAudio {
  return {key: ++lastFileKey, pcm};
}

export function releaseFileAudio(audio: TinyAsrFileAudio) {
  audio.worker?.postMessage({type: 'fileRelease', key: audio.key} satisfies PageToWorker);
  audio.worker = undefined;
}

export const TINYASR_FILE_SILENCE = 3 * 60e3;

type Job = {
  work: (signal: AbortSignal) => Promise<unknown>,
  resolve: (value: unknown) => void,
  reject: (err: unknown) => void,
  signal?: AbortSignal,
  onAbort?: () => void,
  controller?: AbortController
};

const queue: Job[] = [];
let running: Job;
let holds = 0;

function settle(job: Job) {
  job.signal?.removeEventListener('abort', job.onAbort);
  if(running === job) running = undefined;
  next();
}

function next() {
  if(running || holds || !queue.length) return;
  const job = running = queue.shift();
  const controller = job.controller = new AbortController();
  job.work(controller.signal).then((value) => {
    if(controller.signal.aborted) return;
    settle(job);
    job.resolve(value);
  }, (err) => {
    if(controller.signal.aborted) return;
    settle(job);
    job.reject(err);
  });
}

export function enqueueFileJob<T>(work: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal) {
  return new Promise<T>((resolve, reject) => {
    if(signal?.aborted) {
      reject(new TinyAsrFileError('aborted'));
      return;
    }

    const job: Job = {work, resolve: resolve as (value: unknown) => void, reject, signal};
    job.onAbort = () => {
      const index = queue.indexOf(job);
      if(index !== -1) queue.splice(index, 1);
      job.controller?.abort();
      reject(new TinyAsrFileError('aborted'));
      settle(job);
    };
    signal?.addEventListener('abort', job.onAbort);
    queue.push(job);
    next();
  });
}

export function holdFileJobs() {
  ++holds;
  const job = running;
  if(job) {
    running = undefined;
    job.controller.abort();
    queue.unshift(job);
  }

  let released = false;
  return () => {
    if(released) return;
    released = true;
    if(!--holds) next();
  };
}

export function recognizeFileOnEngine(
  audio: TinyAsrFileAudio,
  options: TinyAsrStartOptions,
  signal: AbortSignal,
  onPartial?: (text: string) => void
) {
  return new Promise<TinyAsrFileResult>((resolve, reject) => {
    const engine = acquireEngine();
    const {worker, id} = engine;
    const words: TinyAsrWord[] = [];
    let language: string;
    let silence: number;

    const done = () => {
      clearTimeout(silence);
      unlisten();
      signal.removeEventListener('abort', onAbort);
      engine.release();
    };

    const fail = (err: TinyAsrFileError) => {
      done();
      reject(err);
    };

    const armSilence = () => {
      clearTimeout(silence);
      silence = window.setTimeout(() => {
        // * a synchronous wasm call cannot be interrupted: the worker is let go, never reused
        worker.postMessage({type: 'abort', id} satisfies PageToWorker);
        engine.discard();
        fail(new TinyAsrFileError('engine', 'the engine did not leave one call in time'));
      }, TINYASR_FILE_SILENCE);
    };

    const onMessage = (message: WorkerToPage) => {
      if(message.id !== id) return;
      armSilence();
      switch(message.type) {
        case 'language':
          language = message.lang;
          break;
        case 'fileWords':
          words.push(...message.words);
          onPartial?.(joinWords(words));
          break;
        case 'fileDone':
          done();
          resolve({text: joinWords(words), language: message.language || language, words});
          break;
        case 'fileError': {
          const type = message.error === 'model' ? 'engine' : message.error;
          fail(new TinyAsrFileError(type, message.message));
          break;
        }
      }
    };

    const onWorkerError = () => {
      engine.discard();
      fail(new TinyAsrFileError('engine', 'the engine worker broke'));
    };

    const onAbort = () => {
      worker.postMessage({type: 'abort', id} satisfies PageToWorker);
      fail(new TinyAsrFileError('aborted'));
    };

    const unlisten = listenToEngine(engine, onMessage, onWorkerError);
    signal.addEventListener('abort', onAbort);
    const pcm = audio.worker === worker ? undefined : audio.pcm;
    audio.worker = worker;
    // Keep the PCM buffer on the page so it can be sent again if the worker is replaced.
    worker.postMessage({type: 'file', id, options, key: audio.key, pcm} satisfies PageToWorker);
    armSilence();
  });
}
