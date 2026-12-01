import pause from '@helpers/schedulers/pause';

/** Gives what waits on timers and promises `turns` turns of the timer queue to settle. */
export default async function flushTimers(turns = 5) {
  for(let i = 0; i < turns; ++i) await pause(0);
}
