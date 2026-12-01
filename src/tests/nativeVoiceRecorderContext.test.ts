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
    return {connect() {}, disconnect() {}};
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
});
