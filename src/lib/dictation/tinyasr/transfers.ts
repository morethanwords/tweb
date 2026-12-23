/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import createChangeListeners from '@helpers/createChangeListeners';
import {createSharedOperation, type SharedOperation, waitForSharedOperation} from '@helpers/sharedOperation';
import type {ModelDownloadProgress, ModelDownloadProgressCallback} from '@lib/dictation/transcriptionTypes';

/** What goes over the network for tinyasr in this realm: installs asked for and the files they and sessions download. No DOM, no managers: the engine worker imports the model store, which keeps its files here. */

/** `owner`: what a transfer downloads through (an account session's managers): one owner's ends with an account switch while another's must go on, so only requests of one owner share it. */
export type TinyAsrTransferKey =
  {kind: 'file', documentId: string, owner: object} |
  {kind: 'install', modelId: string, missingOnly: boolean, owner: object};

export type TinyAsrTransfer = SharedOperation<Parameters<ModelDownloadProgressCallback>> & TinyAsrTransferKey & ModelDownloadProgress & {
  report: ModelDownloadProgressCallback
};

export function makeAbortError() {
  return new DOMException('The download was cancelled', 'AbortError');
}

const transfers = new Set<TinyAsrTransfer>();
/** A transfer starting or ending */
const changes = createChangeListeners();
export const onTinyAsrDownloadsChange = changes.subscribe;
/** An install starting or ending, which can change what is installed and so the answer to a retry; a file's own transfer, failed or not, cannot (a model written says so itself) */
const installChanges = createChangeListeners();
export const onTinyAsrInstallsChange = installChanges.subscribe;
const notifyChanged = (going: TinyAsrTransfer[]) => {
  if(!going.length) return;
  changes.notify();
  if(going.some((transfer) => transfer.kind === 'install')) installChanges.notify();
};
/** An install's bytes moving, which changes nothing but the progress shown; its files' own report through it */
const progress = createChangeListeners();
export const onTinyAsrDownloadsProgress = progress.subscribe;

export function isTinyAsrDownloading() {
  return transfers.size > 0;
}

export function getTinyAsrTransfers() {
  return [...transfers];
}

const isSame = (transfer: TinyAsrTransfer, key: TinyAsrTransferKey) => {
  if(transfer.owner !== key.owner) return false;
  if(transfer.kind === 'file') return key.kind === 'file' && transfer.documentId === key.documentId;
  return key.kind === 'install' && transfer.modelId === key.modelId && transfer.missingOnly === key.missingOnly;
};

export function findTinyAsrTransfer(key: TinyAsrTransferKey) {
  for(const transfer of transfers) {
    if(isSame(transfer, key)) return transfer;
  }
}

/** Joins the transfer of `key`, or starts it with `run`, which ends when the transfer's controller aborts. It goes on while a waiter without a `signal`, or one whose signal has not aborted, waits for it. */
export function shareTinyAsrTransfer(key: TinyAsrTransferKey, run: (transfer: TinyAsrTransfer) => Promise<void>, options: {
  signal?: AbortSignal,
  onProgress?: ModelDownloadProgressCallback
} = {}): Promise<void> {
  const {signal, onProgress} = options;
  if(signal?.aborted) return Promise.reject(makeAbortError());
  let transfer = findTinyAsrTransfer(key);
  if(!transfer) {
    let self: TinyAsrTransfer;
    const fields: Omit<TinyAsrTransfer, keyof SharedOperation<Parameters<ModelDownloadProgressCallback>>> = {
      ...key,
      loaded: 0,
      total: 0,
      report: (loaded, total) => {
        self.loaded = loaded;
        self.total = total;
        self.listeners.forEach((listener) => listener(loaded, total));
        if(self.kind === 'install') progress.notify();
      }
    };
    transfer = self = createSharedOperation<Parameters<ModelDownloadProgressCallback>, typeof fields>(
      (operation) => run(self = operation as TinyAsrTransfer),
      (operation) => {
        if(transfers.delete(operation as TinyAsrTransfer)) notifyChanged([operation as TinyAsrTransfer]);
      },
      makeAbortError,
      fields
    ) as TinyAsrTransfer;
    transfers.add(transfer);
    notifyChanged([transfer]);
  }

  if(onProgress && transfer.total > 0) onProgress(transfer.loaded, transfer.total);
  return waitForSharedOperation(transfer, {signal, listener: onProgress});
}

/** Clear All, here or in another tab: everything going ends now, before any of it reaches its first file. */
export function abortTinyAsrTransfers() {
  const going = [...transfers];
  transfers.clear();
  notifyChanged(going);
  going.forEach((transfer) => transfer.controller.abort(makeAbortError()));
}
