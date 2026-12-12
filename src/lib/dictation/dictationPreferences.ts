/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import {getInstalledTinyAsrModels, getTinyAsrBases, getTinyAsrVariants} from '@lib/dictation/tinyasr';
import {getBaseLanguage, getLocaleVariant, toPackTag} from '@lib/dictation/tinyasr/catalog';
import {readStoredChoice, readStoredText, storeChoice} from '@helpers/storedChoice';
import createChangeListeners from '@helpers/createChangeListeners';
import {hotListen} from '@helpers/hotModule';
import {getInstalledBases} from '@lib/dictation/dictationLanguages';

const AUTO_DETECT_KEY = 'tweb-dictation-auto';
const LANGUAGES_KEY = 'tweb-dictation-langs';
const VARIANT_KEY = 'tweb-dictation-variant-';
const LIVE_TEXT_KEY = 'tweb-dictation-live-text';
const TRANSCRIPTION_KEY = 'tweb-transcription-premium';

const changes = createChangeListeners();
const changed = changes.notify;

const isPreferenceKey = (key: string) => key === null ||
  [AUTO_DETECT_KEY, LANGUAGES_KEY, LIVE_TEXT_KEY, TRANSCRIPTION_KEY].includes(key) ||
  key.startsWith(VARIANT_KEY);
hotListen(import.meta.hot, window, 'storage', (event: StorageEvent) => {
  if(isPreferenceKey(event.key)) changed();
});

export const onDictationPreferencesChange = changes.subscribe;

export function isDictationAutoDetect() {
  return readStoredChoice(AUTO_DETECT_KEY, ['0', '1'], '1') === '1';
}

export function setDictationAutoDetect(on: boolean) {
  storeChoice(AUTO_DETECT_KEY, on ? '1' : '0');
  changed();
}

export function isLiveTextEnabled() {
  return readStoredChoice(LIVE_TEXT_KEY, ['0', '1'], '1') === '1';
}

export function setLiveTextEnabled(on: boolean) {
  storeChoice(LIVE_TEXT_KEY, on ? '1' : '0');
  changed();
}

export type VoiceTranscriptionMode = 'device' | 'cloud';

/** Without Premium always on the device; with it, as picked, the cloud by default. */
export function getVoiceTranscriptionMode(isPremium: boolean): VoiceTranscriptionMode {
  if(!isPremium) return 'device';
  return readStoredChoice<VoiceTranscriptionMode>(TRANSCRIPTION_KEY, ['device', 'cloud'], 'cloud');
}

export function setVoiceTranscriptionMode(isPremium: boolean, mode: VoiceTranscriptionMode) {
  if(!isPremium) return;
  storeChoice(TRANSCRIPTION_KEY, mode);
  changed();
}

function isTinyAsrBase(lang: string) {
  return getTinyAsrBases().includes(lang);
}

function getStoredLanguages() {
  const stored = readStoredText(LANGUAGES_KEY);
  return stored ? stored.split(',') : undefined;
}

export function getEnabledDictationLanguages(installed: string[], isValid: (lang: string) => boolean = isTinyAsrBase) {
  return (getStoredLanguages() ?? installed).filter(isValid);
}

/** The languages picked in Settings, of every engine: none under Auto-Detect */
export function getPickedDictationLanguages(installed: string[], autoDetect = isDictationAutoDetect()) {
  return autoDetect ? [] : getEnabledDictationLanguages(getInstalledBases(installed), () => true);
}

/** `installed` is read only for a pick (and where `readInstalled`), else empty */
export async function readPickedDictationLanguages(readInstalled = true) {
  const autoDetect = isDictationAutoDetect();
  const installed = readInstalled && !autoDetect ? await getInstalledTinyAsrModels().catch((): string[] => []) : [];
  return {autoDetect, installed, picked: getPickedDictationLanguages(installed, autoDetect)};
}

export function selectDictationLanguage(lang: string) {
  storeChoice(AUTO_DETECT_KEY, '0');
  storeChoice(LANGUAGES_KEY, lang);
  changed();
}

/** Switches a language on or off among `enabled`; with the last one off, Auto-Detect is on again. */
export function setDictationLanguageEnabled(lang: string, on: boolean, enabled: string[]) {
  const languages = getTinyAsrBases().filter((base) => base === lang ? on : enabled.includes(base));
  storeChoice(LANGUAGES_KEY, languages.join(','));
  if(!languages.length) storeChoice(AUTO_DETECT_KEY, '1');
  changed();
}

export function hasDictationVariants(base: string) {
  return getTinyAsrVariants(base).length > 1;
}

export function getDictationVariant(base: string, locale?: string) {
  const variants = getTinyAsrVariants(base);
  if(!variants.length) return base;
  const picked = readStoredText(VARIANT_KEY + base).toLowerCase();
  return variants.find((tag) => tag.toLowerCase() === picked) ||
    (locale && locale !== base && getLocaleVariant(variants, locale)) ||
    variants[0];
}

export function setDictationVariant(base: string, tag: string) {
  storeChoice(VARIANT_KEY + base, tag);
  changed();
}

export function getDictationTag(lang: string) {
  const base = getBaseLanguage(lang);
  const variants = getTinyAsrVariants(base);
  if(!variants.length) return lang;
  const packTag = toPackTag(lang).toLowerCase();
  const exact = packTag !== base && variants.find((tag) => tag.toLowerCase() === packTag);
  return exact || getDictationVariant(base, lang);
}

export function toWebSpeechTag(tag: string) {
  const [base, subtag] = tag.split('-');
  return subtag && /^([a-z]{2}|\d{3})$/i.test(subtag) ? tag : base;
}

export function getWebSpeechTag(lang: string) {
  return lang === getBaseLanguage(lang) ? toWebSpeechTag(getDictationTag(lang)) : lang;
}
