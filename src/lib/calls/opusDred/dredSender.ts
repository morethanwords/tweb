// The browser cannot be told to put DRED in its packets, so each is decoded and re-encoded by libopus on the same frame
// (duration, RTP timestamp, no added delay); taking the audio from the packet keeps both encoders on the same samples.
// Modes as tgcalls (group/GroupOpusDred.h): fixed (group calls) - the SFU never reports loss, so a fixed loss figure and
// bitrate, no in-band FEC; adaptive (1:1) - DRED planned from the loss the peer reports.
import OpusLibrary, {OpusConst, OpusDecoder, OpusEncoder} from '@lib/calls/opusDred/opusCodec';
import {getOpusPacketSamples} from '@lib/calls/opusDred/opusPacket';

/** tgcalls' kGroupDredDuration10ms: up to 1 s of DRED in a packet. */
export const DRED_DURATION_10MS = 100;
/** tgcalls' kGroupDredBitrateBps: a group sender's whole bitrate, DRED included. */
export const GROUP_DRED_BITRATE = 40000;
/** tgcalls' kP2PDredMinBitrateBps / kP2PDredMaxBitrateBps. */
export const P2P_DRED_MIN_BITRATE = 48000;
export const P2P_DRED_MAX_BITRATE = 64000;
const COMPLEXITY = 9;
const MAX_ADAPTIVE_LOSS_PERCENT = 20;
const SILENCE_PEAK = 1e-4;

function isDigitalSilence(pcm: Float32Array) {
  for(let i = 0; i < pcm.length; ++i) {
    if(pcm[i] > SILENCE_PEAK || pcm[i] < -SILENCE_PEAK) {
      return false;
    }
  }

  return true;
}

export type DredSendConfig = {
  mode: 'fixed',
  packetLossPercent: number
} | {
  mode: 'adaptive',
  fec: boolean
};

export type DredSenderStats = {
  packets: number,
  passedThrough: number,
  silent: number,
  noLoss: number,
  bytesIn: number,
  bytesOut: number,
  busyMs: number
};

/** WebRTC's loss figure for an adaptive Opus encoder (AudioEncoderOpusImpl: PacketLossFractionSmoother, OptimizePacketLossRate). */
export class AdaptiveLossFigure {
  private smoothed = 0;
  private last: number;
  private figure = 0;

  public update(fraction: number, at: number) {
    if(this.last === undefined) {
      this.smoothed = fraction;
    } else {
      const weight = Math.pow(0.9999, Math.max(0, at - this.last));
      this.smoothed = weight * this.smoothed + (1 - weight) * fraction;
    }

    this.last = at;
    const old = this.figure / 100;
    const above = (level: number, margin: number) => this.smoothed >= level + margin * (level - old > 0 ? 1 : -1);
    let rate: number;
    if(above(0.20, 0.02)) rate = 0.20;
    else if(above(0.10, 0.01)) rate = 0.10;
    else if(above(0.05, 0.01)) rate = 0.05;
    else if(this.smoothed >= 0.01) rate = 0.01;
    else rate = 0;
    this.figure = Math.min(MAX_ADAPTIVE_LOSS_PERCENT, Math.round(rate * 100));
    return this.figure;
  }

  public get percent() {
    return this.figure;
  }
}

export default class DredSender {
  private decoder: OpusDecoder;
  private encoder: OpusEncoder;
  private lossPercent: number;
  private bitrate: number;
  private stale = false;
  public readonly stats: DredSenderStats = {packets: 0, passedThrough: 0, silent: 0, noLoss: 0, bytesIn: 0, bytesOut: 0, busyMs: 0};

  constructor(library: OpusLibrary, public readonly config: DredSendConfig) {
    this.decoder = library.createDecoder();
    const encoder = this.encoder = library.createEncoder(OpusConst.APPLICATION_VOIP);
    try {
      encoder
      .set(OpusConst.SET_COMPLEXITY, COMPLEXITY)
      .set(OpusConst.SET_VBR, 1)
      .set(OpusConst.SET_DTX, 0)
      .loadWeights()
      .set(OpusConst.SET_DRED_DURATION, DRED_DURATION_10MS);
      if(config.mode === 'fixed') {
        this.lossPercent = Math.max(1, Math.min(100, Math.round(config.packetLossPercent)));
        this.bitrate = GROUP_DRED_BITRATE;
        encoder
        .set(OpusConst.SET_INBAND_FEC, 0)
        .set(OpusConst.SET_PACKET_LOSS_PERC, this.lossPercent)
        .set(OpusConst.SET_BITRATE, this.bitrate);
      } else {
        this.lossPercent = 0;
        this.bitrate = P2P_DRED_MAX_BITRATE;
        encoder
        .set(OpusConst.SET_INBAND_FEC, +config.fec)
        .set(OpusConst.SET_PACKET_LOSS_PERC, 0)
        .set(OpusConst.SET_BITRATE, this.bitrate);
      }
    } catch(err) {
      this.destroy();
      throw err;
    }
  }

  public setPacketLossPercent(percent: number) {
    if(this.config.mode !== 'adaptive' || percent === this.lossPercent) return;
    this.lossPercent = percent;
    this.encoder.set(OpusConst.SET_PACKET_LOSS_PERC, percent);
  }

  public setBitrate(bitrate: number) {
    bitrate = Math.round(Math.max(P2P_DRED_MIN_BITRATE, Math.min(P2P_DRED_MAX_BITRATE, bitrate)));
    if(this.config.mode !== 'adaptive' || bitrate === this.bitrate) return;
    this.bitrate = bitrate;
    this.encoder.set(OpusConst.SET_BITRATE, bitrate);
  }

  public get description() {
    return this.config.mode === 'fixed' ?
      `${this.lossPercent}% (fixed), ${this.bitrate} bps, no FEC` :
      `${this.lossPercent}% (adaptive), ${this.bitrate} bps, FEC ${this.config.fec ? 'on' : 'off'}`;
  }

  /** `undefined`: send the browser's packet as it is (one libopus cannot take). */
  public process(packet: Uint8Array): Uint8Array | undefined {
    const {stats} = this;
    ++stats.packets;
    stats.bytesIn += packet.byteLength;
    const samples = getOpusPacketSamples(packet);
    // WebRTC emits Opus packets of at least 10 ms, though Opus also supports shorter frames.
    if(samples < 480) {
      ++stats.passedThrough;
      return;
    }

    const startedAt = performance.now();
    try {
      // Decoded whatever goes out: the decoder needs every packet to decode the next one right.
      const pcm = this.decoder.decode(packet);
      if(pcm.length !== samples) {
        ++stats.passedThrough;
        return;
      }

      if(this.config.mode === 'adaptive' && !this.lossPercent) {
        ++stats.noLoss;
        this.stale = true;
        return;
      }

      if(isDigitalSilence(pcm)) {
        ++stats.silent;
        this.stale = true;
        return;
      }

      if(this.stale) {
        this.stale = false;
        // libopus's reset clears the DRED duration too (not the weights).
        this.encoder
        .set(OpusConst.RESET_STATE, 0)
        .set(OpusConst.SET_DRED_DURATION, DRED_DURATION_10MS);
      }

      const output = this.encoder.encode(pcm);
      stats.bytesOut += output.byteLength;
      return output;
    } finally {
      stats.busyMs += performance.now() - startedAt;
    }
  }

  public destroy() {
    this.decoder?.destroy();
    this.encoder?.destroy();
  }
}
