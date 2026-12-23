/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import {getTinyAsrModels} from '@lib/dictation/tinyasr';
import {filterInstalledModels, getBases} from '@lib/dictation/tinyasr/catalog';
import {getSpeechLanguageCandidates} from '@lib/dictation/speechRecognition';
import I18n from '@lib/langPack';

export function getDictationCandidates() {
  return getSpeechLanguageCandidates(
    I18n.getLastRequestedNormalizedLangCode() || 'en',
    navigator.languages || [navigator.language]
  );
}

export function getInstalledBases(installed: string[]) {
  return getBases(filterInstalledModels(getTinyAsrModels(), installed).flatMap((model) => model.languages));
}
