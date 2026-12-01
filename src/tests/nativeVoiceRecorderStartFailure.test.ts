/*
 * A voice message is recorded from the microphone through an AudioContext. When the recording cannot start
 * after the microphone was given (the context cannot take its stream, its worklet does not load), the
 * microphone has to be let go of: before, its tracks stayed live - the browser kept showing the microphone in
 * use - and the context stayed open, while stop() did nothing for a recorder that never started.
 */
import {afterEach, beforeEach, expect, test, vi} from 'vitest';

const mocks = vi.hoisted(() => ({
  tracks: [] as {stop: any}[],
  sourceError: undefined as Error,
  workletError: undefined as Error
}));

vi.mock('@lib/calls/helpers/getStream', async() => {
  const {makeStream} = await import('@/tests/helpers/callMedia');
  return {
    default: async() => {
      const track = {kind: 'audio', stop: vi.fn()};
      mocks.tracks.push(track);
      return makeStream(track);
    }
  };
});

import NativeVoiceRecorder from '@helpers/voiceRecorder/nativeVoiceRecorder';

const AudioContextMock = vi.fn(function() {
  const context = {
    state: 'running',
    destination: {},
    close: vi.fn(async() => {
      context.state = 'closed';
    }),
    createMediaStreamSource: vi.fn(() => {
      if(mocks.sourceError) throw mocks.sourceError;
      return {connect: vi.fn(), disconnect: vi.fn()};
    }),
    audioWorklet: {
      addModule: vi.fn(async() => {
        if(mocks.workletError) throw mocks.workletError;
      })
    }
  };
  return context;
});
const contextOf = (index: number) => AudioContextMock.mock.results[index].value;

beforeEach(() => {
  mocks.tracks = [];
  mocks.sourceError = mocks.workletError = undefined;
  AudioContextMock.mockClear();
  vi.stubGlobal('AudioContext', AudioContextMock);
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:voice-worklet');
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test.each([
  ['the context cannot take the microphone\'s stream', () => mocks.sourceError = new DOMException('different sample-rate', 'NotSupportedError')],
  ['the worklet does not load', () => mocks.workletError = new DOMException('worklet', 'AbortError')]
])('when %s, the microphone and the context are let go of', async(_, fail) => {
  const error = fail();
  const recorder = new NativeVoiceRecorder();

  await expect(recorder.start()).rejects.toBe(error);

  expect(mocks.tracks).toHaveLength(1);
  expect(mocks.tracks[0].stop).toHaveBeenCalled();
  expect(contextOf(0).close).toHaveBeenCalled();
  expect(recorder.state).toBe('inactive');
});

test('a recorder whose start failed can start again', async() => {
  mocks.workletError = new DOMException('worklet', 'AbortError');
  const recorder = new NativeVoiceRecorder();
  await expect(recorder.start()).rejects.toBe(mocks.workletError);

  mocks.workletError = undefined;
  await expect(recorder.start()).rejects.toBeDefined(); // * jsdom has no AudioWorkletNode: it fails further on, again
  expect(mocks.tracks).toHaveLength(2);
  mocks.tracks.forEach((track) => expect(track.stop).toHaveBeenCalled());
});

test('started twice at once (Record pressed again while it sets up), a failed start leaves no microphone on', async() => {
  const error = mocks.workletError = new DOMException('worklet', 'AbortError');
  const recorder = new NativeVoiceRecorder();

  const first = recorder.start(), second = recorder.start();
  await expect(first).rejects.toBe(error);
  await expect(second).rejects.toBe(error);

  mocks.tracks.forEach((track) => expect(track.stop).toHaveBeenCalled());
  AudioContextMock.mock.results.forEach(({value}) => expect(value.close).toHaveBeenCalled());
  expect(recorder.state).toBe('inactive');
});
