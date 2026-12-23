/** One piece of work several callers wait for: aborted once every waiter with a `signal` has gone and none asked without one. No DOM: workers use it. */

export class OperationHolds<K = unknown> {
  private holders = new Set<K>();
  private kept = false;

  constructor(private onReleased: () => void, private isKept?: () => boolean) {}

  public keep() {
    this.kept = true;
  }

  public hold(key: K) {
    this.holders.add(key);
  }

  public leave(key: K) {
    return this.holders.delete(key);
  }

  public release(key: K) {
    if(!this.leave(key)) return false;
    if(!this.holders.size && !this.kept && !this.isKept?.()) this.onReleased();
    return true;
  }

  public keys() {
    return this.holders.keys();
  }
}

export type SharedOperation<P extends any[], R = void> = {
  promise: Promise<R>,
  controller: AbortController,
  holds: OperationHolds,
  listeners: Set<(...args: P) => void>,
  forget: () => void,
  makeAbortError: () => unknown
};

/** Starts `run`, which ends when `operation.controller` aborts; `forget` is called once the operation is over or called off. */
export function createSharedOperation<P extends any[], F extends object = {}, R = void>(
  run: (operation: SharedOperation<P, R> & F) => Promise<R>,
  forget: (operation: SharedOperation<P, R> & F) => void,
  makeAbortError: () => unknown,
  fields?: F
) {
  const operation: SharedOperation<P, R> & F = {
    ...fields,
    promise: undefined,
    controller: new AbortController(),
    holds: new OperationHolds(() => {
      operation.controller.abort(makeAbortError());
      operation.forget();
    }),
    listeners: new Set(),
    forget: () => forget(operation),
    makeAbortError
  };
  operation.promise = run(operation).finally(operation.forget);
  operation.promise.catch(() => {});
  return operation;
}

export function waitForSharedOperation<P extends any[], R = void>(operation: SharedOperation<P, R>, options: {
  signal?: AbortSignal,
  listener?: (...args: P) => void
} = {}): Promise<R> {
  const {signal, listener} = options;
  const {makeAbortError} = operation;
  if(signal?.aborted) return Promise.reject(makeAbortError());
  if(listener) operation.listeners.add(listener);
  const unlisten = () => {
    if(listener) operation.listeners.delete(listener);
  };
  const failure = (err: unknown) => operation.controller.signal.aborted ? makeAbortError() : err;

  if(!signal) {
    operation.holds.keep();
    return operation.promise.then((result) => {
      unlisten();
      return result;
    }, (err) => {
      unlisten();
      throw failure(err);
    });
  }

  const holder = {};
  operation.holds.hold(holder);
  return new Promise<R>((resolve, reject) => {
    const leave = (giveUp?: boolean) => {
      if(!(giveUp ? operation.holds.release(holder) : operation.holds.leave(holder))) return false;
      signal.removeEventListener('abort', onAbort);
      unlisten();
      return true;
    };
    const onAbort = () => {
      if(leave(true)) reject(makeAbortError());
    };

    signal.addEventListener('abort', onAbort);
    operation.promise.then((result) => {
      if(leave()) resolve(result);
    }, (err) => {
      if(leave()) reject(failure(err));
    });
  });
}
