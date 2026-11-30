/*
 * Opus DRED in calls (lib/calls/opusDred) with the vendored libopus: the
 * build and its weights, packet headers, the switches, the adaptive loss
 * figure, the sender that re-encodes the browser's packets with DRED and the
 * receiver that rebuilds what was lost from the next packet's DRED and plays
 * it late.
 */
import {createHash} from 'crypto';
import {readFileSync} from 'fs';
import {resolve} from 'path';
import {beforeAll, describe, expect, it, vi} from 'vitest';
import OpusLibrary, {OpusConst, OpusEncoder} from '@lib/calls/opusDred/opusCodec';
import DredSender, {AdaptiveLossFigure} from '@lib/calls/opusDred/dredSender';
import DredReceiver, {DROP_PACKET} from '@lib/calls/opusDred/dredReceiver';
import OpusDredStages from '@lib/calls/opusDred/opusDredStages';
import {getOpusPacketSamples, mayOpusPacketCarryExtensions} from '@lib/calls/opusDred/opusPacket';
import {getGroupCallDredSettings, isP2PCallDredRequested, parseGroupCallDredLoss} from '@lib/calls/opusDred/opusDredSettings';
import {OPUS_DNN_WEIGHTS_SHA256, OPUS_DNN_WEIGHTS_SIZE} from '@lib/calls/opusDred/opusDredAssets';
import getP2PDredSendUpdate from '@lib/calls/opusDred/p2pDredSendUpdate';
import {syntheticSpeech} from '@/tests/helpers/syntheticVoice';

const VENDOR_PATH = resolve(process.cwd(), 'src/vendor/opus-dred');
const VENDORED = [{
  name: 'opus.wasm',
  sha256: 'bb1baaa5c0129f12be54f865a326494adc7dbf35a23485405b4829d4619459b2'
}, {
  name: 'opus.nosimd.wasm',
  sha256: '5de9716333817402dc20c6eca5d77cb43166837875d56c655ef36f5db0ebb509'
}, {
  name: 'weights.bin',
  sha256: OPUS_DNN_WEIGHTS_SHA256
}];

const PACKET_MS = 60;
const PACKET = PACKET_MS * 48;

function readVendored(name: string) {
  const bytes = readFileSync(resolve(VENDOR_PATH, name));
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

let modules: Record<'simd' | 'portable', WebAssembly.Module>;
let weights: ArrayBuffer;
let library: OpusLibrary;
// Ten seconds of syllables with pauses, in 60 ms packets as a browser makes them.
let speech: Float32Array;
let browserPackets: Uint8Array[];

function browserEncoder(lib: OpusLibrary) {
  return lib.createEncoder(OpusConst.APPLICATION_VOIP)
  .set(OpusConst.SET_BITRATE, 64000)
  .set(OpusConst.SET_INBAND_FEC, 1);
}

function encodeAll(encoder: OpusEncoder, pcm: Float32Array, samples = PACKET) {
  const packets: Uint8Array[] = [];
  for(let offset = 0; offset + samples <= pcm.length; offset += samples) {
    packets.push(encoder.encode(pcm.subarray(offset, offset + samples)));
  }

  return packets;
}

function hasDred(lib: OpusLibrary, packet: Uint8Array) {
  const dred = lib.createDredDecoder();
  try {
    return mayOpusPacketCarryExtensions(packet) && dred.probe(packet);
  } finally {
    dred.destroy();
  }
}

beforeAll(() => {
  modules = {
    simd: new WebAssembly.Module(readVendored('opus.wasm')),
    portable: new WebAssembly.Module(readVendored('opus.nosimd.wasm'))
  };
  weights = readVendored('weights.bin');
  library = new OpusLibrary(modules.simd, weights);
  const take = syntheticSpeech(-20, PACKET);
  speech = new Float32Array(take.length * 2);
  speech.set(take);
  speech.set(take, take.length);
  const encoder = browserEncoder(library);
  browserPackets = encodeAll(encoder, speech);
  encoder.destroy();
});

describe('the vendored libopus', () => {
  it('is the build its script makes, with the weights tgcalls pins', () => {
    for(const {name, sha256} of VENDORED) {
      expect(createHash('sha256').update(Buffer.from(readVendored(name))).digest('hex'), name).toBe(sha256);
    }

    expect(weights.byteLength).toBe(OPUS_DNN_WEIGHTS_SIZE);
  });

  it('imports nothing, in both builds', () => {
    expect(WebAssembly.Module.imports(modules.simd)).toEqual([]);
    expect(WebAssembly.Module.imports(modules.portable)).toEqual([]);
  });

  it('refuses weights that do not parse instead of reading them', () => {
    expect(() => new OpusLibrary(modules.simd, weights.slice(0, 1000))).toThrow(/not well formed/);
  });

  it('makes the same packets with and without WebAssembly SIMD', () => {
    const packetsOf = (module: WebAssembly.Module) => {
      const lib = new OpusLibrary(module, weights);
      const sender = new DredSender(lib, {mode: 'fixed', packetLossPercent: 25});
      return browserPackets.slice(0, 60).map((packet) => Buffer.from(sender.process(packet) ?? packet).toString('hex'));
    };

    expect(packetsOf(modules.portable)).toEqual(packetsOf(modules.simd));
  });
});

describe('Opus packet headers', () => {
  it('give the duration without decoding', () => {
    // CELT fullband 20 ms, one frame.
    expect(getOpusPacketSamples(Uint8Array.of(0xf8, 1, 2))).toBe(960);
    // Two frames of SILK wideband 20 ms (code 1).
    expect(getOpusPacketSamples(Uint8Array.of(0x49, 1, 2))).toBe(1920);
    // Code 3: three CELT 20 ms frames, padded.
    expect(getOpusPacketSamples(Uint8Array.of(0xfb, 0x43, 0, 1))).toBe(2880);
    // Code 3 with no frames, more than 120 ms, nothing at all.
    expect(getOpusPacketSamples(Uint8Array.of(0xfb, 0x00))).toBe(0);
    expect(getOpusPacketSamples(Uint8Array.of(0xfb, 0x07))).toBe(0);
    expect(getOpusPacketSamples(new Uint8Array())).toBe(0);
    expect(browserPackets.every((packet) => getOpusPacketSamples(packet) === PACKET)).toBe(true);
  });

  it('tell a packet with room for extensions', () => {
    expect(mayOpusPacketCarryExtensions(Uint8Array.of(0xfb, 0x43, 2, 0, 0))).toBe(true);
    expect(mayOpusPacketCarryExtensions(Uint8Array.of(0xfb, 0x03, 0))).toBe(false);
    expect(mayOpusPacketCarryExtensions(Uint8Array.of(0xf8, 0x43, 0))).toBe(false);
  });
});

describe('the switches', () => {
  it('read group_call_dred_loss as iOS does', () => {
    expect(parseGroupCallDredLoss(undefined)).toBe(25);
    expect(parseGroupCallDredLoss(false)).toBe(0);
    expect(parseGroupCallDredLoss(0)).toBe(0);
    expect(parseGroupCallDredLoss(true)).toBe(25);
    expect(parseGroupCallDredLoss(10)).toBe(10);
    expect(parseGroupCallDredLoss(250)).toBe(100);
    expect(parseGroupCallDredLoss(-5)).toBe(0);
    expect(parseGroupCallDredLoss('25')).toBe(25);
    expect(parseGroupCallDredLoss(NaN)).toBe(25);
  });

  it('turn the group receive side off only by the killswitch', () => {
    expect(getGroupCallDredSettings(undefined)).toEqual({sendLossPercent: 25, receive: true});
    expect(getGroupCallDredSettings({web_killswitch_disable_group_call_dred_receive: 1} as MTAppConfig).receive).toBe(false);
    expect(getGroupCallDredSettings({web_killswitch_disable_group_call_dred_receive: true} as MTAppConfig).receive).toBe(false);
    expect(getGroupCallDredSettings({web_killswitch_disable_group_call_dred_receive: 0} as MTAppConfig).receive).toBe(true);
    expect(getGroupCallDredSettings({group_call_dred_loss: false} as MTAppConfig)).toEqual({sendLossPercent: 0, receive: true});
  });

  it('turn a 1:1 call off only by a JSON false', () => {
    expect(isP2PCallDredRequested(undefined)).toBe(true);
    expect(isP2PCallDredRequested(true)).toBe(true);
    expect(isP2PCallDredRequested(0)).toBe(true);
    expect(isP2PCallDredRequested('false')).toBe(true);
    expect(isP2PCallDredRequested(false)).toBe(false);
  });
});

describe('the adaptive loss figure', () => {
  it('follows the smoothed loss in WebRTC\'s steps, capped at 20%', () => {
    const figure = new AdaptiveLossFigure();
    expect(figure.update(0, 0)).toBe(0);
    let at = 0;
    for(let i = 0; i < 60; ++i) figure.update(0.3, at += 1000);
    expect(figure.percent).toBe(20);
    for(let i = 0; i < 60; ++i) figure.update(0.07, at += 1000);
    expect(figure.percent).toBe(5);
    for(let i = 0; i < 120; ++i) figure.update(0, at += 1000);
    expect(figure.percent).toBe(0);
  });

  it('does not flap at a step', () => {
    const figure = new AdaptiveLossFigure();
    let at = 0;
    const settle = (fraction: number) => {
      for(let i = 0; i < 120; ++i) figure.update(fraction, at += 1000);
      return figure.percent;
    };
    // From below, 5% takes 5% and its margin.
    expect(settle(0.055)).toBe(1);
    expect(settle(0.065)).toBe(5);
    // From above, it holds down to 5% less its margin.
    expect(settle(0.045)).toBe(5);
    expect(settle(0.035)).toBe(1);
  });

  it('comes out of the call\'s stats with the bitrate the allocator would give', () => {
    const report = new Map<string, Record<string, unknown>>([
      ['t', {id: 't', type: 'transport', selectedCandidatePairId: 'p'}],
      ['p', {id: 'p', type: 'candidate-pair', availableOutgoingBitrate: 100000}],
      ['r', {id: 'r', type: 'remote-inbound-rtp', kind: 'audio', fractionLost: 0.1}]
    ]) as unknown as RTCStatsReport;
    expect(getP2PDredSendUpdate(report, false)).toEqual({lossFraction: 0.1, bitrate: 100000});
    expect(getP2PDredSendUpdate(report, true).bitrate).toBe(48000 + (100000 - 48000 - 30000) / 2);
  });
});

describe('the sender', () => {
  it('puts DRED in the voiced packets, at the group calls\' bitrate, packet for packet', () => {
    const sender = new DredSender(library, {mode: 'fixed', packetLossPercent: 25});
    // What the call sends: the browser's own packet where the sender leaves it.
    const sent = browserPackets.map((packet) => sender.process(packet) ?? packet);
    expect(sent.every((packet) => packet && getOpusPacketSamples(packet) === PACKET)).toBe(true);
    const voiced = sent.filter((_, i) => {
      const at = i * PACKET + PACKET / 2;
      return Math.abs(speech[at]) > 0 || Math.abs(speech[at - 100]) > 0;
    });
    const withDred = voiced.filter((packet) => hasDred(library, packet)).length;
    expect(withDred / voiced.length).toBeGreaterThan(0.8);
    const kbps = sent.reduce((sum, packet) => sum + packet.byteLength, 0) * 8 / (sent.length * PACKET_MS);
    expect(kbps).toBeLessThan(42);
    expect(sender.stats.packets).toBe(browserPackets.length);
    sender.destroy();
  });

  it('sends a muted microphone\'s silence as the browser made it', () => {
    const sender = new DredSender(library, {mode: 'fixed', packetLossPercent: 25});
    const encoder = browserEncoder(library);
    const silence = encoder.encode(new Float32Array(PACKET));
    expect(sender.process(silence)).toBeUndefined();
    expect(sender.stats.silent).toBe(1);
    // Sound again: re-encoded, with DRED once the encoder has heard enough of it.
    const reencoded = browserPackets.map((packet) => sender.process(packet)).filter(Boolean);
    expect(reencoded.length).toBeGreaterThan(browserPackets.length / 2);
    expect(reencoded.some((packet) => hasDred(library, packet))).toBe(true);
    encoder.destroy();
    sender.destroy();
  });

  it('leaves alone a packet libopus cannot take, through the stage', () => {
    const stages = new OpusDredStages();
    const stage = stages.createSendStage();
    const garbage = Uint8Array.of(0xfb, 0x03, 0xff, 0xff);
    // Neither the library nor the call's setup in yet: everything passes.
    expect(stage.process(browserPackets[30])).toBeUndefined();
    stages.configure({send: {mode: 'fixed', packetLossPercent: 25}, receive: false});
    expect(stage.process(browserPackets[30])).toBeUndefined();
    stages.load({module: modules.simd, weights});
    expect(stage.process(browserPackets[30])).toBeInstanceOf(Uint8Array);
    expect(stage.process(garbage)).toBeUndefined();
    expect(stages.report().errors).toBe(1);
    // Another codec of the audio line is not touched, nor counted as an error.
    expect(stage.process(browserPackets[30], 'audio/telephone-event')).toBeUndefined();
    expect(stages.report().errors).toBe(1);
    stages.destroy();
  });

  it('gives its encoder back once its transform is done, keeping its figures', () => {
    const stages = new OpusDredStages();
    stages.load({module: modules.simd, weights});
    stages.configure({send: {mode: 'fixed', packetLossPercent: 25}, receive: false});
    const first = stages.createSendStage();
    browserPackets.slice(20, 40).forEach((packet) => first.process(packet));
    first.dispose();
    // The sender of a rejoin: a transform of its own on the same worker.
    const second = stages.createSendStage();
    expect(first.process(browserPackets[40])).toBeUndefined();
    expect(second.process(browserPackets[40])).toBeInstanceOf(Uint8Array);
    expect(stages.report().send.packets).toBe(21);
    second.dispose();
    stages.destroy();
  });

  it('in the adaptive mode, sends DRED only once the peer reports loss', () => {
    const sender = new DredSender(library, {mode: 'adaptive', fec: true});
    const half = browserPackets.length / 2;
    const clean = browserPackets.slice(0, half).map((packet) => sender.process(packet));
    expect(clean.every((packet) => packet === undefined)).toBe(true);
    expect(sender.stats.noLoss).toBe(half);
    sender.setPacketLossPercent(20);
    const lossy = browserPackets.slice(half).map((packet) => sender.process(packet)).filter(Boolean);
    expect(lossy.filter((packet) => hasDred(library, packet)).length).toBeGreaterThan(lossy.length / 3);
    sender.destroy();
  });

  it('follows the adaptive mode\'s loss figure and bitrate', () => {
    const sender = new DredSender(library, {mode: 'adaptive', fec: true});
    expect(sender.description).toBe('0% (adaptive), 64000 bps, FEC on');
    sender.setPacketLossPercent(10);
    sender.setBitrate(10000);
    expect(sender.description).toBe('10% (adaptive), 48000 bps, FEC on');
    sender.destroy();
  });
});

describe('the receiver', () => {
  let sent: Uint8Array[];

  beforeAll(() => {
    const sender = new DredSender(library, {mode: 'fixed', packetLossPercent: 25});
    sent = browserPackets.map((packet) => sender.process(packet) ?? packet);
    sender.destroy();
  });

  type Delivery = {payload: Uint8Array | undefined, index: number};

  function receive(lost: (index: number) => boolean, options: {
    sequence?: (index: number) => number,
    timestamp?: (index: number) => number,
    arrival?: (index: number) => number,
    order?: number[]
  } = {}) {
    const receiver = new DredReceiver(library);
    const delivered: Delivery[] = [];
    (options.order || sent.map((_, index) => index)).forEach((index) => {
      if(lost(index)) return;
      const sequence = options.sequence ? options.sequence(index) : index;
      const timestamp = options.timestamp ? options.timestamp(index) : index * PACKET;
      const arrival = options.arrival ? options.arrival(index) : index * PACKET_MS;
      delivered.push({payload: receiver.process(sent[index], sequence & 0xffff, timestamp >>> 0, arrival), index});
    });

    return {receiver, delivered};
  }

  it('touches nothing while no packet is lost', () => {
    const {receiver, delivered} = receive(() => false);
    expect(delivered.every(({payload}) => payload === undefined)).toBe(true);
    expect(receiver.stats.gaps).toBe(0);
    receiver.destroy();
  });

  it('touches nothing of a sender without DRED', () => {
    const receiver = new DredReceiver(library);
    browserPackets.forEach((packet, index) => {
      if(index % 7 !== 3) expect(receiver.process(packet, index, index * PACKET, index * PACKET_MS)).toBeUndefined();
    });
    expect(receiver.stats.gaps).toBe(0);
    receiver.destroy();
  });

  it('plays lost speech late in the packets that follow, then lets the sender\'s through again', () => {
    // Two packets lost at a time in the first take's speech.
    const losses = new Set([30, 31, 45, 52, 53]);
    const {receiver, delivered} = receive((index) => losses.has(index));
    const {stats} = receiver;
    expect(stats.gaps).toBe(3);
    expect(stats.lostMs).toBe(5 * PACKET_MS);
    expect(stats.rebuiltMs).toBe(5 * PACKET_MS);
    expect(stats.skippedGaps).toBe(0);
    // The packets after a gap carry owed audio, each a valid packet of the slot's duration.
    const carried = delivered.filter(({payload}) => payload);
    expect(carried.length).toBeGreaterThan(0);
    expect(delivered.find(({index}) => index === 32).payload).toBeDefined();
    const decoder = library.createDecoder();
    for(const {payload} of carried) {
      expect(decoder.decode(payload).length).toBe(PACKET);
    }

    // What was owed is worked off, by quiet pieces and pitch periods, well
    // before the second take: from there on the sender's packets go through.
    expect(stats.droppedQuietMs + stats.droppedPeriodsMs).toBeGreaterThanOrEqual(stats.rebuiltMs - 5);
    const lastCarried = carried[carried.length - 1].index;
    expect(lastCarried).toBeLessThan(sent.length / 2);
    expect(delivered.filter(({index}) => index > lastCarried).every(({payload}) => payload === undefined)).toBe(true);
    expect(stats.maxOwedMs).toBeLessThanOrEqual(2 * PACKET_MS);
    decoder.destroy();
    receiver.destroy();
  });

  it('rebuilds nothing across a sender starting over, nor after a stall', () => {
    const restart = receive((index) => index === 40, {sequence: (index) => index < 40 ? index : index + 5000});
    expect(restart.receiver.stats.restarts).toBe(1);
    expect(restart.receiver.stats.rebuiltMs).toBe(0);
    expect(restart.delivered.every(({payload}) => payload === undefined)).toBe(true);
    restart.receiver.destroy();

    // Packet 41 comes 1.5 s late, after the one before it was lost.
    const stall = receive((index) => index === 40, {arrival: (index) => index * PACKET_MS + (index >= 41 ? 1500 : 0)});
    expect(stall.receiver.stats.gaps).toBe(1);
    expect(stall.receiver.stats.skippedGaps).toBe(1);
    expect(stall.receiver.stats.rebuiltMs).toBe(0);
    stall.receiver.destroy();
  });

  it('starts over with a sender whose sequence numbers and timestamps went back', () => {
    // Restarted at 0 after 40 packets, timestamps anew from far behind.
    const {receiver} = receive(() => false, {
      sequence: (index) => index < 40 ? 5000 + index : index - 40,
      timestamp: (index) => index < 40 ? 900000 + index * PACKET : (index - 40) * PACKET
    });
    expect(receiver.stats.restarts).toBe(1);
    // Rebuilding again right away: a later loss is rebuilt.
    receiver.destroy();
    const after = receive((index) => index === 60, {
      sequence: (index) => index < 40 ? 5000 + index : index - 40,
      timestamp: (index) => index < 40 ? 900000 + index * PACKET : (index - 40) * PACKET
    });
    expect(after.receiver.stats.rebuiltMs).toBe(PACKET_MS);
    after.receiver.destroy();
  });

  it('leaves out a late packet whose audio it rebuilt already, and only that', () => {
    // 31 comes after 32: rebuilt from 32's DRED, it would be heard twice.
    const order = sent.map((_, index) => index);
    order.splice(31, 2, 32, 31);
    const {receiver, delivered} = receive(() => false, {order});
    expect(receiver.stats.rebuiltMs).toBe(PACKET_MS);
    expect(delivered.find(({index}) => index === 31).payload).toBe(DROP_PACKET);
    expect(receiver.stats.lateDropped).toBe(1);
    // One whose gap was not rebuilt (the packet after it came after a stall) goes on as it is.
    const stalled = receive(() => false, {order, arrival: (index) => index * PACKET_MS + (index === 32 ? 1500 : 0)});
    expect(stalled.receiver.stats.rebuiltMs).toBe(0);
    expect(stalled.delivered.find(({index}) => index === 31).payload).toBeUndefined();
    receiver.destroy();
    stalled.receiver.destroy();
  });

  it('starts the decoder afresh after a stall rather than concealing it', () => {
    // 4.8 s of audio missing before packet 41, then the stream goes on.
    const {receiver, delivered} = receive(() => false, {timestamp: (index) => index * PACKET + (index > 40 ? 80 * PACKET : 0)});
    expect(receiver.stats.gaps).toBe(1);
    expect(receiver.stats.skippedGaps).toBe(1);
    expect(receiver.stats.restarts).toBe(0);
    expect(receiver.stats.rebuiltMs).toBe(0);
    expect(delivered.every(({payload}) => payload === undefined)).toBe(true);
    receiver.destroy();
  });

  it('takes the sequence numbers a sender skips for padding as no loss', () => {
    // Bandwidth probing puts packets without audio on the stream: they use
    // sequence numbers and never reach a frame transform.
    const {receiver, delivered} = receive(() => false, {sequence: (index) => index * 3});
    expect(receiver.stats.gaps).toBe(0);
    expect(receiver.stats.restarts).toBe(0);
    expect(delivered.every(({payload}) => payload === undefined)).toBe(true);
    receiver.destroy();
  });

  it('ignores a duplicate and a packet older than one taken', () => {
    const receiver = new DredReceiver(library);
    for(let index = 20; index < 30; ++index) receiver.process(sent[index], index, index * PACKET, index * PACKET_MS);
    expect(receiver.process(sent[29], 29, 29 * PACKET, 30 * PACKET_MS)).toBeUndefined();
    expect(receiver.process(sent[25], 25, 25 * PACKET, 30 * PACKET_MS)).toBeUndefined();
    expect(receiver.stats.gaps).toBe(0);
    receiver.destroy();
  });

  it('keeps a stream of its own for each sender, through the stage', () => {
    const stages = new OpusDredStages();
    stages.load({module: modules.simd, weights});
    stages.configure({receive: true});
    const stage = stages.createReceiveStage();
    // The first sender loses a packet, the second does not.
    sent.forEach((packet, index) => {
      if(index !== 33) stage.process(packet, {synchronizationSource: 1, sequenceNumber: index, rtpTimestamp: index * PACKET});
      if(index < 60) stage.process(packet, {synchronizationSource: 2, sequenceNumber: index, rtpTimestamp: index * PACKET});
    });
    const report = stages.report();
    expect(report.receive.streams).toBe(2);
    expect(report.receive.gaps).toBe(1);
    expect(report.receive.rebuiltMs).toBe(PACKET_MS);
    stages.destroy();
  });

  it('gives back the decoder of a participant who stopped speaking, though its transform gets nothing more', () => {
    vi.useFakeTimers({toFake: ['performance']});
    try {
      const stages = new OpusDredStages();
      stages.load({module: modules.simd, weights});
      stages.configure({receive: true});
      // A voice chat: a transform of its own for each participant's audio.
      const silent = stages.createReceiveStage(), speaking = stages.createReceiveStage();
      sent.slice(20, 40).forEach((packet, index) => {
        silent.process(packet, {synchronizationSource: 1, sequenceNumber: index, rtpTimestamp: index * PACKET});
      });
      vi.advanceTimersByTime(61000);
      sent.slice(20, 40).forEach((packet, index) => {
        speaking.process(packet, {synchronizationSource: 2, sequenceNumber: index, rtpTimestamp: index * PACKET});
      });
      expect(stages.report().receive.streams).toBe(1);
      stages.destroy();
    } finally {
      vi.useRealTimers();
    }
  });
});
