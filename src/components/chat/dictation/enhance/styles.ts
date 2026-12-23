/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import type {AiComposeTone, TextWithEntities} from '@layer';
import type {ComposeMessageWithAiArgs} from '@appManagers/aiTonesManager';
import getAiComposeToneKey from '@appManagers/utils/aiTones/getAiComposeToneKey';
import RECOGNIZED_SPEECH_TONE from '@appManagers/utils/aiTones/recognizedSpeechTone';
import I18n from '@lib/langPack';
import type {LangPackKey} from '@lib/langPack';

export type EnhanceStyle = {
  kind: 'enhance'
} | {
  kind: 'tone',
  tone: AiComposeTone
} | {
  kind: 'translate',
  lang: string
};

export const ENHANCE_STYLE: EnhanceStyle = {kind: 'enhance'};

export function getEnhanceStyleRequest(style: EnhanceStyle, text: TextWithEntities): ComposeMessageWithAiArgs {
  if(style.kind === 'translate') return {text, translateTo: style.lang};
  if(style.kind === 'tone') return {text, toneNameOrId: getAiComposeToneKey(style.tone)};
  return {text, defaultTone: RECOGNIZED_SPEECH_TONE};
}

export function isSameEnhanceStyle(a: EnhanceStyle, b: EnhanceStyle) {
  if(!a || !b || a.kind !== b.kind) return false;
  if(a.kind === 'tone') return getAiComposeToneKey(a.tone) === getAiComposeToneKey((b as typeof a).tone);
  if(a.kind === 'translate') return a.lang === (b as typeof a).lang;
  return true;
}

export function getEnhanceLanguageName(lang: string) {
  const key = `Language.${lang}` as LangPackKey;
  return I18n.strings.has(key) ? I18n.format(key, true) : lang;
}

export function getEnhanceStyleTitle(style: EnhanceStyle) {
  if(style.kind === 'tone') return style.tone.title;
  if(style.kind === 'translate') return getEnhanceLanguageName(style.lang);
  return I18n.format('Dictation.Enhance', true);
}

export function getEnhanceBusyLabel(style: EnhanceStyle) {
  if(style.kind === 'enhance') return I18n.format('Dictation.Enhancing', true);
  return I18n.format('Dictation.EnhanceApplying', true, [getEnhanceStyleTitle(style)]);
}

/**
 * The style a request of the AI editor stands for, where it is one the menu has (a tone of `tones`, a translation,
 * Enhance); none for anything else (a prompt of its own, a fix, emoji added)
 */
export function getEnhanceStyleOfRequest(request: ComposeMessageWithAiArgs, tones: AiComposeTone[]): EnhanceStyle | undefined {
  if(!request || request.customPrompt?.trim() || request.proofRead || request.emojify) return;
  const {toneNameOrId, translateTo, defaultTone} = request;
  if(translateTo) return toneNameOrId || defaultTone ? undefined : {kind: 'translate', lang: translateTo};
  if(toneNameOrId) {
    const tone = (tones || []).find((tone) => getAiComposeToneKey(tone) === toneNameOrId);
    return tone ? {kind: 'tone', tone} : undefined;
  }

  if(defaultTone === RECOGNIZED_SPEECH_TONE) return ENHANCE_STYLE;
}

export function getEnhanceToneStyles(tones: AiComposeTone[]): EnhanceStyle[] {
  return (tones || [])
  .filter((tone) => !!tone?.title)
  .map((tone) => ({kind: 'tone', tone}));
}
