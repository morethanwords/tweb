import ctx from '@environment/ctx';
import noop from '@helpers/noop';

// It's better to use timeout instead of interval, because interval can be corrupted
export default function eachTimeout(callback: () => any, getNextTimeout: () => number, runFirst = true) {
  // a flag too: `callback` itself can cancel, before the next timeout is set
  let cancelled = false;
  const cancel = () => {
    cancelled = true;
    clearTimeout(timeout);
  };

  const _callback = callback;
  if(!runFirst) {
    callback = noop;
  }

  let timeout: number;
  (function run() {
    callback();
    if(cancelled) return;
    timeout = ctx.setTimeout(run, Math.max(0, getNextTimeout()));
  })();

  callback = _callback;

  return cancel;
}
