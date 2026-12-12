/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import type {Progress} from '@lib/appDownloadManager';
import rootScope from '@lib/rootScope';

export function listenDownloadProgress(fileName: string | (() => string), onProgress: (details: Progress) => void) {
  const getFileName = typeof(fileName) === 'function' ? fileName : () => fileName;
  const listener = (details: Progress) => {
    if(details.fileName === getFileName()) onProgress(details);
  };
  rootScope.addEventListener('download_progress', listener);
  return () => rootScope.removeEventListener('download_progress', listener);
}
