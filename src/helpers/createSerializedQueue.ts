/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2026 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

/** A FIFO promise queue; its tail swallows rejections so one failed operation never wedges it, while `enqueue`'s promise still settles with that operation's outcome. */
export interface SerializedQueue {
  enqueue<T>(operation: () => T | Promise<T>): Promise<T>;
}

export default function createSerializedQueue(): SerializedQueue {
  let tail: Promise<unknown> = Promise.resolve();
  return {
    enqueue<T>(operation: () => T | Promise<T>): Promise<T> {
      const run = tail.then(operation);
      tail = run.then((): undefined => undefined, (): undefined => undefined);
      return run;
    }
  };
}
