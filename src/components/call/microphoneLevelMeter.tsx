import {createEffect, createSignal, on, onCleanup, onMount, Show} from 'solid-js';
import getAudioConstraints from '@lib/calls/helpers/getAudioConstraints';
import acquireStream, {StreamAcquisition} from '@lib/calls/helpers/acquireStream';
import {i18n} from '@lib/langPack';

export type MicrophoneLevelMeterProps = {
  deviceId?: string,
  height?: number
};

export default function MicrophoneLevelMeter(props: MicrophoneLevelMeterProps) {
  const [amplitude, setAmplitude] = createSignal(0);
  const [hasError, setHasError] = createSignal(false);

  let raf: number | undefined;
  let context: AudioContext | undefined;
  let source: MediaStreamAudioSourceNode | undefined;
  let analyser: AnalyserNode | undefined;
  let stream: MediaStream | undefined;
  let buffer: Uint8Array | undefined;
  // dispose() stops a stream that resolves after unmount / mic switch (getUserMedia cannot be cancelled). See acquireStream
  let acquisition: StreamAcquisition | undefined;

  const teardown = () => {
    if(raf !== undefined) {
      cancelAnimationFrame(raf);
      raf = undefined;
    }
    if(source) {
      try { source.disconnect(); } catch(_) {}
      source = undefined;
    }
    if(analyser) {
      try { analyser.disconnect(); } catch(_) {}
      analyser = undefined;
    }
    acquisition?.dispose();
    acquisition = undefined;
    stream = undefined;
    if(context) {
      // A new AudioContext per stream: close the old one, or every device switch leaks a context
      try {
        context.close().catch(() => {});
      } catch(_) {}
      context = undefined;
    }
    setAmplitude(0);
  };

  const start = async() => {
    teardown();
    setHasError(false);

    // Acquire a separate stream because the meter also runs in settings when there is no active call.
    const current = acquisition = acquireStream({
      audio: getAudioConstraints(props.deviceId)
    });
    let acquired: MediaStream;
    try {
      acquired = await current.promise;
    } catch(err) {
      console.error('microphone level meter acquisition failed', err);
      setHasError(true);
      return;
    }

    if(!acquired) return;
    stream = acquired;

    try {
      const Ctor = window.AudioContext || (window as any).webkitAudioContext;
      context = new Ctor();
      source = context.createMediaStreamSource(stream);
      analyser = context.createAnalyser();
      analyser.fftSize = 256;
      // Tight smoothing: the default 0.8 washes short syllables into a slow ramp
      analyser.smoothingTimeConstant = 0.2;
      source.connect(analyser);
      buffer = new Uint8Array(analyser.frequencyBinCount);
    } catch(err) {
      console.error('microphone level meter initialization failed', err);
      teardown();
      setHasError(true);
      return;
    }

    const tick = () => {
      if(!analyser || !buffer) return;
      // Uint8Array<ArrayBuffer>: AnalyserNode rejects the ArrayBufferLike TS infers
      analyser.getByteFrequencyData(buffer as Uint8Array<ArrayBuffer>);
      let peak = 0;
      for(let i = 0; i < buffer.length; i++) {
        if(buffer[i] > peak) peak = buffer[i];
      }
      setAmplitude(peak / 255);
      raf = requestAnimationFrame(tick);
    };
    tick();
  };

  onMount(() => {
    start();
    onCleanup(() => {
      teardown();
    });
  });

  // `defer: true`: do not double-start on mount
  createEffect(on(() => props.deviceId, () => {
    start();
  }, {defer: true}));

  const height = props.height ?? 8;

  return (<>
    <div
      class="microphone-level-meter"
      role="meter"
      aria-label={i18n('AccDescr.MicrophoneLevel').textContent}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(amplitude() * 100)}
      style={{height: height + 'px'}}
      aria-hidden={hasError() ? 'true' : undefined}
    >
      <div
        class="microphone-level-meter__fill"
        style={{
          width: (amplitude() * 100) + '%',
          opacity: hasError() ? '0.3' : '1'
        }}
      />
    </div>
    <Show when={hasError()}>
      <div
        class="microphone-level-meter__error"
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        {i18n('CallSettings.MicrophoneUnavailable')}
      </div>
    </Show>
  </>);
}
