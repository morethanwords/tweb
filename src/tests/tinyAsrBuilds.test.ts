import {
  getBuildOrder,
  getTinyAsrDecoding,
  getTinyAsrThreads,
  instantiateTinyAsr,
  loadFirstBuild,
  TinyAsrBuild
} from '@lib/dictation/tinyasr/builds';
import {TINYASR_API_VERSION, TinyAsrWasm, TinyLidWasm} from '@lib/dictation/tinyasr/wasm';

describe('build choice', () => {
  test('threads where they run: mt-relaxed, mt, relaxed, plain; else relaxed, plain', () => {
    expect(getBuildOrder(true)).toEqual(['mt-relaxed', 'mt', 'relaxed', 'plain']);
    expect(getBuildOrder(false)).toEqual(['relaxed', 'plain']);
  });

  test('as many threads as cores, up to four', () => {
    expect(getTinyAsrThreads(16)).toBe(4);
    expect(getTinyAsrThreads(4)).toBe(4);
    expect(getTinyAsrThreads(3)).toBe(3);
    expect(getTinyAsrThreads(1)).toBe(1);
    expect(getTinyAsrThreads(undefined)).toBe(1);
  });

  test('tiers: the threaded build decodes greedy (beam 1) at full rate, as tinyasr\'s demo; a single thread with beam 4 and tinyasr\'s low-CPU mode', () => {
    expect(getTinyAsrDecoding(4)).toEqual({beam: 1, lowCpu: false});
    expect(getTinyAsrDecoding(2)).toEqual({beam: 1, lowCpu: false});
    expect(getTinyAsrDecoding(1)).toEqual({beam: 4, lowCpu: true});
  });

  test('the first build that starts is the one; each failure passes on to the next', async() => {
    const failed: TinyAsrBuild[] = [];
    const tried: TinyAsrBuild[] = [];
    const result = await loadFirstBuild(getBuildOrder(true), async(build) => {
      tried.push(build);
      if(build !== 'relaxed') throw new Error(`${build} does not start`);
      return build.length;
    }, (build) => failed.push(build));
    expect(result).toEqual({build: 'relaxed', value: 7});
    expect(tried).toEqual(['mt-relaxed', 'mt', 'relaxed']);
    expect(failed).toEqual(['mt-relaxed', 'mt']);

    await expect(loadFirstBuild(['plain'], async() => {
      throw new Error('nothing');
    })).rejects.toThrow('nothing');
  });
});

describe('starting a build', () => {
  let env: {
    isolated: boolean,
    cores: number,
    invalid: string[],
    version: number,
    helper: 'up' | 'error' | 'silent',
    helpersStarted: number
  };
  const fetched: string[] = [];
  const workers: {terminated: boolean}[] = [];

  class FakeWorker extends EventTarget {
    public terminated = false;
    constructor() {
      super();
      workers.push(this);
    }

    postMessage(message: {stackTop: number, tls: number}) {
      ++env.helpersStarted;
      expect(message.stackTop).toBeGreaterThan(0);
      setTimeout(() => {
        if(env.helper === 'up') this.dispatchEvent(new MessageEvent('message', {data: 'up'}));
        else if(env.helper === 'error') this.dispatchEvent(new Event('error'));
      });
    }

    terminate() {
      this.terminated = true;
    }
  }

  const instanceFor = (url: string, imports: WebAssembly.Imports) => {
    let next = 16;
    const memory = imports.env.memory as WebAssembly.Memory || new WebAssembly.Memory({initial: 1});
    return {
      exports: {
        ...(url.includes('-mt') ? {} : {memory}),
        tinyasr_version: () => env.version,
        tinyasr_alloc: (n: number) => (next += n + 16) - n,
        __tls_size: {value: 64}
      }
    };
  };

  beforeEach(() => {
    env = {isolated: false, cores: 8, invalid: [], version: TINYASR_API_VERSION, helper: 'up', helpersStarted: 0};
    fetched.length = workers.length = 0;
    vi.stubGlobal('crossOriginIsolated', false);
    Object.defineProperty(self, 'crossOriginIsolated', {get: () => env.isolated, configurable: true});
    vi.spyOn(navigator, 'hardwareConcurrency', 'get').mockImplementation(() => env.cores);
    vi.stubGlobal('Worker', FakeWorker);
    vi.stubGlobal('fetch', vi.fn(async(url: string) => {
      fetched.push(url);
      return new Response(new TextEncoder().encode(url));
    }));
    vi.spyOn(WebAssembly, 'validate').mockImplementation((bytes) => {
      const url = new TextDecoder().decode(bytes as ArrayBuffer);
      return !env.invalid.some((build) => url.includes(build));
    });
    vi.spyOn(WebAssembly, 'compile').mockImplementation(async(bytes) => ({url: new TextDecoder().decode(bytes as ArrayBuffer)}) as unknown as WebAssembly.Module);
    vi.spyOn(WebAssembly, 'instantiate').mockImplementation((async(module: {url: string}, imports: WebAssembly.Imports) => {
      return instanceFor(module.url, imports);
    }) as unknown as typeof WebAssembly.instantiate);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const builtFrom = () => fetched.map((url) => url.match(/tinyasr(-[a-z-]+)?\.wasm/)[0]);

  test('a page that is not isolated: relaxed, one thread, no helper', async() => {
    const loaded = await instantiateTinyAsr();
    expect(loaded).toMatchObject({build: 'relaxed', threads: 1});
    expect(builtFrom()).toEqual(['tinyasr-relaxed.wasm']);
    expect(env.helpersStarted).toBe(0);
  });

  test('no relaxed SIMD: plain', async() => {
    env.invalid = ['relaxed'];
    expect(await instantiateTinyAsr()).toMatchObject({build: 'plain', threads: 1});
  });

  test('isolated, eight cores: mt-relaxed on four threads (three helpers), on shared memory', async() => {
    env.isolated = true;
    const loaded = await instantiateTinyAsr();
    expect(loaded).toMatchObject({build: 'mt-relaxed', threads: 4});
    expect(env.helpersStarted).toBe(3);
    expect(loaded.asr.memory.buffer).toBeInstanceOf(SharedArrayBuffer);
    expect(workers.some((worker) => worker.terminated)).toBe(false);
  });

  test('isolated without relaxed SIMD: mt; two cores: two threads', async() => {
    env.isolated = true;
    env.invalid = ['relaxed'];
    env.cores = 2;
    expect(await instantiateTinyAsr()).toMatchObject({build: 'mt', threads: 2});
    expect(env.helpersStarted).toBe(1);
  });

  test('isolated, one core: no threads to share with, relaxed', async() => {
    env.isolated = true;
    env.cores = 1;
    expect(await instantiateTinyAsr()).toMatchObject({build: 'relaxed', threads: 1});
  });

  test('a helper thread that fails: its workers go, the next builds are tried, down to the single-threaded one', async() => {
    env.isolated = true;
    env.helper = 'error';
    const failed: string[] = [];
    expect(await instantiateTinyAsr((build) => failed.push(build))).toMatchObject({build: 'relaxed', threads: 1});
    expect(failed).toEqual(['mt-relaxed', 'mt']);
    expect(workers.length).toBe(6);
    expect(workers.every((worker) => worker.terminated)).toBe(true);
  });

  test('helper threads that never start: given up after a while, single-threaded', async() => {
    vi.useFakeTimers();
    try {
      env.isolated = true;
      env.helper = 'silent';
      const loading = instantiateTinyAsr();
      await vi.advanceTimersByTimeAsync(25e3);
      expect(await loading).toMatchObject({build: 'relaxed', threads: 1});
    } finally {
      vi.useRealTimers();
    }
  });

  test('version 9 is the one the glue speaks; another is refused', async() => {
    expect(TINYASR_API_VERSION).toBe(9);
    env.version = 6;
    await expect(instantiateTinyAsr()).rejects.toThrow('tinyasr 6, the glue speaks 9');
  });
});

describe('glue', () => {
  function memoryWith(strings: Record<number, string>) {
    const memory = new WebAssembly.Memory({initial: 1});
    const bytes = new Uint8Array(memory.buffer);
    for(const [p, text] of Object.entries(strings)) bytes.set(new TextEncoder().encode(text + '\0'), +p);
    return memory;
  }

  test('the languages a loaded model\'s file declares, read through tinyasr_lang', () => {
    const memory = memoryWith({100: 'en', 200: 'uz-Latn', 300: 'uz-Cyrl'});
    const asr = new TinyAsrWasm({exports: {
      memory,
      tinyasr_version: () => 9,
      tinyasr_lang_count: () => 3,
      tinyasr_lang: (_models: number, i: number) => [100, 200, 300][i]
    }} as unknown as WebAssembly.Instance);
    expect(asr.languages(1)).toEqual(['en', 'uz-Latn', 'uz-Cyrl']);
  });

  test('a session is started with the beam and tinyasr\'s low-CPU mode asked for', () => {
    let next = 16;
    const sessionNew = vi.fn(() => 7);
    const asr = new TinyAsrWasm({exports: {
      memory: new WebAssembly.Memory({initial: 1}),
      tinyasr_version: () => 9,
      tinyasr_alloc: (n: number) => (next += n + 16) - n,
      tinyasr_dealloc: () => {},
      tinyasr_clock: () => 42,
      tinyasr_session_new: sessionNew
    }} as unknown as WebAssembly.Instance);
    expect(asr.newSession(1, ['en', 'ru'], 'en', 2, true)).toBe(7);
    // * models, langs, start_lang, clock, beam, low_cpu (include/tinyasr.h)
    expect(sessionNew).toHaveBeenLastCalledWith(1, expect.any(Number), expect.any(Number), 42, 2, 1);
    asr.newSession(1, ['en'], 'en', 4);
    expect(sessionNew).toHaveBeenLastCalledWith(1, expect.any(Number), expect.any(Number), 42, 4, 0);
  });

  test('a file is started with the beam asked for; none: tinyasr\'s own (0)', () => {
    let next = 16;
    const fileNew = vi.fn(() => 9);
    const asr = new TinyAsrWasm({exports: {
      memory: new WebAssembly.Memory({initial: 1}),
      tinyasr_version: () => 9,
      tinyasr_alloc: (n: number) => (next += Math.ceil(n / 16) * 16 + 16) - Math.ceil(n / 16) * 16,
      tinyasr_dealloc: () => {},
      tinyasr_file_new: fileNew
    }} as unknown as WebAssembly.Instance);
    const pcm = new Float32Array(640);
    expect(asr.newFile(1, pcm, ['en'], 1)).toBe(9);
    expect(fileNew).toHaveBeenLastCalledWith(1, expect.any(Number), 640, expect.any(Number), 1);
    asr.newFile(1, pcm, ['en']);
    expect(fileNew).toHaveBeenLastCalledWith(1, expect.any(Number), 640, expect.any(Number), 0);
  });

  test('tinylid\'s probabilities are limited to the allowed languages (tinylid_restrict, in place)', () => {
    const memory = memoryWith({100: 'en', 110: 'ru', 120: 'uk', 130: 'other'});
    let next = 1024;
    const restricted: string[] = [];
    const exports = {
      memory,
      tinylid_alloc: (n: number) => {
        const p = Math.ceil(next / 16) * 16;
        next = p + n;
        return p;
      },
      tinylid_dealloc: () => {},
      tinylid_load: () => 1,
      tinylid_num_languages: () => 4,
      tinylid_language: (_model: number, i: number) => [100, 110, 120, 130][i],
      tinylid_predict: (_model: number, _audio: number, _n: number, _rate: number, _exact: number, probs: number) => {
        new Float32Array(memory.buffer, probs, 4).set([0.1, 0.2, 0.6, 0.1]);
        return 0;
      },
      tinylid_restrict: (_model: number, probs: number, langs: number, out: number) => {
        const bytes = new Uint8Array(memory.buffer);
        let end = langs;
        while(bytes[end]) ++end;
        restricted.push(new TextDecoder().decode(bytes.slice(langs, end)));
        expect(out).toBe(probs);
        new Float32Array(memory.buffer, out, 4).set([0.1, 0.8, 0, 0.1]);
        return 0;
      }
    };
    const lid = new TinyLidWasm({exports} as unknown as WebAssembly.Instance, new Uint8Array(8));
    expect(lid.languages).toEqual(['en', 'ru', 'uk', 'other']);

    const probabilities = lid.predict(new Float32Array(160), 16000, ['ru', 'en']);
    expect(restricted).toEqual(['ru,en']);
    expect(probabilities.get('ru')).toBeCloseTo(0.8);
    expect(probabilities.get('uk')).toBe(0);

    expect(lid.predict(new Float32Array(160), 16000).get('uk')).toBeCloseTo(0.6);
    expect(restricted).toHaveLength(1);
  });
});
