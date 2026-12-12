// Safari (and every browser on iOS, all WebKit) keeps Apple's voice processing alone: RNNoise on top of it is not measured yet,
// so the switch there drives the browser's own constraint.
import {IS_SAFARI} from '@environment/userAgent';
import IS_WEB_ASSEMBLY_BASELINE_SUPPORTED from '@environment/webAssemblyBaselineSupport';
import IS_WEB_ASSEMBLY_SIMD_SUPPORTED from '@environment/webAssemblySimdSupport';
import fetchArrayBuffer from '@helpers/fetchArrayBuffer';
import withTimeout from '@helpers/schedulers/withTimeout';
import stopTrack from '@lib/calls/helpers/stopTrack';
import {RNNOISE_SAMPLE_RATE} from '@lib/calls/noiseSuppression/rnnoiseDenoiser';
import {
  NOISE_SUPPRESSOR_PROCESSOR,
  NoiseSuppressorCommand,
  NoiseSuppressorOptions,
  NoiseSuppressorReport
} from '@lib/calls/noiseSuppression/protocol';
import {logger} from '@lib/logger';
import {appSettings} from '@stores/appSettings';
import rnnoiseWasmUrl from '@vendor/rnnoise/rnnoise.wasm?url';
import rnnoiseNoSimdWasmUrl from '@vendor/rnnoise/rnnoise.nosimd.wasm?url';
import rnnoiseWeightsUrl from '@vendor/rnnoise/weights.bin?url';
import noiseSuppressorWorkletUrl from '@lib/calls/noiseSuppression/noiseSuppressor.worklet.ts?worker&url';

// Past 40% of real time a frame no longer fits a render quantum on a busy machine.
const OVERLOAD_SHARE = 0.4;
const OVERLOAD_REPORTS = 3;
const RETRY_SECONDS = 30;
const MAX_RETRY_SECONDS = 240;
// An AudioContext the page may not start yet stays suspended for good.
const RESUME_TIMEOUT_MS = 1000;
// The first call fetches the model (1.4 MB): past this it starts on the
// browser's suppression instead, and the next capture finds the model loaded.
const LOAD_TIMEOUT_MS = 3000;
const START_TIMEOUT_MS = 2000;

export const IS_RNNOISE_SUPPORTED = !IS_SAFARI &&
  typeof(AudioWorkletNode) !== 'undefined' &&
  typeof(MediaStreamAudioDestinationNode) !== 'undefined' &&
  IS_WEB_ASSEMBLY_BASELINE_SUPPORTED;

export type NoiseSuppressionStatus = {
  engine: 'rnnoise' | 'rnnoise-nosimd',
  meanLoad: number,
  peakLoad: number,
  reports: number,
  bypassed?: 'overload' | 'error',
  overloads: number
};

const log = logger('NOISE-SUPPRESSION');
const statuses = new WeakMap<MediaStreamTrack, NoiseSuppressionStatus>();
let assetsPromise: Promise<[wasm: ArrayBuffer, weights: ArrayBuffer]>;
let assetsLoaded = false;
let unavailable: string;

/** RNNoise's model is still on its way: `loaded` settles once it is in. */
export class RnnoiseLoadingError extends Error {
  constructor(public loaded: Promise<unknown>) {
    super('RNNoise took too long to load');
  }
}

export function isCallNoiseSuppressionEnabled() {
  return appSettings.callDevices?.noiseSuppression ?? true;
}

export function shouldUseRnnoise() {
  return IS_RNNOISE_SUPPORTED && !unavailable && isCallNoiseSuppressionEnabled();
}

// Off under RNNoise: it does better alone than after the browser's suppression (scripts/noise-suppression-eval).
export function shouldUseBrowserNoiseSuppression() {
  return isCallNoiseSuppressionEnabled() && !shouldUseRnnoise();
}

export function getNoiseSuppressionStatus(track: MediaStreamTrack) {
  return statuses.get(track);
}

export function describeNoiseSuppressionStatus(status: NoiseSuppressionStatus) {
  const percent = (share: number) => (share * 100).toFixed(1) + '%';
  return `noise suppression: ${status.engine}, load ${percent(status.meanLoad)} (peak ${percent(status.peakLoad)})` +
    (status.overloads ? `, overloads ${status.overloads}` : '') +
    (status.bypassed ? `, bypassed: ${status.bypassed}` : '');
}

function loadAssets() {
  return assetsPromise ??= Promise.all([
    fetchArrayBuffer(IS_WEB_ASSEMBLY_SIMD_SUPPORTED ? rnnoiseWasmUrl : rnnoiseNoSimdWasmUrl),
    fetchArrayBuffer(rnnoiseWeightsUrl)
  ]).then((assets) => {
    assetsLoaded = true;
    return assets;
  }, (err) => {
    assetsPromise = undefined;
    throw err;
  });
}

export function preloadNoiseSuppression() {
  if(shouldUseRnnoise()) {
    loadAssets().catch((err) => log.warn('preloading RNNoise failed', err));
  }
}

function giveUp(reason: string) {
  log.warn('RNNoise is unavailable in this tab', reason);
  unavailable = reason;
}

async function startContext(context: AudioContext) {
  if(context.state !== 'running') {
    await withTimeout(context.resume(), RESUME_TIMEOUT_MS);
  }

  if(context.state !== 'running') {
    throw new Error(`AudioContext is ${context.state}`);
  }
}

async function createDenoisedTrack(microphone: MediaStreamTrack) {
  const context = new AudioContext({sampleRate: RNNOISE_SAMPLE_RATE, latencyHint: 'interactive'});
  try {
    let source: MediaStreamAudioSourceNode;
    try {
      source = context.createMediaStreamSource(new MediaStream([microphone]));
    } catch(err) {
      // Firefox refuses a microphone whose rate differs from the context's.
      giveUp(String(err));
      throw err;
    }

    const assets = await withTimeout(Promise.all([
      loadAssets(),
      context.audioWorklet.addModule(noiseSuppressorWorkletUrl)
    ]), LOAD_TIMEOUT_MS);
    if(!assets) {
      // Only the model is worth waiting for: a worklet slow to start with it
      // in place would just fall back again.
      throw assetsLoaded ? new Error('the noise suppressor took too long to start') : new RnnoiseLoadingError(loadAssets());
    }

    const [[wasm, weights]] = assets;
    const options: NoiseSuppressorOptions = {
      wasm,
      weights,
      overloadShare: OVERLOAD_SHARE,
      overloadReports: OVERLOAD_REPORTS,
      retrySeconds: RETRY_SECONDS,
      maxRetrySeconds: MAX_RETRY_SECONDS
    };
    const node = new AudioWorkletNode(context, NOISE_SUPPRESSOR_PROCESSOR, {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      channelCount: 1,
      channelCountMode: 'explicit',
      channelInterpretation: 'speakers',
      outputChannelCount: [1],
      processorOptions: options
    });
    const destination = context.createMediaStreamDestination();
    destination.channelCount = 1;
    const track = destination.stream.getAudioTracks()[0];
    const status: NoiseSuppressionStatus = {
      engine: IS_WEB_ASSEMBLY_SIMD_SUPPORTED ? 'rnnoise' : 'rnnoise-nosimd',
      meanLoad: 0,
      peakLoad: 0,
      reports: 0,
      overloads: 0
    };

    let started = false;
    let onStart: (error?: string) => void;
    const start = new Promise<void>((resolve, reject) => {
      onStart = (error) => error ? reject(new Error(error)) : resolve();
    });
    // Awaited only once the context runs: no unhandled rejection before that.
    start.catch(() => {});
    node.port.onmessage = (event: MessageEvent<NoiseSuppressorReport>) => {
      const report = event.data;
      if(report.type === 'ready') {
        started = true;
        onStart();
      } else if(report.type === 'stats') {
        status.meanLoad += (report.load - status.meanLoad) / ++status.reports;
        status.peakLoad = Math.max(status.peakLoad, report.load);
      } else if(report.type === 'bypass') {
        status.bypassed = report.reason;
        status.overloads += +(report.reason === 'overload');
        log.warn('passing the microphone through', report);
        if(report.reason === 'error' && !started) {
          const error = report.error || 'RNNoise did not start';
          giveUp(error);
          onStart(error);
        }
      } else {
        status.bypassed = undefined;
        log('denoising again');
      }
    };
    node.onprocessorerror = (event) => {
      status.bypassed = 'error';
      log.error('the noise suppressor failed', event);
      onStart('the noise suppressor failed');
    };

    source.connect(node).connect(destination);
    await startContext(context);
    if(!await withTimeout(start.then(() => true), START_TIMEOUT_MS)) {
      throw new Error('RNNoise took too long to start');
    }

    statuses.set(track, status);
    let released = false;
    // A system audio interruption can suspend the context and silence the outgoing track until the context resumes.
    context.onstatechange = () => {
      if(!released && context.state !== 'running' && context.state !== 'closed') {
        log.warn('restarting the audio context', context.state);
        context.resume().catch(() => {});
      }
    };

    Object.defineProperty(track, 'muted', {configurable: true, get: () => microphone.muted});
    const onMicrophoneMute = (event: Event) => track.dispatchEvent(new Event(event.type));
    const onMicrophoneEnded = () => stopTrack(track);
    microphone.addEventListener('mute', onMicrophoneMute);
    microphone.addEventListener('unmute', onMicrophoneMute);
    microphone.addEventListener('ended', onMicrophoneEnded);

    const release = () => {
      if(released) return;
      released = true;
      microphone.removeEventListener('mute', onMicrophoneMute);
      microphone.removeEventListener('unmute', onMicrophoneMute);
      microphone.removeEventListener('ended', onMicrophoneEnded);
      node.port.postMessage({type: 'stop'} satisfies NoiseSuppressorCommand);
      source.disconnect();
      node.disconnect();
      microphone.stop();
      context.close().catch(() => {});
    };

    const stop = track.stop.bind(track);
    track.stop = () => {
      stop();
      release();
    };

    track.enabled = microphone.enabled;
    microphone.enabled = true;
    if(microphone.readyState === 'ended') {
      onMicrophoneEnded();
    }

    return track;
  } catch(err) {
    context.close().catch(() => {});
    throw err;
  }
}

/**
 * The denoised track owns the microphone from now on and stands in for it: `enabled` mutes, stopping releases, a stalled
 * capture reads as `muted`, an unplugged device ends it. Rejects, the stream untouched, when RNNoise cannot run.
 */
export default async function denoiseMicrophone(stream: MediaStream): Promise<MediaStream> {
  const track = await createDenoisedTrack(stream.getAudioTracks()[0]);
  return new MediaStream([track, ...stream.getVideoTracks()]);
}
