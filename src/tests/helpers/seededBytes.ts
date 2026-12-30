import createSeededRandom from '@/tests/helpers/seededRandom';

export default function seededBytes(length: number, seed: number) {
  const bytes = new Uint8Array(length);
  const random = createSeededRandom(seed);
  // The generator's low byte repeats every 64 KiB, hiding swaps of whole MiB parts.
  for(let i = 0; i < length; ++i) bytes[i] = random(0x10000) >>> 8;
  return bytes;
}
