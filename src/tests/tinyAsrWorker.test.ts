// @vitest-environment ./src/tests/domEnv.ts
import {gzipSync} from 'zlib';
import {Blob as NodeBlob} from 'buffer';
import {DecompressionStream as NodeDecompressionStream} from 'stream/web';
import type {PageToWorker, TinyAsrDecodeOptions, WorkerToPage, WorkletToWorker} from '@lib/dictation/tinyasr/protocol';
import type {TinyAsrEvent} from '@lib/dictation/tinyasr/events';

const wasm = vi.hoisted(() => {
  let last = 0;
  const live = new Set<number>();
  const modelLanguages = new Map<number, string[]>();
  let pushEvents: (session: number) => unknown[] = () => [];
  let finishEvents: (session: number) => unknown[] = () => [];
  const file = {pieces: [] as unknown[][], language: 'en', queues: new Map<number, unknown[][]>(), beams: [] as number[]};
  const lid = {
    answers: [] as [string, number][],
    allowed: [] as string[][],
    fails: false,
    predict: (_pcm: Float32Array, _rate: number, allowed: string[]) => {
      if(lid.fails) throw new Error('out of memory');
      lid.allowed.push(allowed);
      const [lang, p] = lid.answers.shift() || ['other', 1];
      return new Map([[lang, p], ['other', 1 - p]]);
    }
  };
  const sessions = new Map<number, number>();
  const decodings = new Map<number, {beam: number, lowCpu: boolean}>();
  const log: string[] = [];
  const pushCalls: {session: number, samples: number}[] = [];
  const asr = {
    alloc: (n: number) => ({p: ++last, n, bytes: new Uint8Array(n)}),
    view: (allocation: {bytes: Uint8Array}) => allocation.bytes,
    free: () => {},
    load: (allocation: {bytes: Uint8Array}) => {
      const models = ++last;
      live.add(models);
      modelLanguages.set(models, new TextDecoder().decode(allocation.bytes).split(','));
      log.push(`load ${models}`);
      return models;
    },
    freeModels: (models: number) => {
      live.delete(models);
      log.push(`freeModels ${models}`);
    },
    languages: (models: number) => modelLanguages.get(models) || ['en'],
    newSession: (models: number, language: string, beam: number, lowCpu: boolean) => {
      const session = ++last;
      sessions.set(session, models);
      decodings.set(session, {beam, lowCpu});
      log.push(`newSession ${session} ${language}`);
      return session;
    },
    push: (session: number, pcm: Float32Array) => {
      const models = sessions.get(session);
      const line = models !== undefined && live.has(models) ? `push ${session}` : `push ${session} after its model was freed`;
      for(let i = 0; i < Math.max(1, Math.ceil(pcm.length / 640)); ++i) log.push(line);
      pushCalls.push({session, samples: pcm.length});
      return pushEvents(session);
    },
    finish: (session: number): unknown[] => {
      log.push(`finish ${session}`);
      return finishEvents(session);
    },
    freeSession: (session: number) => log.push(`freeSession ${session}`),
    newFile: (models: number, pcm: Float32Array, language: string, beam: number) => {
      const handle = ++last;
      file.beams.push(beam);
      file.queues.set(handle, [...file.pieces]);
      log.push(`newFile ${handle} ${language} ${pcm.length}`);
      return handle;
    },
    fileNext: (handle: number) => {
      log.push(`fileNext ${handle}`);
      return file.queues.get(handle)?.shift() ?? null;
    },
    fileLanguage: () => file.language,
    freeFile: (handle: number) => log.push(`freeFile ${handle}`)
  };
  return {
    asr,
    live,
    sessions,
    decodings,
    log,
    pushCalls,
    lid,
    file,
    setPushEvents: (get: typeof pushEvents) => pushEvents = get,
    setFinishEvents: (get: typeof finishEvents) => finishEvents = get
  };
});

vi.mock('@lib/dictation/tinyasr/builds', async(importOriginal) => ({
  ...await importOriginal<typeof import('@lib/dictation/tinyasr/builds')>(),
  instantiateTinyAsr: async() => ({asr: wasm.asr, build: 'plain', threads: 1})
}));
const lidLoad = vi.hoisted(() => ({gate: undefined as Promise<void> | undefined, times: 0}));
vi.mock('@lib/dictation/tinyasr/wasm', () => ({
  TinyLidWasm: {instantiate: async() => {
    await lidLoad.gate;
    ++lidLoad.times;
    return {predict: wasm.lid.predict, stopThreads: () => {}};
  }}
}));
const lidSilent = vi.hoisted(() => ({on: false}));
vi.mock('@lib/dictation/tinyasr/lidHost', async(importOriginal) => {
  const original = await importOriginal<typeof import('@lib/dictation/tinyasr/lidHost')>();
  return {
    ...original,
    createLidHost: (post: Parameters<typeof original.createLidHost>[0]) => original.createLidHost((message) => {
      if(!(lidSilent.on && (message.type === 'final' || message.type === 'predicted'))) post(message);
    })
  };
});
const FILE_LANGUAGES: Record<string, string> = {
  'en-ru-uk': 'en,ru,uk',
  'en-fa': 'en,fa',
  'uz': 'en,uz-Latn,uz-Latin-Russian,uz-Cyrl',
  'fr-de': 'fr,de',
  'pl': 'en,pl'
};
const modelLoad = vi.hoisted(() => ({lineId: '', gate: undefined as Promise<void> | undefined, reached: false}));
const servedDocuments = vi.hoisted((): Record<string, string> => ({}));
vi.mock('@lib/dictation/tinyasr/modelStore', () => ({
  readInstalledFile: async(lineId: string) => {
    if(lineId === modelLoad.lineId) {
      modelLoad.reached = true;
      await modelLoad.gate;
    }

    const bytes = gzipSync(Buffer.from(FILE_LANGUAGES[lineId] || 'x'.repeat(64)));
    return {
      file: {documentId: '1', bytes: bytes.byteLength, gzip: true, languages: [lineId]},
      buffer: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
    };
  },
  deleteInstalledFile: vi.fn(async() => {}),
  getServingDocument: vi.fn(async(lineId: string) => servedDocuments[lineId] ?? '1')
}));

// vitest's own limit is a second, which a step takes on a busy machine
const until = (check: () => void) => vi.waitFor(check, 10_000);

const scope = new EventTarget() as EventTarget & {postMessage(message: WorkerToPage): void};
const replies: WorkerToPage[] = [];
scope.postMessage = (message) => replies.push(message);

const ports = new Map<number, MessagePort>();
let lastId = 0;

function start(modelId: string, languages = ['en'], lid?: TinyAsrDecodeOptions['lid'], keepHeard?: boolean, lidPending?: boolean) {
  return startWithOptions({modelId, languages, lid}, keepHeard, lidPending);
}

async function startWithOptions(options: TinyAsrDecodeOptions, keepHeard?: boolean, lidPending?: boolean) {
  const id = ++lastId;
  const channel = new MessageChannel();
  ports.set(id, channel.port1);
  scope.dispatchEvent(new MessageEvent('message', {data: {
    type: 'start',
    id,
    options,
    audio: channel.port2,
    keepHeard,
    lidPending
  } satisfies PageToWorker}));
  await until(() => expect(replies).toContainEqual({type: 'ready', id, autoBeam: options.beam ? undefined : 4}));
  return id;
}

const handleOf = (id: number) => [...wasm.sessions.keys()][id - 1];
const newSessions = () => wasm.log.filter((line) => line.startsWith('newSession'));
const newFiles = () => wasm.log.filter((line) => line.startsWith('newFile'));
const toWorker = (message: PageToWorker) => scope.dispatchEvent(new MessageEvent('message', {data: message}));

beforeAll(async() => {
  vi.stubGlobal('self', scope);
  vi.stubGlobal('Blob', NodeBlob);
  vi.stubGlobal('DecompressionStream', NodeDecompressionStream);
  vi.stubGlobal('fetch', vi.fn(async() => new Response('')));
  vi.spyOn(WebAssembly, 'compileStreaming').mockResolvedValue({} as WebAssembly.Module);
  await import('@lib/dictation/tinyasr/tinyasr.worker');
  // * a tinylid that comes after the audio looks at all of it once: the tests of its several looks need it there before
  toWorker({type: 'warm', lid: true});
  await vi.waitFor(() => expect(lidLoad.times).toBe(1), 30_000);
}, 60_000);

afterAll(() => {
  ports.forEach((port) => port.close());
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test('two sessions on different models: the first keeps its model; each model goes after its last session', async() => {
  const first = await start('en-ru-uk');
  const second = await start('en-fa');
  const [firstModels, secondModels] = [...wasm.live];
  expect(wasm.log.filter((line) => !line.startsWith('newSession'))).toEqual([`load ${firstModels}`, `load ${secondModels}`]);

  ports.get(first)!.postMessage({type: 'audio', pcm: new Float32Array(640)} satisfies WorkletToWorker);
  await until(() => expect(wasm.log).toContain(`push ${handleOf(first)}`));
  expect(wasm.log.some((line) => line.includes('after its model was freed'))).toBe(false);

  toWorker({type: 'abort', id: first});
  await until(() => expect(wasm.log).toContain(`freeModels ${firstModels}`));
  expect(wasm.log.indexOf(`freeSession ${handleOf(first)}`)).toBeLessThan(wasm.log.indexOf(`freeModels ${firstModels}`));
  expect(wasm.live).toEqual(new Set([secondModels]));

  toWorker({type: 'abort', id: second});
  await until(() => expect(wasm.log).toContain(`freeSession ${handleOf(second)}`));
  await new Promise((resolve) => setTimeout(resolve, 10));
  expect(wasm.live).toEqual(new Set([secondModels]));

  await start('en-ru-uk');
  expect(wasm.log.slice(-3)).toEqual([`freeModels ${secondModels}`, expect.stringMatching(/^load /), expect.stringMatching(/^newSession /)]);
  expect(wasm.live.size).toBe(1);
});

test('a session of the single-threaded build decodes as the lower tier: beam 4, low-CPU', async() => {
  const plain = await start('en-ru-uk');
  expect(wasm.decodings.get(handleOf(plain))).toEqual({beam: 4, lowCpu: true});
  toWorker({type: 'abort', id: plain});
  await until(() => expect(wasm.log).toContain(`freeSession ${handleOf(plain)}`));
});

test('without detection a session takes just the first tag, including its variant', async() => {
  const id = await start('uz', ['uz-Cyrl', 'en']);
  expect(newSessions().pop()).toBe(`newSession ${handleOf(id)} uz-Cyrl`);
  toWorker({type: 'abort', id});

  const base = await start('uz', ['uz']);
  expect(newSessions().pop()).toBe(`newSession ${handleOf(base)} uz-Latn`);
  toWorker({type: 'abort', id: base});
});

test('Automatic: it starts at once in the first language, tinylid picks among the allowed ones beside it; the text is final as it comes, a move replaces it', async() => {
  const word = (text: string) => ({text, start: 0, end: 0});
  wasm.setPushEvents((session) => [{type: 'commit', words: [word(`s${session}`)]}]);
  wasm.lid.answers = [['uz', 0.9], ['ru', 0.81], ['ru', 0.5], ['ru', 0.4]];
  const allowed = ['ru', 'uz', 'en'];
  const id = await start('en-ru-uk', ['ru', 'uz-Cyrl'], {modelIds: ['en-ru-uk', 'uz'], candidates: ['ru', 'uz'], allowed});
  const from = replies.length;
  const port = ports.get(id)!;
  for(let i = 0; i < 325; ++i) {
    const pcm = new Float32Array(640);
    if(i >= 50) for(let j = 0; j < pcm.length; ++j) pcm[j] = 0.3 * Math.sin((i * 640 + j) / 5);
    port.postMessage({type: 'audio', pcm} satisfies WorkletToWorker);
  }

  await vi.waitFor(() => expect(wasm.lid.allowed.length).toBe(4), {timeout: 5000});
  port.postMessage({type: 'end'} satisfies WorkletToWorker);
  await until(() => expect(replies.slice(from)).toContainEqual(expect.objectContaining({type: 'finished', id})));

  expect(wasm.lid.allowed).toEqual([allowed, allowed, allowed, allowed]);
  const mine = replies.slice(from).filter((reply) => reply.id === id);
  expect(mine.filter((reply) => reply.type === 'language')).toEqual([
    {type: 'language', id, lang: 'uz'},
    {type: 'language', id, lang: 'ru'}
  ]);
  const [startLine, uzLine, ruLine] = newSessions().slice(-3);
  expect([startLine, uzLine, ruLine].map((line) => line.split(' ')[2])).toEqual(['ru', 'uz-Cyrl', 'ru']);
  const [startSession, uzSession, ruSession] = [startLine, uzLine, ruLine].map((line) => +line.split(' ')[1]);

  const batches = mine.filter((reply) => reply.type === 'events') as Extract<WorkerToPage, {type: 'events'}>[];
  const firstLanguage = mine.findIndex((reply) => reply.type === 'language');
  expect(mine.slice(0, firstLanguage).some((reply) => reply.type === 'events' &&
    reply.events.some((event) => event.type === 'commit' && event.words[0]?.text === `s${startSession}`))).toBe(true);
  const resets = batches.filter((batch) => batch.events[0].type === 'reset');
  const wordsOf = (batch: typeof batches[number]) => batch.events.flatMap((event) => event.type === 'commit' ? event.words.map((word) => word.text) : []);
  expect(resets.length).toBeGreaterThanOrEqual(2);
  resets.forEach((batch) => expect(wordsOf(batch).length).toBeGreaterThan(0));
  expect(new Set(wordsOf(resets[0]))).toEqual(new Set([`s${uzSession}`]));
  expect(new Set(wordsOf(resets[resets.length - 1]))).toEqual(new Set([`s${ruSession}`]));
  expect(wasm.log.filter((line) => line === `push ${ruSession}`).length).toBe(325);
  wasm.setPushEvents(() => []);
});

test('a language picked while it listens: the model of it hears everything again, its text after a reset, and it listens on', async() => {
  const word = (text: string) => ({text, start: 0, end: 0});
  wasm.setPushEvents((session) => [{type: 'commit', words: [word(`s${session}`)]}]);
  const id = await start('en-ru-uk', ['ru']);
  const first = +newSessions().slice(-1)[0].split(' ')[1];
  const port = ports.get(id)!;
  for(let i = 0; i < 5; ++i) port.postMessage({type: 'audio', pcm: new Float32Array(640)} satisfies WorkletToWorker);
  await until(() => expect(wasm.log.filter((line) => line === `push ${first}`)).toHaveLength(5));

  const from = replies.length;
  toWorker({type: 'setLanguage', id, modelId: 'uz', languages: ['uz-Cyrl']});
  await until(() => expect(replies.slice(from)).toContainEqual(expect.objectContaining({type: 'events', id})));
  const [line] = newSessions().slice(-1);
  expect(line.split(' ')[2]).toBe('uz-Cyrl');
  const second = +line.split(' ')[1];
  expect(wasm.log).toContain(`freeSession ${first}`);
  expect(wasm.log.filter((line) => line === `push ${second}`)).toHaveLength(5);
  const replayedPushes = wasm.pushCalls.filter((call) => call.session === second).length;
  const batches = replies.slice(from).filter((reply) => reply.type === 'events' && reply.id === id) as Extract<WorkerToPage, {type: 'events'}>[];
  const batch = batches[batches.length - 1];
  expect(batch.events[0]).toEqual({type: 'reset'});
  expect(batch.events.slice(1).flatMap((event) => event.type === 'commit' ? event.words : [])).toHaveLength(replayedPushes);

  port.postMessage({type: 'audio', pcm: new Float32Array(640)} satisfies WorkletToWorker);
  await until(() => expect(wasm.log.filter((line) => line === `push ${second}`)).toHaveLength(6));
  toWorker({type: 'abort', id});
  wasm.setPushEvents(() => []);
});

test('a language picked: its text is written as it is heard anew, every batch all of it so far after a reset', async() => {
  wasm.setPushEvents((session) => [{type: 'commit', words: [word(`s${session}`)]}]);
  const id = await start('en-ru-uk', ['ru']);
  const first = +newSessions().slice(-1)[0].split(' ')[1];
  const port = ports.get(id)!;
  for(let i = 0; i < 6; ++i) port.postMessage({type: 'audio', pcm: new Float32Array(5120)} satisfies WorkletToWorker);
  await until(() => expect(wasm.log.filter((line) => line === `push ${first}`)).toHaveLength(48));

  let clock = performance.now();
  const now = vi.spyOn(performance, 'now').mockImplementation(() => clock);
  wasm.setPushEvents((session) => {
    clock += 60;
    return [{type: 'commit', words: [word(`s${session}`)]}];
  });
  const from = replies.length;
  toWorker({type: 'setLanguage', id, modelId: 'uz', languages: ['uz-Cyrl']});
  const second = () => +newSessions().slice(-1)[0].split(' ')[1];
  await until(() => expect(wasm.pushCalls.filter((call) => call.session === second())).toHaveLength(6));
  await until(() => expect(mineOf(id, from).filter((reply) => reply.type === 'events').length).toBeGreaterThan(1));
  now.mockRestore();

  const batches = mineOf(id, from).filter((reply) => reply.type === 'events') as Extract<WorkerToPage, {type: 'events'}>[];
  const words = batches.map((batch) => batch.events.flatMap((event) => event.type === 'commit' ? event.words : []).length);
  batches.forEach((batch) => expect(batch.events[0]).toEqual({type: 'reset'}));
  expect(words.length).toBeGreaterThan(2);
  expect(words).toEqual([...words].sort((a, b) => a - b));
  expect(words[0]).toBeLessThan(6);
  expect(words[words.length - 1]).toBe(6);
  toWorker({type: 'abort', id});
  wasm.setPushEvents(() => []);
});

test.each([
  ['an abort', 'abort'],
  ['another language picked', 'setLanguage']
] as const)('a recognition anew for a language picked gives way to %s that comes while it runs', async(_, next) => {
  wasm.setPushEvents((session) => [{type: 'commit', words: [word(`s${session}`)]}]);
  const id = await start('en-ru-uk', ['ru']);
  const first = +newSessions().slice(-1)[0].split(' ')[1];
  const port = ports.get(id)!;
  for(let i = 0; i < 40; ++i) port.postMessage({type: 'audio', pcm: new Float32Array(5120)} satisfies WorkletToWorker);
  await until(() => expect(wasm.log.filter((line) => line === `push ${first}`)).toHaveLength(320));

  let clock = performance.now();
  const now = vi.spyOn(performance, 'now').mockImplementation(() => clock);
  const sessionsBefore = newSessions().length;
  let sent = false;
  wasm.setPushEvents((session) => {
    clock += 60;
    if(!sent) {
      sent = true;
      setTimeout(() => toWorker(next === 'abort' ?
        {type: 'abort', id} :
        {type: 'setLanguage', id, modelId: 'en-ru-uk', languages: ['en']}));
    }
    return [{type: 'commit', words: [word(`s${session}`)]}];
  });
  toWorker({type: 'setLanguage', id, modelId: 'uz', languages: ['uz-Cyrl']});
  await until(() => expect(newSessions().length).toBeGreaterThan(sessionsBefore));
  const second = +newSessions()[sessionsBefore].split(' ')[1];
  if(next === 'setLanguage') {
    await until(() => expect(newSessions().length).toBe(sessionsBefore + 2));
    const third = +newSessions()[sessionsBefore + 1].split(' ')[1];
    await until(() => expect(wasm.pushCalls.filter((call) => call.session === third)).toHaveLength(40));
  } else {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }

  now.mockRestore();
  expect(wasm.pushCalls.filter((call) => call.session === second).length).toBeLessThan(5);
  toWorker({type: 'abort', id});
  wasm.setPushEvents(() => []);
});

test('a language picked while the model of the one picked before still loads: only the latest hears everything again', async() => {
  wasm.setPushEvents((session) => [{type: 'commit', words: [word(`s${session}`)]}]);
  const id = await start('en-ru-uk', ['ru']);
  const first = +newSessions().slice(-1)[0].split(' ')[1];
  const port = ports.get(id)!;
  for(let i = 0; i < 5; ++i) port.postMessage({type: 'audio', pcm: new Float32Array(640)} satisfies WorkletToWorker);
  await until(() => expect(wasm.log.filter((line) => line === `push ${first}`)).toHaveLength(5));

  let release!: () => void;
  Object.assign(modelLoad, {lineId: 'pl', gate: new Promise<void>((resolve) => release = resolve), reached: false});
  const sessionsBefore = newSessions().length;
  toWorker({type: 'setLanguage', id, modelId: 'pl', languages: ['pl']});
  await until(() => expect(modelLoad.reached).toBe(true));
  toWorker({type: 'setLanguage', id, modelId: 'en-ru-uk', languages: ['en']});
  release();
  await until(() => expect(newSessions().slice(sessionsBefore).some((line) => line.endsWith(' en'))).toBe(true));
  const latest = +newSessions().slice(sessionsBefore).find((line) => line.endsWith(' en'))!.split(' ')[1];
  await until(() => expect(wasm.log.filter((line) => line === `push ${latest}`)).toHaveLength(5));
  const superseded = newSessions().slice(sessionsBefore).filter((line) => line.endsWith(' pl')).map((line) => +line.split(' ')[1]);
  expect(wasm.pushCalls.filter((call) => superseded.includes(call.session))).toEqual([]);
  Object.assign(modelLoad, {lineId: '', gate: undefined});
  toWorker({type: 'abort', id});
  wasm.setPushEvents(() => []);
});

test('a language picked that the model in use serves: that model, loaded already, hears everything again — never loaded anew', async() => {
  const other = await start('en-fa');
  const id = await start('en-ru-uk', ['en'], undefined, true);
  const port = ports.get(id)!;
  const first = +newSessions().slice(-1)[0].split(' ')[1];
  for(let i = 0; i < 3; ++i) port.postMessage({type: 'audio', pcm: new Float32Array(640)} satisfies WorkletToWorker);
  await until(() => expect(wasm.log.filter((line) => line === `push ${first}`)).toHaveLength(3));
  const live = new Set(wasm.live);
  const from = wasm.log.length;
  const sessionsBefore = newSessions().length;
  toWorker({type: 'setLanguage', id, modelId: 'en-ru-uk', languages: ['ru']});
  await until(() => expect(newSessions().length).toBe(sessionsBefore + 1));
  const second = +newSessions().slice(-1)[0].split(' ')[1];
  await until(() => expect(wasm.log.filter((line) => line === `push ${second}`)).toHaveLength(3));
  const after = wasm.log.slice(from);
  expect(after.filter((line) => line.startsWith('load ') || line.startsWith('freeModels '))).toEqual([]);
  expect(wasm.live).toEqual(live);
  expect(after.some((line) => line.includes('after its model was freed'))).toBe(false);
  toWorker({type: 'abort', id});
  toWorker({type: 'abort', id: other});
});

test('a language picked whose recognition anew has no words yet: the text shown stays, replaced once its words come (the final decode\'s)', async() => {
  const id = await start('en-ru-uk', ['ru']);
  const first = +newSessions().slice(-1)[0].split(' ')[1];
  wasm.setPushEvents((session) => session === first ? [{type: 'commit', words: [word(`s${session}`)]}] : []);
  const port = ports.get(id)!;
  for(let i = 0; i < 3; ++i) port.postMessage({type: 'audio', pcm: new Float32Array(640)} satisfies WorkletToWorker);
  await until(() => expect(wasm.log.filter((line) => line === `push ${first}`)).toHaveLength(3));

  const from = replies.length;
  const sessionsBefore = newSessions().length;
  toWorker({type: 'setLanguage', id, modelId: 'uz', languages: ['uz-Cyrl']});
  await until(() => expect(newSessions().length).toBe(sessionsBefore + 1));
  const second = +newSessions().slice(-1)[0].split(' ')[1];
  let taken = 0;
  port.onmessage = (event: MessageEvent<{count: number}>) => taken = event.data.count;
  port.postMessage({type: 'audio', pcm: new Float32Array(640)} satisfies WorkletToWorker);
  await until(() => expect(taken).toBe(4));
  expect(wasm.log.filter((line) => line === `push ${second}`)).toHaveLength(4);
  expect(eventsOf(id, from)).toEqual([]);

  wasm.setFinishEvents((session) => session === second ? [{type: 'commit', words: [word('fin')]}] : []);
  port.postMessage({type: 'end'} satisfies WorkletToWorker);
  await until(() => expect(mineOf(id, from)).toContainEqual(expect.objectContaining({type: 'finished'})));
  expect(eventsOf(id, from)).toEqual([{type: 'reset'}, {type: 'commit', words: [word('fin')]}]);
  wasm.setPushEvents(() => []);
  wasm.setFinishEvents(() => []);
});

test('a recognizer that cannot be made anew on a pause: the old one is freed once, never twice', async() => {
  const id = await start('en-ru-uk', ['ru']);
  const first = +newSessions().slice(-1)[0].split(' ')[1];
  const port = ports.get(id)!;
  port.postMessage({type: 'audio', pcm: new Float32Array(640)} satisfies WorkletToWorker);
  await until(() => expect(wasm.log).toContain(`push ${first}`));
  const newSession = vi.spyOn(wasm.asr, 'newSession').mockImplementationOnce(() => {
    throw new Error('out of memory');
  });
  port.postMessage({type: 'pause'} satisfies WorkletToWorker);
  await until(() => expect(replies).toContainEqual(expect.objectContaining({type: 'error', id})));
  await new Promise((resolve) => setTimeout(resolve, 10));
  expect(wasm.log.filter((line) => line === `freeSession ${first}`)).toHaveLength(1);
  newSession.mockRestore();
});

describe('what a session keeps of what it heard, for a recognition anew', () => {
  const finalWord = (text: string) => ({text, start: 0, end: 0});
  async function heardAgain(pieces: Float32Array[], keepHeard?: boolean) {
    wasm.setPushEvents((session) => [{type: 'commit', words: [finalWord(`w${session}`)]}]);
    wasm.setFinishEvents((session) => [{type: 'commit', words: [finalWord(`last${session}`)]}]);
    const id = await start('en-ru-uk', ['ru'], undefined, keepHeard);
    const first = +newSessions().slice(-1)[0].split(' ')[1];
    const port = ports.get(id)!;
    pieces.forEach((pcm) => port.postMessage({type: 'audio', pcm} satisfies WorkletToWorker));
    const samples = pieces.reduce((sum, pcm) => sum + pcm.length, 0);
    await until(() => expect(wasm.pushCalls.filter((call) => call.session === first).reduce((sum, call) => sum + call.samples, 0)).toBe(samples));
    const from = replies.length;
    const sessionsBefore = newSessions().length;
    toWorker({type: 'setLanguage', id, modelId: 'uz', languages: ['uz-Cyrl']});
    await until(() => expect(newSessions().length).toBe(sessionsBefore + 1));
    const second = +newSessions().slice(-1)[0].split(' ')[1];
    let taken = 0;
    port.onmessage = (event: MessageEvent<{count: number}>) => taken = event.data.count;
    port.postMessage({type: 'audio', pcm: new Float32Array(640)} satisfies WorkletToWorker);
    await until(() => expect(taken).toBe(pieces.length + 1));
    const events = eventsOf(id, from);
    toWorker({type: 'abort', id});
    wasm.setPushEvents(() => []);
    wasm.setFinishEvents(() => []);
    return {
      replayed: wasm.log.filter((line) => line === `push ${second}`).length - 1,
      reset: events.some((event) => event.type === 'reset'),
      finished: events.some((event) => event.type === 'commit' && event.words.some((word) => word.text === `last${first}`))
    };
  }

  test('a session no move can come to keeps nothing: a pick applies from then on, the words written staying', async() => {
    expect(await heardAgain([new Float32Array(640), new Float32Array(640)], false))
    .toEqual({replayed: 0, reset: false, finished: true});
  });

  test('all of it kept: the pick hears it all again, its text in place of what was written', async() => {
    expect(await heardAgain([new Float32Array(640), new Float32Array(640)]))
    .toMatchObject({replayed: 2, reset: true});
  });

  test('past the 10 minutes kept: nothing is heard again, every word written stays, the pick applies from then on', async() => {
    const half = 16000 * 60 * 5;
    expect(await heardAgain([new Float32Array(half), new Float32Array(half), new Float32Array(640)]))
    .toEqual({replayed: 0, reset: false, finished: true});
  });
});

const word = (text: string) => ({text, start: 0, end: 0});
function pieces(quiet: number, loud: number) {
  const out: Float32Array[] = [];
  for(let i = 0; i < quiet + loud; ++i) {
    const pcm = new Float32Array(640);
    if(i >= quiet) for(let j = 0; j < pcm.length; ++j) pcm[j] = 0.3 * Math.sin((i * 640 + j) / 5);
    out.push(pcm);
  }

  return out;
}

const mineOf = (id: number, from: number) => replies.slice(from).filter((reply) => reply.id === id);
const eventsOf = (id: number, from: number) => mineOf(id, from).flatMap((reply) => reply.type === 'events' ? reply.events : []);

test('a pause makes the text so far final, and what is heard after it goes to a recognizer started anew, appended', async() => {
  wasm.setPushEvents((session) => [{type: 'partial', open: [word(`p${session}`)], tail: []}]);
  wasm.setFinishEvents((session) => [{type: 'commit', words: [word(`final${session}`)]}, {type: 'partial', open: [], tail: []}]);
  const id = await startWithOptions({modelId: 'en-ru-uk', languages: ['ru'], beam: 2});
  const from = replies.length;
  const first = +newSessions().slice(-1)[0].split(' ')[1];
  const port = ports.get(id)!;
  for(let i = 0; i < 3; ++i) port.postMessage({type: 'audio', pcm: new Float32Array(640)} satisfies WorkletToWorker);
  port.postMessage({type: 'pause'} satisfies WorkletToWorker);
  for(let i = 0; i < 2; ++i) port.postMessage({type: 'audio', pcm: new Float32Array(640)} satisfies WorkletToWorker);
  await until(() => expect(newSessions().slice(-1)[0]).not.toContain(`newSession ${first} `));
  const [line] = newSessions().slice(-1);
  const second = +line.split(' ')[1];
  for(const handle of [first, second]) expect(wasm.decodings.get(handle)).toEqual({beam: 2, lowCpu: true});
  expect(line.split(' ')[2]).toBe('ru');
  await until(() => expect(wasm.log.filter((entry) => entry === `push ${second}`)).toHaveLength(2));

  const order = wasm.log.filter((entry) => entry.endsWith(` ${first}`) || entry.endsWith(` ${second}`));
  expect(order.slice(-7)).toEqual([
    `push ${first}`, `push ${first}`, `push ${first}`, `finish ${first}`, `freeSession ${first}`, `push ${second}`, `push ${second}`
  ]);
  expect(wasm.log.indexOf(`finish ${first}`)).toBeLessThan(wasm.log.indexOf(line));
  expect(wasm.log.indexOf(`freeSession ${first}`)).toBeLessThan(wasm.log.indexOf(`push ${second}`));
  expect(eventsOf(id, from)).toContainEqual({type: 'commit', words: [word(`final${first}`)]});
  toWorker({type: 'abort', id});
  wasm.setPushEvents(() => []);
  wasm.setFinishEvents(() => []);
});

test('word times run on across a pause, and from the start again when everything heard is recognized anew', async() => {
  wasm.setPushEvents(() => [{type: 'commit', words: [{text: 'w', start: 0.1, end: 0.2}]}]);
  wasm.setFinishEvents(() => []);
  const id = await start('en-ru-uk', ['ru']);
  const port = ports.get(id)!;
  let from = replies.length;
  const starts = () => eventsOf(id, from).flatMap((event) => event.type === 'commit' ? event.words.map((word) => word.start) : []);
  for(let i = 0; i < 3; ++i) port.postMessage({type: 'audio', pcm: new Float32Array(8000)} satisfies WorkletToWorker);
  port.postMessage({type: 'pause'} satisfies WorkletToWorker);
  port.postMessage({type: 'audio', pcm: new Float32Array(8000)} satisfies WorkletToWorker);
  await until(() => expect(starts()).toHaveLength(4));
  expect(starts().map((start) => +start.toFixed(6))).toEqual([0.1, 0.1, 0.1, 1.6]);

  from = replies.length;
  toWorker({type: 'setLanguage', id, modelId: 'uz', languages: ['uz-Cyrl']});
  await until(() => expect(starts()).toHaveLength(4));
  expect(eventsOf(id, from)[0]).toEqual({type: 'reset'});
  expect(starts().map((start) => +start.toFixed(6))).toEqual([0.1, 0.1, 0.1, 1.6]);
  toWorker({type: 'abort', id});
  wasm.setPushEvents(() => []);
});

test('Automatic: past 10 s of speech a pause still checks, and a move then recognizes everything again, replacing all the text', async() => {
  wasm.setPushEvents((session) => [{type: 'commit', words: [word(`s${session}`)]}]);
  wasm.lid.answers = [['uz', 0.9], ['uz', 0.5], ['uz', 0.5], ['uz', 0.5], ['ru', 0.85]];
  wasm.lid.allowed = [];
  const id = await start('en-ru-uk', ['ru', 'uz-Cyrl'], {modelIds: ['en-ru-uk', 'uz'], candidates: ['ru', 'uz'], allowed: ['ru', 'uz', 'en']});
  const from = replies.length;
  const port = ports.get(id)!;
  const audio = [...pieces(50, 300), ...pieces(75, 0)];
  audio.forEach((pcm) => port.postMessage({type: 'audio', pcm} satisfies WorkletToWorker));
  await vi.waitFor(() => expect(wasm.lid.allowed.length).toBe(5), {timeout: 5000});
  port.postMessage({type: 'end'} satisfies WorkletToWorker);
  await until(() => expect(mineOf(id, from)).toContainEqual(expect.objectContaining({type: 'finished', id})));

  expect(mineOf(id, from).filter((reply) => reply.type === 'language')).toEqual([
    {type: 'language', id, lang: 'uz'},
    {type: 'language', id, lang: 'ru'}
  ]);
  const ruSession = +newSessions().slice(-1)[0].split(' ')[1];
  expect(newSessions().slice(-1)[0].split(' ')[2]).toBe('ru');
  expect(wasm.log.filter((entry) => entry === `push ${ruSession}`)).toHaveLength(audio.length);
  const batches = mineOf(id, from).filter((reply) => reply.type === 'events') as Extract<WorkerToPage, {type: 'events'}>[];
  const resetBatch = batches.filter((batch) => batch.events[0].type === 'reset').pop();
  expect(resetBatch).toBeDefined();
  const words = resetBatch!.events.flatMap((event) => event.type === 'commit' ? event.words.map((word) => word.text) : []);
  expect(new Set(words)).toEqual(new Set([`s${ruSession}`]));
  const before = batches.slice(0, batches.indexOf(resetBatch!)).flatMap((batch) => batch.events);
  expect(before.some((event) => event.type === 'commit' && event.words.some((word) => word.text !== `s${ruSession}`))).toBe(true);
  wasm.setPushEvents(() => []);
});

test('Automatic: a verdict of the language it started in confirms it, nothing recognized anew; a later one under .80 changes nothing', async() => {
  wasm.setPushEvents((session) => [{type: 'commit', words: [word(`s${session}`)]}]);
  wasm.lid.answers = [['ru', 0.9], ['uk', 0.79], ['uk', 0.75], ['uk', 0.4]];
  wasm.lid.allowed = [];
  const id = await start('en-ru-uk', ['ru', 'en', 'uk'], {modelIds: ['en-ru-uk'], candidates: ['en'], allowed: ['en', 'ru', 'uk']});
  const from = replies.length;
  const sessionsBefore = newSessions().length;
  const port = ports.get(id)!;
  const audio = pieces(50, 300);
  audio.forEach((pcm) => port.postMessage({type: 'audio', pcm} satisfies WorkletToWorker));
  await vi.waitFor(() => expect(wasm.lid.allowed.length).toBe(4), {timeout: 5000});
  port.postMessage({type: 'end'} satisfies WorkletToWorker);
  await until(() => expect(mineOf(id, from)).toContainEqual(expect.objectContaining({type: 'finished', id})));

  expect(mineOf(id, from).filter((reply) => reply.type === 'language')).toEqual([{type: 'language', id, lang: 'ru'}]);
  const [line] = newSessions().slice(-1);
  expect(newSessions().length).toBe(sessionsBefore);
  expect(line.split(' ').slice(2)).toEqual(['ru']);
  expect(wasm.log.filter((entry) => entry === `push ${line.split(' ')[1]}`)).toHaveLength(audio.length);
  expect(eventsOf(id, from).some((event) => event.type === 'reset')).toBe(false);
  wasm.setPushEvents(() => []);
});

test('Automatic: stopped before any sure verdict, one verdict on all that was heard moves it, everything recognized again', async() => {
  wasm.lid.answers = [['uk', 0.8], ['uk', 0.8], ['uk', 0.65]];
  wasm.lid.allowed = [];
  const id = await start('en-ru-uk', ['en', 'ru', 'uk'], {modelIds: ['en-ru-uk'], candidates: ['en'], allowed: ['en', 'ru', 'uk']});
  const from = replies.length;
  const port = ports.get(id)!;
  const audio = pieces(50, 38);
  audio.forEach((pcm) => port.postMessage({type: 'audio', pcm} satisfies WorkletToWorker));
  port.postMessage({type: 'end'} satisfies WorkletToWorker);
  await until(() => expect(mineOf(id, from)).toContainEqual(expect.objectContaining({type: 'finished', id})));

  expect(wasm.lid.allowed).toHaveLength(3);
  expect(mineOf(id, from).filter((reply) => reply.type === 'language')).toEqual([{type: 'language', id, lang: 'uk'}]);
  const [startLine, ukLine] = newSessions().slice(-2);
  expect([startLine, ukLine].map((line) => line.split(' ')[2])).toEqual(['en', 'uk']);
  expect(wasm.log.filter((entry) => entry === `push ${ukLine.split(' ')[1]}`)).toHaveLength(audio.length);
});

async function recognizeFile(options: TinyAsrDecodeOptions, pcm: Float32Array) {
  const id = ++lastId;
  const from = replies.length;
  toWorker({type: 'file', id, options, key: id, pcm});
  await until(() => expect(mineOf(id, from).some((reply) => reply.type === 'fileDone' || reply.type === 'fileError')).toBe(true));
  return mineOf(id, from);
}

const filePcm = () => {
  const audio = pieces(50, 75);
  const pcm = new Float32Array(audio.length * 640);
  audio.forEach((piece, i) => pcm.set(piece, i * 640));
  return pcm;
};

test('a file: tinylid on its speech picks the model and the variant given, then its pieces\' words as they come', async() => {
  wasm.lid.answers = [['uz', 0.9]];
  wasm.lid.allowed = [];
  wasm.file.pieces = [[word('Salom'), word('')], [], [word('dunyo.')]];
  wasm.file.language = 'uz-Cyrl';
  const pcm = filePcm();
  const replies = await recognizeFile({
    modelId: 'en-ru-uk',
    languages: ['ru', 'uz-Cyrl'],
    lid: {modelIds: ['en-ru-uk', 'uz'], candidates: ['ru', 'uz'], allowed: ['ru', 'uz', 'en']}
  }, pcm);
  expect(wasm.lid.allowed).toEqual([['ru', 'uz', 'en']]);
  const handle = +newFiles().pop()!.split(' ')[1];
  expect(wasm.log).toContain(`newFile ${handle} uz-Cyrl ${pcm.length}`);
  const id = replies[0].id;
  expect(replies.filter((reply) => reply.type !== 'busy')).toEqual([
    {type: 'language', id, lang: 'uz'},
    {type: 'fileWords', id, words: [word('Salom')]},
    {type: 'progress', id},
    {type: 'fileWords', id, words: [word('dunyo.')]},
    {type: 'fileDone', id, language: 'uz-Cyrl', autoBeam: expect.any(Number)}
  ]);
  expect(wasm.log).toContain(`freeFile ${handle}`);
});

test('a file whose tinylid check throws: recognized in the model given at once, never left waiting', async() => {
  wasm.lid.fails = true;
  wasm.file.pieces = [[word('Privet.')]];
  wasm.file.language = 'ru';
  try {
    const replies = await recognizeFile({
      modelId: 'en-ru-uk',
      languages: ['ru', 'uk', 'uz-Cyrl'],
      lid: {modelIds: ['en-ru-uk', 'uz'], candidates: ['ru', 'uk', 'uz'], allowed: ['ru', 'uk', 'uz', 'en']}
    }, filePcm());
    expect(newFiles().pop()).toMatch(/^newFile \d+ ru /);
    expect(replies.pop()).toMatchObject({type: 'fileDone'});
  } finally {
    wasm.lid.fails = false;
  }
});

test('Automatic, tinylid\'s check throws while it listens: the session goes on in its language, all its audio heard, and finishes', async() => {
  wasm.lid.fails = true;
  try {
    const id = await start('en-ru-uk', ['ru', 'en'], {modelIds: ['en-ru-uk'], candidates: ['ru'], allowed: ['ru', 'en']});
    const from = replies.length;
    const port = ports.get(id)!;
    const audio = pieces(50, 38);
    audio.slice(0, 50).forEach((pcm) => port.postMessage({type: 'audio', pcm} satisfies WorkletToWorker));
    await new Promise((resolve) => setTimeout(resolve, 50));
    audio.slice(50).forEach((pcm) => port.postMessage({type: 'audio', pcm} satisfies WorkletToWorker));
    port.postMessage({type: 'end'} satisfies WorkletToWorker);
    await until(() => expect(mineOf(id, from)).toContainEqual(expect.objectContaining({type: 'finished', id})));
    expect(mineOf(id, from).filter((reply) => reply.type === 'error' || reply.type === 'language')).toEqual([]);
    const handle = +newSessions().slice(-1)[0].split(' ')[1];
    expect(wasm.log.filter((entry) => entry === `push ${handle}`)).toHaveLength(audio.length);
  } finally {
    wasm.lid.fails = false;
  }
});

test('Automatic, tinylid stops answering: Stop waits for its verdict a while only, then the last words are decoded in the language it is in', async() => {
  lidSilent.on = true;
  try {
    const id = await start('en-ru-uk', ['ru', 'en'], {modelIds: ['en-ru-uk'], candidates: ['ru'], allowed: ['ru', 'en']});
    const handle = +newSessions().slice(-1)[0].split(' ')[1];
    const from = replies.length;
    const port = ports.get(id)!;
    pieces(5, 5).forEach((pcm) => port.postMessage({type: 'audio', pcm} satisfies WorkletToWorker));
    port.postMessage({type: 'end'} satisfies WorkletToWorker);
    await vi.waitFor(() => expect(mineOf(id, from)).toContainEqual(expect.objectContaining({type: 'finished', id})), {timeout: 5000});
    expect(wasm.log).toContain(`finish ${handle}`);
    expect(mineOf(id, from).filter((reply) => reply.type === 'error')).toEqual([]);
  } finally {
    lidSilent.on = false;
  }
});

test('a file with no language to tell: the model and language given', async() => {
  wasm.file.pieces = [[word('Hello.')]];
  const replies = await recognizeFile({modelId: 'en-fa', languages: ['fa']}, filePcm());
  expect(newFiles().pop()).toMatch(/^newFile \d+ fa \d+$/);
  expect(replies.pop()).toMatchObject({type: 'fileDone'});
});

test('a segment too short for detection uses only the planned language of a multilingual pack', async() => {
  wasm.file.pieces = [[word('Да.')]];
  const replies = await recognizeFile({
    modelId: 'en-ru-uk',
    languages: ['ru', 'en', 'uk'],
    lid: {modelIds: ['en-ru-uk'], candidates: ['ru', 'en', 'uk']}
  }, filePcm().subarray(0, 3200));
  expect(newFiles().pop()).toMatch(/^newFile \d+ ru 3200$/);
  expect(replies.pop()).toMatchObject({type: 'fileDone'});
});

test('a short remnant after trimming: a confident answer on the original clip overrides the planned language', async() => {
  const pcm = new Float32Array(4 * 16000);
  pcm.fill(0.25, 4800, 5280);
  wasm.lid.answers = [['en', 0.81]];
  wasm.file.pieces = [[word('Hello.')]];
  const replies = await recognizeFile({
    modelId: 'en-ru-uk',
    languages: ['ru', 'en'],
    lid: {modelIds: ['en-ru-uk'], candidates: ['ru', 'en']}
  }, pcm);
  expect(newFiles().pop()).toMatch(/^newFile \d+ en 64000$/);
  expect(replies[0]).toMatchObject({type: 'language', lang: 'en'});
});

test('a weak file verdict can be corrected on the original audio, but only within the selection', async() => {
  const options = {
    modelId: 'en-ru-uk',
    languages: ['ru', 'en'],
    lid: {modelIds: ['en-ru-uk'], candidates: ['ru', 'en']}
  };
  wasm.file.pieces = [[word('Hello.')]];
  wasm.lid.answers = [['ru', 0.55], ['en', 0.9], ['ru', 0.55], ['uk', 0.9]];
  const corrected = await recognizeFile(options, filePcm());
  expect(corrected[0]).toMatchObject({type: 'language', lang: 'en'});
  const weak = await recognizeFile(options, filePcm());
  expect(weak.some((reply) => reply.type === 'language')).toBe(false);
  expect(newFiles().slice(-2).map((line) => line.split(' ')[2]))
  .toEqual(['en', 'ru']);
});

test('a video keeps the previous confirmed language and its variant until there is a confident change', async() => {
  const options = {
    modelId: 'en-ru-uk',
    languages: ['ru', 'uz-Cyrl'],
    lid: {modelIds: ['en-ru-uk', 'uz'], candidates: ['ru', 'uz']},
    previousLanguage: 'uz'
  };
  wasm.file.pieces = [[word('a')]];
  wasm.lid.answers = [['ru', 0.55], ['ru', 0.9]];
  const short = await recognizeFile(options, new Float32Array(3200));
  expect(short.some((reply) => reply.type === 'language')).toBe(false);
  const unsure = await recognizeFile(options, filePcm());
  expect(unsure.some((reply) => reply.type === 'language')).toBe(false);
  const sure = await recognizeFile(options, filePcm());
  expect(sure[0]).toMatchObject({type: 'language', lang: 'ru'});
  expect(newFiles().slice(-3).map((line) => line.split(' ')[2]))
  .toEqual(['uz-Cyrl', 'uz-Cyrl', 'ru']);
});

test('a file in a language no model given writes: unsupported, nothing recognized', async() => {
  wasm.lid.answers = [['fr', 0.9]];
  const files = newFiles().length;
  const replies = await recognizeFile({
    modelId: 'en-ru-uk',
    languages: ['ru'],
    lid: {modelIds: ['en-ru-uk'], candidates: ['ru'], allowed: ['ru', 'en']}
  }, filePcm());
  expect(replies.pop()).toMatchObject({type: 'fileError', error: 'unsupported-language'});
  expect(newFiles()).toHaveLength(files);
});

test('a file with no words in it: no speech', async() => {
  wasm.file.pieces = [[word('')], []];
  const replies = await recognizeFile({modelId: 'en-ru-uk', languages: ['en']}, filePcm());
  expect(replies.pop()).toMatchObject({type: 'fileError', error: 'no-speech'});
  const handle = +newFiles().pop()!.split(' ')[1];
  expect(wasm.log).toContain(`freeFile ${handle}`);
});

test('automatic decoding adjusts the next file to the time taken; a manual choice overrides it without retraining it', async() => {
  wasm.file.pieces = [[word('hello')]];
  const options = {modelId: 'en-ru-uk', languages: ['en']};
  const clock = vi.spyOn(performance, 'now');
  try {
    for(const [elapsed, beam, next] of [[2500, undefined, 1], [500, undefined, 4], [3000, 2, undefined], [500, undefined, 4]] as const) {
      clock.mockReturnValueOnce(0).mockReturnValue(elapsed);
      const replies = await recognizeFile({...options, beam}, filePcm());
      expect(replies.pop()).toMatchObject({type: 'fileDone', autoBeam: next});
    }
    expect(wasm.file.beams.slice(-3)).toEqual([1, 2, 4]);
  } finally {
    clock.mockRestore();
  }
});

test('a file aborted between its pieces stops there, and is freed', async() => {
  wasm.file.pieces = Array.from({length: 50}, (_, i) => [word(`w${i}`)]);
  const id = ++lastId;
  const from = replies.length;
  toWorker({type: 'file', id, options: {modelId: 'en-ru-uk', languages: ['en']}, key: id, pcm: filePcm()});
  await until(() => expect(mineOf(id, from).some((reply) => reply.type === 'fileWords')).toBe(true));
  toWorker({type: 'abort', id});
  const handle = +newFiles().pop()!.split(' ')[1];
  await until(() => expect(wasm.log).toContain(`freeFile ${handle}`));
  const nexts = wasm.log.filter((entry) => entry === `fileNext ${handle}`).length;
  expect(nexts).toBeLessThan(50);
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(wasm.log.filter((entry) => entry === `fileNext ${handle}`)).toHaveLength(nexts);
  expect(mineOf(id, from).some((reply) => reply.type === 'fileDone' || reply.type === 'fileError')).toBe(false);
});

test('a file run again comes without its audio: the worker kept it; once let go, a run without it fails', async() => {
  wasm.file.pieces = [[word('one')]];
  const key = 9001;
  const run = async(pcm?: Float32Array) => {
    const id = ++lastId;
    const from = replies.length;
    toWorker({type: 'file', id, options: {modelId: 'en-ru-uk', languages: ['en']}, key, pcm});
    await until(() => expect(mineOf(id, from).some((reply) => reply.type === 'fileDone' || reply.type === 'fileError')).toBe(true));
    return mineOf(id, from);
  };
  expect((await run(filePcm())).map((reply) => reply.type)).toContain('fileDone');
  expect((await run()).map((reply) => reply.type)).toContain('fileDone');
  toWorker({type: 'fileRelease', key});
  expect(await run()).toContainEqual(expect.objectContaining({type: 'fileError', error: 'engine'}));
});

test('after an update the next session loads the new document; a session on the old one finishes on it, and it goes after', async() => {
  const loads = () => wasm.log.filter((line) => line.startsWith('load '));
  const first = await start('fr-de', ['fr']);
  const loadsBefore = loads().length;
  const liveBefore = new Set(wasm.live);
  servedDocuments['fr-de'] = '2';
  try {
    const second = await start('fr-de', ['fr']);
    expect(loads()).toHaveLength(loadsBefore + 1);
    const [fresh] = [...wasm.live].filter((models) => !liveBefore.has(models));
    const pushes = () => wasm.log.filter((line) => line.startsWith('push ')).length;
    const pushed = pushes();
    ports.get(first)!.postMessage({type: 'audio', pcm: new Float32Array(640)} satisfies WorkletToWorker);
    await until(() => expect(pushes()).toBe(pushed + 1));
    expect(wasm.log.some((line) => line.includes('after its model was freed'))).toBe(false);

    expect(wasm.live.size).toBe(liveBefore.size + 1);

    toWorker({type: 'abort', id: first});
    await until(() => expect(wasm.live.size).toBe(liveBefore.size));
    expect(wasm.live.has(fresh)).toBe(true);
    toWorker({type: 'abort', id: second});
  } finally {
    delete servedDocuments['fr-de'];
  }
});

test('an update of the VAD alone: the next session loads the model anew with it; the one before finishes on the old one', async() => {
  const loads = () => wasm.log.filter((line) => line.startsWith('load '));
  const first = await start('fr-de', ['fr']);
  const loadsBefore = loads().length;
  const liveBefore = new Set(wasm.live);
  servedDocuments['silero-vad'] = '2';
  try {
    const second = await start('fr-de', ['fr']);
    expect(loads()).toHaveLength(loadsBefore + 1);
    expect(wasm.live.size).toBe(liveBefore.size + 1);

    toWorker({type: 'abort', id: first});
    await until(() => expect(wasm.live.size).toBe(liveBefore.size));
    toWorker({type: 'abort', id: second});
  } finally {
    delete servedDocuments['silero-vad'];
  }
});

test('warmed before a session, the model is there when it starts: not loaded again', async() => {
  const loads = () => wasm.log.filter((line) => line.startsWith('load '));
  toWorker({type: 'abort', id: await start('en-fa')});
  const before = loads().length;
  toWorker({type: 'warm', modelId: 'uz', lid: false});
  await until(() => expect(loads()).toHaveLength(before + 1));
  const id = await start('uz', ['uz']);
  expect(loads()).toHaveLength(before + 1);
  toWorker({type: 'abort', id});
});

test('a backlog goes into the recognizer joined, 320 ms at most at a time; every piece is acknowledged', async() => {
  const id = await start('en-ru-uk', ['en']);
  const handle = +newSessions().slice(-1)[0].split(' ')[1];
  const port = ports.get(id)!;
  let taken = 0;
  port.onmessage = (event: MessageEvent<{count: number}>) => taken = event.data.count;
  for(let i = 0; i < 75; ++i) port.postMessage({type: 'audio', pcm: new Float32Array(640)} satisfies WorkletToWorker);
  await until(() => expect(taken).toBe(75));
  const calls = wasm.pushCalls.filter((call) => call.session === handle);
  expect(calls.reduce((sum, call) => sum + call.samples, 0)).toBe(75 * 640);
  calls.forEach((call) => expect(call.samples).toBeLessThanOrEqual(5120));
  expect(calls.length).toBeLessThan(75);

  port.postMessage({type: 'audio', pcm: new Float32Array(640)} satisfies WorkletToWorker);
  await until(() => expect(taken).toBe(76));
  expect(wasm.pushCalls.filter((call) => call.session === handle).pop()?.samples).toBe(640);
  toWorker({type: 'abort', id});
});

describe('a model that does not load: only the file at fault is deleted', () => {
  let failing = 0;
  async function failedStart(where: 'alloc' | 'load', err: Error) {
    const modelId = `broken-${++failing}`;
    const {deleteInstalledFile} = await import('@lib/dictation/tinyasr/modelStore');
    vi.mocked(deleteInstalledFile).mockClear();
    vi.spyOn(wasm.asr, where).mockImplementationOnce(() => {
      throw err;
    });
    const id = ++lastId;
    const channel = new MessageChannel();
    ports.set(id, channel.port1);
    toWorker({type: 'start', id, options: {modelId, languages: ['en']}, audio: channel.port2});
    await until(() => expect(replies).toContainEqual(expect.objectContaining({type: 'error', id})));
    return {modelId, error: replies.find((reply) => reply.type === 'error' && reply.id === id), deleted: vi.mocked(deleteInstalledFile).mock.calls};
  }

  test('a pack tinyasr turns down is deleted', async() => {
    const {modelId, error, deleted} = await failedStart('load', new Error('model file: truncated'));
    expect(error).toMatchObject({error: 'model'});
    expect(deleted).toEqual([[modelId, '1']]);
  });

  test('a VAD tinyasr turns down is deleted, the pack kept', async() => {
    const {error, deleted} = await failedStart('load', new Error('silero_vad.onnx: weights not found (Silero VAD v5 or v6 expected)'));
    expect(error).toMatchObject({error: 'model'});
    expect(deleted).toEqual([['silero-vad', '1']]);
  });

  test('no memory for it deletes nothing: an engine failure', async() => {
    const {error, deleted} = await failedStart('alloc', new Error('tinyasr: no memory for 1000 bytes'));
    expect(error).toMatchObject({error: 'engine'});
    expect(deleted).toEqual([]);
  });
});

test('a backlog stops being decoded once the dictation is cancelled: the worker takes its messages between the pieces', async() => {
  const id = await start('en-ru-uk', ['en']);
  const handle = +newSessions().slice(-1)[0].split(' ')[1];
  const port = ports.get(id)!;
  const pushes = () => wasm.pushCalls.filter((call) => call.session === handle).length;
  let cancelled = false;
  wasm.setPushEvents(() => {
    const until = performance.now() + 5;
    while(performance.now() < until);
    if(!cancelled) {
      cancelled = true;
      setTimeout(() => toWorker({type: 'abort', id}));
    }

    return [];
  });
  const pieces = Array.from({length: 200}, () => ({type: 'audio', pcm: new Float32Array(5120)} satisfies WorkletToWorker));
  for(const piece of pieces) port.postMessage(piece);
  await vi.waitFor(() => expect(wasm.log).toContain(`freeSession ${handle}`), {timeout: 5000});
  wasm.setPushEvents(() => []);
  expect(pushes()).toBeLessThan(100);
});

test('Automatic: the recognition never waits for tinylid to load; its verdict applies once it comes', async() => {
  wasm.setPushEvents((session) => [{type: 'commit', words: [word(`s${session}`)]}]);
  wasm.lid.answers = [['uk', 0.9]];
  wasm.lid.allowed = [];
  servedDocuments.tinylid = '2';
  let open!: () => void;
  lidLoad.gate = new Promise<void>((resolve) => open = resolve);
  const id = await start('en-ru-uk', ['en', 'ru', 'uk'], {modelIds: ['en-ru-uk'], candidates: ['en'], allowed: ['en', 'ru', 'uk']});
  const from = replies.length;
  const handle = +newSessions().slice(-1)[0].split(' ')[1];
  const port = ports.get(id)!;
  const audio = pieces(50, 50);
  audio.forEach((pcm) => port.postMessage({type: 'audio', pcm} satisfies WorkletToWorker));
  await until(() => expect(wasm.log.filter((line) => line === `push ${handle}`)).toHaveLength(audio.length));
  expect(eventsOf(id, from).some((event) => event.type === 'commit' && event.words[0]?.text === `s${handle}`)).toBe(true);
  expect(wasm.lid.allowed).toHaveLength(0);

  open();
  await until(() => expect(mineOf(id, from)).toContainEqual({type: 'language', id, lang: 'uk'}));
  await until(() => expect(newSessions().slice(-1)[0].split(' ')[2]).toBe('uk'));
  toWorker({type: 'abort', id});
  lidLoad.gate = undefined;
  delete servedDocuments.tinylid;
  wasm.setPushEvents(() => []);
});

test('Automatic: Stop while tinylid still loads waits for it a while only; the session finishes in its language, its last words decoded', async() => {
  wasm.setFinishEvents((session) => [{type: 'commit', words: [word(`last${session}`)]}]);
  wasm.lid.allowed = [];
  servedDocuments.tinylid = '3';
  lidLoad.gate = new Promise<void>(() => {});
  const id = await start('en-ru-uk', ['en', 'ru', 'uk'], {modelIds: ['en-ru-uk'], candidates: ['en'], allowed: ['en', 'ru', 'uk']});
  const from = replies.length;
  const handle = +newSessions().slice(-1)[0].split(' ')[1];
  const port = ports.get(id)!;
  pieces(5, 20).forEach((pcm) => port.postMessage({type: 'audio', pcm} satisfies WorkletToWorker));
  port.postMessage({type: 'end'} satisfies WorkletToWorker);
  await vi.waitFor(() => expect(mineOf(id, from)).toContainEqual(expect.objectContaining({type: 'finished', id})), {timeout: 4000});
  expect(wasm.log).toContain(`finish ${handle}`);
  expect(eventsOf(id, from).some((event) => event.type === 'commit' && event.words[0]?.text === `last${handle}`)).toBe(true);
  expect(mineOf(id, from).filter((reply) => reply.type === 'language')).toEqual([]);
  lidLoad.gate = undefined;
  delete servedDocuments.tinylid;
  wasm.setFinishEvents(() => []);
});

test('Automatic: a language picked while it listens ends tinylid for the session; nothing it would say moves it again', async() => {
  wasm.lid.answers = [['uk', 0.95], ['uk', 0.95], ['uk', 0.95], ['uk', 0.95]];
  wasm.lid.allowed = [];
  const id = await start('en-ru-uk', ['en', 'ru', 'uk'], {modelIds: ['en-ru-uk'], candidates: ['en'], allowed: ['en', 'ru', 'uk']});
  const from = replies.length;
  const port = ports.get(id)!;
  toWorker({type: 'setLanguage', id, modelId: 'en-ru-uk', languages: ['ru']});
  let taken = 0;
  port.onmessage = (event: MessageEvent<{count: number}>) => taken = event.data.count;
  const audio = pieces(50, 100);
  audio.forEach((pcm) => port.postMessage({type: 'audio', pcm} satisfies WorkletToWorker));
  await until(() => expect(taken).toBe(audio.length));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(wasm.lid.allowed).toHaveLength(0);
  expect(mineOf(id, from).filter((reply) => reply.type === 'language')).toEqual([]);
  expect(newSessions().slice(-1)[0].split(' ')[2]).toBe('ru');
  toWorker({type: 'abort', id});
});

test('Automatic, tinylid\'s model still downloading: the recognition goes on without it; it joins once the model comes, hearing what waited', async() => {
  wasm.setPushEvents((session) => [{type: 'commit', words: [word(`s${session}`)]}]);
  wasm.lid.answers = [['uk', 0.9]];
  wasm.lid.allowed = [];
  const lid = {modelIds: ['en-ru-uk'], candidates: ['en'], allowed: ['en', 'ru', 'uk']};
  const id = await start('en-ru-uk', ['en', 'ru', 'uk'], lid, undefined, true);
  const from = replies.length;
  const handle = +newSessions().slice(-1)[0].split(' ')[1];
  expect(newSessions().slice(-1)[0].split(' ')[2]).toBe('en');
  const port = ports.get(id)!;
  const audio = pieces(50, 50);
  audio.forEach((pcm) => port.postMessage({type: 'audio', pcm} satisfies WorkletToWorker));
  await until(() => expect(wasm.log.filter((line) => line === `push ${handle}`)).toHaveLength(audio.length));
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(wasm.lid.allowed).toHaveLength(0);
  expect(mineOf(id, from).filter((reply) => reply.type === 'language')).toEqual([]);

  toWorker({type: 'lidArrived', id, ok: true});
  await until(() => expect(mineOf(id, from)).toContainEqual({type: 'language', id, lang: 'uk'}));
  await until(() => expect(newSessions().slice(-1)[0].split(' ')[2]).toBe('uk'));
  toWorker({type: 'abort', id});
  wasm.setPushEvents(() => []);
});

test('Automatic, tinylid\'s model did not come: no detection this session, and its stop waits for none', async() => {
  wasm.lid.answers = [['uk', 0.95]];
  wasm.lid.allowed = [];
  const lid = {modelIds: ['en-ru-uk'], candidates: ['en'], allowed: ['en', 'ru', 'uk']};
  const id = await start('en-ru-uk', ['en', 'ru', 'uk'], lid, undefined, true);
  const from = replies.length;
  const port = ports.get(id)!;
  pieces(50, 50).forEach((pcm) => port.postMessage({type: 'audio', pcm} satisfies WorkletToWorker));
  toWorker({type: 'lidArrived', id, ok: false});
  port.postMessage({type: 'end'} satisfies WorkletToWorker);
  await until(() => expect(mineOf(id, from)).toContainEqual(expect.objectContaining({type: 'finished', id})));
  expect(wasm.lid.allowed).toHaveLength(0);
  expect(mineOf(id, from).filter((reply) => reply.type === 'language')).toEqual([]);
  expect(newSessions().slice(-1)[0].split(' ')[2]).toBe('en');
});

test('Automatic, stopped while tinylid\'s model is still downloading: it finishes in its language, waiting for no verdict', async() => {
  wasm.lid.allowed = [];
  const lid = {modelIds: ['en-ru-uk'], candidates: ['en'], allowed: ['en', 'ru', 'uk']};
  const id = await start('en-ru-uk', ['en', 'ru', 'uk'], lid, undefined, true);
  const from = replies.length;
  const port = ports.get(id)!;
  pieces(50, 50).forEach((pcm) => port.postMessage({type: 'audio', pcm} satisfies WorkletToWorker));
  port.postMessage({type: 'end'} satisfies WorkletToWorker);
  await until(() => expect(mineOf(id, from)).toContainEqual(expect.objectContaining({type: 'finished', id})));
  expect(wasm.lid.allowed).toHaveLength(0);
});
