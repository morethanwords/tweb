/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import type {Message} from '@layer';
import type {AppManagers, ReadingManagers} from '@lib/managers';
import type {Middleware} from '@helpers/middleware';
import type {MyDocument} from '@appManagers/appDocsManager';
import type {LocalTranscription} from '@appManagers/utils/messages/localTranscriptions';
import type {TinyAsrStartOptions} from '@lib/dictation/tinyasr/protocol';
import {getDocumentFromMessage} from '@appManagers/utils/messages/getMediaFromMessage';
import {
  getTranscriptionIdentity,
  getTranscriptionSettingsVersion,
  noteTranscriptionSettingsChange,
  type LocalTranscriptionProgress,
  type TranscriptionFailure
} from '@lib/dictation/transcriptionTypes';
import createSerializedQueue from '@helpers/createSerializedQueue';
import {createSharedOperation, type SharedOperation, waitForSharedOperation} from '@helpers/sharedOperation';
import rootScope from '@lib/rootScope';
import {getManagersSession} from '@lib/accounts/getCurrentAccount';
import {
  ensureTinyAsrModels,
  getInstalledTinyAsrModels,
  getManualTinyAsrModels,
  isTinyAsrSupported,
  onTinyAsrStoreChange,
  transcribeTinyAsrFile,
  whenTinyAsrCatalogReady
} from '@lib/dictation/tinyasr';
import {getBases, getTinyAsrModels} from '@lib/dictation/tinyasr/catalog';
import {TinyAsrFileError} from '@lib/dictation/tinyasr/fileTranscription';
import {getChosenLidOptions} from '@lib/dictation/tinyasr/languageId';
import {
  hasTinyAsrCatalog,
  isSpeechToTextAllowed,
  isTinyAsrCatalogKnown
} from '@lib/dictation/speechAvailability';
import {
  getDictationTag,
  getVoiceTranscriptionMode,
  onDictationPreferencesChange,
  readPickedDictationLanguages
} from '@lib/dictation/dictationPreferences';
import {onDictationInstallsChange} from '@lib/dictation/modelDownloads';
import {onTinyAsrCatalogChange} from '@lib/dictation/tinyasr/serverCatalog';
import {hotEffect} from '@helpers/hotModule';
import {getDictationModelLanguages, getModelServedLanguages, pickDictationModel, planOnDeviceDictation} from '@lib/dictation/dictationEngine';
import {getDictationCandidates} from '@lib/dictation/dictationLanguages';
import {getLanguageName} from '@components/chat/dictation/languageNames';
import decodeMessageAudio from '@lib/dictation/decodeMessageAudio';
import getMessageAudioDuration from '@lib/dictation/messageAudioDuration';
import isTranscriptionKeptOnDisk from '@appManagers/utils/messages/isTranscriptionKeptOnDisk';
import {getMessageScope} from '@appManagers/utils/messages/messageDeletions';
import {TINYASR_SAMPLE_RATE} from '@lib/dictation/tinyasr/resampler';
import {downloadMediaWhileWanted} from '@lib/files/downloadWaiting';
import IS_OPUS_SUPPORTED from '@environment/opusSupport';

hotEffect(import.meta.hot, () => {
  const unsubscribe = [onDictationPreferencesChange, onDictationInstallsChange, onTinyAsrCatalogChange, onTinyAsrStoreChange]
  .map((subscribe) => subscribe(noteTranscriptionSettingsChange));
  return () => unsubscribe.forEach((callback) => callback());
});

/** The longest message transcribed on the device, seconds (iOS `LocalMessageTranscriptionGate.maximumDuration`). */
export const MAX_DEVICE_TRANSCRIPTION_DURATION = 20 * 60;

export type TranscriptionRoute = 'device' | 'cloud' | 'premium';

const mayGoToDevice = (isPremium: boolean) =>
  getVoiceTranscriptionMode(isPremium) === 'device' && isSpeechToTextAllowed() && isTinyAsrSupported();

// An unknown model catalog leaves the device route in place. Only a known lack of support permits a fallback to cloud or Premium.
export function getTranscriptionRoute(isPremium: boolean): TranscriptionRoute {
  if(mayGoToDevice(isPremium) && (!isTinyAsrCatalogKnown() || hasTinyAsrCatalog())) {
    return 'device';
  }

  return isPremium ? 'cloud' : 'premium';
}

export async function resolveTranscriptionRoute(isPremium: boolean): Promise<TranscriptionRoute> {
  if(mayGoToDevice(isPremium) && !isTinyAsrCatalogKnown()) await whenTinyAsrCatalogReady().catch(() => {});
  return getTranscriptionRoute(isPremium);
}

type FilePlan = {
  languages: string[],
  modelIds: string[],
  modelId: string,
  lid?: TinyAsrStartOptions['lid'],
  autoDetect: boolean
};

export async function planFileTranscription(language?: string): Promise<FilePlan | undefined> {
  const candidates = getDictationCandidates();
  // The player's choice belongs to the video. An empty tag asks for detection even if dictation has a fixed language.
  const {installed, picked} = language === undefined ? await readPickedDictationLanguages() :
    {installed: [] as string[], picked: language ? [language] : []};
  const {plan, chosen} = await planOnDeviceDictation(candidates, picked);
  if(!chosen.length) {
    if(picked.length) return;
    if(!plan) return planFallbackTranscription();
    if(plan.engine !== 'tinyasr') return;
    const bases = getBases(getModelServedLanguages(candidates));
    const lid = plan.lid ?? {modelIds: [plan.model.id], candidates: bases};
    return {languages: plan.languages, modelIds: lid.modelIds, modelId: plan.model.id, lid, autoDetect: true};
  }

  if(!plan || plan.engine !== 'tinyasr') return;
  if(language) return {languages: [language], modelIds: [plan.model.id], modelId: plan.model.id, autoDetect: false};
  const modelIds = [...new Set([plan.model.id, ...chosen.map((lang) => pickDictationModel(lang, installed, chosen)?.id)].filter((id): id is string => Boolean(id)))];
  const languages = [...new Set([plan.lang, ...chosen.map(getDictationTag)])];
  return {
    languages,
    modelIds,
    modelId: plan.model.id,
    lid: getChosenLidOptions(modelIds, languages),
    autoDetect: false
  };
}

async function planFallbackTranscription(): Promise<FilePlan | undefined> {
  if(!getDictationModelLanguages().length) return;
  const models = getTinyAsrModels();
  const installed = await getInstalledTinyAsrModels().catch((): string[] => []);
  const manual = getManualTinyAsrModels();
  const model = models.find((model) => installed.includes(model.id) && manual.includes(model.id)) ||
    models.find((model) => installed.includes(model.id)) ||
    models[0];
  if(!model) return;
  return {
    languages: [...new Set(model.languages.map(getDictationTag))],
    modelIds: [model.id],
    modelId: model.id,
    lid: {modelIds: [model.id], candidates: getBases(model.languages)},
    autoDetect: true
  };
}

const ABORTED = 'aborted';

class FailureError extends Error {
  constructor(public failure: TranscriptionFailure) {
    super(failure.reason);
  }
}

const fail = (reason: TranscriptionFailure['reason'], language?: string) => new FailureError({reason, language});

export function getTranscriptionFailure(error: any): TranscriptionFailure | typeof ABORTED {
  if(error instanceof FailureError) return error.failure;
  if(error === ABORTED || error?.name === 'AbortError') return ABORTED;
  if(error instanceof TinyAsrFileError) {
    if(error.type === 'aborted') return ABORTED;
    if(error.type === 'no-speech') return {reason: 'no-speech'};
    if(error.type === 'unsupported-language') {
      const language = error.message !== error.type ? error.message : undefined;
      const name = language && language !== 'other' && getLanguageName(language);
      return {reason: 'language', language, languageName: name && name !== language ? name : undefined};
    }
  }

  return {reason: 'failed'};
}

function untilAborted<T>(promise: Promise<T>, signal: AbortSignal) {
  return new Promise<T>((resolve, reject) => {
    if(signal.aborted) return reject(ABORTED);
    const onAbort = () => reject(ABORTED);
    signal.addEventListener('abort', onAbort, {once: true});
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

type Job = SharedOperation<[], string> & {settled: boolean};

const jobs = new Map<string, Job>();
// Serialize file jobs because decoding a whole message can allocate tens of megabytes.
const queue = createSerializedQueue();

const getDocument = (message: Message.message) => getDocumentFromMessage(message) as MyDocument;

function getKeptTranscription(appMessagesManager: ReadingManagers['appMessagesManager'], message: Message.message, doc: MyDocument | undefined) {
  if(message.peerId === undefined || message.mid === undefined) return Promise.resolve(undefined);
  return appMessagesManager.getLocalTranscription(message.peerId, message.mid)
  .then((stored) => stored && doc && stored.documentId === doc.id ? stored : undefined);
}

export function isTranscriptionCancelled(error: unknown) {
  return error === ABORTED;
}

export function transcribeMessageOnDevice(message: Message.message, options: {
  managers: AppManagers,
  middleware: Middleware
}): Promise<string> {
  const {managers, middleware} = options;
  const doc = getDocument(message);
  const session = getManagersSession(managers);
  // an ephemeral message standing in for this one is another message: never joined to the original's job
  const source = getTranscriptionIdentity(message);
  const ephemeral = source.ephemeralId !== undefined ? `_e${source.ephemeralId}` : '';
  // A scheduled message can share an id with a history message, so give it a distinct job key.
  const scheduled = !!message.pFlags?.is_scheduled;
  const key = `${session.accountNumber}_${message.peerId}_${message.mid}${ephemeral}${scheduled ? '_s' : ''}_${doc?.id}`;
  let job = jobs.get(key);
  if(!job) {
    job = createSharedOperation<[], {settled: boolean}, string>(
      (job) => runJob(message, doc, managers, job.controller.signal, (progress) => {
        if(session.ended || job.settled || message.peerId === undefined || message.mid === undefined) return;
        rootScope.dispatchEventSingle('message_transcribed', {
          peerId: message.peerId,
          mid: message.mid,
          text: '',
          ...(scheduled && {scheduled}),
          ...progress,
          source
        });
      }).finally(() => {
        job.settled = true;
      }),
      (job) => {
        if(jobs.get(key) === job) jobs.delete(key);
      },
      () => ABORTED,
      {settled: false}
    );
    jobs.set(key, job);
  }

  const leave = new AbortController();
  middleware.onClean(() => leave.abort());
  return waitForSharedOperation(job, {signal: leave.signal});
}

export function getStoredLocalTranscription(
  message: Message.message,
  managers: ReadingManagers = rootScope.managers
): Promise<LocalTranscription | undefined> {
  if(!isTranscriptionKeptOnDisk(message)) return Promise.resolve(undefined);
  return getKeptTranscription(managers.appMessagesManager, message, getDocument(message))
  .catch((): LocalTranscription | undefined => undefined);
}

type Report = (progress: {text?: string, pending?: boolean} & LocalTranscriptionProgress) => void;

async function runJob(
  message: Message.message,
  doc: MyDocument,
  managers: AppManagers,
  signal: AbortSignal,
  report: Report
): Promise<string> {
  const {peerId, mid} = message;
  const {appMessagesManager, apiFileManager} = managers;
  const keep = isTranscriptionKeptOnDisk(message);
  const startedAt = Date.now();
  const scope = getMessageScope(message);
  const settings = getTranscriptionSettingsVersion();
  const finish = (text: string) => {
    report({text, pending: false});
    return text;
  };
  const save = (kept: LocalTranscription) => {
    if(keep && doc && peerId !== undefined && mid !== undefined) {
      appMessagesManager.saveLocalTranscription(peerId, mid, {...kept, documentId: doc.id}, startedAt, scope).catch(() => {});
    }
  };

  try {
    if(!isTinyAsrCatalogKnown()) {
      await untilAborted(whenTinyAsrCatalogReady(), signal).catch((err) => {
        if(err === ABORTED) throw err;
      });
      if(!isTinyAsrCatalogKnown()) throw fail('failed');
    }

    const stored = keep && doc ? await untilAborted(getKeptTranscription(appMessagesManager, message, doc), signal) : undefined;
    if(stored) {
      if(stored.noSpeech) throw fail('no-speech');
      return finish(stored.text);
    }

    if(!doc) throw fail('failed');
    if(doc.duration && doc.duration > MAX_DEVICE_TRANSCRIPTION_DURATION) throw fail('too-long');

    const result = await untilAborted(queue.enqueue(() => transcribeFile(doc, apiFileManager, signal, report)), signal);
    if(!result.text) throw fail('no-speech');
    save({text: result.text, language: result.language, words: result.words.map(({text, start, end}) => [text, start, end])});
    return finish(result.text);
  } catch(error) {
    const failure = getTranscriptionFailure(error);
    if(failure === ABORTED) {
      report({cancelled: true});
      throw ABORTED;
    }

    if(failure.reason === 'language') failure.settings = settings;

    if(failure.reason === 'no-speech' && !signal.aborted) {
      save({text: '', noSpeech: true});
    }

    report({pending: false, failure});
    throw failure;
  }
}

function downloadWhileWanted(doc: MyDocument, apiFileManager: AppManagers['apiFileManager'], signal: AbortSignal) {
  // Request raw Ogg on browsers without Opus support so download conversion cannot decode the whole file before the duration check.
  const original = doc.mime_type === 'audio/ogg' && !IS_OPUS_SUPPORTED;
  return untilAborted(downloadMediaWhileWanted(apiFileManager, {media: doc, ...(original && {original})}, signal) as Promise<Blob>, signal);
}

async function isPlanOnDevice(plan: FilePlan, readied: FilePlan) {
  if(plan.lid && !readied.lid) return false;
  const installed = await getInstalledTinyAsrModels().catch((): string[] => []);
  return [plan.modelId, ...plan.modelIds].every((modelId) => installed.includes(modelId));
}

async function transcribeFile(
  doc: MyDocument,
  apiFileManager: AppManagers['apiFileManager'],
  signal: AbortSignal,
  report: Report
) {
  if(signal.aborted) throw ABORTED;
  const blob = await downloadWhileWanted(doc, apiFileManager, signal);
  // Check the container before decoding because an understated message duration can otherwise let a large decode exhaust tab memory.
  const containerDuration = await untilAborted(getMessageAudioDuration(blob), signal);
  if(containerDuration && containerDuration > MAX_DEVICE_TRANSCRIPTION_DURATION) throw fail('too-long');
  // a decode cannot be stopped: the turn is held till it is over and its result dropped, or the next file's would run beside it
  const pcm = await decodeMessageAudio(blob).catch((err): never => {
    throw signal.aborted ? ABORTED : err;
  });
  if(signal.aborted) throw ABORTED;
  if(pcm.length > MAX_DEVICE_TRANSCRIPTION_DURATION * TINYASR_SAMPLE_RATE) throw fail('too-long');

  const plan = await prepareFileTranscription(signal, report);
  const result = await untilAborted(transcribeTinyAsrFile(pcm, {
    languages: plan.languages,
    modelId: plan.modelId,
    lid: plan.lid,
    signal,
    onPartial: (text) => {
      if(text) report({text, pending: true});
    }
  }), signal);

  return {...result, text: result.text.trim()};
}

export async function prepareFileTranscription(signal: AbortSignal, report?: Report, language?: string, explicit = true) {
  const first = await untilAborted(planFileTranscription(language), signal);
  if(!first) throw fail('language');
  let downloading = false;
  const status = await untilAborted(ensureTinyAsrModels(first.languages, {
    modelIds: first.modelIds,
    explicit,
    lid: !!first.lid,
    signal,
    onProgress: report && ((loaded: number, total: number) => {
      downloading = true;
      report({pending: true, download: {loaded, total}});
    })
  }), signal);
  if(status === 'unavailable') throw fail('language');
  if(status !== 'ready') throw fail('failed');
  if(downloading) report?.({pending: true});

  if(language) return first;
  const revised = await untilAborted(planFileTranscription(language), signal);
  return revised && await untilAborted(isPlanOnDevice(revised, first), signal) ? revised : first;
}
