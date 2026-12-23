import {startSampleCapture} from '@lib/dictation/tinyasr/capture';
import type {WorkletToWorker} from '@lib/dictation/tinyasr/protocol';

const block = (value: number) => new Float32Array(1920).fill(value);
const describeMessage = (message: WorkletToWorker) => message.type === 'audio' ?
  `audio ${message.pcm.length} ${message.pcm[100]}` :
  message.type;

function capture(kept: Float32Array[], isPaused = false) {
  const channel = new MessageChannel();
  const received: string[] = [];
  channel.port2.onmessage = (event: MessageEvent<WorkletToWorker>) => received.push(describeMessage(event.data));
  let onSamples: (samples: Float32Array) => void;
  const unlisten = vi.fn();
  const started = startSampleCapture({
    sampleRate: 48000,
    listen: (listener) => {
      onSamples = listener;
      kept.forEach(listener);
      return unlisten;
    }
  }, channel.port1, () => {}, () => isPaused);
  return {started, received, push: (samples: Float32Array) => onSamples(samples), unlisten, channel};
}

test('what the recorder kept comes first, then what it records, then the end', async() => {
  const {started, received, push, unlisten, channel} = capture([block(0.1), block(0.2)]);
  push(block(0.3));
  started.flush();
  await vi.waitFor(() => expect(received).toHaveLength(4));
  expect(received[0]).toMatch(/^audio 640 0\.1/);
  expect(received[1]).toMatch(/^audio 640 0\.2/);
  expect(received[2]).toMatch(/^audio 640 0\.3/);
  expect(received[3]).toBe('end');
  started.close();
  expect(unlisten).toHaveBeenCalledOnce();
  channel.port2.close();
});

test('paused while the text was getting ready: what was recorded before is heard, then the pause', async() => {
  const {started, received, push, channel} = capture([block(0.1)], true);
  push(block(0.5));
  started.resume();
  push(block(0.3));
  await vi.waitFor(() => expect(received).toHaveLength(3));
  expect(received[0]).toMatch(/^audio 640 0\.1/);
  expect(received[1]).toBe('pause');
  expect(received[2]).toMatch(/^audio 640 0\.3/);
  started.close();
  channel.port2.close();
});
