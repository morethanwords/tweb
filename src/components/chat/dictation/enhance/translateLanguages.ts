/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import Languages from '@lib/tinyld/languages';
import I18n from '@lib/langPack';
import {getBaseLanguage} from '@lib/dictation/tinyasr/catalog';

const CODES: string[] = Languages.map(([code]) => code);

// * a browser's tag as the translator names the language: as it is (`zh-TW`), else its base (`en-US` → `en`)
const toTranslatable = (tag: string) => {
  if(!tag) return;
  const exact = CODES.find((code) => code.toLowerCase() === tag.toLowerCase());
  if(exact) return exact;
  const base = getBaseLanguage(tag);
  return CODES.includes(base) ? base : undefined;
};

export default function getEnhanceTranslateLanguages(
  first: string,
  suggested: string[] = [I18n.langCodeNormalized(), ...(navigator.languages || [navigator.language])]
) {
  const seen = new Set<string>();
  const result: string[] = [];
  for(const tag of [first, ...suggested, ...CODES]) {
    const code = toTranslatable(tag);
    if(!code || seen.has(code)) continue;
    seen.add(code);
    result.push(code);
  }

  return result;
}
