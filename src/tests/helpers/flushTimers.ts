import pause from '@helpers/schedulers/pause';

export default async function flushTimers(turns = 5) {
  for(let i = 0; i < turns; ++i) await pause(0);
}
