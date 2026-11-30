/**
 * libopus with DRED (src/vendor/opus-dred) driven from JavaScript: encoders,
 * decoders and DRED decoders over one WebAssembly instance, which keeps the
 * neural weights libopus reads in place for as long as it lives.
 *
 * No imports and nothing a worker scope lacks: the calls' frame transform
 * workers run it, and the unit tests load the same binary in Node.
 */

export const OPUS_SAMPLE_RATE = 48000;
/** The longest packet Opus has: 120 ms. */
export const OPUS_MAX_PACKET_SAMPLES = 5760;
// What a packet of 120 ms takes at most (RFC 6716: 1275 bytes a frame, 48 frames
// of 2.5 ms in one packet are never longer in practice than this).
const MAX_PACKET_BYTES = 4000;

/** libopus's constants (include/opus_defines.h) the calls use. */
export const OpusConst = {
  OK: 0,
  APPLICATION_VOIP: 2048,
  APPLICATION_RESTRICTED_LOWDELAY: 2051,
  SET_BITRATE: 4002,
  SET_VBR: 4006,
  SET_COMPLEXITY: 4010,
  SET_INBAND_FEC: 4012,
  SET_PACKET_LOSS_PERC: 4014,
  SET_DTX: 4016,
  GET_LOOKAHEAD: 4027,
  RESET_STATE: 4028,
  SET_DRED_DURATION: 4050
} as const;

type OpusExports = {
  memory: WebAssembly.Memory,
  _initialize: () => void,
  tg_malloc: (size: number) => number,
  tg_free: (pointer: number) => void,
  tg_dnn_weights_well_formed: (data: number, length: number) => number,
  tg_encoder_create: (sampleRate: number, channels: number, application: number) => number,
  tg_encoder_destroy: (encoder: number) => void,
  tg_encoder_set: (encoder: number, request: number, value: number) => number,
  tg_encoder_get: (encoder: number, request: number, value: number) => number,
  tg_encoder_set_dnn_blob: (encoder: number, data: number, length: number) => number,
  tg_encode_float: (encoder: number, pcm: number, frameSize: number, data: number, maxBytes: number) => number,
  tg_decoder_create: (sampleRate: number, channels: number) => number,
  tg_decoder_destroy: (decoder: number) => void,
  tg_decoder_set: (decoder: number, request: number, value: number) => number,
  tg_decoder_reset: (decoder: number) => number,
  tg_decoder_set_dnn_blob: (decoder: number, data: number, length: number) => number,
  tg_decode_float: (decoder: number, data: number, length: number, pcm: number, frameSize: number, fec: number) => number,
  tg_dred_decoder_create: () => number,
  tg_dred_decoder_destroy: (decoder: number) => void,
  tg_dred_decoder_set_dnn_blob: (decoder: number, data: number, length: number) => number,
  tg_dred_alloc: () => number,
  tg_dred_free: (dred: number) => void,
  tg_dred_parse: (decoder: number, dred: number, data: number, length: number, maxSamples: number, sampleRate: number, end: number, defer: number) => number,
  tg_dred_process: (decoder: number, source: number, destination: number) => number,
  tg_decoder_dred_decode_float: (decoder: number, dred: number, offset: number, pcm: number, frameSize: number) => number
};

export class OpusError extends Error {
  constructor(what: string, public code: number) {
    super(`${what}: libopus error ${code}`);
  }
}

/**
 * One instance of the library. Its scratch buffers carry a packet in and the
 * audio out of every call, so what it hands back is a copy.
 */
export default class OpusLibrary {
  private exports: OpusExports;
  private weightsPointer = 0;
  private weightsLength = 0;
  private packetPointer: number;
  private pcmPointer: number;
  private valuePointer: number;
  private heap: ArrayBuffer;
  private bytes: Uint8Array;
  private floats: Float32Array;
  private ints: Int32Array;

  /** `weights`: the blob of src/vendor/opus-dred; without it nothing neural runs. */
  constructor(module: WebAssembly.Module, weights?: ArrayBuffer) {
    const exports = new WebAssembly.Instance(module, {}).exports as unknown as OpusExports;
    exports._initialize();
    this.exports = exports;
    this.packetPointer = this.allocate(MAX_PACKET_BYTES);
    this.pcmPointer = this.allocate(OPUS_MAX_PACKET_SAMPLES * Float32Array.BYTES_PER_ELEMENT);
    this.valuePointer = this.allocate(Int32Array.BYTES_PER_ELEMENT);
    if(weights) {
      // libopus reads the models in this copy for as long as the instance lives.
      this.weightsLength = weights.byteLength;
      this.weightsPointer = this.allocate(this.weightsLength);
      this.view().bytes.set(new Uint8Array(weights), this.weightsPointer);
      // libopus does not check that a blob parses before reading it.
      if(!exports.tg_dnn_weights_well_formed(this.weightsPointer, this.weightsLength)) {
        throw new Error('the Opus neural weights are not well formed');
      }
    }
  }

  public get hasWeights() {
    return !!this.weightsPointer;
  }

  public createEncoder(application: number = OpusConst.APPLICATION_VOIP) {
    return new OpusEncoder(this, application);
  }

  public createDecoder() {
    return new OpusDecoder(this);
  }

  public createDredDecoder() {
    if(!this.weightsPointer) {
      throw new Error('DRED needs the neural weights');
    }

    return new DredDecoder(this);
  }

  /** @internal */
  public get api() {
    return this.exports;
  }

  /** @internal Hands the weights to an encoder, a decoder or a DRED decoder. */
  public loadWeights(load: (data: number, length: number) => number, what: string) {
    const result = load(this.weightsPointer, this.weightsLength);
    if(result !== OpusConst.OK) {
      throw new OpusError(what, result);
    }
  }

  /** @internal The views over the memory, anew after it grew. */
  public view() {
    const {buffer} = this.exports.memory;
    if(this.heap !== buffer) {
      this.heap = buffer;
      this.bytes = new Uint8Array(buffer);
      this.floats = new Float32Array(buffer);
      this.ints = new Int32Array(buffer);
    }

    return {bytes: this.bytes, floats: this.floats, ints: this.ints};
  }

  /** @internal Puts a packet in the scratch buffer. */
  public putPacket(packet: Uint8Array) {
    if(packet.byteLength > MAX_PACKET_BYTES) {
      throw new Error('Opus packet too long');
    }

    this.view().bytes.set(packet, this.packetPointer);
    return this.packetPointer;
  }

  /** @internal */
  public takePacket(length: number) {
    return this.view().bytes.slice(this.packetPointer, this.packetPointer + length);
  }

  /** @internal Puts audio in the scratch buffer. */
  public putPcm(pcm: Float32Array) {
    this.view().floats.set(pcm, this.pcmPointer >> 2);
    return this.pcmPointer;
  }

  /** @internal Audio the last call left in the scratch buffer, as a copy. */
  public takePcm(samples: number) {
    const offset = this.pcmPointer >> 2;
    return this.view().floats.slice(offset, offset + samples);
  }

  /** @internal */
  public get packetBuffer() {
    return {pointer: this.packetPointer, size: MAX_PACKET_BYTES};
  }

  /** @internal */
  public get pcmBuffer() {
    return this.pcmPointer;
  }

  /** @internal */
  public readValue(read: (pointer: number) => number) {
    const result = read(this.valuePointer);
    return {result, value: this.view().ints[this.valuePointer >> 2]};
  }

  private allocate(size: number) {
    const pointer = this.exports.tg_malloc(size);
    if(!pointer) {
      throw new Error('libopus could not allocate memory');
    }

    return pointer;
  }

  public free(pointer: number) {
    this.exports.tg_free(pointer);
  }
}

export class OpusEncoder {
  private state: number;

  constructor(private library: OpusLibrary, application: number) {
    this.state = library.api.tg_encoder_create(OPUS_SAMPLE_RATE, 1, application);
    if(!this.state) {
      throw new Error('libopus could not create an encoder');
    }
  }

  public set(request: number, value: number) {
    const result = this.library.api.tg_encoder_set(this.state, request, value);
    if(result !== OpusConst.OK) {
      throw new OpusError(`encoder request ${request}`, result);
    }

    return this;
  }

  public get(request: number) {
    const {result, value} = this.library.readValue((pointer) => this.library.api.tg_encoder_get(this.state, request, pointer));
    if(result !== OpusConst.OK) {
      throw new OpusError(`encoder request ${request}`, result);
    }

    return value;
  }

  /** Gives the encoder the neural weights: DRED encodes nothing without them. */
  public loadWeights() {
    this.library.loadWeights((data, length) => this.library.api.tg_encoder_set_dnn_blob(this.state, data, length), 'encoder weights');
    return this;
  }

  /** One packet for `pcm` (mono, 48 kHz, a duration Opus has: 2.5 ms … 120 ms). */
  public encode(pcm: Float32Array) {
    const {library} = this;
    const input = library.putPcm(pcm);
    const {pointer, size} = library.packetBuffer;
    const length = library.api.tg_encode_float(this.state, input, pcm.length, pointer, size);
    if(length < 0) {
      throw new OpusError('encode', length);
    }

    return library.takePacket(length);
  }

  public destroy() {
    if(this.state) {
      this.library.api.tg_encoder_destroy(this.state);
      this.state = 0;
    }
  }
}

export class OpusDecoder {
  private state: number;

  constructor(private library: OpusLibrary) {
    this.state = library.api.tg_decoder_create(OPUS_SAMPLE_RATE, 1);
    if(!this.state) {
      throw new Error('libopus could not create a decoder');
    }
  }

  public set(request: number, value: number) {
    const result = this.library.api.tg_decoder_set(this.state, request, value);
    if(result !== OpusConst.OK) {
      throw new OpusError(`decoder request ${request}`, result);
    }

    return this;
  }

  /** Gives the decoder the neural weights it rebuilds from DRED with. */
  public loadWeights() {
    this.library.loadWeights((data, length) => this.library.api.tg_decoder_set_dnn_blob(this.state, data, length), 'decoder weights');
    return this;
  }

  /** The audio of a packet (mono, 48 kHz). */
  public decode(packet: Uint8Array) {
    const {library} = this;
    const data = library.putPacket(packet);
    const samples = library.api.tg_decode_float(this.state, data, packet.byteLength, library.pcmBuffer, OPUS_MAX_PACKET_SAMPLES, 0);
    if(samples < 0) {
      throw new OpusError('decode', samples);
    }

    return library.takePcm(samples);
  }

  /** `samples` of concealment for audio that never came. */
  public conceal(samples: number) {
    const {library} = this;
    const decoded = library.api.tg_decode_float(this.state, 0, 0, library.pcmBuffer, samples, 0);
    if(decoded < 0) {
      throw new OpusError('conceal', decoded);
    }

    return library.takePcm(decoded);
  }

  /**
   * `samples` of audio rebuilt from the DRED a decoder parsed last, `offset`
   * samples before the start of the packet that carried it. What the DRED does
   * not reach is concealed.
   */
  public decodeDred(dred: DredDecoder, offset: number, samples: number) {
    const {library} = this;
    const decoded = library.api.tg_decoder_dred_decode_float(this.state, dred.parsed, offset, library.pcmBuffer, samples);
    if(decoded < 0) {
      throw new OpusError('DRED decode', decoded);
    }

    return library.takePcm(decoded);
  }

  public reset() {
    this.library.api.tg_decoder_reset(this.state);
  }

  public destroy() {
    if(this.state) {
      this.library.api.tg_decoder_destroy(this.state);
      this.state = 0;
    }
  }
}

/** Reads the DRED of packets: libopus's OpusDREDDecoder and the OpusDRED it fills. */
export class DredDecoder {
  private state: number;
  private dred: number;
  private endPointer: number;

  constructor(private library: OpusLibrary) {
    this.state = library.api.tg_dred_decoder_create();
    this.dred = library.api.tg_dred_alloc();
    this.endPointer = library.api.tg_malloc(Int32Array.BYTES_PER_ELEMENT);
    if(!this.state || !this.dred || !this.endPointer) {
      this.destroy();
      throw new Error('libopus could not create a DRED decoder');
    }

    library.loadWeights((data, length) => library.api.tg_dred_decoder_set_dnn_blob(this.state, data, length), 'DRED weights');
  }

  /** @internal */
  public get parsed() {
    return this.dred;
  }

  /**
   * Whether the packet carries DRED (of the format this libopus reads). Only
   * the start of it is read and nothing neural runs: next to nothing per packet.
   */
  public probe(packet: Uint8Array) {
    return this.parse(packet, 0, true).reach > 0;
  }

  /**
   * Reads the packet's DRED for up to `maxSamples` back and makes it ready
   * for OpusDecoder.decodeDred(). `reach`: how far back it goes (0: no DRED).
   */
  public parse(packet: Uint8Array, maxSamples: number, defer = false) {
    const {library} = this;
    const data = library.putPacket(packet);
    const reach = library.api.tg_dred_parse(this.state, this.dred, data, packet.byteLength, maxSamples, OPUS_SAMPLE_RATE, this.endPointer, +defer);
    const end = library.view().ints[this.endPointer >> 2];
    return {reach: Math.max(0, reach), end};
  }

  public destroy() {
    const {api} = this.library;
    if(this.state) api.tg_dred_decoder_destroy(this.state);
    if(this.dred) api.tg_dred_free(this.dred);
    if(this.endPointer) api.tg_free(this.endPointer);
    this.state = this.dred = this.endPointer = 0;
  }
}
