/** The root mean square of `samples[from…to)`; 0 for no samples. */
export default function getRms(samples: ArrayLike<number>, from = 0, to = samples.length) {
  let total = 0;
  for(let i = from; i < to; ++i) {
    total += samples[i] * samples[i];
  }

  return to > from ? Math.sqrt(total / (to - from)) : 0;
}
