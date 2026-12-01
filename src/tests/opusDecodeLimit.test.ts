/*
 * Where the browser cannot play Ogg, a received voice message is decoded to WAV. Opus says in a byte that a packet
 * plays for 120 ms, so a few kilobytes can be minutes of sound: what someone sent is decoded up to a limit, and past
 * it the decoding stops and the message is not converted. The next message is decoded as usual.
 */
import withTimeout from '@helpers/schedulers/withTimeout';

type FakeWorker = {url: string, posted: any[], terminated: boolean, emit: (data: any) => void};
const workers: FakeWorker[] = [];

class Worker {
  private listeners: ((event: {data: any}) => void)[] = [];
  private fake: FakeWorker;
  constructor(url: string) {
    this.fake = {
      url,
      posted: [],
      terminated: false,
      emit: (data) => this.listeners.forEach((listener) => listener({data}))
    };
    workers.push(this.fake);
  }

  public addEventListener(type: string, listener: (event: {data: any}) => void) {
    this.listeners.push(listener);
  }

  public postMessage(data: any) {
    this.fake.posted.push(data);
  }

  public terminate() {
    this.fake.terminated = true;
  }
}

vi.stubGlobal('Worker', Worker);

let opus: typeof import('@lib/opusDecodeController');
beforeAll(async() => {
  opus = await import('@lib/opusDecodeController');
});

const makeController = () => new opus.OpusDecodeController();
// * the limit for a received file of this size
const getReceivedOpusMaxSize = (size: number) => opus.getReceivedOpusMaxSize?.(size);

const live = (url: string) => workers.filter((worker) => worker.url === url && !worker.terminated).pop();
const decoder = () => live('decoderWorker.min.js');
const wav = () => live('waveWorker.min.js');

// * a second of sound, 48 kHz in one channel: 96 000 bytes of WAV
const second = () => [new Float32Array(48000)];

describe('a received voice message decoded to WAV', () => {
  beforeEach(() => {
    workers.length = 0;
  });

  test('is converted within its limit', async() => {
    const controller = makeController();
    const pages = new Uint8Array(10000);
    const promise = controller.pushDecodeTask(pages, false, getReceivedOpusMaxSize(pages.length));

    for(let i = 0; i < 60; ++i) decoder().emit(second()); // * a minute: 5.8 MB
    decoder().emit({type: 'done'});
    wav().emit({page: new Uint8Array(5)});

    expect(await promise).toMatchObject({bytes: new Uint8Array(5)});
  });

  test('stops decoding past it, and the next one is decoded', async() => {
    const controller = makeController();
    const pages = new Uint8Array(10000);
    const maxSize = getReceivedOpusMaxSize(pages.length);
    const promise = controller.pushDecodeTask(pages, false, maxSize);
    const settled = promise.then(() => 'converted', () => 'refused');
    const next = controller.pushDecodeTask(new Uint8Array(100), false, getReceivedOpusMaxSize(100));

    const firstDecoder = decoder(), firstWav = wav();
    // * ten minutes of sound
    for(let i = 0; i < 600 && !firstDecoder.terminated; ++i) firstDecoder.emit(second());

    expect(await withTimeout(settled, 100, 'still decoding')).toBe('refused');
    // * what went into the WAV stays within the limit
    const encoded = firstWav.posted.filter((message) => message.command === 'encode').length * 96000;
    expect(encoded).toBeLessThanOrEqual(maxSize);

    decoder().emit(second());
    decoder().emit({type: 'done'});
    wav().emit({page: new Uint8Array(3)});
    expect(await next).toMatchObject({bytes: new Uint8Array(3)});
  });

  test('of the app\'s own recording has no such limit', async() => {
    const controller = makeController();
    const promise = controller.pushDecodeTask(new Uint8Array(100), false);

    for(let i = 0; i < 600; ++i) decoder().emit(second());
    decoder().emit({type: 'done'});
    wav().emit({page: new Uint8Array(7)});

    expect(await promise).toMatchObject({bytes: new Uint8Array(7)});
  });
});
