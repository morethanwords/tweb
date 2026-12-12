import {vi, describe, test, expect, beforeEach} from 'vitest';

const tinyasr = vi.hoisted(() => {
  const models = [
    {id: 'zh', languages: ['zh-Hans', 'zh-Hant'], bases: ['zh']},
    {id: 'en', languages: ['en'], bases: ['en']},
    {id: 'en-ru-uk', languages: ['en', 'ru', 'uk'], bases: ['en', 'ru', 'uk']}
  ];
  return {
    models,
    last: '',
    installed: ['zh', 'en'],
    getInstalledTinyAsrModels: async() => tinyasr.installed,
    getLastSpokenLanguage: () => tinyasr.last,
    getTinyAsrBases: () => ['zh', 'en'],
    getTinyAsrModel: (lang: string) => models.find((model) => model.bases.includes(lang.split('-')[0].toLowerCase())),
    getTinyAsrModels: () => models,
    getTinyAsrVariants: (base: string) => base === 'zh' ? ['zh-Hans', 'zh-Hant'] : [],
    isTinyAsrSupported: () => true,
    hasTinyAsrModels: () => true,
    startTinyAsr: vi.fn()
  };
});

vi.mock('@lib/dictation/tinyasr', () => tinyasr);
vi.mock('@lib/dictation/speechAvailability', () => ({isSpeechToTextAllowed: () => true}));
vi.mock('@lib/dictation/speechRecognition', () => ({startSpeechRecognition: vi.fn()}));

import {planAutomaticDictation} from '@lib/dictation/dictationEngine';

describe('planAutomaticDictation: the language last heard', () => {
  beforeEach(() => {
    tinyasr.last = '';
    tinyasr.installed = ['zh', 'en'];
  });

  test('starts in the person\'s own script of it', async() => {
    tinyasr.last = 'zh';
    const plan = await planAutomaticDictation(['en-US', 'zh-Hant-TW']);
    expect(plan).toMatchObject({engine: 'tinyasr', lang: 'zh-Hant'});
    expect(plan.engine === 'tinyasr' && plan.languages[0]).toBe('zh-Hant');
  });

  test('without one, the first of the person\'s languages', async() => {
    const plan = await planAutomaticDictation(['en-US', 'zh-Hant-TW']);
    expect(plan).toMatchObject({engine: 'tinyasr', lang: 'en-US'});
  });
});

describe('planAutomaticDictation: nothing installed', () => {
  beforeEach(() => {
    tinyasr.last = '';
    tinyasr.installed = [];
  });

  test('the pack to download is planned as it will be once it is there: tinylid tells its languages apart from the first words', async() => {
    tinyasr.models.reverse();
    try {
      const plan = await planAutomaticDictation(['en-US']);
      expect(plan).toMatchObject({engine: 'tinyasr', lang: 'en-US', model: {id: 'en-ru-uk'}});
      expect(plan.engine === 'tinyasr' && plan.lid).toEqual({modelIds: ['en-ru-uk'], candidates: ['en']});
      expect(plan.engine === 'tinyasr' && plan.languages).toEqual(expect.arrayContaining(['en-US', 'ru', 'uk']));
    } finally {
      tinyasr.models.reverse();
    }
  });
});
