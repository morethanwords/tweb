/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import tinylidWasmUrl from '@vendor/tinyasr/tinylid.wasm?url';
import createSerializedQueue, {type SerializedQueue} from '@helpers/createSerializedQueue';
import {TINYASR_LID} from '@lib/dictation/tinyasr/catalog';
import {LanguageDecider} from '@lib/dictation/tinyasr/languageId';
import {concatPcm, TINYASR_SAMPLE_RATE} from '@lib/dictation/tinyasr/resampler';
import {TinyLidWasm} from '@lib/dictation/tinyasr/wasm';
import {asModelError, compile, getHelper, type KeptHelper, unpack} from '@lib/dictation/tinyasr/workerFiles';

/** tinylid beside tinyasr, in a worker of its own: a check of 30 s of speech takes hundreds of ms, which the recognizer must not wait for. A verdict of a run the session has left is never applied. Nothing here may touch the dev server's hot updates. */

export type EngineToLid =
  {type: 'warm'} |
  {type: 'start', run: number, language: string, allowed: string[], routable: string[], pending?: boolean} |
  {type: 'arrived', run: number} |
  {type: 'audio', run: number, pcm: Float32Array} |
  {type: 'finish', run: number} |
  {type: 'end', run: number} |
  {type: 'predict', run: number, speech: Float32Array, allowed: string[]};

export type LidToEngine =
  {type: 'verdict', run: number, lang: string} |
  {type: 'final', run: number, lang?: string} |
  {type: 'predicted', run: number, probabilities?: [string, number][]} |
  {type: 'failed', run: number, message: string} |
  {type: 'done', run: number};

const MAX_WAITING_SAMPLES = 60 * TINYASR_SAMPLE_RATE;
// how long Stop waits for tinylid still loading: a stalled load must not keep the recognizer's last decode past the stop's deadline
const LID_FINAL_LOAD_WAIT = 1000;

type Run = {
  decider?: LanguageDecider,
  waiting: Float32Array[],
  waitingSamples: number,
  queue: SerializedQueue,
  over?: boolean,
  arrived?: () => void
};

export function createLidHost(post: (message: LidToEngine) => void) {
  let lid: KeptHelper<TinyLidWasm>;
  const runs = new Map<number, Run>();

  const getLid = () => getHelper(TINYASR_LID, () => lid, (kept) => lid = kept, async() => {
    const [module, {file, bytes}] = await Promise.all([compile(tinylidWasmUrl), unpack(TINYASR_LID)]);
    return asModelError(TINYASR_LID, file, () => TinyLidWasm.instantiate(module, bytes));
  });

  const fail = (runId: number, run: Run, err: unknown) => {
    run.over = true;
    runs.delete(runId);
    post({type: 'failed', run: runId, message: String((err as Error)?.message || err)});
  };

  const hear = (runId: number, run: Run, pcm: Float32Array) => {
    let lang: string;
    try {
      lang = run.decider.push(pcm);
    } catch(err) {
      fail(runId, run, err);
      return;
    }

    if(lang) post({type: 'verdict', run: runId, lang});
    if(run.decider.done) {
      run.over = true;
      post({type: 'done', run: runId});
    }
  };

  const start = (message: Extract<EngineToLid, {type: 'start'}>) => {
    const run: Run = {waiting: [], waitingSamples: 0, queue: createSerializedQueue()};
    runs.set(message.run, run);
    const {allowed, routable} = message;
    const arrived = message.pending ? new Promise<void>((resolve) => run.arrived = () => {
      run.arrived = undefined;
      resolve();
    }) : undefined;
    run.queue.enqueue(async() => {
      await arrived;
      if(run.over) return;
      let tinylid: TinyLidWasm;
      try {
        tinylid = await getLid();
      } catch(err) {
        fail(message.run, run, err);
        return;
      }

      run.decider = new LanguageDecider(
        message.language,
        (speech) => tinylid.predict(speech, TINYASR_SAMPLE_RATE, allowed),
        (lang) => routable.includes(lang)
      );
      const {waiting} = run;
      run.waiting = [];
      if(waiting.length && !run.over) hear(message.run, run, concatPcm(waiting));
    }).catch(() => {});
  };

  return (message: EngineToLid) => {
    if(message.type === 'warm') {
      getLid().catch(() => {});
      return;
    }

    if(message.type === 'start') {
      start(message);
      return;
    }

    if(message.type === 'predict') {
      getLid().then((tinylid) => [...tinylid.predict(message.speech, TINYASR_SAMPLE_RATE, message.allowed)])
      .catch((): [string, number][] => undefined)
      .then((probabilities) => post({type: 'predicted', run: message.run, probabilities}));
      return;
    }

    const run = runs.get(message.run);
    if(message.type === 'finish') {
      let timer: ReturnType<typeof setTimeout>;
      let answered = false;
      const answer = (lang?: string) => {
        if(answered) return;
        answered = true;
        clearTimeout(timer);
        post({type: 'final', run: message.run, lang});
      };
      if(!run || run.arrived) {
        answer();
        return;
      }

      if(!run.decider) timer = setTimeout(() => {
        run.over = true;
        answer();
      }, LID_FINAL_LOAD_WAIT);
      run.queue.enqueue(() => answered ? undefined : run.decider?.finish()).then(answer, () => answer());
      return;
    }

    if(!run) return;
    if(message.type === 'end') {
      run.over = true;
      runs.delete(message.run);
      run.arrived?.();
    } else if(message.type === 'arrived') {
      run.arrived?.();
    } else if(message.type === 'audio' && !run.over) {
      if(run.decider) {
        hear(message.run, run, message.pcm);
      } else if(run.waitingSamples < MAX_WAITING_SAMPLES) {
        run.waiting.push(message.pcm);
        run.waitingSamples += message.pcm.length;
      }
    }
  };
}
