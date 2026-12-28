// Node 22 has it for the whole process only
const cpuUsage = process.threadCpuUsage ?? process.cpuUsage;
const cpuTime = () => {
  const {user, system} = cpuUsage.call(process);
  return (user + system) / 1000;
};

// the thread's CPU time may advance in steps of ~4 ms: a shorter run is counted as two of them
const SHORTEST = 8;

/**
 * How many times dearer an input four times as long is: ~4 for a linear pass, ~16 for a quadratic one. In CPU time of
 * the thread, which a busy machine does not stretch the way it does the clock's.
 */
export default function growth<T>(run: (input: T) => void, make: (size: number) => T, size: number) {
  const inputs = [make(size / 4), make(size)];
  const best = [Infinity, Infinity];
  for(let round = 0; round < 5; ++round) {
    inputs.forEach((input, i) => {
      const started = cpuTime();
      run(input);
      best[i] = Math.min(best[i], cpuTime() - started);
    });
  }

  return best[1] / Math.max(best[0], SHORTEST);
}
