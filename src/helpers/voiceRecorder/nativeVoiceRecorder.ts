// Native voice recorder built on the standard web platform — no WASM:
//   getUserMedia → AudioContext(48k) → AudioWorklet (PCM tap) →
//     WebCodecs AudioEncoder (opus) → OGG/Opus muxer.
//
// Mirrors the parts of the opus-recorder API that input.ts uses, so the
// caller can swap implementations without conditionals at the use site.

import OggOpusWriter from './oggOpusWriter';
import isNativeVoiceRecorderSupported from './isNativeSupported';
import getStream from '@lib/calls/helpers/getStream';

export {isNativeVoiceRecorderSupported};

const WORKLET_SOURCE = `
class VoiceCaptureProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const opts = (options && options.processorOptions) || {};
    this.bufferSize = opts.bufferSize || 2048;
    this.buffer = new Float32Array(this.bufferSize);
    this.bufferIndex = 0;
  }
  process(inputs) {
    const input = inputs[0];
    if(!input || !input[0] || input[0].length === 0) return true;
    const channel = input[0];
    let i = 0;
    while(i < channel.length) {
      const remaining = this.bufferSize - this.bufferIndex;
      const toCopy = remaining < (channel.length - i) ? remaining : (channel.length - i);
      this.buffer.set(channel.subarray(i, i + toCopy), this.bufferIndex);
      this.bufferIndex += toCopy;
      i += toCopy;
      if(this.bufferIndex === this.bufferSize) {
        this.port.postMessage(this.buffer.slice(0));
        this.bufferIndex = 0;
      }
    }
    return true;
  }
}
registerProcessor('voice-capture-processor', VoiceCaptureProcessor);
`;

const WORKLET_PROCESSOR_NAME = 'voice-capture-processor';
const WORKLET_BUFFER_SIZE = 2048;
const ENCODER_SAMPLE_RATE = 48000;
const DEFAULT_BITRATE = 32000;
const DEFAULT_FRAME_DURATION_US = 20000;
const DEFAULT_OPUS_FRAME_SAMPLES = (DEFAULT_FRAME_DURATION_US * ENCODER_SAMPLE_RATE) / 1_000_000;

export interface NativeVoiceRecorderConfig {
  encoderSampleRate?: number;
  numberOfChannels?: number;
  encoderBitRate?: number;
  mediaTrackConstraints?: boolean | MediaTrackConstraints;
}

type State = 'inactive' | 'recording' | 'paused';

export default class NativeVoiceRecorder {
  public sourceNode: MediaStreamAudioSourceNode;
  public state: State = 'inactive';

  public onstart: () => void = () => {};
  public onstop: () => void = () => {};
  public onpause: () => void = () => {};
  public onresume: () => void = () => {};
  public ondataavailable: (data: Uint8Array) => void = () => {};

  private config: Required<Pick<NativeVoiceRecorderConfig, 'encoderSampleRate' | 'numberOfChannels' | 'encoderBitRate'>> & {
    mediaTrackConstraints: boolean | MediaTrackConstraints
  };

  private stream: MediaStream;
  private audioContext: AudioContext;
  private workletNode: AudioWorkletNode;
  private encoder: AudioEncoder;
  private writer: OggOpusWriter;
  private encoderTimestampUs = 0;
  private opusHeadCaptured = false;
  private startPromise: Promise<void>;
  public notifySamples: (samples: Float32Array) => void;

  static isSupported = isNativeVoiceRecorderSupported;

  constructor(config: NativeVoiceRecorderConfig = {}) {
    this.config = {
      encoderSampleRate: config.encoderSampleRate ?? ENCODER_SAMPLE_RATE,
      numberOfChannels: config.numberOfChannels ?? 1,
      encoderBitRate: config.encoderBitRate ?? DEFAULT_BITRATE,
      mediaTrackConstraints: config.mediaTrackConstraints ?? true
    };
  }

  // Choose the microphone to record with (empty/undefined = OS default). The
  // caller passes the user's pick from Settings → Speakers and Camera
  // (appSettings.callDevices.microphoneId), same source as calls. Applied on the
  // next start().
  public setMicrophoneId(microphoneId?: string) {
    this.config.mediaTrackConstraints = microphoneId ? {deviceId: {exact: microphoneId}} : true;
  }

  // * one start at a time: asked again while the microphone and the graph are being set up (a second press of
  // * Record), it waits for that start - its own would take the fields this one fills, and the cleanup of a failed
  // * one would let go of the other's microphone, leaving its own on
  public start(): Promise<void> {
    return this.startPromise ??= this.startOnce().finally(() => {
      this.startPromise = undefined;
    });
  }

  private async startOnce(): Promise<void> {
    if(this.state !== 'inactive') return;

    // Reuse the call stack's getUserMedia chokepoint: if the selected mic is
    // gone it strips the deviceId, clears the stale appSettings.callDevices.
    // microphoneId and retries on the OS default — same self-healing as calls.
    this.stream = await getStream({audio: this.config.mediaTrackConstraints});

    try {
      this.audioContext = new AudioContext({sampleRate: this.config.encoderSampleRate});
      // The context is made after an await (the permission prompt), so the browser may leave
      // it suspended — a suspended context never calls the worklet and the voice message
      // would record as silence. Not awaited: resume() may stay pending, and start() must not hang.
      if(this.audioContext.state === 'suspended') {
        this.audioContext.resume().catch(() => {});
      }
      this.sourceNode = this.audioContext.createMediaStreamSource(this.stream);

      const blob = new Blob([WORKLET_SOURCE], {type: 'application/javascript'});
      const workletUrl = URL.createObjectURL(blob);
      try {
        await this.audioContext.audioWorklet.addModule(workletUrl);
      } finally {
        URL.revokeObjectURL(workletUrl);
      }

      this.workletNode = new AudioWorkletNode(this.audioContext, WORKLET_PROCESSOR_NAME, {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [this.config.numberOfChannels],
        processorOptions: {bufferSize: WORKLET_BUFFER_SIZE}
      });

      this.writer = new OggOpusWriter({
        channels: this.config.numberOfChannels,
        inputSampleRate: this.config.encoderSampleRate
      });

      this.encoder = new AudioEncoder({
        output: (chunk, metadata) => this.onEncoderChunk(chunk, metadata),
        error: (err) => console.error('[NativeVoiceRecorder] encoder error:', err)
      });

      this.encoder.configure({
        codec: 'opus',
        sampleRate: this.config.encoderSampleRate,
        numberOfChannels: this.config.numberOfChannels,
        bitrate: this.config.encoderBitRate
      });

      this.workletNode.port.onmessage = (e: MessageEvent<Float32Array>) => this.onWorkletMessage(e.data);

      this.sourceNode.connect(this.workletNode);
      // AudioWorkletNode needs a downstream consumer for process() to be called;
      // outputs are silent (we never write to them).
      this.workletNode.connect(this.audioContext.destination);
    } catch(err) {
      // * the microphone was given but nothing records: it is let go of, as stop() does nothing while inactive
      this.releaseInput();
      this.closeEncoder();
      await this.closeContext();
      throw err;
    }

    this.state = 'recording';
    this.encoderTimestampUs = 0;
    this.opusHeadCaptured = false;
    this.onstart();
  }

  private onWorkletMessage(samples: Float32Array) {
    if(this.state !== 'recording') return;
    if(this.notifySamples) this.notifySamples(samples);
    const numberOfFrames = samples.length / this.config.numberOfChannels;
    const audioData = new AudioData({
      format: 'f32-planar',
      sampleRate: this.config.encoderSampleRate,
      numberOfFrames,
      numberOfChannels: this.config.numberOfChannels,
      timestamp: this.encoderTimestampUs,
      data: samples.slice()
    });
    this.encoderTimestampUs += (numberOfFrames * 1_000_000) / this.config.encoderSampleRate;
    try {
      this.encoder.encode(audioData);
    } catch(err) {
      console.error('[NativeVoiceRecorder] encode error:', err);
    }
    audioData.close();
  }

  private onEncoderChunk(chunk: EncodedAudioChunk, metadata?: EncodedAudioChunkMetadata) {
    if(!this.opusHeadCaptured && metadata?.decoderConfig?.description) {
      const desc = metadata.decoderConfig.description;
      let bytes: Uint8Array;
      if(desc instanceof ArrayBuffer) {
        bytes = new Uint8Array(desc);
      } else {
        const view = desc as ArrayBufferView;
        bytes = new Uint8Array(view.buffer as ArrayBuffer, view.byteOffset, view.byteLength);
      }
      this.writer.setOpusHead(bytes);
      this.opusHeadCaptured = true;
    }

    const data = new Uint8Array(chunk.byteLength);
    chunk.copyTo(data);

    const durationUs = chunk.duration ?? DEFAULT_FRAME_DURATION_US;
    const durationSamples = Math.round((durationUs * ENCODER_SAMPLE_RATE) / 1_000_000) || DEFAULT_OPUS_FRAME_SAMPLES;
    this.writer.writePacket(data, durationSamples);
  }

  // Pause keeps the worklet → encoder pipeline wired up but ignores incoming
  // PCM samples. The encoder is flushed so the OGG snapshot is playable.
  public async pause(): Promise<void> {
    if(this.state !== 'recording') return;
    this.state = 'paused';
    if(this.encoder && this.encoder.state !== 'closed') {
      try {
        await this.encoder.flush();
      } catch(e) {}
    }
    this.onpause();
  }

  public resume(): void {
    if(this.state !== 'paused') return;
    this.state = 'recording';
    this.onresume();
  }

  // Build a playable OGG of everything captured so far without ending the
  // recording. Used to preview the in-progress voice message during pause.
  public getSnapshot(): Uint8Array {
    return this.writer ? this.writer.snapshot() : new Uint8Array(0);
  }

  public async stop(): Promise<void> {
    if(this.state === 'inactive') return;
    this.state = 'inactive';

    this.releaseInput();

    if(this.encoder && this.encoder.state !== 'closed') {
      try {
        await this.encoder.flush();
      } catch(e) {
        console.error('[NativeVoiceRecorder] flush error:', e);
      }
    }
    this.closeEncoder();

    const ogg = this.writer ? this.writer.finalize() : new Uint8Array(0);

    await this.closeContext();

    this.ondataavailable(ogg);
    this.onstop();
  }

  // * the microphone and the graph it feeds
  private releaseInput() {
    try {
      this.sourceNode?.disconnect();
    } catch(e) {}
    if(this.workletNode) {
      try {
        this.workletNode.disconnect();
      } catch(e) {}
      this.workletNode.port.onmessage = null;
    }

    if(this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
    }
  }

  private closeEncoder() {
    if(this.encoder && this.encoder.state !== 'closed') {
      try {
        this.encoder.close();
      } catch(e) {}
    }
  }

  private async closeContext() {
    if(this.audioContext && this.audioContext.state !== 'closed') {
      try {
        await this.audioContext.close();
      } catch(e) {}
    }
  }
}
