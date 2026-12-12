/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import rootScope from '@lib/rootScope';
import {bindManagersToSession, getSessionOf} from '@lib/accounts/bindManagersToAccount';
import type {AppManagers} from '@lib/managers';
import {installTinyAsr, markTinyAsrModelManual} from '@lib/dictation/tinyasr';
import {waitForSharedOperation} from '@helpers/sharedOperation';
import {
  findTinyAsrTransfer,
  getTinyAsrTransfers,
  makeAbortError,
  onTinyAsrDownloadsChange,
  onTinyAsrDownloadsProgress,
  onTinyAsrInstallsChange,
  shareTinyAsrTransfer,
  type TinyAsrTransfer
} from '@lib/dictation/tinyasr/transfers';
import type {ModelDownloadProgress, ModelDownloadProgressCallback as Progress} from '@lib/dictation/transcriptionTypes';

/** whose downloads Settings shows: the account session the tab is in now */
const getOwner = (): AppManagers => bindManagersToSession(rootScope.managers);
export const onDictationDownloadsChange = onTinyAsrDownloadsChange;
export const onDictationDownloadsProgress = onTinyAsrDownloadsProgress;
export const onDictationInstallsChange = onTinyAsrInstallsChange;

const getInstalls = () => {
  const owner = getOwner();
  return getTinyAsrTransfers().filter((transfer) => transfer.kind === 'install' && transfer.owner === owner) as Extract<TinyAsrTransfer, {kind: 'install'}>[];
};

export function getDownloadingDictationModels() {
  return [...new Set(getInstalls().map((transfer) => transfer.modelId))];
}

export function getDictationModelDownload(modelId: string): ModelDownloadProgress | undefined {
  const installs = getInstalls().filter((transfer) => transfer.modelId === modelId);
  const transfer = installs.find((transfer) => !transfer.missingOnly) || installs[0];
  return transfer && {loaded: transfer.loaded, total: transfer.total};
}

export function downloadDictationModel(modelId: string, options: {
  signal?: AbortSignal,
  onProgress?: Progress,
  manual?: boolean,
  missingOnly?: boolean
} = {}): Promise<void> {
  if(options.signal?.aborted) return Promise.reject(makeAbortError());
  if(options.manual) markTinyAsrModelManual(modelId);
  return downloadIn(modelId, options, getOwner());
}

function downloadIn(modelId: string, options: Parameters<typeof downloadDictationModel>[1], owner: AppManagers): Promise<void> {
  // A dictation can share file transfers with a full install but must not wait for its optional detector download or model update.
  const missingOnly = !!options.missingOnly;
  const missing = !missingOnly && findTinyAsrTransfer({kind: 'install', modelId, missingOnly: true, owner});
  if(missing) {
    return waitForSharedOperation(missing, {signal: options.signal}).then(() => {
      if(options.signal?.aborted || getSessionOf(owner)?.ended) throw makeAbortError();
      return downloadIn(modelId, options, owner);
    });
  }

  return shareTinyAsrTransfer({kind: 'install', modelId, missingOnly, owner}, (transfer) => installTinyAsr(modelId, {
    missingOnly,
    managers: owner,
    signal: transfer.controller.signal,
    onProgress: transfer.report
  }), {signal: options.signal, onProgress: options.onProgress});
}
