/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import IS_WEB_ASSEMBLY_SIMD_SUPPORTED from '@environment/webAssemblySimdSupport';
import type {AppManagers} from '@lib/managers';
import {
  getBaseLanguage,
  getBases,
  getTinyAsrBases,
  getTinyAsrHelper,
  getTinyAsrModel,
  getTinyAsrModelById,
  getTinyAsrModels,
  getTinyAsrVariants,
  hasTinyAsrModels,
  servesBase,
  TINYASR_LID,
  TINYASR_VAD,
  type TinyAsrFile,
  type TinyAsrModel
} from '@lib/dictation/tinyasr/catalog';
import {
  bindTinyAsrDocumentFetcher,
  getCurrentTinyAsrDocument,
  onTinyAsrCatalogChange,
  refreshTinyAsrCatalog,
  whenTinyAsrCatalogReady
} from '@lib/dictation/tinyasr/serverCatalog';
import {readStoredJSON, readStoredText, storeChoice} from '@helpers/storedChoice';
import withTimeout from '@helpers/schedulers/withTimeout';
import startCapture, {
  createCaptureContext,
  startSampleCapture,
  TinyAsrCapture,
  TinyAsrCaptureInput,
  TinyAsrSampleSource
} from '@lib/dictation/tinyasr/capture';
import {acquireEngine, listenToEngine, type TinyAsrEngine} from '@lib/dictation/tinyasr/engineClient';
import {foldEvents, type TinyAsrJoins, type TinyAsrUpdateWords} from '@lib/dictation/tinyasr/events';
import {getLidAllowedLanguages} from '@lib/dictation/tinyasr/languageId';
import {
  clearTinyAsrModels,
  downloadFile,
  getInstalledFiles,
  getTinyAsrStoreGeneration,
  type InstalledFile,
  makeAbortError,
  type TinyAsrDocumentFetcher,
  onTinyAsrStoreChange
} from '@lib/dictation/tinyasr/modelStore';
import {getTinyAsrTransfers} from '@lib/dictation/tinyasr/transfers';
import {
  createFileAudio,
  enqueueFileJob,
  holdFileJobs,
  releaseFileAudio,
  recognizeFileOnEngine,
  TinyAsrFileError,
  type TinyAsrFileErrorType,
  type TinyAsrFileResult
} from '@lib/dictation/tinyasr/fileTranscription';
import type {PageToWorker, TinyAsrStartOptions, WorkerToPage} from '@lib/dictation/tinyasr/protocol';
import type {DictationSession} from '@lib/dictation/dictationSession';
import type {ModelDownloadProgressCallback} from '@lib/dictation/transcriptionTypes';
import {logger} from '@lib/logger';

export {
  getTinyAsrModels,
  hasTinyAsrModels,
  getTinyAsrModel,
  getTinyAsrBases,
  getTinyAsrVariants,
  createCaptureContext,
  whenTinyAsrCatalogReady,
  refreshTinyAsrCatalog,
  onTinyAsrCatalogChange,
  onTinyAsrStoreChange
};
export type {TinyAsrModel, TinyAsrFileErrorType, TinyAsrFileResult};
export {TinyAsrFileError};

const log = logger('TINYASR');

export const TINYASR_STOP_SILENCE = 10e3;
export const TINYASR_MAX_BUSY = 3 * 60e3;
export const TINYASR_START_TIMEOUT = 30e3;
// a session stopped while its models are still on their way waits this long (a download is minutes at most), then ends: a stalled download must not hold the files' turn
export const TINYASR_STOPPED_MODEL_WAIT = 5 * 60e3;

function createSessionDeadline(onExpire: () => void) {
  let timeout: number, due: number, left: number, held = false;
  const clear = () => {
    clearTimeout(timeout);
    timeout = due = left = undefined;
  };
  const arm = (ms: number) => {
    clear();
    if(held) {
      left = ms;
      return;
    }

    due = Date.now() + ms;
    timeout = window.setTimeout(() => {
      timeout = due = undefined;
      onExpire();
    }, ms);
  };
  return {
    arm,
    clear,
    pause: () => {
      if(held) return;
      const wasLeft = due === undefined ? undefined : Math.max(0, due - Date.now());
      clear();
      left = wasLeft;
      held = true;
    },
    resume: () => {
      if(!held) return;
      held = false;
      if(left !== undefined) arm(left);
    }
  };
}

export function isTinyAsrSupported() {
  return IS_WEB_ASSEMBLY_SIMD_SUPPORTED &&
    typeof(AudioWorkletNode) !== 'undefined' &&
    typeof(DecompressionStream) !== 'undefined' &&
    typeof(Worker) !== 'undefined' &&
    typeof(caches) !== 'undefined';
}

type FileState = 'missing' | 'current' | 'old';

function getFileState(installed: Record<string, InstalledFile>, file: TinyAsrFile): FileState {
  const stored = installed[file.id];
  return !stored ? 'missing' : stored.documentId === file.documentId ? 'current' : 'old';
}

function getModelFiles(model: TinyAsrModel): TinyAsrFile[] {
  const vad = getTinyAsrHelper(TINYASR_VAD);
  return vad ? [model, vad] : [model];
}

const isUsable = (installed: Record<string, InstalledFile>, modelId: string) => !!installed[modelId] && !!installed[TINYASR_VAD];

export async function isTinyAsrInstalled(modelId: string) {
  return !!getTinyAsrModelById(modelId) && isUsable(await getInstalledFiles(), modelId);
}

export async function getInstalledTinyAsrModels() {
  const installed = await getInstalledFiles();
  return getTinyAsrModels().filter((model) => isUsable(installed, model.id)).map((model) => model.id);
}

export type TinyAsrModelStatus = 'missing' | 'installed' | 'update';

export async function getTinyAsrModelStatus(
  modelId: string,
  installed?: Record<string, InstalledFile>
): Promise<TinyAsrModelStatus> {
  const model = getTinyAsrModelById(modelId);
  if(!model || !getTinyAsrHelper(TINYASR_VAD)) return 'missing';
  installed ??= await getInstalledFiles();
  const {required, stale} = planFiles(getModelFiles(model), installed);
  return required.length ? 'missing' : stale.length ? 'update' : 'installed';
}

/** What a request needs of the device, file by file: `required` missing ones it cannot do without, `stale` ones there in an older document (serving until updated), and tinylid's model, missing, which no session waits for. */
type TinyAsrFilePlan = {required: TinyAsrFile[], stale: TinyAsrFile[], lid?: TinyAsrFile};

function planFiles(files: TinyAsrFile[], installed: Record<string, InstalledFile>) {
  const plan: TinyAsrFilePlan = {required: [], stale: []};
  for(const file of files) {
    const state = file && getFileState(installed, file);
    if(state === 'old') plan.stale.push(file);
    else if(state === 'missing' && file.id === TINYASR_LID) plan.lid = file;
    else if(state === 'missing') plan.required.push(file);
  }

  return plan;
}

const getPlannedFiles = (plan: TinyAsrFilePlan) => [...plan.required, ...plan.stale, ...(plan.lid ? [plan.lid] : [])];

async function planInstall(modelId: string, installed?: Record<string, InstalledFile>) {
  const model = getTinyAsrModelById(modelId);
  if(!model) throw new Error(`no tinyasr model ${modelId}`);
  installed ??= await getInstalledFiles();
  // Count other installs in flight so concurrent first installs can request tinylid before either pack is on disk.
  const others = [
    ...getTinyAsrModels().filter((other) => isUsable(installed, other.id)).map((other) => other.id),
    ...getTinyAsrTransfers().map((transfer) => transfer.kind === 'install' && transfer.modelId)
  ];
  const lid = model.bases.length > 1 || others.some((id) => id && id !== modelId);
  return planFiles([...getModelFiles(model), lid ? getTinyAsrHelper(TINYASR_LID) : undefined], installed);
}

export async function getDownloadBytes(modelId: string, installed?: Record<string, InstalledFile>) {
  return getPlannedFiles(await planInstall(modelId, installed)).reduce((sum, file) => sum + file.bytes, 0);
}

export async function getTinyAsrModelsOverview() {
  const installed = await getInstalledFiles();
  const models = await Promise.all(getTinyAsrModels().map(async(model) => {
    const [status, bytes] = await Promise.all([
      getTinyAsrModelStatus(model.id, installed),
      getDownloadBytes(model.id, installed).catch(() => 0)
    ]);
    return {id: model.id, status, bytes};
  }));
  return {models, anyInstalled: Object.keys(installed).length > 0};
}

const isListed = (file: TinyAsrFile) => getCurrentTinyAsrDocument(file.id) === file.documentId;

/** Several downloads told as one, each part starting at its `totals` entry, until `close`. */
function sumProgress(onProgress: ModelDownloadProgressCallback, totals: number[]) {
  const parts = totals.map((total) => [0, total]);
  let open = true;
  const tell = () => {
    if(open) onProgress?.(parts.reduce((sum, [loaded]) => sum + loaded, 0), parts.reduce((sum, [, total]) => sum + total, 0));
  };
  return {
    tell,
    parts: parts.map((part): ModelDownloadProgressCallback => (loaded, total) => {
      part[0] = loaded;
      part[1] = total;
      tell();
    }),
    close: () => open = false
  };
}

async function downloadFiles(files: TinyAsrFile[], options: {
  signal?: AbortSignal,
  onProgress?: ModelDownloadProgressCallback,
  since: number,
  fetcher: TinyAsrDocumentFetcher
}) {
  const {signal, since, fetcher} = options;
  const progress = sumProgress(options.onProgress, files.map((file) => file.bytes));
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  if(signal?.aborted) throw makeAbortError();
  signal?.addEventListener('abort', onAbort);
  try {
    progress.tell();
    await Promise.all(files.map((file, i) => downloadFile(file, fetcher, {
      since,
      isCurrent: () => isListed(file),
      signal: controller.signal,
      onProgress: progress.parts[i]
    }).catch((err) => {
      controller.abort();
      throw err;
    })));
  } finally {
    signal?.removeEventListener('abort', onAbort);
  }

  if(signal?.aborted) throw makeAbortError();
}

export async function installTinyAsr(modelId: string, options: {
  signal?: AbortSignal,
  onProgress?: ModelDownloadProgressCallback,
  missingOnly?: boolean,
  managers?: AppManagers
} = {}) {
  const since = getTinyAsrStoreGeneration();
  const fetcher = bindTinyAsrDocumentFetcher(options.managers);
  const plan = await planInstall(modelId);
  let files = getPlannedFiles(plan);
  if(options.missingOnly) {
    if(plan.stale.length) updateInBackground(plan.stale, await getSpeechModelPolicy(), since, fetcher);
    // tinylid's model is never waited for by a session: a stalled or failed download of it must not hold the session's own pack
    files = plan.required;
  }

  await downloadFiles(files, {signal: options.signal, onProgress: options.onProgress, since, fetcher});
}

const MANUAL_KEY = 'tweb-tinyasr-manual';

export function getManualTinyAsrModels(): string[] {
  const ids = readStoredJSON(MANUAL_KEY);
  return Array.isArray(ids) ? ids.filter((id) => typeof(id) === 'string') : [];
}

export function markTinyAsrModelManual(modelId: string) {
  const ids = getManualTinyAsrModels();
  if(!ids.includes(modelId)) storeChoice(MANUAL_KEY, JSON.stringify([...ids, modelId]));
}

const SPOKEN_KEY = 'tweb-tinyasr-spoken';

export function getLastSpokenLanguage() {
  return readStoredText(SPOKEN_KEY, '');
}

export async function deleteAllTinyAsrModels() {
  storeChoice(MANUAL_KEY, '[]');
  storeChoice(SPOKEN_KEY, '');
  await clearTinyAsrModels();
}

type SpeechModelPolicy = Pick<typeof import('@lib/dictation/speechAvailability'), 'canAutoDownloadSpeechModels' | 'canAutoUpdateSpeechModels'>;

// * the app's settings and the network, read where a session needs them (not imported up front: what only records or
// * recognizes stays light)
const getSpeechModelPolicy = (): Promise<SpeechModelPolicy> => import('@lib/dictation/speechAvailability');

// tinylid's model is an addition, never a newer copy of a pack: it updates on the switch new downloads follow
const isTransferAllowed = (policy: SpeechModelPolicy, file: TinyAsrFile, state: FileState, explicit?: boolean) => explicit ||
  (state === 'old' && file.id !== TINYASR_LID ? policy.canAutoUpdateSpeechModels() : policy.canAutoDownloadSpeechModels());

const UPDATE_CHECKS_KEY = 'tweb-tinyasr-update-checks';
const TINYASR_UPDATE_INTERVAL = 24 * 3600e3;

function readUpdateChecks(): Record<string, number> {
  const checks = readStoredJSON(UPDATE_CHECKS_KEY);
  return checks && typeof(checks) === 'object' ? checks : {};
}

function updateInBackground(files: TinyAsrFile[], policy: SpeechModelPolicy, since: number, fetcher: TinyAsrDocumentFetcher) {
  const checks = readUpdateChecks();
  const now = Date.now();
  const due = files.filter((file) => {
    const checkedAt = checks[file.id] || 0;
    return isTransferAllowed(policy, file, 'old') && (now - checkedAt >= TINYASR_UPDATE_INTERVAL || now < checkedAt);
  });
  if(!due.length) return;
  due.forEach((file) => checks[file.id] = now);
  storeChoice(UPDATE_CHECKS_KEY, JSON.stringify(checks));
  due.forEach((file) => {
    downloadFile(file, fetcher, {since, isCurrent: () => isListed(file)}).catch((err) => log.warn('an update did not come', file.id, err));
  });
}

export type TinyAsrReadiness = 'ready' | 'not-allowed' | 'unavailable';

export async function ensureTinyAsrModels(tags: string[], options: {
  modelIds?: string[],
  explicit: boolean,
  lid: boolean,
  signal?: AbortSignal,
  onProgress?: ModelDownloadProgressCallback
}): Promise<TinyAsrReadiness> {
  if(!isTinyAsrSupported()) return 'unavailable';
  const since = getTinyAsrStoreGeneration();
  const fetcher = bindTinyAsrDocumentFetcher();
  await whenTinyAsrCatalogReady();
  if(options.signal?.aborted) throw makeAbortError();
  const vad = getTinyAsrHelper(TINYASR_VAD);
  // Keep the plan's pack IDs because routing its tags again can choose a different pack.
  const planned = options.modelIds?.map(getTinyAsrModelById);
  if(planned?.some((model) => !model)) return 'unavailable';
  const models = [...new Set(planned ?? tags.map(getTinyAsrModel).filter(Boolean))];
  if(!hasTinyAsrModels() || !models.length || !vad) return 'unavailable';
  const {required, stale, lid} = planFiles([...models, vad, options.lid ? getTinyAsrHelper(TINYASR_LID) : undefined], await getInstalledFiles());
  const policy = await getSpeechModelPolicy();
  if(required.some((file) => !isTransferAllowed(policy, file, 'missing', options.explicit))) return 'not-allowed';
  updateInBackground(stale, policy, since, fetcher);
  // told only until this settles: tinylid's download may go on past the wait
  const progress = sumProgress(options.onProgress, [0, 0]);
  try {
    // tinylid's model is never required: without it the file is recognised in the plan's own pack, so a download of it that fails or stalls holds nothing
    const lidArrival = lid && isTransferAllowed(policy, lid, 'missing', options.explicit) ?
      downloadFiles([lid], {signal: options.signal, onProgress: progress.parts[1], since, fetcher}).catch((err) => {
        log.warn('tinylid\'s model did not come: the file goes without language detection', err);
      }) :
      undefined;
    if(required.length) await downloadFiles(required, {signal: options.signal, onProgress: progress.parts[0], since, fetcher});
    if(lidArrival) await withTimeout(lidArrival, TINYASR_FILE_LID_WAIT);
    if(options.signal?.aborted) throw makeAbortError();
    return 'ready';
  } finally {
    progress.close();
  }
}

export const TINYASR_FILE_LID_WAIT = 30e3;

export function ensureTinyAsrSessionModels(tags: string[], options: Omit<Parameters<typeof ensureTinyAsrModels>[1], 'lid'>) {
  return ensureTinyAsrModels(tags, {...options, lid: false});
}

async function ensureTinyAsrLid(installed: Record<string, InstalledFile>, options: {
  fetcher: TinyAsrDocumentFetcher,
  // a clear since the session started (`getTinyAsrStoreGeneration`) writes nothing back
  since: number,
  signal?: AbortSignal,
  automatic?: boolean
}) {
  const {fetcher, since, signal, automatic} = options;
  const listed = getTinyAsrHelper(TINYASR_LID);
  if(!listed && !installed[TINYASR_LID]) throw new Error('tinylid is not in the list');
  const {stale, lid} = planFiles([listed], installed);
  if(!stale.length && !lid) return;
  const policy = await getSpeechModelPolicy();
  updateInBackground(stale, policy, since, fetcher);
  if(!lid) return;
  if(!isTransferAllowed(policy, lid, 'missing', !automatic)) {
    throw new Error('tinylid\'s model does not download by itself here');
  }

  await downloadFiles([lid], {signal, since, fetcher});
}

export type TinyAsrEndError = 'no-speech' | 'audio' | 'engine' | 'aborted';

export type TinyAsrCallbacks = {
  onStart(): void,
  onUpdate(finalText: string, interimText: string, joins?: TinyAsrJoins, reset?: boolean, words?: TinyAsrUpdateWords): void,
  onLanguage?(lang: string): void,
  onNoDetection?(): void,
  onSpeech?(): void,
  onBacklog?(): void,
  onCaptured?(): void,
  onEnd(error?: TinyAsrEndError): void
};

async function resolveLidOptions(
  lid: TinyAsrStartOptions['lid'],
  installedFiles?: Record<string, InstalledFile>
): Promise<TinyAsrStartOptions['lid']> {
  const candidates = getBases(lid.candidates);
  if(lid.allowed?.length) {
    return {modelIds: [...new Set(lid.modelIds)], candidates, allowed: getBases(lid.allowed)};
  }

  installedFiles ??= await getInstalledFiles();
  const installed = getTinyAsrModels().filter((model) => isUsable(installedFiles, model.id));
  const allowed = getLidAllowedLanguages(candidates, installed);
  const modelIds = [...lid.modelIds];
  for(const model of installed) {
    if(!modelIds.includes(model.id) && allowed.some((base) => servesBase(model, base))) modelIds.push(model.id);
  }

  return {modelIds, candidates, allowed};
}

async function getLidOptions(
  lid: TinyAsrStartOptions['lid'],
  installedFiles?: Record<string, InstalledFile>
): Promise<TinyAsrStartOptions['lid']> {
  const resolved = await resolveLidOptions(lid, installedFiles);
  // For manually chosen languages in one pack, tinyasr itself tells them apart.
  const choice = lid.allowed?.length ? resolved.modelIds.length > 1 : resolved.allowed.length > 1;
  return choice ? resolved : undefined;
}

export function prewarmTinyAsr(modelId?: string, lid?: boolean) {
  if(!isTinyAsrSupported()) return;
  // * only a head start: a warm-up that fails is never the caller's failure - the session meets it on its own start
  let engine: TinyAsrEngine;
  try {
    engine = acquireEngine();
    engine.worker.postMessage({type: 'warm', modelId, lid} satisfies PageToWorker);
  } catch(err) {
    log.warn('the engine did not warm up', err);
  } finally {
    engine?.release();
  }
}

function uniqueTags(languages: string[]) {
  return languages.filter((lang, i, all) => {
    return all.findIndex((other) => other.toLowerCase() === lang.toLowerCase()) === i;
  });
}

export type TinyAsrSession = DictationSession & {
  pause(): void,
  resume(): void
};

export type TinyAsrSource =
  {kind: 'microphone'} |
  {kind: 'node', node: AudioNode} |
  ({kind: 'samples'} & TinyAsrSampleSource);

export type TinyAsrInput =
  {source?: {kind: 'microphone'}, track: MediaStreamTrack, context: AudioContext} |
  {source: Exclude<TinyAsrSource, {kind: 'microphone'}>, track?: undefined, context?: undefined};

export type TinyAsrLiveOptions = Partial<TinyAsrStartOptions> & TinyAsrInput & {
  signal?: AbortSignal,
  modelReady?: Promise<void>,
  plan?: Promise<TinyAsrStartOptions>,
  // Read this when capture connects because the recording can pause while the worklet loads.
  paused?: () => boolean,
  fixedLanguage?: boolean,
  automatic?: boolean
};

export async function startTinyAsr(options: TinyAsrLiveOptions, callbacks: TinyAsrCallbacks): Promise<TinyAsrSession> {
  const {signal, modelReady} = options;
  const fetcher = bindTinyAsrDocumentFetcher();
  const since = getTinyAsrStoreGeneration();
  const deferred = !!(modelReady || options.plan);
  const node = options.source?.kind === 'node' ? options.source.node : undefined;
  const samples = options.source?.kind === 'samples' ? options.source : undefined;
  const track = node || samples ? undefined : options.track;
  const context = node ? node.context : options.context;
  const input: TinyAsrCaptureInput = node ? {node} : {track};
  if(!isTinyAsrSupported()) throw new Error('tinyasr does not run here');
  const plan = (options: TinyAsrStartOptions): TinyAsrStartOptions => ({
    modelId: options.modelId,
    languages: uniqueTags(options.languages),
    lid: options.lid
  });
  let planned = options.plan ? undefined : plan(options as TinyAsrStartOptions);
  let picked: TinyAsrStartOptions;
  const getPlanned = () => picked || planned;
  const check = async(planned: TinyAsrStartOptions) => {
    const installedFiles = await getInstalledFiles();
    const lid = planned.lid ? await getLidOptions(planned.lid, installedFiles) : undefined;
    const modelIds = lid ? lid.modelIds : [planned.modelId];
    const missing = modelIds.filter((modelId) => !getTinyAsrModelById(modelId) || !isUsable(installedFiles, modelId));
    if(missing.length) throw new Error(`tinyasr model ${missing} is not installed`);
    return {lid, installedFiles};
  };
  const prepare = async(planned: TinyAsrStartOptions) => {
    const {lid, installedFiles} = await check(planned);
    if(signal?.aborted) throw makeAbortError();
    const ensured = lid ? ensureTinyAsrLid(installedFiles, {fetcher, since, signal, automatic: options.automatic}) : undefined;
    ensured?.catch(() => {});
    const lidArrival = installedFiles[TINYASR_LID] ? undefined : ensured;
    return {lid, lidArrival};
  };

  const prepared = deferred ? undefined : await prepare(planned);
  if(signal?.aborted) throw makeAbortError();

  const releaseFiles = holdFileJobs();
  let engine: TinyAsrEngine;
  try {
    engine = acquireEngine();
  } catch(err) {
    releaseFiles();
    throw err;
  }

  const {worker, id} = engine;
  const channel = new MessageChannel();
  let capture: TinyAsrCapture;
  let unlisten: () => void;
  let started = false, stopping = false, ended = false, paused = false;
  let engineStarted = false;
  let finishAsked = false;
  let endError: TinyAsrEndError;
  let modelDeadline: number;
  let busy = false;
  let busyDeadline: number;
  let isReady = false;
  let onReady: () => void;
  const ready = new Promise<void>((resolve) => onReady = resolve);
  // A worker can report ready and then fail before capture connects. Keep the error until the session is returned.
  let startFailure: Error, rejectStart: (err: Error) => void;
  const failedStart = new Promise<never>((_, reject) => rejectStart = reject);
  failedStart.catch(() => {});
  const onFailedStart = (err: Error) => {
    startFailure ??= err;
    rejectStart(err);
  };

  let discarded = false;
  const discard = () => {
    discarded = true;
    engine.discard();
  };
  const post = (message: PageToWorker, transfer: Transferable[] = []) => {
    if(!discarded) worker.postMessage(message, transfer);
  };
  const warm = () => post({type: 'warm', modelId: getPlanned()?.modelId, lid: !!getPlanned()?.lid});

  const cleanup = () => {
    if(ended) return false;
    ended = true;
    stopDeadline.clear();
    clearTimeout(modelDeadline);
    clearTimeout(busyDeadline);
    readyDeadline.clear();
    unlisten?.();
    track?.removeEventListener('ended', onTrackEnded);
    signal?.removeEventListener('abort', onSignalAbort);
    try {
      capture?.close();
      channel.port1.close();
    } finally {
      engine.release();
      releaseFiles();
    }

    return true;
  };

  const end = (error?: TinyAsrEndError) => {
    if(cleanup()) callbacks.onEnd(error);
  };

  const abort = () => {
    if(ended) return;
    post({type: 'abort', id});
    cleanup();
  };

  const stopDeadline = createSessionDeadline(() => {
    if(!finishAsked) {
      finishAsked = true;
      post({type: 'finish', id});
      armStopDeadline();
      return;
    }

    log.warn('the final decode did not end in time');
    post({type: 'abort', id});
    end(endError || 'engine');
  });

  // restarted by every word from the worker about this session, so a long final decode is waited for
  const armStopDeadline = () => {
    if(!engineStarted) {
      stopDeadline.clear();
      modelDeadline ??= window.setTimeout(() => {
        if(engineStarted) return;
        log.warn('the models did not come in time after a stop');
        end(endError || 'engine');
      }, TINYASR_STOPPED_MODEL_WAIT);
      return;
    }

    stopDeadline.arm(TINYASR_STOP_SILENCE);
  };

  const stop = () => {
    if(ended || stopping) return;
    stopping = true;
    Promise.resolve(capture.flush()).then(() => {
      if(ended) return;
      track?.removeEventListener('ended', onTrackEnded);
      callbacks.onCaptured?.();
    });
    armStopDeadline();
  };

  const onTrackEnded = () => {
    endError ??= 'audio';
    if(started) stop();
    else onFailedStart(new Error('the microphone ended'));
  };

  const onSignalAbort = () => {
    if(!started) {
      onFailedStart(makeAbortError());
      return;
    }

    post({type: 'abort', id});
    end('aborted');
  };

  const failEngine = (reason: string, error: TinyAsrEndError = 'engine') => {
    discard();
    if(started) end(error);
    else onFailedStart(new Error(reason));
  };

  const onWorkerError = (event: Event) => {
    log.error('the engine worker broke', event);
    failEngine('the engine worker broke');
  };

  const readyDeadline = createSessionDeadline(() => {
    log.warn('the engine did not get ready in time');
    post({type: 'abort', id});
    failEngine('the engine did not get ready', endError || 'engine');
  });

  const armReadyDeadline = () => {
    if(isReady || !engineStarted) readyDeadline.clear();
    else readyDeadline.arm(TINYASR_START_TIMEOUT);
  };

  const onBacklog = () => {
    if(started && !stopping && !ended) callbacks.onBacklog?.();
  };

  const enterBusy = (ms: number) => {
    busy = true;
    clearTimeout(busyDeadline);
    stopDeadline.pause();
    readyDeadline.pause();
    busyDeadline = window.setTimeout(() => {
      log.warn('the engine did not leave one call in time');
      // * a synchronous wasm call cannot be interrupted: the worker is let go, never reused
      post({type: 'abort', id});
      failEngine('the engine did not leave one call', endError || 'engine');
    }, Math.max(0, ms));
  };

  const onMessage = (message: WorkerToPage) => {
    if(ended) return;
    // the worker is shared: it is busy for every session, whoever's call it is inside, and the session's deadlines wait for it to leave
    if(message.type === 'busy') enterBusy(TINYASR_MAX_BUSY);
    else if(busy) {
      clearTimeout(busyDeadline);
      busy = false;
      stopDeadline.resume();
      readyDeadline.resume();
    }

    if(message.id !== id) return;
    if(stopping) armStopDeadline();
    armReadyDeadline();
    switch(message.type) {
      case 'ready':
        isReady = true;
        readyDeadline.clear();
        onReady();
        break;
      case 'events': {
        const folded = foldEvents(message.events);
        folded.languages.forEach((lang) => callbacks.onLanguage?.(lang));
        if(folded.speech) callbacks.onSpeech?.();
        if(folded.changed) callbacks.onUpdate(folded.finalText, folded.interimText, folded.joins, folded.reset || undefined, folded.words);
        break;
      }
      case 'language':
        storeChoice(SPOKEN_KEY, getBaseLanguage(message.lang));
        callbacks.onLanguage?.(message.lang);
        break;
      case 'finished':
        end(endError);
        break;
      case 'error':
        log.error(message.error, message.message);
        if(started) end('engine');
        else onFailedStart(new Error(message.message));
        break;
    }
  };

  const startEngine = (planned: TinyAsrStartOptions, {lid, lidArrival}: Awaited<ReturnType<typeof prepare>>) => {
    engineStarted = true;
    clearTimeout(modelDeadline);
    post({
      type: 'start',
      id,
      options: {modelId: planned.modelId, languages: planned.languages, lid},
      audio: channel.port2,
      keepHeard: !options.fixedLanguage || !!lid,
      lidPending: !!lidArrival || undefined
    }, [channel.port2]);
    armReadyDeadline();
    lidArrival?.then(() => true, (err) => {
      log.warn('tinylid\'s model did not come: no language detection this session', err);
      return false;
    }).then((ok) => {
      if(ended) return;
      post({type: 'lidArrived', id, ok});
      if(!ok) callbacks.onNoDetection?.();
    });
  };

  const isPaused = () => paused = !!options.paused?.();
  try {
    if(deferred) warm();
    unlisten = listenToEngine(engine, onMessage, onWorkerError);
    // A new session can miss the shared worker's busy message. It inherits the time left in that call's deadline.
    const busySince = engine.busySince();
    if(busySince !== undefined) enterBusy(TINYASR_MAX_BUSY - (Date.now() - busySince));
    track?.addEventListener('ended', onTrackEnded);
    signal?.addEventListener('abort', onSignalAbort);
    if(!deferred) startEngine(planned, prepared);

    const capturing = (samples ?
      Promise.resolve(startSampleCapture(samples, channel.port1, onBacklog, isPaused)) :
      startCapture(context, input, channel.port1, onBacklog, isPaused)
    ).then((started) => {
      capture = started;
      if(ended) started.close();
    });

    await Promise.race([failedStart, deferred ? capturing : Promise.all([capturing, ready])]);
    if(startFailure) throw startFailure;
    if(track?.readyState === 'ended') throw new Error('the microphone ended');
    if(signal?.aborted) throw makeAbortError();
  } catch(err) {
    if(!ended) post({type: 'abort', id});
    cleanup();
    throw err;
  }

  /** Starts in `prepared` once its models are there, unless a language was picked since: the latest plan starts on its own and what an older one waits for is no longer the session's. */
  const startWhenReady = (prepared: TinyAsrStartOptions, waitFor?: Promise<unknown>) => {
    const isLatest = () => !ended && !engineStarted && getPlanned() === prepared;
    Promise.resolve(waitFor).then(() => isLatest() ? prepare(prepared) : undefined).then((ready) => {
      if(!isLatest()) return;
      startEngine(prepared, ready);
      if(stopping) armStopDeadline();
    }, (err) => {
      if(!isLatest()) return;
      log.error('the models did not come', err);
      end(signal?.aborted ? 'aborted' : 'engine');
    });
  };

  if(deferred) {
    if(options.plan) options.plan.then((options) => {
      planned = plan(options);
      if(ended || engineStarted) return;
      warm();
      startWhenReady(planned, modelReady);
    }, (err) => {
      if(ended || engineStarted || picked) return;
      log.error('the models did not come', err);
      end(signal?.aborted ? 'aborted' : 'engine');
    });
    else startWhenReady(planned, modelReady);
  }

  const setLanguage = (options: {modelId: string, languages: string[]}) => {
    if(ended || stopping) return;
    if(engineStarted) {
      post({type: 'setLanguage', id, modelId: options.modelId, languages: options.languages});
      return;
    }

    picked = plan({modelId: options.modelId, languages: options.languages, lid: undefined});
    warm();
    startWhenReady(picked);
  };

  const pause = () => {
    if(ended || stopping || paused) return;
    paused = true;
    capture.pause();
  };

  const resume = () => {
    if(ended || stopping || !paused) return;
    paused = false;
    capture.resume();
  };

  started = true;
  callbacks.onStart();
  return {stop, abort, setLanguage, pause, resume};
}

/** A recorded file, 16 kHz mono, recognized on the device. One at a time; a live session stops the one running. Rejects with a `TinyAsrFileError`: 'no-speech', 'unsupported-language' (no model given writes the language heard), 'aborted', 'engine'. */
export function transcribeTinyAsrFile(pcm: Float32Array, options: {
  languages: string[],
  modelId?: string,
  lid?: TinyAsrStartOptions['lid'],
  signal?: AbortSignal,
  onPartial?: (text: string) => void
}): Promise<TinyAsrFileResult> {
  if(!isTinyAsrSupported()) return Promise.reject(new TinyAsrFileError('engine', 'tinyasr does not run here'));
  const languages = uniqueTags(options.languages);
  const audio = createFileAudio(pcm);
  const job = enqueueFileJob(async(signal) => {
    const lid = options.lid ? await resolveLidOptions(options.lid) : undefined;
    const modelId = options.modelId || lid?.modelIds[0] || getTinyAsrModel(languages[0])?.id;
    if(!modelId) throw new TinyAsrFileError('unsupported-language', `no model for ${languages}`);
    if(signal.aborted) throw new TinyAsrFileError('aborted');
    return recognizeFileOnEngine(audio, {modelId, languages, lid}, signal, options.onPartial);
  }, options.signal);
  const release = () => releaseFileAudio(audio);
  job.then(release, release);
  return job;
}
