import {AudioBufferSink, Input, InputAudioTrack, type WrappedAudioBuffer} from 'mediabunny';
import {openSubtitleAudio} from '@lib/mediaPlayer/subtitleAudio';

const RATE = 16000;

function packet(timestamp: number, samples: Float32Array<ArrayBuffer>, sampleRate = RATE): WrappedAudioBuffer {
  const duration = samples.length / sampleRate;
  const buffer: AudioBuffer = {
    sampleRate, duration, length: samples.length, numberOfChannels: 1,
    getChannelData: () => samples,
    copyFromChannel: vi.fn(),
    copyToChannel: vi.fn()
  };
  return {timestamp, duration, buffer};
}

async function openTrack(packets: WrappedAudioBuffer[]) {
  const track: InputAudioTrack = Object.create(InputAudioTrack.prototype);
  track.canDecode = async() => true;
  vi.spyOn(Input.prototype, 'getPrimaryAudioTrack').mockResolvedValue(track);
  vi.spyOn(AudioBufferSink.prototype, 'buffers').mockImplementation(async function*(start = 0, end = Infinity) {
    // Mediabunny includes the last packet starting at or before the seek, even across a gap.
    for(const [i, current] of packets.entries()) {
      if(current.timestamp >= end) break;
      if(packets[i + 1]?.timestamp <= start) continue;
      yield current;
    }
  });
  const session = new AbortController();
  onTestFinished(() => session.abort());
  return openSubtitleAudio('https://example.test/video.mp4', session.signal);
}

afterEach(() => vi.restoreAllMocks());

function expectSamples(actual: Float32Array, expected: Float32Array, start: number) {
  expect(actual.length).toBe(expected.length);
  const index = actual.findIndex((value, i) => value !== expected[i]);
  if(index !== -1) expect(actual[index], `start=${start}, sample=${index}`).toBe(expected[index]);
}

test('a quarter-second gap between 24 kHz runs occupies 4000 samples at 16 kHz', async() => {
  const read = await openTrack([
    packet(0, new Float32Array(21000).fill(.25), 24000),
    packet(1.125, new Float32Array(21000).fill(-.5), 24000)
  ]);
  const expected = new Float32Array(32000).fill(.25, 0, 14000).fill(-.5, 18000);
  expectSamples(await read(0, 2, new AbortController().signal), expected, 0);
});

test('seeking within a packet, across a packet boundary or into silence preserves video time', async() => {
  const reference = Float32Array.from({length: 4 * RATE}, (_, i) => (i + 1) / 65536);
  reference.fill(0, 20000, 24000);
  const packets: WrappedAudioBuffer[] = [];
  for(let i = 0; i < reference.length; i += 1024) {
    const samples = reference.slice(i, i + 1024);
    if(samples.some(Boolean)) packets.push(packet(i / RATE, samples));
  }

  const read = await openTrack(packets);
  for(const start of [1023, 1024, 19999, 21500, 24001]) {
    const time = start / RATE;
    const pcm = await read(time, time + 2, new AbortController().signal);
    expectSamples(pcm, reference.subarray(start, start + 2 * RATE), start);
  }
});
