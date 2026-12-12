/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import {
  getInstalledTinyAsrModels,
  getLastSpokenLanguage,
  getTinyAsrBases,
  getTinyAsrModel,
  isTinyAsrSupported,
  getTinyAsrModels,
  hasTinyAsrModels,
  startTinyAsr,
  type TinyAsrModel
} from '@lib/dictation/tinyasr';
import {isSpeechToTextAllowed} from '@lib/dictation/speechAvailability';
import {startSpeechRecognition} from '@lib/dictation/speechRecognition';
import {getDictationTag, getWebSpeechTag} from '@lib/dictation/dictationPreferences';
import {filterInstalledModels, getBaseLanguage, getBases, servesBase} from '@lib/dictation/tinyasr/catalog';
import {getLidAllowedLanguages} from '@lib/dictation/tinyasr/languageId';
import type {TinyAsrJoins} from '@lib/dictation/tinyasr/events';
import type {TinyAsrStartOptions} from '@lib/dictation/tinyasr/protocol';
import type {DictationSession} from '@lib/dictation/dictationSession';

export type DictationPlan = {
  engine: 'tinyasr',
  lang: string,
  model: TinyAsrModel,
  languages: string[],
  lid?: TinyAsrStartOptions['lid']
} | {
  engine: 'webSpeech',
  lang: string
};

export type DictationCallbacks = {
  onStart: () => void,
  onUpdate: (finalText: string, interimText: string, joins?: TinyAsrJoins, reset?: boolean) => void,
  onSpeech: (speaking: boolean) => void,
  onLanguage: (lang: string) => void,
  onNoDetection?: () => void,
  onBacklog: () => void,
  onCaptured?: () => void,
  onEnd: (error?: string) => void
};

// a session is refused without a VAD this library reads, so then the language goes to the browser's recognizer
const canUseTinyAsr = () => isTinyAsrSupported() && isSpeechToTextAllowed() && hasTinyAsrModels();

export function getDictationModel(lang: string) {
  return canUseTinyAsr() ? getTinyAsrModel(lang) : undefined;
}

export function getDictationModelLanguages() {
  return canUseTinyAsr() ? getTinyAsrBases() : [];
}

const serves = (model: TinyAsrModel, lang: string) => servesBase(model, getBaseLanguage(lang));
const tagsOf = (model: TinyAsrModel, langs: string[]) => [...new Set(langs.filter((lang) => serves(model, lang)).map(getDictationTag))];
const byCoverage = (models: TinyAsrModel[], langs: string[]) => models
.map((model, i) => ({model, i, count: langs.filter((lang) => serves(model, lang)).length}))
.sort((a, b) => b.count - a.count || a.i - b.i)
.map(({model}) => model);

function getInstalledModels(installed: string[]) {
  return filterInstalledModels(getTinyAsrModels(), installed);
}

export function pickDictationModel(lang: string, installed: string[], langs: string[] = [lang]) {
  if(!getDictationModel(lang)) return;
  const candidates = (models: TinyAsrModel[]) => byCoverage(models.filter((model) => serves(model, lang)), langs)[0];
  return candidates(getInstalledModels(installed)) || candidates(getTinyAsrModels()) || getDictationModel(lang);
}

function planModel(lang: string, model: TinyAsrModel, langs: string[]): DictationPlan {
  return {engine: 'tinyasr', lang: getDictationTag(lang), model, languages: tagsOf(model, langs)};
}

export async function planChosenDictation(chosen: string[], candidates: string[] = []): Promise<DictationPlan> {
  const own = new Set(candidates.map(getBaseLanguage));
  const lang = chosen.find((lang) => own.has(getBaseLanguage(lang))) || chosen[0];
  if(!getDictationModel(lang)) return {engine: 'webSpeech', lang: getWebSpeechTag(lang)};
  const model = pickDictationModel(lang, await getInstalledTinyAsrModels(), chosen);
  return planModel(lang, model, [lang, ...chosen]);
}

export async function planAutomaticDictation(candidates: string[], webSpeechLang?: string): Promise<DictationPlan | undefined> {
  const served = getModelServedLanguages(candidates);
  if(!served.length) return webSpeechLang ? {engine: 'webSpeech', lang: webSpeechLang} : undefined;

  let installedModels = getInstalledModels(await getInstalledTinyAsrModels());
  const isServed = (lang: string) => installedModels.some((model) => serves(model, lang));
  let ready = served.filter(isServed);
  if(!ready.length) {
    installedModels = [pickDictationModel(served[0], [], served)];
    ready = served.filter(isServed);
  }

  const allowed = getLidAllowedLanguages(ready, installedModels);
  // the language last heard is kept as its base code: start in the person's own tag of it (zh-Hant-TW), never the model's default zh-Hans
  const lastBase = getLastSpokenLanguage();
  const isLast = (lang: string) => !!lastBase && getBaseLanguage(lang) === lastBase;
  const first = (allowed.some(isLast) && (ready.find(isLast) || allowed.find(isLast))) || ready[0];
  const model = byCoverage(installedModels.filter((model) => serves(model, first)), ready)[0];
  if(allowed.length < 2) return planModel(first, model, ready);

  const ranked = byCoverage(installedModels, ready);
  const models: TinyAsrModel[] = [];
  for(const lang of ready) {
    if(!models.some((model) => serves(model, lang))) models.push(ranked.find((model) => serves(model, lang)));
  }

  if(!models.includes(model)) models.push(model);

  return {
    engine: 'tinyasr',
    lang: getDictationTag(first),
    model,
    languages: [...new Set([first, ...ready, ...allowed].map(getDictationTag))],
    lid: {modelIds: models.map((model) => model.id), candidates: getBases(ready)}
  };
}

export function getModelServedLanguages(languages: string[]) {
  return languages.filter((lang) => !!getDictationModel(lang));
}

/**
 * `picked`: the languages picked in Settings (`readPickedDictationLanguages`). Those no model serves (the browser's
 * recognizer's alone) are still a pick: no plan, rather than one in a language the person did not pick. Only none
 * picked at all plans as Auto-Detect would. `chosen`: the picked ones a model serves.
 */
export async function planOnDeviceDictation(candidates: string[], picked: string[]) {
  const chosen = getModelServedLanguages(picked);
  let plan: DictationPlan;
  if(chosen.length) plan = await planChosenDictation(chosen, candidates);
  else if(!picked.length) plan = await planAutomaticDictation(candidates);
  return {plan, chosen};
}

export function punctuatesItself(plan: DictationPlan) {
  return plan.engine === 'tinyasr';
}

// tinyasr owns its stop deadline and can keep decoding the final words for as long as the engine is making progress.
export function getStopTimeout(plan: DictationPlan) {
  return plan.engine === 'webSpeech' ? 3e3 : undefined;
}

/** `stop()` hands over what was heard and ends, `abort()` ends with nothing more called back. */
export async function startDictationEngine(plan: DictationPlan, options: {
  track: MediaStreamTrack,
  onGoogleServers?: boolean,
  context?: AudioContext,
  modelReady?: Promise<void>,
  signal?: AbortSignal
}, callbacks: DictationCallbacks): Promise<DictationSession> {
  if(plan.engine === 'webSpeech') {
    const session = startSpeechRecognition({
      lang: plan.lang,
      onGoogleServers: options.onGoogleServers,
      track: options.track,
      onUpdate: callbacks.onUpdate,
      onSpeech: callbacks.onSpeech,
      onEnd: callbacks.onEnd
    });
    callbacks.onStart();
    return session;
  }

  return startTinyAsr({
    track: options.track,
    context: options.context,
    modelId: plan.model.id,
    languages: plan.languages,
    lid: plan.lid,
    modelReady: options.modelReady,
    signal: options.signal
  }, {
    onStart: callbacks.onStart,
    onUpdate: callbacks.onUpdate,
    onLanguage: callbacks.onLanguage,
    onNoDetection: callbacks.onNoDetection,
    onSpeech: () => callbacks.onSpeech(true),
    onBacklog: callbacks.onBacklog,
    onCaptured: callbacks.onCaptured,
    onEnd: callbacks.onEnd
  });
}
