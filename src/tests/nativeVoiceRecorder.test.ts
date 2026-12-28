import {afterEach, beforeEach, describe, expect, it, test, vi} from 'vitest';

const mocks = vi.hoisted(() => ({
  tracks: [] as {stop: any}[],
  sourceError: undefined as Error | undefined,
  workletError: undefined as Error | undefined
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

describe('NativeVoiceRecorder context and sample buffering', () => {
  let contexts: any[] = [];
  const order: string[] = [];

  class FakeAudioContext {
    state = 'suspended';
    destination = {};
    resumeCalls = 0;
    hangResume = false;
    audioWorklet = {addModule: vi.fn(async() => {})};
    constructor() {
      contexts.push(this);
    }
    createMediaStreamSource() {
      return {connect: () => order.push('recording'), disconnect() {}};
    }
    async resume() {
      this.resumeCalls++;
      if(this.hangResume) return new Promise<void>(() => {});
      this.state = 'running';
    }
    async close() {
      this.state = 'closed';
    }
  }

  class FakeWorkletNode {
    port: any = {};
    connect() {}
    disconnect() {}
  }

  class FakeEncoder {
    state = 'configured';
    configure() {}
    async flush() {}
    close() {}
  }

  beforeEach(() => {
    contexts = [];
    order.length = 0;
    vi.stubGlobal('AudioContext', FakeAudioContext);
    vi.stubGlobal('AudioWorkletNode', FakeWorkletNode);
    vi.stubGlobal('AudioEncoder', FakeEncoder);
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('resumes an AudioContext the browser created suspended', async() => {
    const recorder = new NativeVoiceRecorder();
    await recorder.start();
    expect(contexts[0].state).toBe('running');
    await recorder.stop();
  });

  it('fails, and lets the microphone go, when the context cannot be got running', async() => {
    vi.useFakeTimers();
    try {
      vi.stubGlobal('AudioContext', class extends FakeAudioContext {
        hangResume = true;
      });
      mocks.tracks = [];
      const recorder = new NativeVoiceRecorder();
      const onstart = recorder.onstart = vi.fn();
      const started = expect(recorder.start()).rejects.toThrow('AudioContext is suspended');
      await vi.runAllTimersAsync();
      await started;
      expect(onstart).not.toHaveBeenCalled();
      expect(recorder.state).toBe('inactive');
      expect(mocks.tracks[0].stop).toHaveBeenCalled();
      expect(contexts[0].state).toBe('closed');
    } finally {
      vi.useRealTimers();
    }
  });

  it('tells of an encoder that breaks during a take, not of one that breaks as the take is stopped', async() => {
    const encoders: {error: (err: Error) => void}[] = [];
    vi.stubGlobal('AudioEncoder', class extends FakeEncoder {
      constructor(init: {error: (err: Error) => void}) {
        super();
        encoders.push(init);
      }
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const recorder = new NativeVoiceRecorder();
    const onerror = recorder.onerror = vi.fn();
    const error = new DOMException('Encoding error', 'EncodingError');

    await recorder.start();
    encoders[0].error(error);
    expect(onerror.mock.calls).toEqual([[error]]);

    const stopped = recorder.stop();
    encoders[0].error(error);
    await stopped;
    expect(onerror).toHaveBeenCalledTimes(1);
  });

  describe('samples kept for a listener still to come', () => {
    const record = (recorder: any, value: number) => {
      recorder.workletNode.port.onmessage({data: new Float32Array(2048).fill(value)});
    };

    beforeEach(() => {
      vi.stubGlobal('AudioData', class {
        close() {}
      });
      (FakeEncoder.prototype as any).encode = () => {};
    });

    it('tells how much sound it took, pauses left out', async() => {
      const recorder: any = new NativeVoiceRecorder();
      await recorder.start();
      const second = () => recorder.workletNode.port.onmessage({data: new Float32Array(48000)});
      second();
      await recorder.pause();
      second();
      recorder.resume();
      second();
      await recorder.stop();
      expect(recorder.recordedMs).toBe(2000);
    });

    it('records at once, nothing waited for', async() => {
      const recorder = new NativeVoiceRecorder();
      recorder.keepSamples = true;
      await recorder.start();
      expect(recorder.state).toBe('recording');
      await recorder.stop();
    });

    it('a listener that comes later hears everything from the first sample, then each block as it comes', async() => {
      const recorder = new NativeVoiceRecorder();
      recorder.keepSamples = true;
      await recorder.start();
      record(recorder, 1);
      record(recorder, 2);
      const heard: number[] = [];
      const stop = recorder.listenSamples((samples) => heard.push(samples[0]));
      expect(heard).toEqual([1, 2]);
      record(recorder, 3);
      expect(heard).toEqual([1, 2, 3]);
      stop();
      record(recorder, 4);
      expect(heard).toEqual([1, 2, 3]);
      expect(recorder.sampleRate).toBe(48000);
      await recorder.stop();
    });

    it('nothing kept unless asked for, nor once dropped', async() => {
      const recorder = new NativeVoiceRecorder();
      await recorder.start();
      record(recorder, 1);
      const heard: number[] = [];
      recorder.listenSamples((samples) => heard.push(samples[0]));
      expect(heard).toEqual([]);
      await recorder.stop();

      const dropped = new NativeVoiceRecorder();
      dropped.keepSamples = true;
      await dropped.start();
      record(dropped, 1);
      dropped.dropKeptSamples();
      await dropped.pause();
      record(dropped, 2);
      dropped.resume();
      record(dropped, 3);
      dropped.listenSamples((samples) => heard.push(samples[0]));
      expect(heard).toEqual([]);
      await dropped.stop();
    });

    it('a listener that has not come in two minutes is not coming: what was kept goes', async() => {
      const recorder = new NativeVoiceRecorder();
      recorder.keepSamples = true;
      await recorder.start();
      for(let i = 0; i <= 48000 * 120 / 2048; ++i) record(recorder, 1);
      let heard = 0;
      recorder.listenSamples(() => ++heard);
      expect(heard).toBe(0);
      await recorder.stop();
    });
  });
});

describe('NativeVoiceRecorder start failures', () => {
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
    await expect(recorder.start()).rejects.toBeDefined();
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
});
