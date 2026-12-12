/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import startAudioContext from '@helpers/startAudioContext';
import {PCM_CAPTURE_PROCESSOR, PageToWorklet, WorkletToPage} from '@lib/dictation/tinyasr/protocol';
import PcmForwarder from '@lib/dictation/tinyasr/pcmForwarder';
import pcmCaptureWorkletUrl from '@lib/dictation/tinyasr/pcmCapture.worklet.ts?worker&url';

/** Audio into tinyasr. The track, node, context and recorder stay the caller's: closing the capture leaves them. The context runs at the device's own rate: a 16 kHz one on a 48 kHz input is silent on some setups. */

/** Made (and started) in the press itself: Firefox and Safari keep a context made later, after the awaits of a download or permission prompt, suspended. */
export function createCaptureContext() {
  const context = new AudioContext({latencyHint: 'interactive'});
  startAudioContext(context).catch(() => {});
  return context;
}

export type TinyAsrCapture = {
  // The microphone can be released once flush resolves because the capture has finished taking input.
  flush(): Promise<void>,
  pause(): void,
  resume(): void,
  close(): void
};

export type TinyAsrCaptureInput = {track: MediaStreamTrack} | {node: AudioNode};

export default async function startCapture(
  context: BaseAudioContext,
  input: TinyAsrCaptureInput,
  port: MessagePort,
  onBacklog: () => void,
  isPaused?: () => boolean
): Promise<TinyAsrCapture> {
  await context.audioWorklet.addModule(pcmCaptureWorkletUrl);
  const ownSource = 'track' in input;
  const source = ownSource ?
    (context as AudioContext).createMediaStreamSource(new MediaStream([input.track])) :
    input.node;
  const node = new AudioWorkletNode(context, PCM_CAPTURE_PROCESSOR, {numberOfInputs: 1, numberOfOutputs: 1});
  const post = (message: PageToWorklet, transfer: Transferable[] = []) => node.port.postMessage(message, transfer);
  let closed = false;
  let flushed: () => void;
  const close = () => {
    if(closed) return;
    closed = true;
    node.port.onmessage = null;
    flushed?.();
    try {
      if(ownSource) source.disconnect();
      else source.disconnect(node);
    } catch{}
    try {
      node.disconnect();
    } catch{}
  };

  try {
    node.port.onmessage = (event: MessageEvent<WorkletToPage>) => {
      if(event.data.type === 'backlog') onBacklog();
      else if(event.data.type === 'flushed') flushed?.();
    };
    post({type: 'port', port}, [port]);
    if(isPaused?.()) post({type: 'pause'});
    // Connect the silent worklet to the destination so browsers keep pulling audio through it.
    source.connect(node).connect(context.destination);
    if(ownSource) await startAudioContext(context as AudioContext);
  } catch(err) {
    close();
    throw err;
  }

  return {
    flush: () => {
      if(closed) return Promise.resolve();
      const promise = new Promise<void>((resolve) => flushed = resolve);
      post({type: 'flush'});
      return promise;
    },
    pause: () => !closed && post({type: 'pause'}),
    resume: () => !closed && post({type: 'resume'}),
    close
  };
}

export type TinyAsrSampleSource = {
  sampleRate: number,
  listen: (onSamples: (samples: Float32Array) => void) => () => void
};

export function startSampleCapture(
  source: TinyAsrSampleSource,
  port: MessagePort,
  onBacklog: () => void,
  isPaused?: () => boolean
): TinyAsrCapture {
  const forwarder = new PcmForwarder(source.sampleRate, onBacklog);
  forwarder.setPort(port);
  const channels: Float32Array[] = [new Float32Array(0)];
  // Attach the listener before applying the pause so it forwards buffered samples that were recorded before the pause.
  const unlisten = source.listen((samples) => {
    channels[0] = samples;
    forwarder.process(channels);
  });
  if(isPaused?.()) forwarder.pause();
  let closed = false;
  return {
    flush: () => {
      if(!closed) forwarder.flush();
      return Promise.resolve();
    },
    pause: () => !closed && forwarder.pause(),
    resume: () => !closed && forwarder.resume(),
    close: () => {
      if(closed) return;
      closed = true;
      unlisten();
      forwarder.close();
    }
  };
}
