/*
 * An edited video keeps its sound by decoding the source's audio in an AudioContext. The context is
 * only a decoder there: left open, it keeps the audio device and its rendering thread running for as
 * long as the tab lives - one more for every video sent from the editor with its sound on.
 */
import {afterEach, beforeEach, expect, test, vi} from 'vitest';
import extractAudioFragment from '@components/mediaEditor/finalRender/extractAudioFragment';

const blob = {arrayBuffer: async() => new ArrayBuffer(1)} as Blob;
const samples = Float32Array.from({length: 100}, (_, i) => i);

let decodeError: Error;
const AudioContextMock = vi.fn(function() {
  return {
    close: vi.fn(async() => {}),
    decodeAudioData: async() => {
      if(decodeError) throw decodeError;
      return {sampleRate: 10, numberOfChannels: 1, getChannelData: () => samples};
    },
    createBuffer: (numberOfChannels: number, length: number, sampleRate: number) => {
      return {numberOfChannels, length, sampleRate, copyToChannel: vi.fn()};
    }
  };
});
const closeOfContext = () => AudioContextMock.mock.results[0].value.close;

beforeEach(() => {
  decodeError = undefined;
  AudioContextMock.mockClear();
  vi.stubGlobal('AudioContext', AudioContextMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

test('the audio of the trimmed part is cut out and its decoder closed', async() => {
  const fragment = await extractAudioFragment(blob, 2, 5) as any;

  expect(fragment.length).toBe(30);
  expect(Array.from(fragment.copyToChannel.mock.calls[0][0] as Float32Array)).toEqual(Array.from({length: 30}, (_, i) => 20 + i));
  expect(AudioContextMock).toHaveBeenCalledTimes(1);
  expect(closeOfContext()).toHaveBeenCalledTimes(1);
});

test('a source whose audio cannot be decoded still closes its decoder', async() => {
  decodeError = new Error('EncodingError');

  await expect(extractAudioFragment(blob, 0, 1)).rejects.toBe(decodeError);
  expect(closeOfContext()).toHaveBeenCalledTimes(1);
});
