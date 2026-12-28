import OggOpusWriter from './oggOpusWriter';
import isNativeVoiceRecorderSupported from './isNativeSupported';
import getStream from '@lib/calls/helpers/getStream';
import startAudioContext from '@helpers/startAudioContext';
import getMicrophoneConstraints from '@helpers/voiceRecorder/microphoneConstraints';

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
const MAX_KEPT_SAMPLES = ENCODER_SAMPLE_RATE * 120;
// * generous: an output slow to open (a Bluetooth headset going over to its microphone's mode) is no failure
const CONTEXT_START_TIMEOUT = 5000;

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
  /** The encoder broke in the middle of a take: nothing more of it is recorded, the owner is to stop it. */
  public onerror: (err: Error) => void = () => {};
  /** Set before `start`: samples are kept from the first one for a listener that comes later (as Android's VoiceLiveController does), up to MAX_KEPT_SAMPLES. */
  public keepSamples = false;
  private kept: Float32Array[] | undefined;
  private keptLength = 0;
  private sampleListeners = new Set<(samples: Float32Array) => void>();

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
  private startPromise: Promise<void> | undefined;

  static isSupported = isNativeVoiceRecorderSupported;

  constructor(config: NativeVoiceRecorderConfig = {}) {
    this.config = {
      encoderSampleRate: config.encoderSampleRate ?? ENCODER_SAMPLE_RATE,
      numberOfChannels: config.numberOfChannels ?? 1,
      encoderBitRate: config.encoderBitRate ?? DEFAULT_BITRATE,
      mediaTrackConstraints: config.mediaTrackConstraints ?? true
    };
  }

  public setMicrophoneId(microphoneId?: string) {
    this.config.mediaTrackConstraints = getMicrophoneConstraints(microphoneId);
  }

  // one start at a time: a second one would take the fields this one fills, and the cleanup of a failed one would
  // let go of the other's microphone
  public start(): Promise<void> {
    return this.startPromise ??= this.startOnce().finally(() => {
      this.startPromise = undefined;
    });
  }

  private async startOnce(): Promise<void> {
    if(this.state !== 'inactive') return;

    this.stream = await getStream({audio: this.config.mediaTrackConstraints});

    try {
      this.audioContext = new AudioContext({sampleRate: this.config.encoderSampleRate});
      this.sourceNode = this.audioContext.createMediaStreamSource(this.stream);

      const blob = new Blob([WORKLET_SOURCE], {type: 'application/javascript'});
      const workletUrl = URL.createObjectURL(blob);
      try {
        await Promise.all([
          // Made after an await (the permission prompt), so the browser may leave it suspended, which records silence: a
          // start that cannot get it running fails.
          startAudioContext(this.audioContext, CONTEXT_START_TIMEOUT),
          this.audioContext.audioWorklet.addModule(workletUrl)
        ]);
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
        error: (err) => {
          console.error('[NativeVoiceRecorder] encoder error:', err);
          if(this.state !== 'inactive') this.onerror(err);
        }
      });

      this.encoder.configure({
        codec: 'opus',
        sampleRate: this.config.encoderSampleRate,
        numberOfChannels: this.config.numberOfChannels,
        bitrate: this.config.encoderBitRate
      });

      this.workletNode.port.onmessage = (e: MessageEvent<Float32Array>) => this.onWorkletMessage(e.data);
      this.kept = this.keepSamples ? [] : undefined;
      this.keptLength = 0;

      this.sourceNode.connect(this.workletNode);
      // AudioWorkletNode needs a downstream consumer for process() to run
      this.workletNode.connect(this.audioContext.destination);
    } catch(err) {
      // Release the microphone directly on setup failure because stop() does nothing while the recorder is still inactive.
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

  // The callback borrows the recorder's sample buffers and must treat them as read-only.
  public listenSamples(listener: (samples: Float32Array) => void) {
    const kept = this.kept;
    this.dropKeptSamples();
    kept?.forEach(listener);
    this.sampleListeners.add(listener);
    return () => {
      this.sampleListeners.delete(listener);
    };
  }

  public get sampleRate() {
    return this.audioContext?.sampleRate || this.config.encoderSampleRate;
  }

  public get recordedMs() {
    return this.encoderTimestampUs / 1000;
  }

  public dropKeptSamples() {
    this.kept = undefined;
    this.keptLength = 0;
  }

  private onWorkletMessage(samples: Float32Array) {
    if(this.state !== 'recording') return;
    if(this.kept) {
      this.kept.push(samples);
      if((this.keptLength += samples.length) > MAX_KEPT_SAMPLES) this.dropKeptSamples();
    }

    this.sampleListeners.forEach((listener) => listener(samples));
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

  public getSnapshot(): Uint8Array {
    return this.writer ? this.writer.snapshot() : new Uint8Array(0);
  }

  public async stop(): Promise<void> {
    if(this.state === 'inactive') return;
    this.state = 'inactive';
    this.dropKeptSamples();
    this.sampleListeners.clear();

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
