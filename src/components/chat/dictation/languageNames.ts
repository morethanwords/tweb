/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import capitalizeFirstLetter from '@helpers/string/capitalizeFirstLetter';
import {hasDictationVariants} from '@lib/dictation/dictationPreferences';
import {getBaseLanguage} from '@lib/dictation/tinyasr/catalog';
import I18n, {LangPackKey} from '@lib/langPack';

// * tinyasr's variants that no standard subtag names, by their subtags (in lower case, as written)
const VARIANT_KEYS: {[subtags: string]: LangPackKey} = {
  'levantine': 'SpeechToText.Variant.Levantine',
  'gulf': 'SpeechToText.Variant.Gulf',
  'latin-russian': 'SpeechToText.Variant.LatinRussian',
  'bokmal': 'SpeechToText.Variant.Bokmal',
  'nynorsk': 'SpeechToText.Variant.Nynorsk'
};

const displayNames = (type: Intl.DisplayNamesType) => {
  try {
    return new Intl.DisplayNames([I18n.getLastRequestedLangCode() || 'en'], {type, fallback: 'none'});
  } catch{}
};

export function getLanguageName(lang: string) {
  try {
    const name = displayNames('language')?.of(lang);
    return name ? capitalizeFirstLetter(name, true) : lang;
  } catch{
    return lang;
  }
}

const capital = (subtag: string) => subtag.charAt(0).toUpperCase() + subtag.slice(1).toLowerCase();

/**
 * What tells a variant apart (as Android's DictationController.variantName): a name of its own ("Levantine"), else the
 * names of its script and region where the browser knows each ("Cyrillic", "Egypt"), else its subtags as written. The
 * plain base tag, a variant too (Arabic's ar), is its language's name ("Arabic").
 */
export function getVariantName(tag: string) {
  const subtags = tag.split('-').slice(1);
  if(!subtags.length) return getLanguageName(tag);
  const key = VARIANT_KEYS[subtags.join('-').toLowerCase()];
  if(key) return I18n.format(key, true);

  const named = subtags.map((subtag) => {
    const type: Intl.DisplayNamesType = /^[a-z]{4}$/i.test(subtag) ? 'script' : /^([a-z]{2}|\d{3})$/i.test(subtag) ? 'region' : undefined;
    try {
      const name = type && displayNames(type)?.of(type === 'script' ? capital(subtag) : subtag.toUpperCase());
      return name && name.toLowerCase() !== subtag.toLowerCase() ? capitalizeFirstLetter(name, true) : undefined;
    } catch{}
  });
  return (named.every(Boolean) ? named : subtags.map(capital)).join(', ');
}

export function getVariantFullName(tag: string) {
  const name = getLanguageName(getBaseLanguage(tag));
  return tag.includes('-') ? `${name} (${getVariantName(tag)})` : name;
}

export function getDictationLanguageName(lang: string) {
  return lang.includes('-') && hasDictationVariants(getBaseLanguage(lang)) ? getVariantFullName(lang) : getLanguageName(lang);
}
