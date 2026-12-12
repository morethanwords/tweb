// A browser takes no packets from a frame transform but those it received (a made frame is dropped; RTP timestamp and
// sequence number cannot change), so rebuilt audio rides in the packets that come next, as tgcalls' NetEq plays it after
// concealing: each packet carries the oldest audio owed, re-encoded by libopus, and the delay is worked off by dropping quiet
// 10 ms pieces and, in voiced speech, a pitch period at a time (NetEq's accelerate).
// The stream is decoded here too while its sender sends DRED: libopus rebuilds from the state the audio before the gap left in
// its decoder. Guards as tgcalls': nothing is rebuilt after a stall (a gap over 1 s, or a packet over 1 s later than its
// timestamp implies), across a restart of the sender's sequence numbers, or beyond half a second owed.
import OpusLibrary, {DredDecoder, OPUS_SAMPLE_RATE, OpusConst, OpusDecoder, OpusEncoder} from '@lib/calls/opusDred/opusCodec';
import {getOpusPacketSamples, mayOpusPacketCarryExtensions} from '@lib/calls/opusDred/opusPacket';
import getRms from '@helpers/audio/getRms';

const SAMPLES_PER_MS = OPUS_SAMPLE_RATE / 1000;
const PIECE = 10 * SAMPLES_PER_MS;
const STALL_MS = 1000;
const MAX_OWED_SAMPLES = 500 * SAMPLES_PER_MS;
// A jump past these is a sender starting over: of the sequence numbers (a
// stall of a minute's packets), of the timestamps (ten seconds).
const MAX_SEQUENCE_JUMP = 1000;
const MAX_GAP_SAMPLES = 10 * OPUS_SAMPLE_RATE;
const MAX_REORDER_PACKETS = 50;
const MAX_REORDER_SAMPLES = OPUS_SAMPLE_RATE;
const REBUILT_RANGES = 8;
const IDLE_MS = 10000;
const HISTORY_SAMPLES = 20 * SAMPLES_PER_MS;
// CELT (2.5 ms lookahead) at a bitrate the listener cannot tell from the decoded audio.
const TRANSCODE_BITRATE = 128000;
const TRANSCODE_COMPLEXITY = 5;
const ENCODABLE = new Set([480, 960, 1920, 2880, 3840, 4800, 5760]);
const QUIET_SHARE = 0.06;
const QUIET_FLOOR = 0.001;
const LEVEL_DECAY = 0.9977;
const CROSSFADE = 2 * SAMPLES_PER_MS;
const MIN_PERIOD = 2.5 * SAMPLES_PER_MS;
const MAX_PERIOD = 15 * SAMPLES_PER_MS;
const PERIOD_WINDOW = 10 * SAMPLES_PER_MS;
const PERIOD_CORRELATION = 0.9;
const PERIOD_STRIDE = 20 * SAMPLES_PER_MS;
const SMALL_DEBT = 5 * SAMPLES_PER_MS;

export type DredReceiverStats = {
  packets: number,
  dredPackets: number,
  gaps: number,
  lostMs: number,
  rebuiltMs: number,
  skippedGaps: number,
  restarts: number,
  lateDropped: number,
  transcodedPackets: number,
  droppedQuietMs: number,
  droppedPeriodsMs: number,
  maxOwedMs: number,
  owedMsSum: number,
  busyMs: number
};

export const DROP_PACKET = new Uint8Array(0);

class SampleQueue {
  private buffer = new Float32Array(16384);
  private start = 0;
  public length = 0;

  public push(samples: Float32Array) {
    this.reserve(samples.length);
    this.buffer.set(samples, this.start + this.length);
    this.length += samples.length;
  }

  public shift(count: number) {
    const out = this.buffer.slice(this.start, this.start + count);
    this.start += count;
    this.length -= count;
    if(!this.length) this.start = 0;
    return out;
  }

  /** The queued audio in place: valid until the next push, shift or removal. */
  public view() {
    return this.buffer.subarray(this.start, this.start + this.length);
  }

  public remove(at: number, count: number, fade: number) {
    const x = this.view();
    fade = Math.min(fade, at, x.length - at - count);
    for(let i = 0; i < fade; ++i) {
      const w = (i + 1) / (fade + 1);
      const k = at - fade + i;
      x[k] = x[k] * (1 - w) + x[k + count] * w;
    }

    x.copyWithin(at, at + count);
    this.length -= count;
  }

  public clear() {
    this.start = this.length = 0;
  }

  private reserve(count: number) {
    if(this.start + this.length + count <= this.buffer.length) return;
    if(this.length + count <= this.buffer.length) {
      this.buffer.copyWithin(0, this.start, this.start + this.length);
    } else {
      const grown = new Float32Array(Math.max(this.buffer.length * 2, this.length + count));
      grown.set(this.view());
      this.buffer = grown;
    }

    this.start = 0;
  }
}

function findPeriod(x: Float32Array, max: number) {
  const maxLag = Math.min(MAX_PERIOD, max);
  if(maxLag < MIN_PERIOD || x.length < maxLag + PERIOD_WINDOW) return 0;
  const correlation = (lag: number, step: number) => {
    let xy = 0, xx = 0, yy = 0;
    for(let n = 0; n < PERIOD_WINDOW; n += step) {
      const a = x[n], b = x[n + lag];
      xy += a * b;
      xx += a * a;
      yy += b * b;
    }

    return xx && yy ? xy / Math.sqrt(xx * yy) : 0;
  };

  let best = 0, bestLag = 0;
  for(let lag = MIN_PERIOD; lag <= maxLag; lag += 4) {
    const c = correlation(lag, 4);
    if(c > best) {
      best = c;
      bestLag = lag;
    }
  }

  if(!bestLag) return 0;
  best = 0;
  let lag = bestLag;
  for(let candidate = Math.max(MIN_PERIOD, bestLag - 4); candidate <= Math.min(maxLag, bestLag + 4); ++candidate) {
    const c = correlation(candidate, 1);
    if(c > best) {
      best = c;
      lag = candidate;
    }
  }

  return best >= PERIOD_CORRELATION ? lag : 0;
}

export default class DredReceiver {
  private decoder: OpusDecoder;
  private dred: DredDecoder;
  private encoder: OpusEncoder;
  private active = false;
  private lastDredAt = -Infinity;
  private lastSequence: number;
  private lastTimestamp: number;
  private lastSamples = 0;
  private mediaMs = 0;
  private baseDelay: number;
  private baseDelayAt: number;
  private history = new Float32Array(HISTORY_SAMPLES);
  private rebuiltRanges: {start: number, length: number}[] = [];
  private owed = new SampleQueue();
  private transcoding = false;
  private speechLevel = 0;
  public readonly stats: DredReceiverStats = {
    packets: 0, dredPackets: 0, gaps: 0, lostMs: 0, rebuiltMs: 0, skippedGaps: 0, restarts: 0, lateDropped: 0, transcodedPackets: 0,
    droppedQuietMs: 0, droppedPeriodsMs: 0, maxOwedMs: 0, owedMsSum: 0, busyMs: 0
  };

  constructor(private library: OpusLibrary) {}

  /** The payload to deliver in place of `packet`, undefined to deliver it as it is, or DROP_PACKET to leave it out. */
  public process(packet: Uint8Array, sequenceNumber: number | undefined, rtpTimestamp: number | undefined, arrivedAt = performance.now()): Uint8Array | undefined {
    const samples = getOpusPacketSamples(packet);
    if(rtpTimestamp === undefined || !samples) {
      return;
    }

    const startedAt = performance.now();
    try {
      ++this.stats.packets;
      return this.processPacket(packet, samples, sequenceNumber, rtpTimestamp >>> 0, arrivedAt);
    } catch(err) {
      this.deactivate();
      throw err;
    } finally {
      this.stats.busyMs += performance.now() - startedAt;
    }
  }

  private processPacket(packet: Uint8Array, samples: number, sequenceNumber: number | undefined, timestamp: number, arrivedAt: number) {
    const hasDred = mayOpusPacketCarryExtensions(packet) && this.getDred().probe(packet);
    if(hasDred) {
      this.lastDredAt = arrivedAt;
      ++this.stats.dredPackets;
    }

    if(!this.active) {
      if(!hasDred) return;
      this.activate();
      this.follow(sequenceNumber, timestamp, samples, arrivedAt);
      this.keepHistory(this.decoder.decode(packet));
      return;
    }

    // By timestamps: sequence numbers skip packets that never carried audio (bandwidth-probing padding), so they only tell a
    // duplicate, a late packet and a restart.
    const expected = (this.lastTimestamp + this.lastSamples) >>> 0;
    const gap = (timestamp - expected) | 0;
    let late = false, restarted = gap > MAX_GAP_SAMPLES;
    if(sequenceNumber !== undefined && this.lastSequence !== undefined) {
      const delta = (sequenceNumber - this.lastSequence) & 0xffff;
      if(!delta) return;
      if(delta >= 0x8000) {
        if(0x10000 - delta <= MAX_REORDER_PACKETS) late = true;
        else restarted = true;
      } else if(delta > MAX_SEQUENCE_JUMP || gap < 0) {
        restarted = true;
      }
    } else if(gap < 0) {
      if(-gap <= MAX_REORDER_SAMPLES) late = true;
      else restarted = true;
    }

    if(late) {
      // NetEq places it where it falls in time, unless its audio was rebuilt
      // and is being played late already: it would be heard twice.
      if(!this.isRebuilt(timestamp)) return;
      ++this.stats.lateDropped;
      return DROP_PACKET;
    }

    if(restarted) {
      this.restart();
      this.follow(sequenceNumber, timestamp, samples, arrivedAt);
      this.keepHistory(this.decoder.decode(packet));
      return;
    }

    if(gap > 0) {
      this.onGap(packet, samples, expected, gap, hasDred, this.lateness(timestamp, arrivedAt));
    }

    this.follow(sequenceNumber, timestamp, samples, arrivedAt);
    const pcm = this.decoder.decode(packet);
    this.trackLevel(pcm);
    if(!this.transcoding) {
      this.keepHistory(pcm);
      if(arrivedAt - this.lastDredAt > IDLE_MS) {
        this.deactivate();
      }

      return;
    }

    return this.carryOwed(pcm, samples);
  }

  private onGap(packet: Uint8Array, samples: number, start: number, gap: number, hasDred: boolean, lateMs: number) {
    const {stats} = this;
    ++stats.gaps;
    stats.lostMs += gap / SAMPLES_PER_MS;
    if(gap > STALL_MS * SAMPLES_PER_MS || lateMs > STALL_MS) {
      ++stats.skippedGaps;
      this.stopTranscoding();
      this.decoder.reset();
      this.history.fill(0);
      return;
    }

    const room = MAX_OWED_SAMPLES - this.owed.length;
    // The DRED of a multi-frame packet starts at the last frame, as libopus writes it.
    const reach = hasDred && room >= PIECE ?
      this.dred.parse(packet, Math.min(gap + samples, OPUS_SAMPLE_RATE)).reach :
      0;
    if(!reach) {
      ++stats.skippedGaps;
      // Advance the decoder through the gap even if nothing is rebuilt, so its state is ready for the packet that ends the gap.
      this.walkGap(gap, 0, 0);
      return;
    }

    const rebuilt = this.walkGap(gap, Math.min(gap, reach), room);
    if(!rebuilt.length) {
      return;
    }

    if(!this.transcoding) {
      this.startTranscoding();
    }

    let length = 0;
    for(const piece of rebuilt) {
      this.owed.push(piece);
      length += piece.length;
    }

    stats.rebuiltMs += length / SAMPLES_PER_MS;
    this.rebuiltRanges.push({start: (start + gap - length) >>> 0, length});
    if(this.rebuiltRanges.length > REBUILT_RANGES) this.rebuiltRanges.shift();
  }

  private isRebuilt(timestamp: number) {
    return this.rebuiltRanges.some(({start, length}) => ((timestamp - start) >>> 0) < length);
  }

  private walkGap(gap: number, covered: number, room: number) {
    const keep = Math.min(covered, Math.floor(room / PIECE) * PIECE);
    const rebuilt: Float32Array[] = [];
    for(let offset = gap; offset > 0;) {
      const piece = offset % PIECE || PIECE;
      if(offset > covered) {
        this.decoder.conceal(piece);
      } else {
        const pcm = this.decoder.decodeDred(this.dred, offset, piece);
        if(offset <= keep) {
          rebuilt.push(pcm);
        }
      }

      offset -= piece;
    }

    return rebuilt;
  }

  private carryOwed(pcm: Float32Array, samples: number) {
    const {owed, stats} = this;
    owed.push(pcm);
    if(!ENCODABLE.has(samples)) {
      this.stopTranscoding();
      return;
    }

    this.workOff(samples);
    const out = owed.shift(samples);
    const owedMs = owed.length / SAMPLES_PER_MS;
    stats.maxOwedMs = Math.max(stats.maxOwedMs, owedMs);
    stats.owedMsSum += owedMs;
    const encoded = this.encoder.encode(out);
    ++stats.transcodedPackets;
    if(owed.length <= SMALL_DEBT && this.isQuiet(getRms(out, out.length - PIECE))) {
      this.stopTranscoding();
    }

    return encoded;
  }

  private workOff(samples: number) {
    const {owed, stats} = this;
    let excess = owed.length - samples;
    if(excess < MIN_PERIOD) return;

    for(let at = 0; excess >= PIECE && at + PIECE <= owed.length;) {
      const x = owed.view();
      if(this.isQuiet(getRms(x, at, at + PIECE))) {
        owed.remove(at, PIECE, CROSSFADE);
        excess -= PIECE;
        stats.droppedQuietMs += 10;
      } else {
        at += PIECE;
      }
    }

    // One per 20 ms at most; NetEq's accelerate takes one per 30 ms block.
    for(let at = 0, removals = Math.max(1, Math.floor(samples / PERIOD_STRIDE)); removals && at < samples && excess >= MIN_PERIOD; --removals) {
      const x = owed.view().subarray(at);
      const period = findPeriod(x, excess);
      if(period) {
        for(let n = 0; n < period; ++n) {
          const w = n / period;
          x[n + period] = x[n] * (1 - w) + x[n + period] * w;
        }

        owed.remove(at, period, 0);
        excess -= period;
        stats.droppedPeriodsMs += period / SAMPLES_PER_MS;
      }

      at += PERIOD_STRIDE;
    }
  }

  private isQuiet(level: number) {
    return level < Math.max(QUIET_FLOOR, QUIET_SHARE * this.speechLevel);
  }

  private trackLevel(pcm: Float32Array) {
    for(let at = 0; at + PIECE <= pcm.length; at += PIECE) {
      this.speechLevel = Math.max(getRms(pcm, at, at + PIECE), this.speechLevel * LEVEL_DECAY);
    }
  }

  /** Against the earliest any packet came, which is let rise by a millisecond a second. */
  private lateness(timestamp: number, arrivedAt: number) {
    const mediaMs = this.mediaMs + ((timestamp - this.lastTimestamp) | 0) / SAMPLES_PER_MS;
    const base = this.baseDelay + (arrivedAt - this.baseDelayAt) / 1000;
    return Math.max(0, arrivedAt - mediaMs - base);
  }

  private follow(sequenceNumber: number | undefined, timestamp: number, samples: number, arrivedAt: number) {
    if(this.lastTimestamp === undefined) {
      this.mediaMs = 0;
      this.baseDelay = undefined;
    } else {
      this.mediaMs += ((timestamp - this.lastTimestamp) | 0) / SAMPLES_PER_MS;
    }

    const delay = arrivedAt - this.mediaMs;
    if(this.baseDelay === undefined || delay < this.baseDelay + (arrivedAt - this.baseDelayAt) / 1000) {
      this.baseDelay = delay;
      this.baseDelayAt = arrivedAt;
    }

    this.lastSequence = sequenceNumber;
    this.lastTimestamp = timestamp;
    this.lastSamples = samples;
  }

  private keepHistory(pcm: Float32Array) {
    const {history} = this;
    if(pcm.length >= history.length) {
      history.set(pcm.subarray(pcm.length - history.length));
    } else {
      history.copyWithin(0, pcm.length);
      history.set(pcm, history.length - pcm.length);
    }

    this.trackLevel(pcm);
  }

  private startTranscoding() {
    if(!this.encoder) {
      this.encoder = this.library.createEncoder(OpusConst.APPLICATION_RESTRICTED_LOWDELAY)
      .set(OpusConst.SET_BITRATE, TRANSCODE_BITRATE)
      .set(OpusConst.SET_COMPLEXITY, TRANSCODE_COMPLEXITY)
      .set(OpusConst.SET_VBR, 1);
    } else {
      this.encoder.set(OpusConst.RESET_STATE, 0);
    }

    // Prime the encoder with the last audio the listener heard so the first re-encoded packet continues from it.
    this.encoder.encode(this.history);
    this.transcoding = true;
  }

  private stopTranscoding() {
    this.transcoding = false;
    this.owed.clear();
  }

  private getDred() {
    return this.dred ??= this.library.createDredDecoder();
  }

  private activate() {
    if(!this.decoder) {
      this.decoder = this.library.createDecoder().loadWeights();
    } else {
      this.decoder.reset();
    }

    this.active = true;
    this.history.fill(0);
    this.speechLevel = 0;
    this.lastSequence = this.lastTimestamp = undefined;
  }

  private restart() {
    ++this.stats.restarts;
    this.rebuiltRanges = [];
    this.stopTranscoding();
    this.decoder.reset();
    this.history.fill(0);
    this.lastSequence = this.lastTimestamp = undefined;
  }

  private deactivate() {
    this.active = false;
    this.rebuiltRanges = [];
    this.stopTranscoding();
    this.lastSequence = this.lastTimestamp = undefined;
  }

  public destroy() {
    this.decoder?.destroy();
    this.dred?.destroy();
    this.encoder?.destroy();
    this.decoder = this.dred = this.encoder = undefined;
  }
}
