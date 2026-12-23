/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import type {TinyAsrExports} from '@lib/dictation/tinyasr/wasm';
import {claimTasks, CTL_CTX, CTL_DONE, CTL_N, CTL_STEP, CTL_TASK, type ThreadStart} from '@lib/dictation/tinyasr/threadControl';

/** A helper thread of the engine worker (tinyasr's threaded build): the same module on the same shared memory. Nothing here may touch the dev server's hot updates. */

type ThreadExports = Required<Pick<TinyAsrExports, '__stack_pointer' | '__wasm_init_tls' | 'tinyasr_web_task'>>;

self.onmessage = (event: MessageEvent<ThreadStart>) => {
  const {module, memory, ctl, stackTop, tls, spin} = event.data;
  const instance = new WebAssembly.Instance(module, {
    env: {
      memory,
      now: () => performance.now() / 1000,
      parallel_for: () => {
        throw new Error('a nested parallel step');
      }
    }
  });
  const exports = instance.exports as unknown as ThreadExports;
  exports.__stack_pointer.value = stackTop;
  exports.__wasm_init_tls(tls);
  self.postMessage('up');

  let seen = 0;
  for(;;) {
    for(let k = 0; Atomics.load(ctl, CTL_STEP) === seen; ++k) {
      if(k > spin) Atomics.wait(ctl, CTL_STEP, seen);
    }

    seen = Atomics.load(ctl, CTL_STEP);
    claimTasks(ctl, ctl[CTL_N], ctl[CTL_TASK], ctl[CTL_CTX], exports.tinyasr_web_task);

    Atomics.add(ctl, CTL_DONE, 1);
    Atomics.notify(ctl, CTL_DONE);
  }
};
