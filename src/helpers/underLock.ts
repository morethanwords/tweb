/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

export const getLocks = () => typeof(navigator) !== 'undefined' ? navigator.locks : undefined;

/** `task` under the Web Lock `name`, or at once without Web Locks. `signal` drops it while it waits for its turn */
export default function underLock<T>(name: string, mode: LockMode, task: () => Promise<T>, signal?: AbortSignal) {
  const locks = getLocks();
  return locks ? locks.request(name, {mode, signal}, task) as Promise<T> : task();
}
