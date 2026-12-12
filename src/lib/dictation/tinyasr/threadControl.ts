/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

/** The words the engine worker and its helper threads share (an Int32Array over a SharedArrayBuffer). Nothing here may touch the dev server's hot updates (workers import it). */

export const CTL_STEP = 0;
export const CTL_N = 1;
export const CTL_NEXT = 2;
export const CTL_DONE = 3;
export const CTL_TASK = 4;
export const CTL_CTX = 5;
export const CTL_BYTES = 64;

// Spin before sleeping because the next parallel step usually arrives within microseconds.
export const THREAD_SPIN = 2000;

export function claimTasks(ctl: Int32Array, n: number, task: number, ctx: number, run: (task: number, ctx: number, i: number) => void) {
  for(;;) {
    const i = Atomics.add(ctl, CTL_NEXT, 1);
    if(i >= n) break;
    run(task, ctx, i);
  }
}

export type ThreadStart = {
  module: WebAssembly.Module,
  memory: WebAssembly.Memory,
  ctl: Int32Array,
  stackTop: number,
  tls: number,
  spin: number
};
