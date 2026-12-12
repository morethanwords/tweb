import {describe, it, expect, vi, beforeEach} from 'vitest';

vi.mock('@lib/calls/helpers/getStream', () => ({
  default: vi.fn(async() => ({getTracks: (): any[] => []}))
}));

let contexts: any[] = [];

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

const order: string[] = [];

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

describe('NativeVoiceRecorder', () => {
  beforeEach(() => {
    contexts = [];
    (globalThis as any).AudioContext = FakeAudioContext;
    (globalThis as any).AudioWorkletNode = FakeWorkletNode;
    (globalThis as any).AudioEncoder = FakeEncoder;
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
  });

  it('resumes an AudioContext the browser created suspended', async() => {
    const NativeVoiceRecorder = (await import('@helpers/voiceRecorder/nativeVoiceRecorder')).default;
    const recorder = new NativeVoiceRecorder();
    await recorder.start();
    expect(contexts[0].state).toBe('running');
    await recorder.stop();
  });

  it('does not wait for a resume that never settles', async() => {
    (globalThis as any).AudioContext = class extends FakeAudioContext {
      hangResume = true;
    };
    const NativeVoiceRecorder = (await import('@helpers/voiceRecorder/nativeVoiceRecorder')).default;
    const recorder = new NativeVoiceRecorder();
    await recorder.start();
    expect(contexts[0].resumeCalls).toBe(1);
    await recorder.stop();
  });

  describe('samples kept for a listener still to come', () => {
    const record = (recorder: any, value: number) => {
      recorder.workletNode.port.onmessage({data: new Float32Array(2048).fill(value)});
    };

    beforeEach(() => {
      (globalThis as any).AudioData = class {
        close() {}
      };
      (FakeEncoder.prototype as any).encode = () => {};
    });

    it('records at once, nothing waited for', async() => {
      const NativeVoiceRecorder = (await import('@helpers/voiceRecorder/nativeVoiceRecorder')).default;
      const recorder = new NativeVoiceRecorder();
      recorder.keepSamples = true;
      await recorder.start();
      expect(recorder.state).toBe('recording');
      await recorder.stop();
    });

    it('a listener that comes later hears everything from the first sample, then each block as it comes', async() => {
      const NativeVoiceRecorder = (await import('@helpers/voiceRecorder/nativeVoiceRecorder')).default;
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
      const NativeVoiceRecorder = (await import('@helpers/voiceRecorder/nativeVoiceRecorder')).default;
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
      const NativeVoiceRecorder = (await import('@helpers/voiceRecorder/nativeVoiceRecorder')).default;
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
