export default function getSamplesPeak(samples: ArrayLike<number>) {
  let peak = 0;
  for(let i = 0; i < samples.length; ++i) {
    const v = Math.abs(samples[i]);
    if(v > peak) peak = v;
  }

  return peak;
}
