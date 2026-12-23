import {beforeEach, describe, expect, it} from 'vitest';
import {getDictationTag, getDictationVariant, setDictationVariant} from '@lib/dictation/dictationPreferences';
import {
  getBaseLanguage,
  getTinyAsrModel,
  getTinyAsrVariants,
  resolveModelLanguages,
  setTinyAsrCatalog,
  toPackTag
} from '@lib/dictation/tinyasr/catalog';
import {NORDIC, SERVER_LIST_V9, SOUTH_SLAVIC} from '@/tests/helpers/tinyAsrServerList';

describe('the languages tinyasr 9 added', () => {
  beforeEach(() => setTinyAsrCatalog(SERVER_LIST_V9, 9));

  it('leaves the paragraph model out of the packs', () => {
    expect(getTinyAsrModel('tinypar')).toBeUndefined();
  });

  it('routes Norwegian by any of its codes to the Nordic pack', () => {
    for(const tag of ['no', 'nb', 'nn', 'nb-NO', 'nn_NO', 'no-NO', 'no-Bokmal', 'no-Nynorsk']) {
      expect(getTinyAsrModel(tag)?.languages, tag).toEqual(NORDIC);
    }

    expect(getBaseLanguage('nb-NO')).toBe('no');
    expect(getTinyAsrVariants('nb')).toEqual(['no-Bokmal', 'no-Nynorsk']);
  });

  it('gives each Norwegian code its variant', () => {
    expect(toPackTag('nb')).toBe('no-Bokmal');
    expect(toPackTag('nn-NO')).toBe('no-Nynorsk');
    expect(getDictationTag('nb')).toBe('no-Bokmal');
    expect(getDictationTag('nn')).toBe('no-Nynorsk');
    expect(getDictationTag('nn-NO')).toBe('no-Nynorsk');
    expect(getDictationTag('no')).toBe('no-Bokmal');
    expect(getDictationVariant('no')).toBe('no-Bokmal');
    expect(resolveModelLanguages(NORDIC, ['nn', 'nb'])).toEqual(['no-Nynorsk', 'no-Bokmal']);
    expect(resolveModelLanguages(NORDIC, ['no'])).toEqual(['no-Bokmal']);
  });

  it('routes Serbian by its script, Cyrillic by default', () => {
    for(const tag of ['sr', 'sr-RS', 'sr-Cyrl', 'sr-Latn', 'sr-Latn-RS']) {
      expect(getTinyAsrModel(tag)?.languages, tag).toEqual(SOUTH_SLAVIC);
    }

    expect(getTinyAsrVariants('sr')).toEqual(['sr-Cyrl', 'sr-Latn']);
    expect(getDictationTag('sr')).toBe('sr-Cyrl');
    expect(getDictationTag('sr-RS')).toBe('sr-Cyrl');
    expect(getDictationTag('sr-Latn')).toBe('sr-Latn');
    expect(getDictationTag('sr-Latn-RS')).toBe('sr-Latn');
    expect(resolveModelLanguages(SOUTH_SLAVIC, ['sr-Latn-RS', 'hr-HR'])).toEqual(['sr-Latn', 'hr']);
    expect(resolveModelLanguages(SOUTH_SLAVIC, ['sr'])).toEqual(['sr-Cyrl']);
  });

  it('routes the plain languages to their packs', () => {
    expect(getTinyAsrModel('hr-HR')?.languages).toEqual(SOUTH_SLAVIC);
    for(const lang of ['bs', 'sl', 'mk', 'bg']) expect(getTinyAsrModel(lang)?.languages).toEqual(SOUTH_SLAVIC);
    for(const lang of ['nl', 'sv', 'da', 'is', 'af']) expect(getTinyAsrModel(lang)?.languages).toEqual(NORDIC);
    expect(getTinyAsrModel('ko-KR')?.languages).toEqual(['ko']);
    expect(getTinyAsrModel('vi')?.languages).toEqual(['vi']);
    expect(getDictationTag('ko-KR')).toBe('ko');
    expect(getDictationTag('hr')).toBe('hr');
  });

  it('keeps the older routing', () => {
    expect(getDictationTag('zh-Hant-TW')).toBe('zh-Hant');
    expect(getDictationTag('zh-TW')).toBe('zh-Hant');
    expect(getDictationTag('zh-HK')).toBe('zh-Hant');
    expect(getDictationTag('zh-CN')).toBe('zh-Hans');
    expect(getDictationTag('zh')).toBe('zh-Hans');
    expect(resolveModelLanguages(['zh-Hans', 'zh-Hant'], ['zh-TW'])).toEqual(['zh-Hant']);
    setDictationVariant('zh', 'zh-Hans');
    try {
      expect(getDictationTag('zh-TW')).toBe('zh-Hans');
    } finally {
      setDictationVariant('zh', '');
    }
    expect(getDictationTag('uz-UZ')).toBe('uz-Latn');
    expect(getDictationTag('ar-EG')).toBe('ar-EG');
  });
});
