/** The wait ends with `reason` once the signal aborts; what is waited for goes on by itself */
export default function waitUntilAborted<T>(promise: Promise<T>, signal: AbortSignal, reason: unknown = signal.reason) {
  return new Promise<T>((resolve, reject) => {
    if(signal.aborted) return reject(reason);
    const onAbort = () => reject(reason);
    signal.addEventListener('abort', onAbort, {once: true});
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}
