/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import type {ModelDownloadProgress} from '@lib/dictation/transcriptionTypes';
import {i18n} from '@lib/langPack';

const MB = 1024 * 1024;

export function getModelDownloadMb(loaded: number, total: number): [number, number] {
  return [Math.min(loaded, total) / MB | 0, Math.max(1, Math.round(total / MB))];
}

export function getModelDownloadText(loaded: number, total: number) {
  if(!(total > 0)) return i18n('Dictation.DownloadingModel');
  return i18n('Dictation.DownloadingModelProgress', getModelDownloadMb(loaded, total));
}

/** what stands in a listened field's place while it has no text: the pack's download, else "Listening…" */
export function getListeningText(download?: ModelDownloadProgress) {
  return download ? getModelDownloadText(download.loaded, download.total) : i18n('Dictation.Listening');
}
