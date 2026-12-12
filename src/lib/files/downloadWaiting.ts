/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import type {DownloadMediaOptions} from '@appManagers/apiFileManager';
import type {AppManagers} from '@lib/managers';
import type {Progress} from '@lib/appDownloadManager';
import rootScope from '@lib/rootScope';
import {randomLong} from '@helpers/random';
import tabId from '@config/tabId';

// Aborting this signal releases only this waiter. The account worker may still be downloading for another tab or player.
export async function downloadMediaWhileWanted(
  apiFileManager: Pick<AppManagers['apiFileManager'], 'downloadMediaWaiting' | 'stopWaitingForDownload'>,
  options: DownloadMediaOptions,
  signal: AbortSignal
) {
  const waiterId = randomLong();
  const onAbort = () => apiFileManager.stopWaitingForDownload(waiterId);
  signal.addEventListener('abort', onAbort, {once: true});
  try {
    // Pass the tab ID so the worker can release this waiter if the tab closes.
    return await apiFileManager.downloadMediaWaiting(options, waiterId, tabId);
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}

export function listenDownloadProgress(fileName: string | (() => string), onProgress: (details: Progress) => void) {
  const getFileName = typeof(fileName) === 'function' ? fileName : () => fileName;
  const listener = (details: Progress) => {
    if(details.fileName === getFileName()) onProgress(details);
  };
  rootScope.addEventListener('download_progress', listener);
  return () => rootScope.removeEventListener('download_progress', listener);
}
