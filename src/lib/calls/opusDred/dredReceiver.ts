/**
 * The receive half of Opus DRED in calls: lost speech rebuilt from the DRED of
 * the next packet that arrives, for one incoming stream.
 *
 * tgcalls hands the rebuilt audio to NetEq as packets of its own (the WebRTC
 * fork's TGCALLS PATCH: Opus DRED). A browser takes no packets from a frame
 * transform but those it received — a frame made in the transform is dropped
 * by Chrome's receiver, and a frame's RTP timestamp and sequence number cannot
 * be changed — so the rebuilt audio goes into the packets that come next
 * instead, as tgcalls' NetEq does once it has concealed the gap: the listener
 * hears the concealment, then the lost words, late. While audio is owed, each
 * packet carries the oldest audio owed (decoded, rebuilt, encoded again by
 * libopus at a bitrate that loses next to nothing), and the delay is worked
 * off by leaving out quiet 10 ms pieces and, in voiced speech, one pitch
 * period at a time (NetEq's accelerate). Once nothing is owed, at a quiet
 * moment, the sender's own packets go through again.
 *
 * The stream is decoded here too, while its sender sends DRED, since libopus
 * rebuilds from the state the audio before the gap left in its decoder.
 * Guards, as tgcalls': nothing is rebuilt after a stall (a gap of over a
 * second, or a packet over a second later than its timestamp implies), across
 * a restart of the sender's sequence numbers, or beyond half a second of
 * audio owed.
 */
import OpusLibrary, {DredDecoder, OPUS_SAMPLE_RATE, OpusConst, OpusDecoder, OpusEncoder} from '@lib/calls/opusDred/opusCodec';
import {getOpusPacketSamples, mayOpusPacketCarryExtensions} from '@lib/calls/opusDred/opusPacket';
import getRms from '@helpers/audio/getRms';

const SAMPLES_PER_MS = OPUS_SAMPLE_RATE / 1000;
// Rebuilt and concealed in 10 ms pieces, as the WebRTC patch hands NetEq.
const PIECE = 10 * SAMPLES_PER_MS;
const STALL_MS = 1000;
// Audio owed at most: more is not rebuilt.
const MAX_OWED_SAMPLES = 500 * SAMPLES_PER_MS;
// A jump past these is a sender starting over: of the sequence numbers (a
// stall of a minute's packets), of the timestamps (ten seconds).
const MAX_SEQUENCE_JUMP = 1000;
const MAX_GAP_SAMPLES = 10 * OPUS_SAMPLE_RATE;
// A packet this far behind the last one came late; further back, the sender started over lower.
const MAX_REORDER_PACKETS = 50;
const MAX_REORDER_SAMPLES = OPUS_SAMPLE_RATE;
// The stretches rebuilt last, which a late packet of them must not play a second time.
const REBUILT_RANGES = 8;
// A stream with no DRED for this long is no longer decoded.
const IDLE_MS = 10000;
// What the encoder is primed with before it takes over: the audio before the gap.
const HISTORY_SAMPLES = 20 * SAMPLES_PER_MS;
// The encoder that carries the owed audio: CELT (2.5 ms lookahead), at a
// bitrate the listener cannot tell from the decoded audio. It never leaves the
// browser.
const TRANSCODE_BITRATE = 128000;
const TRANSCODE_COMPLEXITY = 5;
// Opus encodes these durations, in samples.
const ENCODABLE = new Set([480, 960, 1920, 2880, 3840, 4800, 5760]);
// Quiet: under this share of the speech level the stream has had, or this level outright.
const QUIET_SHARE = 0.06;
const QUIET_FLOOR = 0.001;
// The speech level falls by this much every 10 ms without louder speech (about 20 dB in 10 s).
const LEVEL_DECAY = 0.9977;
const CROSSFADE = 2 * SAMPLES_PER_MS;
// Pitch periods looked for, and how alike two of them must be to drop one.
const MIN_PERIOD = 2.5 * SAMPLES_PER_MS;
const MAX_PERIOD = 15 * SAMPLES_PER_MS;
const PERIOD_WINDOW = 10 * SAMPLES_PER_MS;
const PERIOD_CORRELATION = 0.9;
const PERIOD_STRIDE = 20 * SAMPLES_PER_MS;
// The audio of the sender's next packet may follow owed audio up to this far
// behind it: what is left over at a quiet moment is dropped.
const SMALL_DEBT = 5 * SAMPLES_PER_MS;

export type DredReceiverStats = {
  packets: number,
  /** Packets that carried DRED. */
  dredPackets: number,
  /** Gaps of lost packets seen while the sender sent DRED. */
  gaps: number,
  lostMs: number,
  /** Audio rebuilt from DRED and played late. */
  rebuiltMs: number,
  /** Gaps not rebuilt: no DRED in the packet after it, a stall, too much owed already. */
  skippedGaps: number,
  /** The sender started over (its timestamps or sequence numbers jumped). */
  restarts: number,
  /** Packets that came after their audio had been rebuilt, left out so as not to be heard twice. */
  lateDropped: number,
  /** Packets that carried owed audio. */
  transcodedPackets: number,
  /** Audio owed that was worked off by leaving out quiet pieces, and pitch periods. */
  droppedQuietMs: number,
  droppedPeriodsMs: number,
  maxOwedMs: number,
  /** Audio owed, summed over the packets that carried it: over all packets, the mean delay added. */
  owedMsSum: number,
  busyMs: number
};

/** What process() gives back for a packet to leave out. */
export const DROP_PACKET = new Uint8Array(0);

/** Audio waiting to be played, oldest first. */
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

  /**
   * Leaves out `count` samples at `at`, the audio either side crossfaded over
   * `fade` samples ending at `at`: what follows the cut fades in over the end
   * of what precedes it.
   */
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

/**
 * The pitch period at the start of `x` to drop: the lag whose next period is
 * most like the first one, if they are alike enough and no longer than `max`.
 * Searched at a quarter of the rate first, then refined.
 */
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
  // The stream's media time, in ms, at the last packet.
  private mediaMs = 0;
  // The least (arrival - media time) seen, in ms, and when: what an on-time packet shows.
  private baseDelay: number;
  private baseDelayAt: number;
  private history = new Float32Array(HISTORY_SAMPLES);
  // Timestamp stretches rebuilt from DRED, newest last.
  private rebuiltRanges: {start: number, length: number}[] = [];
  private owed = new SampleQueue();
  private transcoding = false;
  private speechLevel = 0;
  public readonly stats: DredReceiverStats = {
    packets: 0, dredPackets: 0, gaps: 0, lostMs: 0, rebuiltMs: 0, skippedGaps: 0, restarts: 0, lateDropped: 0, transcodedPackets: 0,
    droppedQuietMs: 0, droppedPeriodsMs: 0, maxOwedMs: 0, owedMsSum: 0, busyMs: 0
  };

  constructor(private library: OpusLibrary) {}

  /**
   * The payload to deliver in place of `packet` (audio owed), undefined to
   * deliver it as it is, or DROP_PACKET to leave it out. `sequenceNumber` and
   * `rtpTimestamp` are the packet's RTP header's; `arrivedAt`, in ms, when it came.
   */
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
      // A packet libopus refuses, or a trap: start over with the next one.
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

    // Audio missing before this packet, by the timestamps: the sequence
    // numbers skip packets that never carried audio (the padding a sender's
    // bandwidth probing puts on its stream), so they only tell a duplicate, a
    // packet that came late and a sender starting over.
    const expected = (this.lastTimestamp + this.lastSamples) >>> 0;
    const gap = (timestamp - expected) | 0;
    let late = false, restarted = gap > MAX_GAP_SAMPLES;
    if(sequenceNumber !== undefined && this.lastSequence !== undefined) {
      const delta = (sequenceNumber - this.lastSequence) & 0xffff;
      // A duplicate: NetEq drops it.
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
      // The sender started over: nothing before this packet goes on.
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
      // A stall: nothing of it is rebuilt, nor what was owed from before it,
      // and the decoder starts afresh rather than concealing what nobody hears.
      ++stats.skippedGaps;
      this.stopTranscoding();
      this.decoder.reset();
      this.history.fill(0);
      return;
    }

    const room = MAX_OWED_SAMPLES - this.owed.length;
    // The DRED of a packet of several frames starts at one of them, the last
    // as libopus writes it: read as far back as the gap from the packet's end.
    const reach = hasDred && room >= PIECE ?
      this.dred.parse(packet, Math.min(gap + samples, OPUS_SAMPLE_RATE)).reach :
      0;
    if(!reach) {
      ++stats.skippedGaps;
      // The decoder goes through the gap all the same (a second at most), to the packet that ends it.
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
    // What was rebuilt is the newest of the gap.
    this.rebuiltRanges.push({start: (start + gap - length) >>> 0, length});
    if(this.rebuiltRanges.length > REBUILT_RANGES) this.rebuiltRanges.shift();
  }

  private isRebuilt(timestamp: number) {
    return this.rebuiltRanges.some(({start, length}) => ((timestamp - start) >>> 0) < length);
  }

  /**
   * Decodes the gap, oldest audio first: concealed where the DRED does not
   * reach (`covered` samples before the packet), rebuilt where it does. The
   * rebuilt audio that fits in `room`, the newest of it, comes back.
   */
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

  /** This packet's slot, filled with the oldest audio owed, as a packet. */
  private carryOwed(pcm: Float32Array, samples: number) {
    const {owed, stats} = this;
    owed.push(pcm);
    if(!ENCODABLE.has(samples)) {
      // Cannot be encoded at this duration: the owed audio is given up.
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
    // Done at a quiet moment with next to nothing owed: the sender's packets
    // go through from the next one, a few quiet milliseconds left out.
    if(owed.length <= SMALL_DEBT && this.isQuiet(getRms(out, out.length - PIECE))) {
      this.stopTranscoding();
    }

    return encoded;
  }

  /** Works off audio owed beyond the packet about to go: quiet pieces first, then pitch periods. */
  private workOff(samples: number) {
    const {owed, stats} = this;
    let excess = owed.length - samples;
    if(excess < MIN_PERIOD) return;

    // Quiet 10 ms pieces, anywhere in what is owed.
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

    // Pitch periods of voiced speech in what this packet plays, one per 20 ms
    // of it at most, as NetEq's accelerate takes one per 30 ms block.
    for(let at = 0, removals = Math.max(1, Math.floor(samples / PERIOD_STRIDE)); removals && at < samples && excess >= MIN_PERIOD; --removals) {
      const x = owed.view().subarray(at);
      const period = findPeriod(x, excess);
      if(period) {
        // The first period fades into the second over its whole length.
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

  /**
   * How much later than its timestamp implies the packet came, in ms: against
   * the earliest any packet came, which is let rise by a millisecond a second.
   */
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

    // Primed with the audio before the gap, so that what it encodes next
    // follows on from what the listener heard last.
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
