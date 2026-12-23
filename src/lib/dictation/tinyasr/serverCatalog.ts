/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import rootScope from '@lib/rootScope';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import type {AppManagers} from '@lib/managers';
import {
  buildTinyAsrCatalog,
  getTinyAsrHelper,
  getTinyAsrModels,
  setTinyAsrCatalog,
  TINYASR_LID,
  TINYASR_VAD,
  type TinyAsrCatalogEntry
} from '@lib/dictation/tinyasr/catalog';
import {makeAbortError, type TinyAsrDocumentFetcher} from '@lib/dictation/tinyasr/modelStore';
import {TINYASR_API_VERSION} from '@lib/dictation/tinyasr/wasm';
import {logger} from '@lib/logger';
import {readStoredJSON, storeChoice} from '@helpers/storedChoice';
import withTimeout from '@helpers/schedulers/withTimeout';
import {downloadMediaWhileWanted, listenDownloadProgress} from '@lib/files/downloadWaiting';
import createChangeListeners from '@helpers/createChangeListeners';

/** The server's list of speech models, for the whole browser, fetched through the account the tab shows. A list with models is kept a day, an empty one an hour, and it is never asked for more than once a minute; a failed request keeps the list there was. Page only: the worker never sees it. */

const log = logger('TINYASR-CATALOG');

const STORAGE_KEY = 'tweb-tinyasr-catalog';
export const TINYASR_CATALOG_TTL = 24 * 3600e3;
export const TINYASR_EMPTY_CATALOG_TTL = 3600e3;
export const TINYASR_CATALOG_MIN_INTERVAL = 60e3;

type StoredCatalog = {
  version: number,
  checkedAt: number,
  entries: TinyAsrCatalogEntry[]
};

let applied: string;
let latest: StoredCatalog;
// per account session: a request of a session the tab has left is dropped, so the next one neither joins it nor waits out its minute
type Attempts = {inFlight?: Promise<void>, lastAttemptAt: number};
const attempts = new WeakMap<object, Attempts>();
function getAttempts(managers: object) {
  let state = attempts.get(managers);
  if(!state) attempts.set(managers, state = {lastAttemptAt: 0});
  return state;
}

const getSessionManagers = () => bindManagersToSession(rootScope.managers);
const changes = createChangeListeners();

function readDisk(): StoredCatalog | undefined {
  const stored = readStoredJSON<StoredCatalog>(STORAGE_KEY);
  if(stored && Array.isArray(stored.entries) && typeof(stored.checkedAt) === 'number') return stored;
}

/** The newer of the list on disk (another tab's) and this tab's latest, one asked with this library's version first: a tab of another version may write its own there. */
function readStored(): StoredCatalog | undefined {
  const lists = [readDisk(), latest].filter(Boolean);
  const current = lists.filter((stored) => stored.version === TINYASR_API_VERSION);
  return (current.length ? current : lists).reduce<StoredCatalog>((newest, stored) => {
    return !newest || stored.checkedAt > newest.checkedAt ? stored : newest;
  }, undefined);
}

function writeStored(stored: StoredCatalog) {
  latest = stored;
  storeChoice(STORAGE_KEY, JSON.stringify(stored));
}

function apply(stored = readStored()) {
  const entries = stored?.entries || [];
  const json = JSON.stringify(entries);
  if(json === applied) return stored;
  const first = applied === undefined;
  applied = json;
  setTinyAsrCatalog(entries, TINYASR_API_VERSION);
  if(!first) changes.notify();
  return stored;
}

export function getCurrentTinyAsrDocument(lineId: string) {
  // Read the latest catalog across tabs so a download checks against model updates another tab has seen.
  const stored = readStored();
  const {models, vad, lid} = stored ?
    buildTinyAsrCatalog(stored.entries, TINYASR_API_VERSION) :
    {models: getTinyAsrModels(), vad: getTinyAsrHelper(TINYASR_VAD), lid: getTinyAsrHelper(TINYASR_LID)};
  return [...models, vad, lid].find((file) => file?.id === lineId)?.documentId;
}

// Only this library's catalog can confirm there are no usable packs. An older list may still supply a usable pack and VAD.
function isSettled(stored: StoredCatalog | undefined) {
  if(!stored) return false;
  if(stored.version === TINYASR_API_VERSION) return true;
  const {models, vad} = buildTinyAsrCatalog(stored.entries, TINYASR_API_VERSION);
  return !!models.length && !!vad;
}

function isDue(stored: StoredCatalog | undefined, now: number) {
  if(!stored || stored.version !== TINYASR_API_VERSION) return true;
  const ttl = stored.entries.length ? TINYASR_CATALOG_TTL : TINYASR_EMPTY_CATALOG_TTL;
  return now - stored.checkedAt >= ttl || now < stored.checkedAt;
}

/** Never rejects: a failure keeps the list there was. `managers`: the account session that asks, so a download ending after an account switch asks nothing in the new account. */
export function refreshTinyAsrCatalog(options: {
  force?: boolean,
  managers?: Pick<AppManagers, 'appTranscriptionModelsManager'>
} = {}): Promise<void> {
  const managers = options.managers || getSessionManagers();
  const state = getAttempts(managers);
  if(state.inFlight) return state.inFlight;
  const now = Date.now();
  const stored = apply();
  if(!options.force && !isDue(stored, now)) return Promise.resolve();
  if(now - state.lastAttemptAt < TINYASR_CATALOG_MIN_INTERVAL) return Promise.resolve();
  state.lastAttemptAt = now;
  const version = TINYASR_API_VERSION;
  const first = !isSettled(stored);
  const promise = state.inFlight = managers.appTranscriptionModelsManager.getTranscriptionModels(version, true)
  .then((models) => {
    const entries: TinyAsrCatalogEntry[] = models.map((model) => ({
      documentId: '' + model.document.id,
      languages: model.languages,
      bytes: model.document.size,
      version: model.version
    }));
    const stored: StoredCatalog = {version, checkedAt: Date.now(), entries};
    writeStored(stored);
    apply(stored);
  }, (err) => {
    log.warn('the list did not come', err);
  })
  .finally(() => {
    if(state.inFlight === promise) state.inFlight = undefined;
    if(first) changes.notify();
  });
  return promise;
}

export function isTinyAsrCatalogPending() {
  const stored = apply();
  if(isSettled(stored)) return false;
  refreshTinyAsrCatalog();
  return !!getAttempts(getSessionManagers()).inFlight;
}

export function isTinyAsrCatalogKnown() {
  return isSettled(apply());
}

// Android gives its background callers the same wait for the first catalog.
export const TINYASR_FIRST_CATALOG_WAIT = 20e3;

export function whenTinyAsrCatalogReady(): Promise<void> {
  const stored = apply();
  const refresh = refreshTinyAsrCatalog();
  if(isSettled(stored)) return Promise.resolve();
  return withTimeout(refresh, TINYASR_FIRST_CATALOG_WAIT);
}

export function onTinyAsrCatalogChange(listener: () => void) {
  return changes.subscribe(listener);
}

export function bindTinyAsrDocumentFetcher(managers: AppManagers = getSessionManagers()): TinyAsrDocumentFetcher {
  return Object.assign<TinyAsrDocumentFetcher, {owner: object}>((documentId, options) => fetchDocument(managers, documentId, options), {owner: managers});
}

async function fetchDocument(
  managers: Pick<AppManagers, 'appTranscriptionModelsManager' | 'apiFileManager'>,
  ...[documentId, {signal, onProgress}]: Parameters<TinyAsrDocumentFetcher>
) {
  const {appTranscriptionModelsManager, apiFileManager} = managers;
  const document = await appTranscriptionModelsManager.getTranscriptionModelDocument(TINYASR_API_VERSION, documentId);
  if(signal.aborted) throw makeAbortError();
  if(!document) {
    refreshTinyAsrCatalog({force: true, managers});
    throw new Error(`document ${documentId} is not in the list`);
  }

  const {default: getDownloadMediaDetails} = await import('@appManagers/utils/download/getDownloadMediaDetails');
  if(signal.aborted) throw makeAbortError();
  // * the model store keeps it: never the media cache too, which Delete All Languages would leave behind
  const {fileName} = getDownloadMediaDetails({media: document, noCache: true});
  const unlisten = listenDownloadProgress(fileName, (details) => onProgress(details.done));
  try {
    return await downloadMediaWhileWanted(apiFileManager, {media: document, noCache: true}, signal);
  } catch(err) {
    if(signal.aborted) throw makeAbortError();
    refreshTinyAsrCatalog({force: true, managers});
    throw err;
  } finally {
    unlisten();
  }
}

apply();
