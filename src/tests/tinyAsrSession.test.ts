import type {PageToWorker, TinyAsrStartOptions, WorkerToPage} from '@lib/dictation/tinyasr/protocol';
import type {TinyAsrEvent} from '@lib/dictation/tinyasr/events';

const capture = vi.hoisted(() => ({
  flush: vi.fn(),
  close: vi.fn(),
  pause: vi.fn(),
  resume: vi.fn(),
  start: vi.fn(),
  onBacklog: undefined as () => void
}));

vi.mock('@environment/webAssemblySimdSupport', () => ({default: true}));
vi.mock('@lib/dictation/tinyasr/capture', () => ({default: capture.start, createCaptureContext: vi.fn()}));
vi.mock('@lib/dictation/tinyasr/modelStore', async(importOriginal) => {
  const original = await importOriginal<typeof import('@lib/dictation/tinyasr/modelStore')>();
  return {
    ...original,
    getInstalledFiles: vi.fn(async() => ({})),
    downloadFile: vi.fn(original.downloadFile)
  };
});
vi.mock('@lib/dictation/speechAvailability', () => ({canAutoDownloadSpeechModels: () => true, canAutoUpdateSpeechModels: () => true}));
vi.mock('@lib/rootScope', () => {
  const target = new EventTarget();
  const listeners = new Map<Function, EventListener>();
  return {
    default: {
      addEventListener: (name: string, callback: () => void) => {
        const listener = () => callback();
        listeners.set(callback, listener);
        target.addEventListener(name, listener);
      },
      removeEventListener: (name: string, callback: () => void) => target.removeEventListener(name, listeners.get(callback)),
      dispatchEvent: (name: string) => target.dispatchEvent(new Event(name))
    }
  };
});

class FakeWorker extends EventTarget {
  public static all: FakeWorker[] = [];
  public sent: PageToWorker[] = [];
  public terminated = false;
  constructor(public url: URL) {
    super();
    FakeWorker.all.push(this);
  }

  postMessage(message: PageToWorker) {
    this.sent.push(message);
  }

  terminate() {
    this.terminated = true;
  }

  reply(message: WorkerToPage) {
    this.dispatchEvent(new MessageEvent('message', {data: message}));
  }
}

class FakeTrack extends EventTarget {
  public readyState: MediaStreamTrackState = 'live';
  end() {
    this.readyState = 'ended';
    this.dispatchEvent(new Event('ended'));
  }
}

const w = (text: string) => ({text, start: 0, end: 0});
const context = {} as AudioContext;

import {getLastSpokenLanguage, prewarmTinyAsr, startTinyAsr, TINYASR_MAX_BUSY, TINYASR_START_TIMEOUT, TINYASR_STOP_SILENCE, TINYASR_STOPPED_MODEL_WAIT} from '@lib/dictation/tinyasr';
import {downloadFile, getInstalledFiles, getTinyAsrStoreGeneration, type InstalledFile} from '@lib/dictation/tinyasr/modelStore';
import {setTinyAsrCatalog} from '@lib/dictation/tinyasr/catalog';

const LIST = [
  ['silero-vad'], ['tinylid'], ['en', 'ru', 'uk'], ['en', 'es', 'it', 'pt'], ['en', 'fa'], ['uz']
].map((languages, i) => ({documentId: '' + i, languages, bytes: 1, version: 1}));
const ALL_LINES = ['silero-vad', 'tinylid', 'en-ru-uk', 'en-es-it-pt', 'en-fa', 'uz'];
const installedLines = (lines: string[], older: string[] = []) => Object.fromEntries(lines.map((line): [string, InstalledFile] => {
  return [line, {documentId: older.includes(line) ? 'older' : '' + ALL_LINES.indexOf(line), key: line, bytes: 1, gzip: true, languages: []}];
}));
setTinyAsrCatalog(LIST, 6);
import {TINYASR_IDLE_TIMEOUT, TinyAsrEngineWorker} from '@lib/dictation/tinyasr/engineClient';
import rootScope from '@lib/rootScope';

function makeCallbacks() {
  return {
    onStart: vi.fn(),
    onUpdate: vi.fn(),
    onLanguage: vi.fn(),
    onSpeech: vi.fn(),
    onBacklog: vi.fn(),
    onCaptured: vi.fn(),
    onEnd: vi.fn()
  };
}

const flush = async() => {
  for(let i = 0; i < 20; ++i) await Promise.resolve();
};

// * every dictation a test started: ended after it, so that the next test starts its own worker
const open: {abort(): void}[] = [];
const worker = () => FakeWorker.all[FakeWorker.all.length - 1];
const startMessage = () => worker().sent.filter((message) => message.type === 'start').pop() as Extract<PageToWorker, {type: 'start'}>;

async function started(options: Partial<TinyAsrStartOptions & {signal: AbortSignal}> = {}) {
  const track = new FakeTrack();
  const callbacks = makeCallbacks();
  const promise = startTinyAsr({
    track: track as unknown as MediaStreamTrack,
    context,
    modelId: 'en-ru-uk',
    languages: ['ru-RU', 'en-US'],
    ...options
  }, callbacks);
  await flush();
  const {id} = startMessage();
  worker().reply({type: 'ready', id});
  const session = await promise;
  open.push(session);
  const events = (events: TinyAsrEvent[]) => worker().reply({type: 'events', id, events});
  return {session, callbacks, track, id, events};
}

function starting() {
  const callbacks = makeCallbacks();
  const promise = startTinyAsr({
    track: new FakeTrack() as unknown as MediaStreamTrack,
    context,
    modelId: 'en-ru-uk',
    languages: ['en']
  }, callbacks);
  promise.catch(() => {});
  return {promise, callbacks};
}

beforeEach(() => {
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout', 'Date']});
  FakeWorker.all = [];
  vi.stubGlobal('Worker', FakeWorker);
  vi.stubGlobal('AudioWorkletNode', class {});
  vi.stubGlobal('DecompressionStream', class {});
  vi.stubGlobal('caches', {});
  [capture.flush, capture.close, capture.pause, capture.resume].forEach((fn) => fn.mockReset());
  capture.start.mockReset().mockImplementation(async(_context, _input, _port, onBacklog) => {
    capture.onBacklog = onBacklog;
    const {flush, close, pause, resume} = capture;
    return {flush, close, pause, resume};
  });
  vi.mocked(getInstalledFiles).mockReset().mockResolvedValue(installedLines(ALL_LINES));
});

afterEach(() => {
  open.splice(0).forEach((session) => session.abort());
  vi.advanceTimersByTime(TINYASR_IDLE_TIMEOUT);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function startWithEvictedLid(download: () => Promise<void>) {
  vi.mocked(getInstalledFiles).mockResolvedValue(installedLines(['en-ru-uk', 'en-es-it-pt', 'silero-vad']));
  vi.mocked(downloadFile).mockImplementationOnce(download);
  return started({
    modelId: 'en-ru-uk',
    languages: ['en', 'pt'],
    lid: {modelIds: ['en-ru-uk', 'en-es-it-pt'], candidates: ['en', 'pt']}
  });
}

async function startWaitingForModels() {
  let modelsCame: () => void;
  const callbacks = makeCallbacks();
  const session = await startTinyAsr({
    track: new FakeTrack() as unknown as MediaStreamTrack,
    context,
    modelId: 'en-ru-uk',
    languages: ['ru'],
    modelReady: new Promise<void>((resolve) => modelsCame = resolve)
  }, callbacks);
  return {session, callbacks, modelsCame};
}

describe('tinyasr dictation', () => {
  test('listens once the capture and the engine both run, in the exact tags given (never collapsed to bases)', async() => {
    const track = new FakeTrack();
    const callbacks = makeCallbacks();
    const promise = startTinyAsr({
      track: track as unknown as MediaStreamTrack,
      context,
      modelId: 'en-ru-uk',
      languages: ['uz-Cyrl', 'en-US', 'UZ-CYRL', 'ru']
    }, callbacks);
    await flush();
    const message = startMessage();
    expect(message.options).toEqual({modelId: 'en-ru-uk', languages: ['uz-Cyrl', 'en-US', 'ru'], lid: undefined});
    expect(message.audio).toBeInstanceOf(MessagePort);
    expect(capture.start).toHaveBeenCalledWith(context, {track}, expect.any(MessagePort), expect.any(Function), expect.any(Function));
    expect(callbacks.onStart).not.toHaveBeenCalled();

    worker().reply({type: 'ready', id: message.id});
    open.push(await promise);
    expect(callbacks.onStart).toHaveBeenCalledTimes(1);
  });

  test('a model not on the device: rejects, with no worker started', async() => {
    vi.mocked(getInstalledFiles).mockResolvedValue({});
    await expect(startTinyAsr({
      track: new FakeTrack() as unknown as MediaStreamTrack,
      context,
      modelId: 'en-fa',
      languages: ['fa']
    }, makeCallbacks())).rejects.toThrow();
    expect(FakeWorker.all).toEqual([]);
  });

  test('the engine failing to start rejects and lets the microphone go', async() => {
    const {promise, callbacks} = starting();
    await flush();
    worker().reply({type: 'error', id: startMessage().id, error: 'model', message: 'broken'});
    await expect(promise).rejects.toThrow('broken');
    expect(capture.close).toHaveBeenCalled();
    expect(callbacks.onStart).not.toHaveBeenCalled();
    expect(callbacks.onEnd).not.toHaveBeenCalled();
  });

  test('a worker that cannot be made fails the start as a broken one: rejected, nothing held, the next start gets a new one', async() => {
    vi.stubGlobal('Worker', class {
      constructor() {
        throw new DOMException('blocked', 'SecurityError');
      }
    });
    const {promise, callbacks} = starting();
    await expect(promise).rejects.toThrow();
    expect(filesHeld()).toBe(false);
    expect(callbacks.onStart).not.toHaveBeenCalled();

    vi.stubGlobal('Worker', FakeWorker);
    const {session} = await started();
    expect(session).toBeDefined();
  });

  test('a worker that cannot be made is told by its error event, as one that did not load, never by a throw', async() => {
    vi.stubGlobal('Worker', class {
      constructor() {
        throw new DOMException('blocked', 'SecurityError');
      }
    });
    let engine: TinyAsrEngineWorker;
    expect(() => engine = new TinyAsrEngineWorker()).not.toThrow();
    const onError = vi.fn();
    engine.addEventListener('error', onError);
    await flush();
    expect(onError).toHaveBeenCalledTimes(1);
    engine.terminate();
  });

  test('a warm-up whose worker cannot be made does not throw, and holds nothing', async() => {
    vi.stubGlobal('Worker', class {
      constructor() {
        throw new DOMException('blocked', 'SecurityError');
      }
    });
    expect(() => prewarmTinyAsr('en-ru-uk')).not.toThrow();
    await flush();
    vi.stubGlobal('Worker', FakeWorker);
    prewarmTinyAsr('en-ru-uk');
    expect(FakeWorker.all).toHaveLength(1);
  });

  test('a capture that throws as it is asked for gives the engine and the files\' turn back', async() => {
    capture.start.mockImplementationOnce(() => {
      throw new DOMException('closed', 'InvalidStateError');
    });
    const {promise} = starting();
    await expect(promise).rejects.toThrow('closed');
    expect(filesHeld()).toBe(false);
    vi.advanceTimersByTime(TINYASR_IDLE_TIMEOUT);
    expect(worker().terminated).toBe(true);
  });

  test('events fold into final and provisional text', async() => {
    const {callbacks, events} = await started();
    events([{type: 'partial', open: [w('Привет')], tail: [w('как')]}]);
    expect(callbacks.onUpdate).toHaveBeenLastCalledWith('', 'Привет как', expect.anything(), undefined, expect.anything());
    expect(callbacks.onSpeech).toHaveBeenCalled();

    events([{type: 'commit', words: [w('Привет,'), w('как'), w('дела?')]}, {type: 'partial', open: [], tail: [w('Я')]}]);
    expect(callbacks.onUpdate).toHaveBeenLastCalledWith('Привет, как дела?', 'Я', expect.anything(), undefined, expect.anything());

    events([{type: 'commit', words: [w('សួ'), {...w('ស្តី'), join: true}]}]);
    expect(callbacks.onUpdate).toHaveBeenLastCalledWith('សួស្តី', '', expect.anything(), undefined, expect.anything());

    const updates = callbacks.onUpdate.mock.calls.length;
    events([{type: 'eou', at: 2, p: 0.97}]);
    expect(callbacks.onUpdate).toHaveBeenCalledTimes(updates);
    expect(callbacks.onEnd).not.toHaveBeenCalled();

    events([{type: 'language', lang: 'uk'}]);
    expect(callbacks.onLanguage).toHaveBeenLastCalledWith('uk');
    expect(callbacks.onUpdate).toHaveBeenCalledTimes(updates);
  });

  test('stop: once the capture has taken the last audio the microphone may go, while the final decode goes on', async() => {
    let flushed: () => void;
    capture.flush.mockImplementation(() => new Promise<void>((resolve) => flushed = resolve));
    const {session, callbacks, track, events, id} = await started();
    session.stop();
    await flush();
    expect(callbacks.onCaptured).not.toHaveBeenCalled();
    flushed();
    await flush();
    expect(callbacks.onCaptured).toHaveBeenCalledTimes(1);
    expect(callbacks.onEnd).not.toHaveBeenCalled();
    track.end();
    events([{type: 'commit', words: [w('Last.')]}]);
    worker().reply({type: 'finished', id});
    expect(callbacks.onEnd).toHaveBeenCalledWith(undefined);
  });

  test('aborted before the capture had the rest: nothing said of it', async() => {
    let flushed: () => void;
    capture.flush.mockImplementation(() => new Promise<void>((resolve) => flushed = resolve));
    const {session, callbacks} = await started();
    session.stop();
    session.abort();
    flushed();
    await flush();
    expect(callbacks.onCaptured).not.toHaveBeenCalled();
  });

  test('stop: the capture sends the rest, the final decode comes in, then the end', async() => {
    const {session, callbacks, events, id} = await started();
    session.stop();
    expect(capture.flush).toHaveBeenCalledTimes(1);
    expect(capture.close).not.toHaveBeenCalled();
    expect(callbacks.onEnd).not.toHaveBeenCalled();

    events([{type: 'commit', words: [w('Last'), w('words.')]}]);
    expect(callbacks.onUpdate).toHaveBeenLastCalledWith('Last words.', '', expect.anything(), undefined, expect.anything());
    worker().reply({type: 'finished', id});
    expect(callbacks.onEnd).toHaveBeenCalledTimes(1);
    expect(callbacks.onEnd).toHaveBeenCalledWith(undefined);
    expect(callbacks.onUpdate.mock.invocationCallOrder.slice(-1)[0]).toBeLessThan(callbacks.onEnd.mock.invocationCallOrder[0]);
    expect(capture.close).toHaveBeenCalled();

    events([{type: 'commit', words: [w('late')]}]);
    expect(callbacks.onUpdate).toHaveBeenLastCalledWith('Last words.', '', expect.anything(), undefined, expect.anything());
  });

  test('stop: the last words are waited for as long as the worker works on them', async() => {
    const {session, callbacks, events, id} = await started();
    session.stop();
    for(let i = 0; i < 5; ++i) {
      vi.advanceTimersByTime(3e3);
      worker().reply({type: 'progress', id});
    }

    expect(callbacks.onEnd).not.toHaveBeenCalled();
    expect(worker().sent.some((message) => message.type === 'finish' || message.type === 'abort')).toBe(false);
    events([{type: 'commit', words: [w('the'), w('tail.')]}]);
    worker().reply({type: 'finished', id});
    expect(callbacks.onUpdate).toHaveBeenLastCalledWith('the tail.', '', expect.anything(), undefined, expect.anything());
    expect(callbacks.onEnd).toHaveBeenCalledWith(undefined);
  });

  test('stop: a worker gone silent is asked to finish with what reached it (the capture\'s end did not)', async() => {
    const {session, callbacks, id} = await started();
    session.stop();
    vi.advanceTimersByTime(TINYASR_STOP_SILENCE - 1);
    expect(worker().sent.some((message) => message.type === 'finish')).toBe(false);
    vi.advanceTimersByTime(1);
    expect(worker().sent).toContainEqual({type: 'finish', id});
    worker().reply({type: 'finished', id});
    expect(callbacks.onEnd).toHaveBeenCalledWith(undefined);
  });

  test('stop: a worker silent past its deadline twice is stuck, and the dictation ends', async() => {
    const {session, callbacks, id} = await started();
    session.stop();
    vi.advanceTimersByTime(TINYASR_STOP_SILENCE * 2 - 1);
    expect(callbacks.onEnd).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(callbacks.onEnd).toHaveBeenCalledWith('engine');
    expect(worker().sent).toContainEqual({type: 'abort', id});
    expect(capture.close).toHaveBeenCalled();
  });

  test('stop: a worker busy in one long call for 25 s is waited for, and its final result is written', async() => {
    const {session, callbacks, events, id} = await started();
    session.stop();
    worker().reply({type: 'busy', id});
    vi.advanceTimersByTime(25e3);
    expect(callbacks.onEnd).not.toHaveBeenCalled();
    expect(worker().sent.some((message) => message.type === 'finish' || message.type === 'abort')).toBe(false);
    events([{type: 'commit', words: [w('the'), w('tail.')]}]);
    worker().reply({type: 'finished', id});
    expect(callbacks.onUpdate).toHaveBeenLastCalledWith('the tail.', '', expect.anything(), undefined, expect.anything());
    expect(callbacks.onEnd).toHaveBeenCalledWith(undefined);
    expect(worker().sent.some((message) => message.type === 'abort')).toBe(false);
  });

  test('stop: a worker busy in another session\'s call is waited for too, and the stopped one keeps its final result', async() => {
    const first = await started();
    const second = await started();
    expect(FakeWorker.all).toHaveLength(1);
    first.session.stop();
    worker().reply({type: 'busy', id: second.id});
    vi.advanceTimersByTime(25e3);
    expect(first.callbacks.onEnd).not.toHaveBeenCalled();
    expect(worker().sent.some((message) => message.type === 'finish' || message.type === 'abort')).toBe(false);
    first.events([{type: 'commit', words: [w('the'), w('tail.')]}]);
    worker().reply({type: 'finished', id: first.id});
    expect(first.callbacks.onUpdate).toHaveBeenLastCalledWith('the tail.', '', expect.anything(), undefined, expect.anything());
    expect(first.callbacks.onEnd).toHaveBeenCalledWith(undefined);
  });

  test('stop: a worker out of its busy call and silent past the deadline is asked to finish, then ended', async() => {
    const {session, callbacks, id} = await started();
    session.stop();
    worker().reply({type: 'busy', id});
    vi.advanceTimersByTime(25e3);
    worker().reply({type: 'progress', id});
    vi.advanceTimersByTime(TINYASR_STOP_SILENCE);
    expect(worker().sent).toContainEqual({type: 'finish', id});
    expect(callbacks.onEnd).not.toHaveBeenCalled();
    vi.advanceTimersByTime(TINYASR_STOP_SILENCE);
    expect(callbacks.onEnd).toHaveBeenCalledWith('engine');
    expect(worker().sent).toContainEqual({type: 'abort', id});
  });

  test('stop: another session\'s words never put the stopped one\'s deadline off: it is asked to finish in time', async() => {
    const first = await started();
    const second = await started();
    first.session.stop();
    for(let i = 0; i < 3; ++i) {
      vi.advanceTimersByTime(4e3);
      second.events([{type: 'partial', open: [w('more')], tail: []}]);
    }

    expect(worker().sent).toContainEqual({type: 'finish', id: first.id});
  });

  test('stop: another session\'s long call holds the stopped one\'s deadline, which goes on with what was left of it', async() => {
    const first = await started();
    const second = await started();
    first.session.stop();
    vi.advanceTimersByTime(6e3);
    worker().reply({type: 'busy', id: second.id});
    vi.advanceTimersByTime(25e3);
    second.events([{type: 'partial', open: [w('more')], tail: []}]);
    vi.advanceTimersByTime(4e3 - 1);
    expect(worker().sent.some((message) => message.type === 'finish')).toBe(false);
    vi.advanceTimersByTime(1);
    expect(worker().sent).toContainEqual({type: 'finish', id: first.id});
  });

  test('a start whose worker is busy with another session\'s words for longer than its deadline fails in time', async() => {
    const listening = await started();
    const {promise, callbacks} = starting();
    await flush();
    for(let i = 0; i < 4; ++i) {
      vi.advanceTimersByTime(TINYASR_START_TIMEOUT / 3);
      listening.events([{type: 'partial', open: [w('more')], tail: []}]);
    }

    await expect(promise).rejects.toThrow('did not get ready');
    expect(callbacks.onStart).not.toHaveBeenCalled();
  });

  test('a start while the worker is already inside another session\'s long call waits for it past its own deadline, up to the busy limit', async() => {
    const listening = await started();
    worker().reply({type: 'busy', id: listening.id});
    vi.advanceTimersByTime(10e3);
    const {promise, callbacks} = starting();
    await flush();
    vi.advanceTimersByTime(TINYASR_START_TIMEOUT * 2);
    await flush();
    expect(worker().terminated).toBe(false);
    expect(listening.callbacks.onEnd).not.toHaveBeenCalled();
    vi.advanceTimersByTime(TINYASR_MAX_BUSY - 10e3 - TINYASR_START_TIMEOUT * 2 - 1);
    expect(worker().terminated).toBe(false);
    vi.advanceTimersByTime(1);
    expect(worker().terminated).toBe(true);
    await expect(promise).rejects.toThrow();
    expect(callbacks.onStart).not.toHaveBeenCalled();
  });

  test('a start while the worker is inside a long call goes on once it leaves it, and gets ready', async() => {
    const listening = await started();
    worker().reply({type: 'busy', id: listening.id});
    const {promise, callbacks} = starting();
    await flush();
    vi.advanceTimersByTime(TINYASR_START_TIMEOUT * 2);
    listening.events([{type: 'partial', open: [w('more')], tail: []}]);
    worker().reply({type: 'ready', id: startMessage().id});
    open.push(await promise);
    expect(callbacks.onStart).toHaveBeenCalled();
  });

  test('a start that times out lets the shared worker go: a session listening on it ends as engine, its capture and the files\' turn go', async() => {
    const listening = await started();
    const {promise} = starting();
    await flush();
    vi.advanceTimersByTime(TINYASR_START_TIMEOUT);
    await expect(promise).rejects.toThrow();
    expect(worker().terminated).toBe(true);
    expect(listening.callbacks.onEnd).toHaveBeenCalledWith('engine');
    expect(filesHeld()).toBe(false);
  });

  test.each([
    ['an engine error', (id: number) => worker().reply({type: 'error', id, error: 'engine', message: 'broken'})],
    ['the worker breaking', () => worker().dispatchEvent(new Event('error'))]
  ])('%s after the worker said it is ready, while the capture still connects: the start fails, nothing listens', async(_, fail) => {
    let connected: (value: unknown) => void;
    capture.start.mockImplementationOnce(() => new Promise((resolve) => connected = resolve));
    const {promise, callbacks} = starting();
    await flush();
    const {id} = startMessage();
    worker().reply({type: 'ready', id});
    fail(id);
    const {flush: flushCapture, close, pause, resume} = capture;
    connected({flush: flushCapture, close, pause, resume});
    await expect(promise).rejects.toThrow();
    await flush();
    expect(capture.close).toHaveBeenCalled();
    expect(callbacks.onStart).not.toHaveBeenCalled();
    expect(filesHeld()).toBe(false);
  });

  test('stop: one call busy past 3 minutes is an unresponsive worker: aborted', async() => {
    const {session, callbacks, id} = await started();
    session.stop();
    worker().reply({type: 'busy', id});
    vi.advanceTimersByTime(TINYASR_MAX_BUSY - 1);
    expect(callbacks.onEnd).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(callbacks.onEnd).toHaveBeenCalledWith('engine');
    expect(worker().sent).toContainEqual({type: 'abort', id});
  });

  test('a worker that timed out busy is retired: the next start uses a new one and gets ready', async() => {
    const {callbacks, id} = await started();
    const stuck = worker();
    stuck.reply({type: 'busy', id});
    vi.advanceTimersByTime(TINYASR_MAX_BUSY);
    expect(callbacks.onEnd).toHaveBeenCalledWith('engine');
    expect(stuck.terminated).toBe(true);
    await started();
    expect(FakeWorker.all.length).toBe(2);
    expect(worker()).not.toBe(stuck);
  });

  test('the engine minutes behind the microphone: told once, while listening', async() => {
    const {session, callbacks} = await started();
    capture.onBacklog();
    expect(callbacks.onBacklog).toHaveBeenCalledTimes(1);
    session.stop();
    capture.onBacklog();
    expect(callbacks.onBacklog).toHaveBeenCalledTimes(1);
  });

  test('a worker that fails to load before it is ready: the start rejects, the capture stops, the worker goes', async() => {
    const {promise, callbacks} = starting();
    await flush();
    const broken = worker();
    broken.dispatchEvent(new Event('error'));
    await expect(promise).rejects.toThrow();
    expect(capture.close).toHaveBeenCalled();
    expect(broken.terminated).toBe(true);
    expect(callbacks.onStart).not.toHaveBeenCalled();
    expect(callbacks.onEnd).not.toHaveBeenCalled();

    await started();
    expect(FakeWorker.all).toHaveLength(2);
    expect(worker()).not.toBe(broken);
  });

  test('a message the page cannot read before it is ready fails the start the same way', async() => {
    const {promise} = starting();
    await flush();
    worker().dispatchEvent(new Event('messageerror'));
    await expect(promise).rejects.toThrow();
    expect(worker().terminated).toBe(true);
  });

  test('a worker that breaks while listening ends the dictation as engine', async() => {
    const {callbacks} = await started();
    worker().dispatchEvent(new Event('error'));
    expect(callbacks.onEnd).toHaveBeenCalledWith('engine');
    expect(worker().terminated).toBe(true);
  });

  test('abort: nothing more is called back, the worker drops the session', async() => {
    const {session, callbacks, events, id} = await started();
    events([{type: 'partial', open: [w('a')], tail: []}]);
    const updates = callbacks.onUpdate.mock.calls.length;
    session.abort();
    expect(worker().sent).toContainEqual({type: 'abort', id});
    expect(capture.close).toHaveBeenCalled();

    events([{type: 'commit', words: [w('a')]}]);
    worker().reply({type: 'finished', id});
    session.stop();
    vi.advanceTimersByTime(TINYASR_STOP_SILENCE * 3);
    expect(callbacks.onUpdate).toHaveBeenCalledTimes(updates);
    expect(callbacks.onEnd).not.toHaveBeenCalled();
  });

  test('the caller\'s signal ends a running dictation as aborted', async() => {
    const controller = new AbortController();
    const {callbacks, id} = await started({signal: controller.signal});
    controller.abort();
    expect(callbacks.onEnd).toHaveBeenCalledWith('aborted');
    expect(worker().sent).toContainEqual({type: 'abort', id});
  });

  test('an engine error while listening ends it as engine', async() => {
    const {callbacks, id} = await started();
    worker().reply({type: 'error', id, error: 'engine', message: 'oops'});
    expect(callbacks.onEnd).toHaveBeenCalledWith('engine');
  });

  test('the microphone ending finishes what was heard and ends as audio', async() => {
    const {callbacks, track, id} = await started();
    track.end();
    expect(capture.flush).toHaveBeenCalled();
    worker().reply({type: 'finished', id});
    expect(callbacks.onEnd).toHaveBeenCalledWith('audio');
  });

  test('tinylid\'s model evicted: the session starts at once in the planned language, tinylid joins once it is taken again', async() => {
    let downloaded: () => void;
    const {callbacks, id} = await startWithEvictedLid(() => new Promise<void>((resolve) => downloaded = resolve));
    expect(capture.start).toHaveBeenCalledTimes(1);
    expect(callbacks.onStart).toHaveBeenCalledTimes(1);
    expect(vi.mocked(downloadFile).mock.lastCall[0]).toMatchObject({id: 'tinylid'});
    expect(sentOf('start')).toHaveLength(1);
    expect(startMessage()).toMatchObject({lidPending: true, options: {modelId: 'en-ru-uk', languages: ['en', 'pt']}});
    expect(startMessage().options.lid.modelIds).toEqual(expect.arrayContaining(['en-ru-uk', 'en-es-it-pt']));
    expect(sentOf('lidArrived')).toEqual([]);

    downloaded();
    await flush();
    expect(sentOf('lidArrived')).toEqual([{type: 'lidArrived', id, ok: true}]);
    expect(sentOf('start')).toHaveLength(1);
    expect(callbacks.onEnd).not.toHaveBeenCalled();
  });

  test('tinylid\'s model evicted and not taken again: the session goes on without language detection', async() => {
    let failed: (err: Error) => void;
    const {callbacks, id} = await startWithEvictedLid(() => new Promise<void>((_, reject) => failed = reject));
    failed(new Error('network'));
    await flush();
    expect(sentOf('lidArrived')).toEqual([{type: 'lidArrived', id, ok: false}]);
    expect(sentOf('abort')).toEqual([]);
    expect(callbacks.onEnd).not.toHaveBeenCalled();
    expect(capture.close).not.toHaveBeenCalled();
  });

  test('tinylid\'s model evicted: a clear while the session read what is on the device undoes its download too', async() => {
    let clearedAt: number;
    vi.mocked(getInstalledFiles).mockImplementation(async() => {
      const installed = installedLines(['en-ru-uk', 'en-es-it-pt', 'silero-vad']);
      clearedAt = getTinyAsrStoreGeneration();
      return installed;
    });
    vi.mocked(downloadFile).mockImplementationOnce(() => new Promise<void>(() => {}));
    await started({
      modelId: 'en-ru-uk',
      languages: ['en', 'pt'],
      lid: {modelIds: ['en-ru-uk', 'en-es-it-pt'], candidates: ['en', 'pt']}
    });
    const [file, , options] = vi.mocked(downloadFile).mock.lastCall;
    expect(file).toMatchObject({id: 'tinylid'});
    expect(options.since).toBeLessThan(clearedAt);
  });

  test('several models: tinylid gets them, the other installed ones and what it may answer with; its verdict is told', async() => {
    vi.mocked(getInstalledFiles).mockResolvedValue(installedLines(['en-ru-uk', 'en-es-it-pt', 'uz', 'silero-vad', 'tinylid']));
    const {callbacks, id} = await started({
      modelId: 'en-ru-uk',
      languages: ['en', 'ru', 'pt'],
      lid: {modelIds: ['en-ru-uk', 'en-es-it-pt'], candidates: ['en-GB', 'ru', 'pt-BR']}
    });
    expect(startMessage().options.lid).toEqual({
      modelIds: ['en-ru-uk', 'en-es-it-pt', 'uz'],
      candidates: ['en', 'ru', 'pt'],
      allowed: ['en', 'ru', 'pt', 'uz']
    });
    worker().reply({type: 'language', id, lang: 'pt'});
    expect(callbacks.onLanguage).toHaveBeenCalledWith('pt');
    expect(getLastSpokenLanguage()).toBe('pt');
  });

  test('tinylid\'s model of an older document: the session starts with it at once, the list\'s comes in the background', async() => {
    let downloaded: () => void;
    vi.mocked(downloadFile).mockImplementationOnce(() => new Promise<void>((resolve) => downloaded = resolve));
    vi.mocked(getInstalledFiles).mockResolvedValue(installedLines(['en-ru-uk', 'en-es-it-pt', 'silero-vad', 'tinylid'], ['tinylid']));
    const {callbacks} = await started({
      modelId: 'en-ru-uk',
      languages: ['en', 'pt'],
      lid: {modelIds: ['en-ru-uk', 'en-es-it-pt'], candidates: ['en', 'pt']}
    });
    await vi.dynamicImportSettled();
    await flush();
    expect(callbacks.onStart).toHaveBeenCalledTimes(1);
    expect(startMessage().lidPending).toBeFalsy();
    expect(vi.mocked(downloadFile).mock.lastCall[0]).toMatchObject({id: 'tinylid', documentId: '1'});
    downloaded();
    await flush();
    expect(sentOf('lidArrived')).toEqual([]);
  });

  test('one model of several languages, automatic: tinylid still tells them apart; picked by hand: the model alone', async() => {
    vi.mocked(getInstalledFiles).mockResolvedValue(installedLines(['en-ru-uk', 'silero-vad', 'tinylid']));
    const automatic = await started({modelId: 'en-ru-uk', languages: ['en', 'ru', 'uk'], lid: {modelIds: ['en-ru-uk'], candidates: ['en']}});
    expect(startMessage().options.lid).toEqual({modelIds: ['en-ru-uk'], candidates: ['en'], allowed: ['en', 'ru', 'uk']});
    automatic.session.abort();

    await started({modelId: 'en-ru-uk', languages: ['ru', 'uk'], lid: {modelIds: ['en-ru-uk'], candidates: ['ru', 'uk'], allowed: ['ru', 'uk']}});
    expect(startMessage().options.lid).toBeUndefined();
  });
});

describe('the engine worker\'s lifetime', () => {
  test('tinylid runs in the same worker: a dictation across several models ends with it, a minute later', async() => {
    const {session} = await started({
      modelId: 'en-ru-uk',
      languages: ['en', 'pt'],
      lid: {modelIds: ['en-ru-uk', 'en-es-it-pt'], candidates: ['en', 'pt']}
    });
    expect(FakeWorker.all).toHaveLength(1);
    session.abort();
    vi.advanceTimersByTime(TINYASR_IDLE_TIMEOUT);
    expect(FakeWorker.all.every((worker) => worker.terminated)).toBe(true);
  });

  test('ends a minute after the last dictation, not before', async() => {
    const {session} = await started();
    expect(FakeWorker.all).toHaveLength(1);
    session.abort();
    vi.advanceTimersByTime(TINYASR_IDLE_TIMEOUT - 1);
    expect(worker().terminated).toBe(false);
    vi.advanceTimersByTime(1);
    expect(worker().terminated).toBe(true);
  });

  test('a dictation within the minute keeps the same worker', async() => {
    const first = await started();
    first.session.abort();
    vi.advanceTimersByTime(30e3);
    const second = await started();
    expect(FakeWorker.all).toHaveLength(1);
    vi.advanceTimersByTime(TINYASR_IDLE_TIMEOUT);
    expect(worker().terminated).toBe(false);
    second.session.abort();
    vi.advanceTimersByTime(TINYASR_IDLE_TIMEOUT);
    expect(worker().terminated).toBe(true);
  });

  test('the page hidden or the account switched: ends at once when nothing listens', async() => {
    const first = await started();
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(worker().terminated).toBe(false);
    first.session.abort();
    document.dispatchEvent(new Event('visibilitychange'));
    expect(worker().terminated).toBe(true);
    visibility.mockRestore();

    const second = await started();
    second.session.abort();
    expect(worker().terminated).toBe(false);
    rootScope.dispatchEvent('account_switched' as any);
    expect(worker().terminated).toBe(true);
  });
});

import {transcribeTinyAsrFile, TinyAsrFileError} from '@lib/dictation/tinyasr';
import {enqueueFileJob, TINYASR_FILE_SILENCE} from '@lib/dictation/tinyasr/fileTranscription';

function filesHeld() {
  const probe = vi.fn(() => new Promise<never>(() => {}));
  const controller = new AbortController();
  enqueueFileJob(probe, controller.signal).catch(() => {});
  controller.abort();
  return !probe.mock.calls.length;
}

const sentOf = (type: PageToWorker['type']) => worker().sent.filter((message) => message.type === type);

describe('tinyasr on a node of another graph, with models on their way, paused', () => {
  test('a node: tapped in its own context, no microphone; the caller ends it', async() => {
    const node = {context: {} as BaseAudioContext} as AudioNode;
    const callbacks = makeCallbacks();
    const promise = startTinyAsr({source: {kind: 'node', node}, modelId: 'en-ru-uk', languages: ['ru']}, callbacks);
    await flush();
    expect(capture.start).toHaveBeenCalledWith(node.context, {node}, expect.any(MessagePort), expect.any(Function), expect.any(Function));
    worker().reply({type: 'ready', id: startMessage().id});
    const session = await promise;
    open.push(session);
    expect(callbacks.onStart).toHaveBeenCalledTimes(1);
    session.stop();
    expect(capture.flush).toHaveBeenCalledTimes(1);
  });

  test('models on their way: the capture starts and the session is there at once; the engine starts once they come', async() => {
    let modelsCame: () => void;
    const modelReady = new Promise<void>((resolve) => modelsCame = resolve);
    const callbacks = makeCallbacks();
    const session = await startTinyAsr({
      track: new FakeTrack() as unknown as MediaStreamTrack,
      context,
      modelId: 'en-ru-uk',
      languages: ['ru'],
      modelReady
    }, callbacks);
    open.push(session);
    expect(capture.start).toHaveBeenCalledWith(context, expect.anything(), expect.any(MessagePort), expect.any(Function), expect.any(Function));
    expect(callbacks.onStart).toHaveBeenCalledTimes(1);
    expect(sentOf('start')).toEqual([]);

    vi.advanceTimersByTime(5 * 60e3);
    expect(callbacks.onEnd).not.toHaveBeenCalled();

    modelsCame();
    await flush();
    expect(sentOf('start')).toHaveLength(1);
    const {id} = startMessage();
    worker().reply({type: 'ready', id});
    worker().reply({type: 'events', id, events: [{type: 'commit', words: [w('Привет.')]}]});
    expect(callbacks.onUpdate).toHaveBeenLastCalledWith('Привет.', '', expect.anything(), undefined, expect.anything());
  });

  test('the model still being chosen: the capture starts at once, the worker warms up, the engine starts in the plan once it comes', async() => {
    let chosen: (plan: TinyAsrStartOptions) => void;
    const callbacks = makeCallbacks();
    const session = await startTinyAsr({
      track: new FakeTrack() as unknown as MediaStreamTrack,
      context,
      plan: new Promise<TinyAsrStartOptions>((resolve) => chosen = resolve)
    }, callbacks);
    open.push(session);
    expect(capture.start).toHaveBeenCalledTimes(1);
    expect(callbacks.onStart).toHaveBeenCalledTimes(1);
    expect(sentOf('start')).toEqual([]);
    expect(sentOf('warm')).toEqual([{type: 'warm', modelId: undefined, lid: false}]);

    chosen({modelId: 'en-ru-uk', languages: ['ru', 'RU']});
    await flush();
    expect(sentOf('warm')[1]).toEqual({type: 'warm', modelId: 'en-ru-uk', lid: false});
    expect(startMessage().options).toEqual({modelId: 'en-ru-uk', languages: ['ru'], lid: undefined});
  });

  test('stopped while the models are on their way: what was heard is recognized once they come, then it ends', async() => {
    const {session, callbacks, modelsCame} = await startWaitingForModels();
    session.stop();
    expect(capture.flush).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(TINYASR_STOP_SILENCE * 3);
    expect(worker().sent.filter((message) => message.type === 'finish' || message.type === 'abort')).toEqual([]);
    expect(callbacks.onEnd).not.toHaveBeenCalled();

    modelsCame();
    await flush();
    const {id} = startMessage();
    worker().reply({type: 'events', id, events: [{type: 'commit', words: [w('всё')]}]});
    worker().reply({type: 'finished', id});
    expect(callbacks.onUpdate).toHaveBeenLastCalledWith('всё', '', expect.anything(), undefined, expect.anything());
    expect(callbacks.onEnd).toHaveBeenCalledWith(undefined);
  });

  test('stopped while the models are on their way, a download that stalls ends it in time, giving back the files\' turn', async() => {
    const {session, callbacks} = await startWaitingForModels();
    vi.advanceTimersByTime(TINYASR_STOPPED_MODEL_WAIT);
    session.stop();
    vi.advanceTimersByTime(TINYASR_STOPPED_MODEL_WAIT - 1);
    expect(callbacks.onEnd).not.toHaveBeenCalled();
    expect(filesHeld()).toBe(true);
    vi.advanceTimersByTime(1);
    expect(callbacks.onEnd).toHaveBeenCalledWith('engine');
    expect(filesHeld()).toBe(false);
    expect(sentOf('start')).toEqual([]);
  });

  test('stopped while the models are on their way, ones that come in time are not given up on later', async() => {
    const {session, callbacks, modelsCame} = await startWaitingForModels();
    session.stop();
    vi.advanceTimersByTime(TINYASR_STOPPED_MODEL_WAIT - 1);
    modelsCame();
    await flush();
    const {id} = startMessage();
    worker().reply({type: 'ready', id});
    for(let i = 0; i < 4; ++i) {
      vi.advanceTimersByTime(TINYASR_STOP_SILENCE - 1);
      worker().reply({type: 'events', id, events: [{type: 'partial', open: [], tail: [w('ещё')]}]});
    }

    expect(callbacks.onEnd).not.toHaveBeenCalled();
    worker().reply({type: 'finished', id});
    expect(callbacks.onEnd).toHaveBeenCalledWith(undefined);
  });

  test('models that do not come end it as engine, with no engine started', async() => {
    let failed: (err: Error) => void;
    const callbacks = makeCallbacks();
    await startTinyAsr({
      track: new FakeTrack() as unknown as MediaStreamTrack,
      context,
      modelId: 'en-ru-uk',
      languages: ['ru'],
      modelReady: new Promise<void>((_, reject) => failed = reject)
    }, callbacks);
    failed(new Error('offline'));
    await flush();
    expect(callbacks.onEnd).toHaveBeenCalledWith('engine');
    expect(sentOf('start')).toEqual([]);
    expect(capture.close).toHaveBeenCalled();
  });

  test('the worker breaking while the capture still connects (models on their way): the start fails, nothing is listening, the microphone and the files go', async() => {
    let connected: (value: unknown) => void;
    capture.start.mockImplementationOnce(() => new Promise((resolve) => connected = resolve));
    const callbacks = makeCallbacks();
    const promise = startTinyAsr({
      track: new FakeTrack() as unknown as MediaStreamTrack,
      context,
      modelId: 'en-ru-uk',
      languages: ['ru'],
      modelReady: new Promise<void>(() => {})
    }, callbacks);
    promise.catch(() => {});
    await flush();
    const broken = worker();
    const sentBefore = broken.sent.length;
    broken.dispatchEvent(new Event('error'));
    await expect(promise).rejects.toThrow();
    expect(filesHeld()).toBe(false);

    const {flush: flushCapture, close, pause, resume} = capture;
    connected({flush: flushCapture, close, pause, resume});
    await flush();
    expect(capture.close).toHaveBeenCalled();
    expect(callbacks.onStart).not.toHaveBeenCalled();
    expect(callbacks.onEnd).not.toHaveBeenCalled();
    expect(broken.terminated).toBe(true);
    expect(broken.sent.slice(sentBefore)).toEqual([]);
  });

  test('a language picked while the models are on their way: the session starts in it, the latest pick', async() => {
    const {session, callbacks, modelsCame} = await startWaitingForModels();
    open.push(session);
    session.setLanguage({modelId: 'en-es-it-pt', languages: ['es']});
    session.setLanguage({modelId: 'en-fa', languages: ['fa']});
    expect(sentOf('setLanguage')).toEqual([]);

    modelsCame();
    await flush();
    expect(sentOf('start')).toHaveLength(1);
    expect(startMessage().options).toEqual({modelId: 'en-fa', languages: ['fa'], lid: undefined});

    session.setLanguage({modelId: 'en-ru-uk', languages: ['ru']});
    expect(sentOf('setLanguage')).toEqual([{type: 'setLanguage', id: startMessage().id, modelId: 'en-ru-uk', languages: ['ru']}]);
  });

  test('a language picked while the first model is still downloading starts at once in its installed model; the download stalling or failing after is no longer the session\'s', async() => {
    let downloadFailed: (error: Error) => void;
    const callbacks = makeCallbacks();
    const session = await startTinyAsr({
      track: new FakeTrack() as unknown as MediaStreamTrack,
      context,
      modelId: 'en-ru-uk',
      languages: ['ru'],
      modelReady: new Promise<void>((_, reject) => downloadFailed = reject)
    }, callbacks);
    open.push(session);
    session.setLanguage({modelId: 'en-fa', languages: ['fa']});
    await flush();
    expect(sentOf('start')).toHaveLength(1);
    expect(startMessage().options).toEqual({modelId: 'en-fa', languages: ['fa'], lid: undefined});

    downloadFailed(new Error('the download broke'));
    await flush();
    expect(callbacks.onEnd).not.toHaveBeenCalled();
    expect(sentOf('start')).toHaveLength(1);
  });

  test('a language plan whose decision fails after a language was picked: the picked one goes on', async() => {
    let planFailed: (error: Error) => void;
    const callbacks = makeCallbacks();
    const session = await startTinyAsr({
      track: new FakeTrack() as unknown as MediaStreamTrack,
      context,
      plan: new Promise<TinyAsrStartOptions>((_, reject) => planFailed = reject)
    }, callbacks);
    open.push(session);
    session.setLanguage({modelId: 'en-fa', languages: ['fa']});
    await flush();
    expect(startMessage().options).toEqual({modelId: 'en-fa', languages: ['fa'], lid: undefined});
    planFailed(new Error('no plan'));
    await flush();
    expect(callbacks.onEnd).not.toHaveBeenCalled();
  });

  test('a source paused as it is tapped (the recording paused while its text got ready): the session starts paused', async() => {
    const node = {context: {} as BaseAudioContext} as AudioNode;
    const session = await startTinyAsr({
      source: {kind: 'node', node},
      paused: () => true,
      plan: new Promise<TinyAsrStartOptions>(() => {})
    }, makeCallbacks());
    open.push(session);
    const isPaused = capture.start.mock.calls[0][4] as () => boolean;
    expect(isPaused()).toBe(true);
    session.pause();
    expect(capture.pause).not.toHaveBeenCalled();
    session.resume();
    expect(capture.resume).toHaveBeenCalledTimes(1);
  });

  test('what it heard is kept for a recognition anew only where one may come', async() => {
    const kept = async(options: {fixedLanguage?: boolean}) => {
      const {session} = await started(options as any);
      session.abort();
      return startMessage().keepHeard;
    };

    expect(await kept({})).toBe(true);
    expect(await kept({fixedLanguage: true})).toBe(false);
  });

  test('pause and resume go to the capture, once each; nothing after a stop', async() => {
    const {session} = await started();
    session.pause();
    session.pause();
    expect(capture.pause).toHaveBeenCalledTimes(1);
    session.resume();
    session.resume();
    expect(capture.resume).toHaveBeenCalledTimes(1);
    session.stop();
    session.pause();
    expect(capture.pause).toHaveBeenCalledTimes(1);
  });
});

function replyFile(id: number, word: string, language: string) {
  worker().reply({type: 'fileWords', id, words: [w(word)]});
  worker().reply({type: 'fileDone', id, language});
}

describe('recorded files', () => {
  const pcm = () => new Float32Array(16000);
  const fileMessages = () => sentOf('file') as Extract<PageToWorker, {type: 'file'}>[];
  const settle = async() => {
    await flush();
    await flush();
  };

  afterEach(() => {
    expect(filesHeld()).toBe(false);
  });

  test('a live session whose capture throws as it is taken apart (the recorder took its node apart first) still lets the files go', async() => {
    const file = transcribeTinyAsrFile(pcm(), {languages: ['ru']});
    const {session} = await started();
    capture.close.mockImplementationOnce(() => {
      throw new DOMException('not connected', 'InvalidAccessError');
    });
    try {
      session.abort();
    } catch{}
    await settle();
    expect(fileMessages()).toHaveLength(2);
    const run = fileMessages()[1];
    replyFile(run.id, 'да', 'ru');
    await expect(file).resolves.toMatchObject({text: 'да'});
  });

  test('languages switched on by hand (Auto-Detect off): tinylid picks among them alone, no other installed model joins', async() => {
    const file = transcribeTinyAsrFile(pcm(), {
      languages: ['en', 'pt'],
      lid: {modelIds: ['en-ru-uk', 'en-es-it-pt'], candidates: ['en', 'pt'], allowed: ['en', 'pt']}
    });
    await settle();
    const [run] = fileMessages();
    expect(run.options.lid).toEqual({modelIds: ['en-ru-uk', 'en-es-it-pt'], candidates: ['en', 'pt'], allowed: ['en', 'pt']});
    replyFile(run.id, 'olá', 'pt');
    await file;
  });

  test('one pack, no tinylid: the worker is asked for the pack the plan chose, not the first one listing the language', async() => {
    const file = transcribeTinyAsrFile(pcm(), {languages: ['en'], modelId: 'en-fa'});
    await settle();
    const [run] = fileMessages();
    expect(run.options.modelId).toBe('en-fa');
    replyFile(run.id, 'hi', 'en');
    await file;
  });

  test('Auto-Detect for a file, several packs: the default pack chosen to start in is the one the worker falls back to, not the first candidate', async() => {
    const file = transcribeTinyAsrFile(pcm(), {
      languages: ['en', 'ru'],
      modelId: 'en-fa',
      lid: {modelIds: ['en-ru-uk', 'en-fa'], candidates: ['en', 'ru']}
    });
    await settle();
    const [run] = fileMessages();
    expect(run.options.modelId).toBe('en-fa');
    replyFile(run.id, 'hi', 'en');
    await file;
  });

  test('Auto-Detect for a file: the other installed models\' languages join the candidates', async() => {
    const file = transcribeTinyAsrFile(pcm(), {
      languages: ['en'],
      lid: {modelIds: ['en-ru-uk'], candidates: ['en']}
    });
    await settle();
    const [run] = fileMessages();
    expect(run.options.lid.modelIds).toEqual(expect.arrayContaining(['en-ru-uk', 'en-fa', 'uz']));
    replyFile(run.id, 'hi', 'en');
    await file;
  });

  test('one at a time, in the order asked; the words so far, then the text, its language and its timed words', async() => {
    const partials: string[] = [];
    const first = transcribeTinyAsrFile(pcm(), {languages: ['ru'], onPartial: (text) => partials.push(text)});
    const second = transcribeTinyAsrFile(pcm(), {languages: ['en']});
    await settle();
    expect(fileMessages()).toHaveLength(1);
    const [message] = fileMessages();
    expect(message.options).toEqual({modelId: 'en-ru-uk', languages: ['ru'], lid: undefined});

    const words = [{text: 'Привет,', start: 0.1, end: 0.5}, {text: 'мир.', start: 0.6, end: 0.9}];
    worker().reply({type: 'fileWords', id: message.id, words: [words[0]]});
    worker().reply({type: 'fileWords', id: message.id, words: [words[1]]});
    worker().reply({type: 'fileDone', id: message.id, language: 'ru'});
    await expect(first).resolves.toEqual({text: 'Привет, мир.', language: 'ru', words});
    expect(partials).toEqual(['Привет,', 'Привет, мир.']);

    await settle();
    expect(fileMessages()).toHaveLength(2);
    const next = fileMessages()[1];
    replyFile(next.id, 'Hi.', 'en');
    await expect(second).resolves.toMatchObject({text: 'Hi.', language: 'en'});
  });

  test('a live session stops the file running; nothing starts while it runs; the file starts over after it', async() => {
    const partials: string[] = [];
    const file = transcribeTinyAsrFile(pcm(), {languages: ['ru'], onPartial: (text) => partials.push(text)});
    const waiting = transcribeTinyAsrFile(pcm(), {languages: ['en']});
    await settle();
    const [firstRun] = fileMessages();
    worker().reply({type: 'fileWords', id: firstRun.id, words: [w('до')]});

    const {session} = await started();
    expect(worker().sent).toContainEqual({type: 'abort', id: firstRun.id});
    worker().reply({type: 'fileWords', id: firstRun.id, words: [w('поздно')]});
    await settle();
    expect(fileMessages()).toHaveLength(1);

    session.abort();
    await settle();
    expect(fileMessages()).toHaveLength(2);
    const secondRun = fileMessages()[1];
    expect(secondRun.options.languages).toEqual(['ru']);
    expect(firstRun.pcm).toBeInstanceOf(Float32Array);
    expect(secondRun.pcm).toBeUndefined();
    expect(secondRun.key).toBe(firstRun.key);
    replyFile(secondRun.id, 'снова', 'ru');
    await expect(file).resolves.toMatchObject({text: 'снова'});
    expect(partials).toEqual(['до', 'снова']);
    expect(worker().sent).toContainEqual({type: 'fileRelease', key: firstRun.key});

    await settle();
    const third = fileMessages()[2];
    expect(third.options.languages).toEqual(['en']);
    worker().reply({type: 'fileError', id: third.id, error: 'no-speech', message: 'no-speech'});
    await expect(waiting).rejects.toMatchObject({type: 'no-speech'});
  });

  test('failures are typed: unsupported language, a broken model as engine, a broken worker as engine', async() => {
    const unsupported = transcribeTinyAsrFile(pcm(), {languages: ['ru']});
    await settle();
    worker().reply({type: 'fileError', id: fileMessages()[0].id, error: 'unsupported-language', message: 'fr'});
    await expect(unsupported).rejects.toBeInstanceOf(TinyAsrFileError);
    await expect(unsupported).rejects.toMatchObject({type: 'unsupported-language'});

    const model = transcribeTinyAsrFile(pcm(), {languages: ['ru']});
    await settle();
    worker().reply({type: 'fileError', id: fileMessages()[1].id, error: 'model', message: 'broken'});
    await expect(model).rejects.toMatchObject({type: 'engine'});

    const broken = transcribeTinyAsrFile(pcm(), {languages: ['ru']});
    await settle();
    const brokenWorker = worker();
    brokenWorker.dispatchEvent(new Event('error'));
    await expect(broken).rejects.toMatchObject({type: 'engine'});
    expect(brokenWorker.terminated).toBe(true);
  });

  test('its signal: a waiting file is never sent, a running one is aborted in the worker; both reject as aborted', async() => {
    const running = new AbortController();
    const queued = new AbortController();
    const first = transcribeTinyAsrFile(pcm(), {languages: ['ru'], signal: running.signal});
    const second = transcribeTinyAsrFile(pcm(), {languages: ['ru'], signal: queued.signal});
    await settle();
    queued.abort();
    await expect(second).rejects.toMatchObject({type: 'aborted'});
    running.abort();
    await expect(first).rejects.toMatchObject({type: 'aborted'});
    const [message] = fileMessages();
    expect(fileMessages()).toHaveLength(1);
    expect(worker().sent).toContainEqual({type: 'abort', id: message.id});
  });

  test('a worker silent about its file for minutes is stuck: let go, the file fails as engine', async() => {
    const file = transcribeTinyAsrFile(pcm(), {languages: ['ru']});
    await settle();
    const stuck = worker();
    vi.advanceTimersByTime(TINYASR_FILE_SILENCE);
    await expect(file).rejects.toMatchObject({type: 'engine'});
    expect(stuck.terminated).toBe(true);
  });
});
