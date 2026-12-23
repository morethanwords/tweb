/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import isGzip from '@helpers/bytes/isGzip';
import createChangeListeners from '@helpers/createChangeListeners';
import createSerializedQueue from '@helpers/createSerializedQueue';
import forgetFailedRequest from '@helpers/forgetFailedRequest';
import underLock from '@helpers/underLock';
import {HTTPHeaderNames} from '@lib/constants';
import type {TinyAsrFile} from '@lib/dictation/tinyasr/catalog';
import {abortTinyAsrTransfers, makeAbortError, shareTinyAsrTransfer} from '@lib/dictation/tinyasr/transfers';
import type {ModelDownloadProgressCallback} from '@lib/dictation/transcriptionTypes';

export {makeAbortError};

/** tinyasr's files on the device for the whole browser: a CacheStorage cache of their own, never the media cache (it keeps no file over 20 MiB). A file counts only once it is there whole. An update is written first, then the manifest points at it, then the old document goes, so the old one serves until the new one is in. A download is written under a key of its own and published by the manifest under the store's lock, never copied. Used by the page and the engine worker: no DOM, no managers, nothing of the dev server's hot updates. */

export const TINYASR_CACHE_NAME = 'tinyasr-models';

const KEY_BASE = 'https://tinyasr.invalid/';
const MANIFEST_KEY = KEY_BASE + 'manifest.json';
const DOCUMENT_BASE = KEY_BASE + 'document/';
const getStagingKey = (documentId: string) => `${DOCUMENT_BASE}${documentId}/${Date.now()}/${Math.random().toString(36).slice(2)}`;
// Unreferenced staging keys may belong to active downloads. Pruning treats them as abandoned only after this age.
const STAGING_STALE = 24 * 3600e3;

export type InstalledFile = {
  documentId: string,
  key: string,
  bytes: number,
  gzip: boolean,
  languages: string[]
};

type Manifest = {lines: Record<string, InstalledFile>};

const isKeyServing = (manifest: Manifest, key: string) => Object.values(manifest.lines).some((line) => line.key === key);

async function deleteUnservedKey(manifest: Manifest, cache: Cache, key: string) {
  if(!isKeyServing(manifest, key)) await cache.delete(key);
}

let prunePromise: Promise<void>;

function prune() {
  return prunePromise ??= forgetFailedRequest((async() => {
    const cache = await caches.open(TINYASR_CACHE_NAME);
    const [requests, manifest] = await Promise.all([cache.keys(), readManifest(cache)]);
    const now = Date.now();
    const isLeftBehind = (url: string) => {
      if(!url.startsWith(DOCUMENT_BASE)) return false;
      const begun = +url.slice(DOCUMENT_BASE.length).split('/')[1];
      return !(now - begun < STAGING_STALE) && !isKeyServing(manifest, url);
    };
    await Promise.all(requests.filter((request) => isLeftBehind(request.url)).map((request) => cache.delete(request)));
  })(), () => prunePromise, () => prunePromise = undefined);
}

async function openModelCache() {
  await prune();
  return caches.open(TINYASR_CACHE_NAME);
}

function getStoredLength(response: Response) {
  return response ? +response.headers.get(HTTPHeaderNames.contentLength) || 0 : 0;
}

async function readManifest(cache: Cache): Promise<Manifest> {
  const response = await cache.match(MANIFEST_KEY);
  try {
    const manifest = response && await response.json() as Manifest;
    if(manifest?.lines && typeof(manifest.lines) === 'object') return manifest;
  } catch{}

  return {lines: {}};
}

const storeQueue = createSerializedQueue();
function withStoreLock<T>(run: () => Promise<T>): Promise<T> {
  return storeQueue.enqueue(() => underLock(TINYASR_CACHE_NAME, 'exclusive', run));
}

function changeManifest<T>(
  change: (manifest: Manifest, cache: Cache) => Promise<T> | T,
  after?: (result: T, manifest: Manifest, cache: Cache) => Promise<void>
): Promise<T> {
  return withStoreLock(async() => {
    const cache = await openModelCache();
    const manifest = await readManifest(cache);
    const result = await change(manifest, cache);
    await cache.put(MANIFEST_KEY, new Response(JSON.stringify(manifest), {
      headers: {[HTTPHeaderNames.contentType]: 'application/json'}
    }));
    await after?.(result, manifest, cache);
    announceStoreChange();
    return result;
  });
}

export async function getInstalledFiles(): Promise<Record<string, InstalledFile>> {
  const cache = await openModelCache();
  const {lines} = await readManifest(cache);
  const out: Record<string, InstalledFile> = {};
  await Promise.all(Object.entries(lines).map(async([lineId, file]) => {
    const response = await cache.match(file.key);
    if(getStoredLength(response) === file.bytes) out[lineId] = file;
  }));
  return out;
}

export async function getServingDocument(lineId: string): Promise<string | undefined> {
  const cache = await openModelCache();
  return (await readManifest(cache)).lines[lineId]?.documentId;
}

export async function readInstalledFile(lineId: string, retry = true): Promise<{file: InstalledFile, buffer: ArrayBuffer} | undefined> {
  const cache = await openModelCache();
  const file = (await readManifest(cache)).lines[lineId];
  if(!file) return;
  const response = await cache.match(file.key);
  if(getStoredLength(response) !== file.bytes) {
    // An update can replace the manifest and remove the old bytes between these reads.
    return retry ? readInstalledFile(lineId, false) : undefined;
  }

  const buffer = await response.arrayBuffer();
  return buffer.byteLength === file.bytes ? {file, buffer} : undefined;
}

export async function deleteInstalledFile(lineId: string, documentId?: string) {
  await changeManifest(async(manifest, cache) => {
    const file = manifest.lines[lineId];
    if(!file || (documentId && file.documentId !== documentId)) return;
    delete manifest.lines[lineId];
    await deleteUnservedKey(manifest, cache, file.key);
  });
}

/** Clears and the writes they undo, for every tab and worker: a write asked for before the last clear puts nothing back, checked under the store's lock, the one the clear itself holds. */
const CLEARED_CACHE_NAME = TINYASR_CACHE_NAME + '-cleared';
const CLEARED_KEY = KEY_BASE + 'cleared';

let lastStamp = 0;
function stamp() {
  const now = typeof(performance) !== 'undefined' ? performance.timeOrigin + performance.now() : Date.now();
  return lastStamp = Math.max(now, lastStamp + 1e-3);
}

let clearedAt = 0;

async function readClearedAt() {
  const response = await (await caches.open(CLEARED_CACHE_NAME)).match(CLEARED_KEY);
  const value = response ? +(await response.text()) || 0 : 0;
  return clearedAt = Math.max(clearedAt, value);
}

function checkGeneration(since: number) {
  if(since <= clearedAt) throw makeAbortError();
}

const storeChanges = createChangeListeners();
export const onTinyAsrStoreChange = storeChanges.subscribe;

const storeChannel = typeof(BroadcastChannel) !== 'undefined' ? new BroadcastChannel(CLEARED_CACHE_NAME) : undefined;
if(storeChannel) storeChannel.onmessage = (event: MessageEvent<{clearedAt?: number, changed?: true}>) => {
  const at = +event.data?.clearedAt;
  if(at > clearedAt) {
    clearedAt = at;
    abortTinyAsrTransfers();
  }

  storeChanges.notify();
};

// a BroadcastChannel does not deliver to its sender: this realm's own listeners are told too
function announceStoreChange() {
  storeChannel?.postMessage({changed: true});
  storeChanges.notify();
}

export function getTinyAsrStoreGeneration() {
  return stamp();
}

export async function clearTinyAsrModels() {
  const at = clearedAt = stamp();
  abortTinyAsrTransfers();
  storeChannel?.postMessage({clearedAt: at});
  await withStoreLock(async() => {
    await (await caches.open(CLEARED_CACHE_NAME)).put(CLEARED_KEY, new Response('' + at));
    await caches.delete(TINYASR_CACHE_NAME);
    prunePromise = undefined;
  });
  announceStoreChange();
}

export function makeOutdatedError(file: Pick<TinyAsrFile, 'id' | 'documentId'>) {
  return new Error(`${file.id}: document ${file.documentId} is not the listed one any more`);
}

export type TinyAsrDocumentFetcher = ((documentId: string, options: {
  signal: AbortSignal,
  onProgress: (loaded: number) => void
}) => Promise<Blob>) & {owner?: object};

async function checkDocument(file: TinyAsrFile, blob: Blob) {
  if(blob.size !== file.bytes) {
    throw new Error(`${file.id}: ${blob.size} of ${file.bytes} bytes`);
  }

  const head = new Uint8Array(await blob.slice(0, 2).arrayBuffer());
  return isGzip(Array.from(head));
}

class StagedGoneError extends Error {}
const STAGE_ATTEMPTS = 2;

async function store(file: TinyAsrFile, blob: Blob, signal: AbortSignal, since: number, isCurrent?: () => boolean) {
  const gzip = await checkDocument(file, blob);
  for(let attempt = 1; ; ++attempt) {
    try {
      return await stage(file, blob, gzip, signal, since, isCurrent);
    } catch(err) {
      if(!(err instanceof StagedGoneError) || attempt >= STAGE_ATTEMPTS) throw err;
    }
  }
}

async function stage(file: TinyAsrFile, blob: Blob, gzip: boolean, signal: AbortSignal, since: number, isCurrent?: () => boolean) {
  if(signal.aborted) throw makeAbortError();
  checkGeneration(since);
  const staged = getStagingKey(file.documentId);
  const cache = await openModelCache();
  checkGeneration(since);
  let published = false;
  try {
    // Publishing the staged key avoids needing disk space for a second copy of the pack.
    await cache.put(staged, new Response(blob, {
      headers: {
        [HTTPHeaderNames.contentLength]: '' + file.bytes,
        [HTTPHeaderNames.contentType]: gzip ? 'application/gzip' : 'application/octet-stream'
      }
    }));
    if(signal.aborted || since <= clearedAt) throw makeAbortError();

    await changeManifest(async(manifest, cache) => {
      if(signal.aborted || since <= await readClearedAt()) throw makeAbortError();
      // the list gives the line another document now: this one never takes the newer one's place nor deletes its bytes
      if(isCurrent && !isCurrent()) throw makeOutdatedError(file);
      const serving = Object.values(manifest.lines).find((line) => line.documentId === file.documentId);
      const servingKey = serving && getStoredLength(await cache.match(serving.key)) === file.bytes ? serving.key : undefined;
      // the bytes were written to a cache deleted since: the manifest never points at bytes that are not there
      if(!servingKey && getStoredLength(await cache.match(staged)) !== file.bytes) throw new StagedGoneError(`${file.id}: the written bytes went with the cache`);
      // Cancellation during the cache reads can already have rejected the waiter. Publish nothing for that download.
      if(signal.aborted) throw makeAbortError();
      const old = manifest.lines[file.id];
      manifest.lines[file.id] = {documentId: file.documentId, key: servingKey || staged, bytes: file.bytes, gzip, languages: file.languages};
      return old;
    }, async(old, manifest, cache) => {
      published = manifest.lines[file.id].key === staged;
      if(old) await deleteUnservedKey(manifest, cache, old.key);
    });
  } finally {
    if(!published) await cache.delete(staged).catch(() => {});
  }
}

export function downloadFile(file: TinyAsrFile, fetcher: TinyAsrDocumentFetcher, options: {
  signal?: AbortSignal,
  onProgress?: ModelDownloadProgressCallback,
  since?: number,
  isCurrent?: () => boolean
} = {}): Promise<void> {
  if(options.since !== undefined && options.since <= clearedAt) return Promise.reject(makeAbortError());
  return shareTinyAsrTransfer({kind: 'file', documentId: file.documentId, owner: fetcher.owner}, async(transfer) => {
    const since = options.since ?? stamp();
    const {signal} = transfer.controller;
    const blob = await fetcher(file.documentId, {
      signal,
      onProgress: (loaded) => transfer.report(loaded, file.bytes)
    });
    if(signal.aborted) throw makeAbortError();
    await store(file, blob, signal, since, options.isCurrent);
  }, options);
}
