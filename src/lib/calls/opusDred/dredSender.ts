/**
 * The send half of Opus DRED in calls: every packet the browser's Opus encoder
 * makes is decoded and encoded again by libopus with DRED (opusCodec.ts), on
 * the same frame: same duration, same RTP timestamp, nothing added to the
 * delay. The browser cannot be told to put DRED in its packets, and taking
 * the audio from the packet rather than the microphone keeps the two encoders
 * on the same samples, whatever processes the microphone before the call
 * sends it. The browser's encoder runs at a bitrate high enough that the
 * second encoding loses next to nothing (the call sets its sender's cap).
 *
 * Two modes, as tgcalls (group/GroupOpusDred.h):
 * - fixed (group calls): the SFU never tells a sender what its listeners
 *   lose, so libopus is told a fixed loss figure, at a fixed bitrate and
 *   without in-band FEC: every voiced packet carries up to 1 s of DRED;
 * - adaptive (1:1 calls): libopus plans DRED from the loss the peer reports
 *   (none at 0%), with in-band FEC as negotiated and the bitrate following
 *   the bandwidth estimate.
 */
import OpusLibrary, {OpusConst, OpusDecoder, OpusEncoder} from '@lib/calls/opusDred/opusCodec';
import {getOpusPacketSamples} from '@lib/calls/opusDred/opusPacket';

/** tgcalls' kGroupDredDuration10ms: up to 1 s of DRED in a packet. */
export const DRED_DURATION_10MS = 100;
/** tgcalls' kGroupDredBitrateBps: a group sender's whole bitrate, DRED included. */
export const GROUP_DRED_BITRATE = 40000;
/** tgcalls' kP2PDredMinBitrateBps / kP2PDredMaxBitrateBps. */
export const P2P_DRED_MIN_BITRATE = 48000;
export const P2P_DRED_MAX_BITRATE = 64000;
// WebRTC's desktop default for its Opus encoder (AudioEncoderOpusConfig).
const COMPLEXITY = 9;
// The loss figure WebRTC gives an adaptive encoder is capped here.
const MAX_ADAPTIVE_LOSS_PERCENT = 20;
// Digital silence: what the browser encodes for a muted microphone (-80 dBFS at the peak).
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
  /** The loss figure libopus is told, 1…100. */
  packetLossPercent: number
} | {
  mode: 'adaptive',
  /** In-band FEC as the call negotiated it. */
  fec: boolean
};

export type DredSenderStats = {
  packets: number,
  passedThrough: number,
  /** Packets of digital silence (a muted microphone), sent as the browser made them. */
  silent: number,
  /** An adaptive sender's packets while the peer reported no loss, sent as the browser made them. */
  noLoss: number,
  bytesIn: number,
  bytesOut: number,
  /** Milliseconds spent decoding and encoding. */
  busyMs: number
};

/**
 * WebRTC's packet loss figure for an adaptive Opus encoder: the peer's
 * reported loss smoothed over about ten seconds, then held at 0, 1, 5, 10 or
 * 20% with margins so it does not flap (AudioEncoderOpusImpl:
 * PacketLossFractionSmoother, OptimizePacketLossRate).
 */
export class AdaptiveLossFigure {
  private smoothed = 0;
  private last: number;
  private figure = 0;

  /** `fraction`: the loss the peer reported, 0…1; `at`: when, in ms. */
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
  // The encoder missed what was sent meanwhile: it starts afresh with the next packet.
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

  /** The adaptive mode's loss figure, in percent (WebRTC's, see AdaptiveLossFigure). */
  public setPacketLossPercent(percent: number) {
    if(this.config.mode !== 'adaptive' || percent === this.lossPercent) return;
    this.lossPercent = percent;
    this.encoder.set(OpusConst.SET_PACKET_LOSS_PERC, percent);
  }

  /** The adaptive mode's bitrate, held between P2P_DRED_MIN_BITRATE and P2P_DRED_MAX_BITRATE. */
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

  /**
   * The packet to send in place of the browser's, with DRED; undefined to
   * send the browser's as it is (a packet libopus cannot take).
   */
  public process(packet: Uint8Array): Uint8Array | undefined {
    const {stats} = this;
    ++stats.packets;
    stats.bytesIn += packet.byteLength;
    const samples = getOpusPacketSamples(packet);
    // Opus encodes 2.5 ms … 120 ms; WebRTC's packets are 10 ms and longer.
    if(samples < 480) {
      ++stats.passedThrough;
      return;
    }

    const startedAt = performance.now();
    try {
      // Decoded whatever goes out: the decoder needs every packet to decode
      // the next one right.
      const pcm = this.decoder.decode(packet);
      if(pcm.length !== samples) {
        ++stats.passedThrough;
        return;
      }

      // libopus plans no DRED while the peer reports no loss: re-encoding
      // would add nothing to the browser's packet but the cost.
      if(this.config.mode === 'adaptive' && !this.lossPercent) {
        ++stats.noLoss;
        this.stale = true;
        return;
      }

      // Nothing for DRED in a muted microphone, and the browser's packets of
      // it are next to empty: they go as they are, and the encoder starts
      // afresh with the next sound, as it would after a packet it never saw.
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
