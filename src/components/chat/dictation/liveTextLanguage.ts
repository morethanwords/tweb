/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import type {ButtonMenuItemOptionsVerifiable} from '@components/buttonMenu';
import {getDictationCandidates} from '@lib/dictation/dictationLanguages';
import {getDictationLanguageButtons} from '@components/chat/dictation/languagePill';
import {getDictationModelLanguages, getModelServedLanguages} from '@lib/dictation/dictationEngine';
import {readPickedDictationLanguages} from '@lib/dictation/dictationPreferences';
import {getBases} from '@lib/dictation/tinyasr/catalog';

/**
 * The languages the text of a voice message can be heard in, on the language menu over the live card (Android's over
 * its live field, `DictationController.openLanguageMenu`): only those tinyasr's models serve — the browser's recognizer
 * and Google's never hear a recording — the person's own first (`getDictationLanguageButtons`).
 */
export async function getLiveTextLanguageButtons(options: {
  onAutoDetect: () => void,
  onPick: (lang: string) => void
}): Promise<ButtonMenuItemOptionsVerifiable[]> {
  const languages = getDictationModelLanguages();
  if(!languages.length) return [];
  const {autoDetect, picked} = await readPickedDictationLanguages();
  return getDictationLanguageButtons({
    own: getBases(getDictationCandidates()).filter((lang) => languages.includes(lang)),
    onDevice: languages,
    autoDetect,
    chosen: getModelServedLanguages(picked),
    onAutoDetect: options.onAutoDetect,
    onPick: (lang) => options.onPick(lang),
    onPickVariant: (_, tag) => options.onPick(tag)
  });
}
