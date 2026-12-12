// Types and constants only: the worklet bundle must not pull in anything else.
export const NOISE_SUPPRESSOR_PROCESSOR = 'tweb-noise-suppressor';

export type NoiseSuppressorOptions = {
  wasm: ArrayBuffer,
  weights: ArrayBuffer,
  overloadShare: number,
  overloadReports: number,
  retrySeconds: number,
  maxRetrySeconds: number
};

export type NoiseSuppressorReport = {
  type: 'ready'
} | {
  type: 'stats',
  load: number,
  voice: number
} | {
  // A startup error sends `bypass` in place of `ready`, so the host can settle startup without waiting for its timeout.
  type: 'bypass',
  reason: 'overload' | 'error',
  load?: number,
  retrySeconds?: number,
  error?: string
} | {
  type: 'resume'
};

export type NoiseSuppressorCommand = {
  type: 'stop'
};
