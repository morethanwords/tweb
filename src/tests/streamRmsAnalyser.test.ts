import StreamRmsAnalyser from '@helpers/audio/streamRmsAnalyser';

describe('a stream\'s RMS', () => {
  function makeContext(samples: number[], options: {failAnalyser?: boolean} = {}) {
    const source = {connect: vi.fn(), disconnect: vi.fn()};
    const analyser = {
      fftSize: 0,
      disconnect: vi.fn(),
      getFloatTimeDomainData: vi.fn((buffer: Float32Array) => buffer.set(samples.slice(0, buffer.length)))
    };
    const context = {
      createMediaStreamSource: vi.fn(() => source),
      createAnalyser: vi.fn(() => {
        if(options.failAnalyser) throw new Error('no analyser');
        return analyser;
      })
    } as unknown as AudioContext;
    return {context, source, analyser};
  }

  test('of a window of the size asked for, the stream connected to the analyser only', () => {
    const {context, source, analyser} = makeContext([.5, -.5, .5, -.5]);
    const meter = new StreamRmsAnalyser(context, {} as MediaStream, 4);
    expect(analyser.fftSize).toBe(4);
    expect(source.connect).toHaveBeenCalledWith(analyser);
    expect(meter.getRms()).toBeCloseTo(.5);
    meter.disconnect();
    expect(source.disconnect).toHaveBeenCalled();
    expect(analyser.disconnect).toHaveBeenCalled();
  });

  test('a stream that cannot be analysed throws, nothing of it left connected', () => {
    const {context, source} = makeContext([], {failAnalyser: true});
    expect(() => new StreamRmsAnalyser(context, {} as MediaStream, 512)).toThrow();
    expect(source.disconnect).toHaveBeenCalled();
  });
});
