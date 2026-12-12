/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

/** The dictation's engine worker: tinyasr and tinylid (wasm) off the page's thread and away from the MTProto worker, in the best build the browser takes (builds.ts). Nothing here may touch the dev server's hot updates. */

import createSerializedQueue, {type SerializedQueue} from '@helpers/createSerializedQueue';
import forgetFailedRequest from '@helpers/forgetFailedRequest';
import pauseFor from '@helpers/schedulers/pause';
import {getTinyAsrDecoding, instantiateTinyAsr, TINYASR_FILE_BEAM, type LoadedTinyAsr} from '@lib/dictation/tinyasr/builds';
import {
  getBaseLanguage,
  getLineLanguages,
  resolveModelLanguages,
  servesBase,
  TINYASR_VAD
} from '@lib/dictation/tinyasr/catalog';
import {shiftWordTimes, type TinyAsrEvent, type TinyAsrWord} from '@lib/dictation/tinyasr/events';
import {decideFileLanguage, getFileLidSpeech, LID_MIN_FINAL_SECONDS} from '@lib/dictation/tinyasr/languageId';
import {createLidHost, type EngineToLid, type LidToEngine} from '@lib/dictation/tinyasr/lidHost';
import {getServingDocument} from '@lib/dictation/tinyasr/modelStore';
import type {
  EngineConnect,
  EngineConnected,
  PageToWorker,
  TinyAsrFileFailure,
  TinyAsrStartOptions,
  WorkerToPage,
  WorkerToWorklet,
  WorkletToWorker
} from '@lib/dictation/tinyasr/protocol';
import {MAX_HEARD_SAMPLES} from '@lib/dictation/tinyasr/protocol';
import {concatPcm, TINYASR_SAMPLE_RATE} from '@lib/dictation/tinyasr/resampler';
import {
  asModelError,
  type BrokenFile,
  decompressedStream,
  getHelper,
  type KeptHelper,
  ModelError,
  readFile,
  unpack
} from '@lib/dictation/tinyasr/workerFiles';

class FileFailure extends Error {
  constructor(public failure: TinyAsrFileFailure, message: string = failure) {
    super(message);
  }
}

type Session = {
  id: number,
  options: TinyAsrStartOptions,
  audio: MessagePort,
  queue: SerializedQueue,
  handle?: number,
  model?: LoadedModel,
  models?: number,
  tags?: string[],
  inbox: WorkletToWorker[],
  draining: boolean,
  lidRun?: number,
  lidHearing?: boolean,
  verdict?: string,
  lidPending?: boolean,
  lidFailed?: boolean,
  pending: Float32Array[],
  heard: (Float32Array | null)[],
  keepHeard: boolean,
  heardSamples: number,
  // Each recognizer timestamps from its own start. Keep one timeline across pauses and reset it to zero on a full replay.
  offset: number,
  recognized: number,
  replacing?: TinyAsrEvent[],
  taken: number,
  done: boolean,
  languageChanges: number,
  postedAt: number
};

const sessions = new Map<number, Session>();
let asrPromise: Promise<LoadedTinyAsr>;
let vad: KeptHelper<Uint8Array>;
// the most audio one push takes while the recognizer catches up (Android's and iOS's 320 ms); live, the 40 ms pieces go in one by one
const MAX_PUSH_SAMPLES = 0.32 * TINYASR_SAMPLE_RATE;
const PROGRESS_INTERVAL = 1000;
const REPLAY_POST_INTERVAL = 100;
const AUDIO_YIELD_INTERVAL = 50;
// This wait covers tinylid's own load timeout and must end before the page's stop deadline.
const LID_FINAL_WAIT = 2000;
const LID_PREDICT_WAIT = 15000;

type LoadedModel = {
  id: string,
  documentId: string,
  vadDocumentId: string,
  retired?: boolean,
  promise: Promise<{models: number, languages: string[]}>,
  users: number
};
const loaded = new Map<string, LoadedModel>();

let page: {postMessage(message: WorkerToPage): void} = self as unknown as Worker;
const toPage = (message: WorkerToPage) => page.postMessage(message);

function toPageOf(session: Session, message: WorkerToPage) {
  session.postedAt = performance.now();
  toPage(message);
}

const hasWords = (events: TinyAsrEvent[]) => events.some((event) => {
  return (event.type === 'commit' && event.words.length) ||
    (event.type === 'partial' && (event.open.length || event.tail.length));
});

function getLoadedAsr() {
  return asrPromise ??= forgetFailedRequest(instantiateTinyAsr((build, err) => {
    console.warn('tinyasr: the', build, 'build does not start here:', err);
  }), () => asrPromise, () => asrPromise = undefined);
}

async function getAsr() {
  return (await getLoadedAsr()).asr;
}

function getVad() {
  return getHelper(TINYASR_VAD, () => vad, (kept) => vad = kept, async() => (await unpack(TINYASR_VAD)).bytes);
}

let lidHost: {post(message: EngineToLid, transfer?: Transferable[]): void, worker?: Worker};
let lidRuns = 0;
const lidSessions = new Map<number, Session>();
const lidFinals = new Map<number, (lang?: string) => void>();
const lidPredictions = new Map<number, (probabilities?: Map<string, number>) => void>();

function getLidHost() {
  if(lidHost) return lidHost;
  let worker: Worker;
  try {
    worker = new Worker(new URL('./tinylid.worker.ts', import.meta.url), {type: 'module'});
  } catch{}

  if(worker) {
    worker.addEventListener('message', (event: MessageEvent<LidToEngine>) => onLid(event.data));
    worker.addEventListener('error', (event) => {
      console.warn('tinyasr: tinylid\'s worker broke', event);
      worker.terminate();
      lidHost = {post: getLocalLidHost()};
      lidSessions.forEach((session) => endLid(session));
      lidFinals.forEach((resolve) => resolve());
      lidPredictions.forEach((resolve) => resolve());
      lidFinals.clear();
      lidPredictions.clear();
    });
    return lidHost = {post: (message, transfer = []) => worker.postMessage(message, transfer), worker};
  }

  return lidHost = {post: getLocalLidHost()};
}

function getLocalLidHost() {
  // Deliver replies on a later task so local tinylid behaves like the worker.
  return createLidHost((message) => setTimeout(() => onLid(message)));
}

function onLid(message: LidToEngine) {
  if(message.type === 'final') {
    lidFinals.get(message.run)?.(message.lang);
    lidFinals.delete(message.run);
    return;
  }

  if(message.type === 'predicted') {
    lidPredictions.get(message.run)?.(message.probabilities && new Map(message.probabilities));
    lidPredictions.delete(message.run);
    return;
  }

  const session = lidSessions.get(message.run);
  if(!session || session.done) return;
  switch(message.type) {
    case 'verdict':
      session.verdict = message.lang;
      enqueue(session, () => applyVerdict(session));
      break;
    case 'failed':
      console.warn('tinyasr: no tinylid, the session stays in its language:', message.message);
      endLid(session);
      break;
    case 'done':
      session.lidHearing = false;
      break;
  }
}

function startLid(session: Session, language: string, allowed: string[]) {
  const run = session.lidRun = ++lidRuns;
  session.lidHearing = true;
  lidSessions.set(run, session);
  getLidHost().post({
    type: 'start',
    run,
    language,
    allowed,
    routable: allowed.filter((lang) => !!routeOf(session, lang)),
    pending: session.lidPending || undefined
  });
}

function endLid(session: Session) {
  const run = session.lidRun;
  if(!run) return;
  session.lidRun = session.verdict = undefined;
  session.lidHearing = false;
  lidSessions.delete(run);
  lidHost?.post({type: 'end', run});
}

function onLidArrived(session: Session, ok: boolean) {
  if(!session.lidPending) return;
  session.lidPending = false;
  if(!ok) {
    session.lidFailed = true;
    endLid(session);
  } else if(session.lidRun) {
    lidHost?.post({type: 'arrived', run: session.lidRun});
  }
}

function lidHear(session: Session, pcm: Float32Array) {
  if(!session.lidHearing) return;
  // Transfer a copy because the recognizer still needs the original PCM.
  const copy = pcm.slice();
  getLidHost().post({type: 'audio', run: session.lidRun, pcm: copy}, [copy.buffer]);
}

function askLid<T>(answers: Map<number, (answer?: T) => void>, run: number, message: EngineToLid, wait: number) {
  return new Promise<T | undefined>((resolve) => {
    const answer = (value?: T) => {
      clearTimeout(timer);
      if(answers.get(run) === answer) answers.delete(run);
      resolve(value);
    };
    const timer = setTimeout(answer, wait);
    answers.set(run, answer);
    getLidHost().post(message);
  });
}

function lidFinal(session: Session) {
  const run = session.lidRun;
  return askLid<string>(lidFinals, run, {type: 'finish', run}, LID_FINAL_WAIT);
}

function lidPredict(speech: Float32Array, allowed: string[]) {
  const run = ++lidRuns;
  return askLid<Map<string, number>>(lidPredictions, run, {type: 'predict', run, speech, allowed}, LID_PREDICT_WAIT);
}

// * tinyasr's reasons for turning down the VAD it was given (src/vad.rs and its ONNX reader), not the pack
function isVadFailure(err: unknown) {
  return /silero_vad|ONNX|no VAD model/.test(String((err as Error)?.message ?? err));
}

/** The model put straight into tinyasr's memory, unpacked as it streams (gzip's trailer gives its size), so the unpacked bytes never exist twice in JS. */
async function loadModel(modelId: string) {
  const [asr, vadBytes] = await Promise.all([getAsr(), getVad()]);
  const keptVad = vad;
  const {file, buffer} = await readFile(modelId);
  const blame = (err: unknown): BrokenFile => {
    if(!keptVad || !isVadFailure(err)) return;
    if(vad === keptVad) vad = undefined;
    return {lineId: TINYASR_VAD, documentId: keptVad.documentId};
  };

  return asModelError(modelId, file, async() => {
    const size = file.gzip ? new DataView(buffer).getUint32(buffer.byteLength - 4, true) : buffer.byteLength;
    const allocation = asr.alloc(size);
    try {
      if(file.gzip) {
        const reader = decompressedStream(buffer).getReader();
        let offset = 0;
        for(;;) {
          const {done, value} = await reader.read();
          if(done) break;
          if(offset + value.length > size) throw new Error('longer than its trailer says');
          asr.view(allocation).set(value, offset);
          offset += value.length;
        }

        if(offset !== size) throw new Error(`${offset} of ${size} bytes`);
      } else {
        asr.view(allocation).set(new Uint8Array(buffer));
      }

      const models = asr.load(allocation, vadBytes);
      // The catalog lists the pack's coverage. The loaded file declares every tag the recognizer actually accepts.
      const languages = asr.languages(models);
      return {models, languages: languages.length ? languages : file.languages};
    } finally {
      asr.free(allocation);
    }
  }, blame);
}

// The wasm session borrows its model, so wait for its teardown before freeing the model.
function freeModel(model: LoadedModel, after?: Promise<void>) {
  if(loaded.get(model.id) === model) loaded.delete(model.id);
  Promise.all([model.promise, getAsr(), after]).then(([{models}, asr]) => asr.freeModels(models), () => {});
}

function freeIdleModels() {
  loaded.forEach((model) => {
    if(!model.users) freeModel(model);
  });
}

async function acquireModel(modelId: string) {
  const [documentId, vadDocumentId] = await Promise.all([getServingDocument(modelId), getServingDocument(TINYASR_VAD)]);
  let model = loaded.get(modelId);
  if(model && (model.documentId !== documentId || model.vadDocumentId !== vadDocumentId)) {
    loaded.delete(modelId);
    model.retired = true;
    if(!model.users) freeModel(model);
    model = undefined;
  }

  if(!model) {
    // Each model can take tens of MB, so free unused models before loading another.
    freeIdleModels();
    const entry: LoadedModel = model = {id: modelId, documentId, vadDocumentId, promise: loadModel(modelId), users: 0};
    loaded.set(modelId, entry);
    forgetFailedRequest(entry.promise, () => loaded.get(modelId)?.promise, () => loaded.delete(modelId));
  }

  ++model.users;
  return model;
}

function releaseModel(model: LoadedModel, after: Promise<void>, keep?: boolean) {
  if(--model.users) return;
  if(model.retired) freeModel(model, after);
  else if(!keep && loaded.get(model.id) === model && loaded.size > 1) freeModel(model, after);
}

function postEvents(session: Session, events: TinyAsrEvent[], left = false) {
  if(session.done) return;
  if(session.replacing) {
    session.replacing.push(...events);
    events = [];
    if(hasWords(session.replacing)) {
      events = asReplayed(session.replacing, 0);
      session.replacing = undefined;
    }
  }

  if(events.length) toPageOf(session, {type: 'events', id: session.id, events});
  // Even a busy call that returns no words must send a message so the page resumes its deadlines.
  else if(left || performance.now() - session.postedAt >= PROGRESS_INTERVAL) toPageOf(session, {type: 'progress', id: session.id});
}

function recognize(session: Session, call: () => TinyAsrEvent[]) {
  toPageOf(session, {type: 'busy', id: session.id});
  return shiftWordTimes(call(), session.offset);
}

function advanceTimeline(session: Session) {
  session.offset += session.recognized / TINYASR_SAMPLE_RATE;
  session.recognized = 0;
}

function restartTimeline(session: Session) {
  session.offset = session.recognized = 0;
}

function deliver(session: Session, events: TinyAsrEvent[], collect?: TinyAsrEvent[]) {
  if(collect) {
    collect.push(...events);
    events = [];
  }

  postEvents(session, events, true);
}

async function startRecognizer(session: Session, modelId: string, requested: string[]) {
  if(session.done) return;
  const model = session.model = await acquireModel(modelId);
  if(session.done) {
    releaseModel(model, undefined);
    session.model = undefined;
    return;
  }

  const {models, languages} = await model.promise;
  if(session.done) return;
  const loaded = await getLoadedAsr();
  const tags = resolveModelLanguages(languages, requested);
  advanceTimeline(session);
  session.handle = newRecognizer(loaded, models, tags);
  session.models = models;
  session.tags = tags;
}

function newRecognizer({asr, threads}: LoadedTinyAsr, models: number, tags: string[]) {
  const {beam, lowCpu} = getTinyAsrDecoding(threads);
  return asr.newSession(models, tags, tags[0], beam, lowCpu);
}

function dropRecognizer(session: Session) {
  const {handle, model} = session;
  session.handle = session.model = undefined;
  const freed = handle ? getAsr().then((asr) => asr.freeSession(handle)) : undefined;
  if(model) releaseModel(model, freed);
  return freed;
}

async function renewRecognizer(session: Session, modelId: string, languages: string[]) {
  // Hold the model across renewal because a concurrent load can evict it as soon as its last session releases it.
  const kept = session.model?.id === modelId ? session.model : undefined;
  if(kept) ++kept.users;
  const freed = dropRecognizer(session);
  try {
    await startRecognizer(session, modelId, languages);
  } finally {
    if(kept) releaseModel(kept, freed);
  }
}

async function push(session: Session, pcm: Float32Array, collect?: TinyAsrEvent[]) {
  const asr = await getAsr();
  const events = recognize(session, () => asr.push(session.handle, pcm));
  session.recognized += pcm.length;
  deliver(session, events, collect);
}

/** A task's turn for the worker's messages between pieces (`await` alone lets only microtasks through), so an abort is seen. Not after every piece: a turn costs a few ms and minutes of audio are thousands of pieces. */
function audioYielder() {
  let yieldedAt = performance.now();
  return async() => {
    if(performance.now() - yieldedAt < AUDIO_YIELD_INTERVAL) return;
    await pauseFor(0);
    yieldedAt = performance.now();
  };
}

function* joinPieces(audio: (Float32Array | null)[]) {
  let pieces: Float32Array[] = [], samples = 0;
  for(const pcm of audio) {
    if(pcm && (!pieces.length || samples + pcm.length <= MAX_PUSH_SAMPLES)) {
      pieces.push(pcm);
      samples += pcm.length;
      continue;
    }

    if(pieces.length) yield concatPcm(pieces);
    pieces = pcm ? [pcm] : [];
    samples = pcm ? pcm.length : 0;
    if(!pcm) yield null;
  }

  if(pieces.length) yield concatPcm(pieces);
}

async function pushAll(session: Session, audio: (Float32Array | null)[]) {
  const yieldTurn = audioYielder();
  for(const pcm of joinPieces(audio)) {
    if(session.done) return;
    if(pcm) await push(session, pcm);
    await yieldTurn();
  }
}

function routeAmong(modelIds: string[], lang: string) {
  return modelIds.find((id) => servesBase({languages: getLineLanguages(id)}, lang));
}

function routeOf(session: Session, lang: string) {
  return routeAmong(session.options.lid.modelIds, lang);
}

async function finalize(session: Session, collect?: TinyAsrEvent[]) {
  const loaded = await getLoadedAsr();
  const {asr} = loaded;
  const events = recognize(session, () => asr.finish(session.handle));
  const {handle} = session;
  // Clear the old handle before creating the next one so cleanup cannot free it twice if creation throws.
  session.handle = undefined;
  asr.freeSession(handle);
  advanceTimeline(session);
  session.handle = newRecognizer(loaded, session.models, session.tags);
  deliver(session, events, collect);
}

function isLatestLanguage(session: Session, changes: number) {
  return !session.done && session.languageChanges === changes;
}

async function replay(session: Session, changes: number, collect?: TinyAsrEvent[], onProgress?: () => void) {
  const isCurrent = () => isLatestLanguage(session, changes);
  if(!isCurrent()) return false;
  restartTimeline(session);
  const yieldTurn = audioYielder();
  for(const pcm of joinPieces(session.heard)) {
    if(!isCurrent()) return false;
    if(pcm) await push(session, pcm, collect);
    else await finalize(session, collect);
    onProgress?.();
    await yieldTurn();
  }

  return isCurrent();
}

async function continueIn(session: Session, modelId: string, languages: string[], changes: number) {
  if(session.handle) {
    const asr = await getAsr();
    if(session.done) return;
    deliver(session, recognize(session, () => asr.finish(session.handle)));
  }

  await renewRecognizer(session, modelId, languages);
  if(!isLatestLanguage(session, changes)) return;
  const audio = session.pending;
  session.pending = [];
  await pushAll(session, audio);
}

/** Written as it comes (Android's); the text shown stays until the new one has words (iOS's), so it never goes blank in between. */
async function restart(session: Session, modelId: string, languages: string[], changes = session.languageChanges) {
  if(!session.keepHeard) return continueIn(session, modelId, languages, changes);
  session.replacing = undefined;
  await renewRecognizer(session, modelId, languages);
  const events: TinyAsrEvent[] = [];
  let told = 0, postedAt = performance.now(), replaced = false;
  const post = (last?: boolean) => {
    const replayed = asReplayed(events, told);
    if(!replaced && !hasWords(replayed)) {
      if(last) session.replacing = events;
      return;
    }

    replaced = true;
    postEvents(session, replayed);
    told = events.length;
    postedAt = performance.now();
  };

  if(!await replay(session, changes, events, () => {
    if(performance.now() - postedAt >= REPLAY_POST_INTERVAL) post();
  })) return;
  post(true);
}

function asReplayed(events: TinyAsrEvent[], from: number): TinyAsrEvent[] {
  const final: TinyAsrWord[] = [];
  let partial: Extract<TinyAsrEvent, {type: 'partial'}>;
  const told: TinyAsrEvent[] = [];
  events.forEach((event, index) => {
    if(event.type === 'commit') {
      final.push(...event.words);
      partial = undefined;
    } else if(event.type === 'partial') {
      partial = event;
    } else if(index >= from) {
      told.push(event);
    }
  });

  return [{type: 'reset'}, {type: 'commit', words: final}, ...(partial ? [partial] : []), ...told];
}


function tagOf(languages: string[], lang: string) {
  return languages.find((tag) => getBaseLanguage(tag) === lang) || lang;
}

async function decide(session: Session, lang: string) {
  toPageOf(session, {type: 'language', id: session.id, lang});
  const modelId = routeOf(session, lang) || session.options.modelId;
  const tag = tagOf(session.options.languages, lang);
  if(session.handle && session.model?.id === modelId && session.tags.length === 1 && getBaseLanguage(session.tags[0]) === lang) {
    return;
  }

  if(session.handle) return restart(session, modelId, [tag]);
  const audio = session.pending;
  session.pending = [];
  await renewRecognizer(session, modelId, [tag]);
  await pushAll(session, audio);
}

async function applyVerdict(session: Session) {
  const lang = session.verdict;
  session.verdict = undefined;
  if(lang && session.lidRun && !session.done) await decide(session, lang);
}

async function setLanguage(session: Session, modelId: string, languages: string[], changes: number) {
  if(!isLatestLanguage(session, changes)) return;
  session.options = {...session.options, modelId, languages, lid: undefined};
  endLid(session);
  if(!session.keepHeard) return continueIn(session, modelId, languages, changes);
  session.pending = [];
  await restart(session, modelId, languages, changes);
}

function keepHeard(session: Session, pcm: Float32Array | null) {
  if(!session.keepHeard) return;
  const samples = session.heardSamples + (pcm?.length ?? 0);
  if(samples > MAX_HEARD_SAMPLES) {
    // Replay replaces the whole transcript, so a partial recording cannot be used for it.
    session.keepHeard = false;
    session.heard = [];
    return;
  }

  session.heardSamples = samples;
  session.heard.push(pcm);
}

async function pause(session: Session) {
  keepHeard(session, null);
  if(session.done || !session.handle) return;
  await finalize(session);
}

async function hear(session: Session, pcm: Float32Array, pieces: number) {
  keepHeard(session, pcm);
  if(session.handle) {
    await push(session, pcm);
  } else {
    session.pending.push(pcm);
    postEvents(session, []);
  }

  session.taken += pieces;
  session.audio.postMessage({type: 'taken', count: session.taken} satisfies WorkerToWorklet);
}

function receive(session: Session, message: WorkletToWorker) {
  if(session.done) return;
  if(message.type === 'audio') lidHear(session, message.pcm);
  session.inbox.push(message);
  if(session.draining) return;
  session.draining = true;
  enqueue(session, () => drain(session));
}

async function drain(session: Session) {
  // Give pending audio messages a turn before taking the inbox so a backlog can be decoded in batches.
  await pauseFor(0);
  session.draining = false;
  const {inbox} = session;
  session.inbox = [];
  const yieldTurn = audioYielder();
  for(let i = 0; i < inbox.length && !session.done; await yieldTurn()) {
    const message = inbox[i];
    if(message.type === 'end') return finish(session);
    if(message.type === 'pause') {
      ++i;
      await pause(session);
      continue;
    }

    const pieces: Float32Array[] = [];
    let samples = 0;
    for(let next = inbox[i]; next?.type === 'audio' && (!pieces.length || samples + next.pcm.length <= MAX_PUSH_SAMPLES); next = inbox[++i]) {
      pieces.push(next.pcm);
      samples += next.pcm.length;
    }

    await hear(session, concatPcm(pieces), pieces.length);
  }
}

function close(session: Session) {
  session.done = true;
  sessions.delete(session.id);
  endLid(session);
  session.audio.onmessage = null;
  session.audio.close();
  dropRecognizer(session);
}

async function finish(session: Session) {
  if(session.done) return;
  // no sure verdict while it listened: one on all of it (a short phrase cannot wait for more), as Android's stop does
  if(session.lidRun) {
    const lang = (await lidFinal(session)) ?? session.verdict;
    endLid(session);
    if(lang && !session.done) await decide(session, lang);
  }

  if(session.done) return;
  if(session.handle) {
    const asr = await getAsr();
    deliver(session, recognize(session, () => asr.finish(session.handle)));
  }

  close(session);
  toPageOf(session, {type: 'finished', id: session.id});
}

function fail(session: Session, err: unknown) {
  if(session.done) return;
  const id = session.id;
  close(session);
  toPageOf(session, {
    type: 'error',
    id,
    error: err instanceof ModelError ? 'model' : 'engine',
    message: String((err as Error)?.message || err)
  });
}

function enqueue(session: Session, run: () => Promise<void> | void) {
  session.queue.enqueue(run).catch((err) => fail(session, err));
}

async function start(session: Session) {
  const {options} = session;
  const lid = options.lid;
  const allowed = lid && (lid.allowed?.length ? lid.allowed : lid.candidates);
  if(allowed?.length > 1) {
    const first = options.languages[0];
    if(!session.lidFailed) startLid(session, getBaseLanguage(first), allowed);
    await startRecognizer(session, options.modelId, [first]);
  } else {
    await startRecognizer(session, options.modelId, options.languages);
  }

  if(!session.done) toPageOf(session, {type: 'ready', id: session.id});
}

function warm(modelId?: string, withLid?: boolean) {
  const ignore = () => {};
  getLoadedAsr().catch(ignore);
  getVad().catch(ignore);
  if(withLid) getLidHost().post({type: 'warm'});
  if(!modelId) return;
  acquireModel(modelId).then((model) => {
    model.promise.catch(ignore).finally(() => releaseModel(model, undefined, true));
  }, ignore);
}

type FileJob = {
  id: number,
  cancelled: boolean,
  model?: LoadedModel
};

const files = new Map<number, FileJob>();
const fileAudio = new Map<number, Float32Array>();

async function routeFile(job: FileJob, options: TinyAsrStartOptions, pcm: Float32Array) {
  const {lid} = options;
  if(!lid) return {modelId: options.modelId, languages: options.languages};
  const {speech, seconds} = getFileLidSpeech(pcm);
  let probabilities: Map<string, number>;
  if(seconds >= LID_MIN_FINAL_SECONDS) {
    probabilities = await lidPredict(speech, lid.allowed?.length ? lid.allowed : lid.candidates);
  }

  const decision = decideFileLanguage(probabilities, seconds, (lang) => !!routeAmong(lid.modelIds, lang));
  if(decision.route === 'none') throw new FileFailure('unsupported-language', decision.lang);
  if(decision.route === 'default') return {modelId: options.modelId, languages: options.languages};
  toPage({type: 'language', id: job.id, lang: decision.lang});
  return {modelId: routeAmong(lid.modelIds, decision.lang), languages: [tagOf(options.languages, decision.lang)]};
}

async function recognizeFile(job: FileJob, options: TinyAsrStartOptions, pcm: Float32Array) {
  const route = await routeFile(job, options, pcm);
  if(job.cancelled) return;
  const model = job.model = await acquireModel(route.modelId);
  const {models, languages} = await model.promise;
  const asr = await getAsr();
  if(job.cancelled) return;
  toPage({type: 'busy', id: job.id});
  const file = asr.newFile(models, pcm, resolveModelLanguages(languages, route.languages), TINYASR_FILE_BEAM);
  let spoken = false;
  try {
    for(;;) {
      toPage({type: 'busy', id: job.id});
      const words = asr.fileNext(file);
      if(!words) break;
      const heard = words.filter((word) => word.text);
      if(heard.length) {
        spoken = true;
        toPage({type: 'fileWords', id: job.id, words: heard});
      } else {
        toPage({type: 'progress', id: job.id});
      }

      await pauseFor(0);
      if(job.cancelled) return;
    }

    if(!spoken) throw new FileFailure('no-speech');
    toPage({type: 'fileDone', id: job.id, language: asr.fileLanguage(file)});
  } finally {
    asr.freeFile(file);
  }
}

function startFile(id: number, options: TinyAsrStartOptions, pcm: Float32Array) {
  const job: FileJob = {id, cancelled: false};
  files.set(id, job);
  recognizeFile(job, options, pcm).catch((err) => {
    if(job.cancelled) return;
    toPage({
      type: 'fileError',
      id,
      error: err instanceof FileFailure ? err.failure : err instanceof ModelError ? 'model' : 'engine',
      message: String((err as Error)?.message || err)
    });
  }).finally(() => {
    files.delete(id);
    if(job.model) releaseModel(job.model, undefined);
  });
}

function onPageMessage(event: MessageEvent<PageToWorker>) {
  const message = event.data;
  if(message.type === 'warm') {
    warm(message.modelId, message.lid);
    return;
  }

  if(message.type === 'start') {
    const session: Session = {
      id: message.id,
      options: message.options,
      audio: message.audio,
      queue: createSerializedQueue(),
      inbox: [],
      draining: false,
      pending: [],
      heard: [],
      keepHeard: message.keepHeard ?? true,
      heardSamples: 0,
      offset: 0,
      recognized: 0,
      taken: 0,
      done: false,
      languageChanges: 0,
      postedAt: performance.now(),
      lidPending: message.lidPending
    };
    sessions.set(session.id, session);
    enqueue(session, () => start(session));
    session.audio.onmessage = (event: MessageEvent<WorkletToWorker>) => receive(session, event.data);
    return;
  }

  if(message.type === 'file') {
    if(message.pcm) fileAudio.set(message.key, message.pcm);
    const pcm = fileAudio.get(message.key);
    if(pcm) startFile(message.id, message.options, pcm);
    else toPage({type: 'fileError', id: message.id, error: 'engine', message: 'the audio is not here'});
    return;
  }

  if(message.type === 'fileRelease') {
    fileAudio.delete(message.key);
    return;
  }

  const file = files.get(message.id);
  if(file && message.type === 'abort') {
    file.cancelled = true;
    files.delete(message.id);
    return;
  }

  const session = sessions.get(message.id);
  if(!session) return;
  if(message.type === 'finish') {
    enqueue(session, () => finish(session));
  } else if(message.type === 'setLanguage') {
    const changes = ++session.languageChanges;
    enqueue(session, () => setLanguage(session, message.modelId, message.languages, changes));
  } else if(message.type === 'abort') {
    close(session);
  } else if(message.type === 'lidArrived') {
    onLidArrived(session, message.ok);
  }
}

// started by the page it hears the page itself; started by the engine frame, over the port the frame hands over first
self.addEventListener('message', (event: MessageEvent<PageToWorker | EngineConnect>) => {
  const message = event.data;
  if(message.type !== 'connect') {
    onPageMessage(event as MessageEvent<PageToWorker>);
    return;
  }

  page = message.port;
  message.port.onmessage = onPageMessage;
  self.postMessage({type: 'connected'} satisfies EngineConnected);
});
