/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import tinyasrWasmUrl from '@vendor/tinyasr/tinyasr.wasm?url';
import tinyasrRelaxedWasmUrl from '@vendor/tinyasr/tinyasr-relaxed.wasm?url';
import tinyasrMtWasmUrl from '@vendor/tinyasr/tinyasr-mt.wasm?url';
import tinyasrMtRelaxedWasmUrl from '@vendor/tinyasr/tinyasr-mt-relaxed.wasm?url';
import fetchArrayBuffer from '@helpers/fetchArrayBuffer';
import {
  claimTasks,
  CTL_BYTES,
  CTL_CTX,
  CTL_DONE,
  CTL_N,
  CTL_NEXT,
  CTL_STEP,
  CTL_TASK,
  THREAD_SPIN,
  type ThreadStart
} from '@lib/dictation/tinyasr/threadControl';
import {TinyAsrWasm} from '@lib/dictation/tinyasr/wasm';

/** Which of tinyasr's builds the engine worker runs, chosen at start by what the browser really does: the first of mt-relaxed → mt → relaxed → plain that compiles and starts (any failure, helper threads included, passes to the next). The threaded ones need a cross-origin isolated page. Only the engine worker imports this. */

export type TinyAsrBuild = 'mt-relaxed' | 'mt' | 'relaxed' | 'plain';

// Tinyasr gains no speed from more than four threads.
export const TINYASR_MAX_THREADS = 4;
export const TINYASR_THREADS_TIMEOUT = 10e3;
const THREAD_STACK = 1 << 20;
// Match web/build.sh's initial and maximum imported memory in 64 KiB WebAssembly pages.
const SHARED_MEMORY_INITIAL = 1024;
const SHARED_MEMORY_MAXIMUM = 16384;

const BUILD_URLS: Record<TinyAsrBuild, string> = {
  'mt-relaxed': tinyasrMtRelaxedWasmUrl,
  'mt': tinyasrMtWasmUrl,
  'relaxed': tinyasrRelaxedWasmUrl,
  'plain': tinyasrWasmUrl
};

const isThreaded = (build: TinyAsrBuild) => build.startsWith('mt');

export function getTinyAsrThreads(hardwareConcurrency: number) {
  return Math.max(1, Math.min(TINYASR_MAX_THREADS, Math.floor(hardwareConcurrency) || 1));
}

export type TinyAsrDecoding = {beam: number, lowCpu: boolean};

/**
 * Two tiers. The threaded build decodes greedy (beam 1) at full rate, as tinyasr's demo page does: its words came in
 * half the time of beam 4's (per-word lag 180 vs 420 ms) with the same text. A single thread stays in low-CPU mode
 * with beam 4 (Android's lower tier, DictationAsr), which halves its lag and keeps it from growing over a long
 * dictation; the demo's greedy full-rate decoding fell behind on one thread.
 */
export function getTinyAsrDecoding(threads: number): TinyAsrDecoding {
  return threads > 1 ? {beam: 1, lowCpu: false} : {beam: 4, lowCpu: true};
}

/**
 * A recorded file's beam: greedy, as tinyasr's demo page decodes files. Beam 4 (tinyasr's default) took a third longer
 * on the FLEURS clips (en, ru, uk, de, fr, zh) for the same mean WER (7.0 vs 7.1).
 */
export const TINYASR_FILE_BEAM = 1;

export function canRunThreads() {
  try {
    if(!self.crossOriginIsolated || typeof(SharedArrayBuffer) !== 'function' || typeof(Worker) === 'undefined') return false;
    if(typeof(Atomics) === 'undefined' || typeof(Atomics.wait) !== 'function') return false;
    const memory = new WebAssembly.Memory({initial: 1, maximum: 1, shared: true});
    return memory.buffer instanceof SharedArrayBuffer;
  } catch{
    return false;
  }
}

export function getBuildOrder(threads: boolean): TinyAsrBuild[] {
  return threads ? ['mt-relaxed', 'mt', 'relaxed', 'plain'] : ['relaxed', 'plain'];
}

export async function loadFirstBuild<T>(
  builds: TinyAsrBuild[],
  load: (build: TinyAsrBuild) => Promise<T>,
  onFailure?: (build: TinyAsrBuild, err: unknown) => void
): Promise<{build: TinyAsrBuild, value: T}> {
  let error: unknown = new Error('no tinyasr build to try');
  for(const build of builds) {
    try {
      return {build, value: await load(build)};
    } catch(err) {
      error = err;
      onFailure?.(build, err);
    }
  }

  throw error;
}

async function compileBuild(build: TinyAsrBuild) {
  const bytes = await fetchArrayBuffer(BUILD_URLS[build]);
  if(!WebAssembly.validate(bytes)) throw new Error(`${build}: not supported here`);
  return WebAssembly.compile(bytes);
}

const now = () => performance.now() / 1000;

async function startThreaded(module: WebAssembly.Module, threads: number) {
  const memory = new WebAssembly.Memory({initial: SHARED_MEMORY_INITIAL, maximum: SHARED_MEMORY_MAXIMUM, shared: true});
  const ctl = new Int32Array(new SharedArrayBuffer(CTL_BYTES));
  const ref: {asr?: TinyAsrWasm} = {};
  let helpers = 0;
  const parallelFor = (n: number, task: number, ctx: number) => {
    ctl[CTL_N] = n;
    ctl[CTL_TASK] = task;
    ctl[CTL_CTX] = ctx;
    Atomics.store(ctl, CTL_NEXT, 0);
    Atomics.store(ctl, CTL_DONE, 0);
    Atomics.add(ctl, CTL_STEP, 1);
    Atomics.notify(ctl, CTL_STEP);
    claimTasks(ctl, n, task, ctx, ref.asr.exports.tinyasr_web_task);

    // Wait for every helper before returning because the caller can release ctx as soon as the parallel step returns.
    for(let k = 0; Atomics.load(ctl, CTL_DONE) < helpers; ++k) {
      if(k > THREAD_SPIN) Atomics.wait(ctl, CTL_DONE, Atomics.load(ctl, CTL_DONE), 1);
    }
  };

  const instance = await WebAssembly.instantiate(module, {env: {memory, now, parallel_for: parallelFor}});
  const asr = ref.asr = new TinyAsrWasm(instance, memory);
  const workers: Worker[] = [];
  const wanted = threads - 1;
  try {
    await new Promise<void>((resolve, reject) => {
      let up = 0;
      const timeout = setTimeout(() => reject(new Error('the helper threads did not start')), TINYASR_THREADS_TIMEOUT);
      const fail = (event: Event) => {
        clearTimeout(timeout);
        reject(new Error(`a helper thread failed: ${(event as ErrorEvent).message || event.type}`));
      };

      for(let k = 0; k < wanted; ++k) {
        const worker = new Worker(new URL('./tinyasrThread.worker.ts', import.meta.url), {type: 'module'});
        workers.push(worker);
        worker.addEventListener('error', fail);
        worker.addEventListener('messageerror', fail);
        worker.addEventListener('message', () => {
          if(++up < wanted) return;
          clearTimeout(timeout);
          resolve();
        });

        const stack = asr.alloc(THREAD_STACK);
        const tls = asr.alloc(Math.max(1, asr.exports.__tls_size.value as number));
        worker.postMessage({
          module,
          memory,
          ctl,
          stackTop: stack.p + THREAD_STACK,
          tls: tls.p,
          spin: THREAD_SPIN
        } satisfies ThreadStart);
      }
    });
  } catch(err) {
    workers.forEach((worker) => worker.terminate());
    throw err;
  }

  helpers = wanted;
  asr.useThreads(threads);
  return asr;
}

async function startBuild(build: TinyAsrBuild, threads: number) {
  const module = await compileBuild(build);
  if(isThreaded(build)) return startThreaded(module, threads);
  return new TinyAsrWasm(await WebAssembly.instantiate(module, {env: {now}}));
}

export type LoadedTinyAsr = {asr: TinyAsrWasm, build: TinyAsrBuild, threads: number};

export async function instantiateTinyAsr(onFailure?: (build: TinyAsrBuild, err: unknown) => void): Promise<LoadedTinyAsr> {
  const threads = getTinyAsrThreads(navigator.hardwareConcurrency);
  const order = getBuildOrder(threads > 1 && canRunThreads());
  const {build, value} = await loadFirstBuild(order, (build) => startBuild(build, threads), onFailure);
  return {asr: value, build, threads: isThreaded(build) ? threads : 1};
}
