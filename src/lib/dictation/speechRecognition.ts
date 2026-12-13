/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import {getElectronHelpers} from '@helpers/electronHelpers';
import Languages from '@lib/tinyld/languages';
import {joinSpoken} from '@lib/dictation/spokenPunctuation';
import type {DictationSession} from '@lib/dictation/dictationSession';

/** The browser's own recognition. `processLocally` keeps the audio on the machine; Chrome streams the microphone to Google only for a language with no model on the device, and only in Google Chrome. */

export type SpeechAvailability = 'unavailable' | 'downloadable' | 'downloading' | 'available';

/** `unknown` when asking failed: that says nothing of the device, only an explicit `unavailable` sends a language to Google's servers. */
export type SpeechAvailabilityProbe = SpeechAvailability | 'unknown';

export type SpeechRecognitionOptions = {langs: string[], processLocally: boolean};

type SpeechRecognitionResultLike = ArrayLike<{transcript: string}> & {isFinal: boolean};
type SpeechRecognitionResultEventLike = Event & {resultIndex: number, results: ArrayLike<SpeechRecognitionResultLike>};
type SpeechRecognitionErrorEventLike = Event & {error: string};

type LocalSpeechRecognition = EventTarget & {
  lang: string,
  continuous: boolean,
  interimResults: boolean,
  maxAlternatives: number,
  processLocally: boolean,
  start(track?: MediaStreamTrack): void,
  stop(): void,
  abort(): void
};

type LocalSpeechRecognitionConstructor = {
  new(): LocalSpeechRecognition,
  available(options: SpeechRecognitionOptions): Promise<SpeechAvailability>,
  install(options: SpeechRecognitionOptions): Promise<boolean>
};

const EMBEDDER_WITHOUT_MODELS = /^(HeadlessChrome|Electron)$/;

/** Asking for a model kills the renderer in Chromium embedders without a browser-side handler.
 * Automation can replace the user agent; Ferdium also reports Google Chrome in the brands. */
export function canAskBrowserModels() {
  const {userAgentData} = navigator as Navigator & {userAgentData?: {brands?: {brand: string}[]}};
  const {ferdium} = globalThis as typeof globalThis & {ferdium?: {setBadge?: unknown}};
  return !/\b(HeadlessChrome|Electron)\//.test(navigator.userAgent) &&
    !userAgentData?.brands?.some(({brand}) => EMBEDDER_WITHOUT_MODELS.test(brand)) &&
    typeof ferdium?.setBadge !== 'function' &&
    !getElectronHelpers();
}

export function getLocalSpeechRecognition(): LocalSpeechRecognitionConstructor | undefined {
  const scope = globalThis as unknown as {
    SpeechRecognition?: LocalSpeechRecognitionConstructor,
    webkitSpeechRecognition?: LocalSpeechRecognitionConstructor
  };
  const Recognition = scope.SpeechRecognition || scope.webkitSpeechRecognition;
  if(
    typeof Recognition?.available !== 'function' ||
    typeof Recognition.install !== 'function' ||
    !canAskBrowserModels()
  ) {
    return;
  }

  return Recognition;
}

/** Google Chrome only: Edge would send it to Microsoft, and Chromium builds without Google's keys get nothing back. */
export function canRecognizeOnGoogleServers() {
  const {userAgentData} = navigator as Navigator & {userAgentData?: {brands: {brand: string}[]}};
  return !!getLocalSpeechRecognition() && !!userAgentData?.brands?.some(({brand}) => brand === 'Google Chrome');
}

function options(lang: string): SpeechRecognitionOptions {
  return {langs: [lang], processLocally: true};
}

export async function getSpeechAvailability(lang: string): Promise<SpeechAvailabilityProbe> {
  const Recognition = getLocalSpeechRecognition();
  if(!Recognition) return 'unavailable';
  try {
    return await Recognition.available(options(lang));
  } catch{
    return 'unknown';
  }
}

export async function installSpeechRecognition(lang: string) {
  const Recognition = getLocalSpeechRecognition();
  if(!Recognition) return false;
  try {
    return await Recognition.install(options(lang));
  } catch{
    return false;
  }
}

/** Each language is asked about (Chrome answers all of them in a few ms): nothing lists them, and the servers answer "available" to any tag, made-up ones too. */
export async function getSpeechLanguages() {
  const known = [...new Set(Languages.map(([lang]) => canonicalLanguageTag(lang)).filter(Boolean))];
  const {onDevice, server} = await getSpeechLanguagesAvailability(known);
  const distinct = (langs: string[]) => langs.filter((lang) => lang.includes('-') || !langs.some((other) => other.startsWith(lang + '-')));
  return {onDevice: distinct(onDevice), server: distinct(server)};
}

export async function getSpeechLanguagesAvailability(langs: string[]) {
  const statuses = getLocalSpeechRecognition() ?
    await Promise.all(langs.map(getSpeechAvailability)) :
    langs.map((): SpeechAvailabilityProbe => 'unavailable');
  return {
    onDevice: langs.filter((_, i) => statuses[i] !== 'unavailable' && statuses[i] !== 'unknown'),
    server: canRecognizeOnGoogleServers() ? langs.filter((_, i) => statuses[i] === 'unavailable') : []
  };
}

function canonicalLanguageTag(tag: string) {
  try {
    return Intl.getCanonicalLocales(tag)[0];
  } catch{}
}

export function getSpeechLanguageCandidates(interfaceLang: string, browserLangs: readonly string[]) {
  const browser = browserLangs.map(canonicalLanguageTag).filter(Boolean);
  const base = (tag: string) => tag.split('-')[0];
  const regional = (tag: string) => tag.includes('-') ?
    tag :
    browser.find((other) => other.includes('-') && base(other) === tag) || tag;

  const candidates: string[] = [];
  for(const tag of [canonicalLanguageTag(interfaceLang), ...browser]) {
    const lang = tag && regional(tag);
    if(lang && !candidates.includes(lang)) candidates.push(lang);
  }

  return candidates;
}

export function startSpeechRecognition({lang, onGoogleServers, track, onUpdate, onSpeech, onEnd}: {
  lang: string,
  onGoogleServers?: boolean,
  track?: MediaStreamTrack,
  onUpdate: (finalText: string, interimText: string) => void,
  onSpeech?: (speaking: boolean) => void,
  onEnd: (error?: string) => void
}): DictationSession {
  const Recognition = getLocalSpeechRecognition();
  const recognition = new Recognition();
  recognition.lang = lang;
  recognition.processLocally = !onGoogleServers;
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.maxAlternatives = 1;

  let reported = 0;
  let ended = false;
  const finish = (error?: string) => {
    if(ended) return;
    ended = true;
    onEnd(error);
  };

  recognition.addEventListener('result', (e) => {
    if(ended) return;
    const {results} = e as SpeechRecognitionResultEventLike;
    let finalText = '', interimText = '';
    for(let i = reported; i < results.length; ++i) {
      const result = results[i];
      const transcript = result[0]?.transcript || '';
      if(result.isFinal && i === reported) {
        finalText = joinSpoken(finalText, transcript, lang);
        ++reported;
      } else {
        interimText = joinSpoken(interimText, transcript, lang);
      }
    }

    onUpdate(finalText, interimText);
  });
  recognition.addEventListener('speechstart', () => !ended && onSpeech?.(true));
  recognition.addEventListener('speechend', () => !ended && onSpeech?.(false));
  // * Chrome does not always follow an error with `end`
  recognition.addEventListener('error', (e) => finish((e as SpeechRecognitionErrorEventLike).error));
  recognition.addEventListener('end', () => finish());

  if(track) recognition.start(track);
  else recognition.start();

  return {
    stop: () => recognition.stop(),
    abort: () => {
      ended = true;
      recognition.abort();
    }
  };
}
