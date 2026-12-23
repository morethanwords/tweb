import {
  buildTinyAsrCatalog,
  getBaseLanguage,
  getLineId,
  getLineLanguages,
  getTinyAsrBases,
  getTinyAsrHelper,
  getTinyAsrModel,
  getTinyAsrModels,
  getTinyAsrVariants,
  hasTinyAsrModels,
  resolveModelLanguages,
  setTinyAsrCatalog
} from '@lib/dictation/tinyasr/catalog';
import {ARABIC, HINDI, SERVER_LIST, serverEntry as entry, UZBEK} from '@/tests/helpers/tinyAsrServerList';

describe('tinyasr catalog from the server\'s list', () => {
  beforeEach(() => setTinyAsrCatalog(SERVER_LIST, 6));

  test('a pack\'s line id is its tags joined, by "+" once a tag has a variant; and back', () => {
    expect(getLineId(['en', 'ru', 'uk'])).toBe('en-ru-uk');
    expect(getLineId(['uz'])).toBe('uz');
    expect(getLineId(UZBEK)).toBe('uz-Latn+uz-Latin-Russian+uz-Cyrl');
    expect(getLineLanguages('en-ru-uk')).toEqual(['en', 'ru', 'uk']);
    expect(getLineLanguages('uz')).toEqual(['uz']);
    expect(getLineLanguages('uz-Latn+uz-Latin-Russian+uz-Cyrl')).toEqual(UZBEK);
    expect(getLineLanguages('zh-Hans+zh-Hant')).toEqual(['zh-Hans', 'zh-Hant']);
  });

  test('the helpers are told apart by their languages', () => {
    expect(getTinyAsrHelper('silero-vad')).toEqual({id: 'silero-vad', documentId: '5456570613139286128', languages: ['silero-vad'], bytes: 1945092, version: 1});
    expect(getTinyAsrHelper('tinylid')).toEqual({id: 'tinylid', documentId: '5197431034030894146', languages: ['tinylid'], bytes: 3873157, version: 5});
    expect(hasTinyAsrModels()).toBe(true);
  });

  test('superseded packs are left out: "id" beside "id-ms", "uz" beside the Uzbek pack with its scripts', () => {
    expect(getTinyAsrModels().map((model) => model.id)).toEqual([
      'en-ru-uk',
      'fr-de',
      'es-it-pt',
      'pl-cs-sk',
      ARABIC.join('+'),
      'zh-Hans+zh-Hant',
      'id-ms',
      UZBEK.join('+'),
      'fa',
      'km',
      'tr-az',
      HINDI.join('+')
    ]);
  });

  test('a pack keeps its document, size and version from the list', () => {
    expect(getTinyAsrModel('ru')).toEqual({
      id: 'en-ru-uk',
      documentId: '5467792662604066006',
      languages: ['en', 'ru', 'uk'],
      bases: ['en', 'ru', 'uk'],
      bytes: 33400924,
      version: 2
    });
  });

  test('every base some pack serves, in the list\'s order', () => {
    expect(getTinyAsrBases()).toEqual([
      'en', 'ru', 'uk', 'fr', 'de', 'es', 'it', 'pt', 'pl', 'cs', 'sk', 'ar', 'zh', 'id', 'ms', 'uz', 'fa', 'km', 'tr', 'az',
      'hi', 'mr', 'ur'
    ]);
  });

  test('a language finds its pack by its exact tag, else by its base', () => {
    expect(getBaseLanguage('pt_BR')).toBe('pt');
    expect(getTinyAsrModel('en-US')?.id).toBe('en-ru-uk');
    expect(getTinyAsrModel('pt-BR')?.id).toBe('es-it-pt');
    expect(getTinyAsrModel('uz')?.id).toBe(UZBEK.join('+'));
    expect(getTinyAsrModel('uz-cyrl')?.id).toBe(UZBEK.join('+'));
    expect(getTinyAsrModel('id')?.id).toBe('id-ms');
    expect(getTinyAsrModel('zh-TW')?.id).toBe('zh-Hans+zh-Hant');
    expect(getTinyAsrModel('ar-SA')?.id).toBe(ARABIC.join('+'));
    expect(getTinyAsrModel('ja')).toBeUndefined();
    expect(getTinyAsrModel('')).toBeUndefined();
  });

  test('a base\'s variants: the usual script first, then the pack\'s order', () => {
    expect(getTinyAsrVariants('uz')).toEqual(UZBEK);
    expect(getTinyAsrVariants('zh')).toEqual(['zh-Hans', 'zh-Hant']);
    expect(getTinyAsrVariants('ar')).toEqual(ARABIC);
    expect(getTinyAsrVariants('en')).toEqual(['en']);
    expect(getTinyAsrVariants('ja')).toEqual([]);
  });

  test('a session starts in the exact tags it is given, as the pack spells them; a base in its default variant', () => {
    expect(resolveModelLanguages(UZBEK, ['uz-cyrl'])).toEqual(['uz-Cyrl']);
    expect(resolveModelLanguages(UZBEK, ['uz'])).toEqual(['uz-Latn']);
    expect(resolveModelLanguages(['en', 'ru', 'uk'], ['de'])).toEqual(['en']);
  });

  test('what the library cannot read is left out; so is an entry without languages', () => {
    const catalog = buildTinyAsrCatalog([
      entry('1', ['silero-vad'], 10, 1),
      entry('2', ['en'], 10, 7),
      entry('3', [], 10, 1),
      entry('4', ['fr'], 10, 6)
    ], 6);
    expect(catalog.models.map((model) => model.id)).toEqual(['fr']);
    expect(catalog.vad?.documentId).toBe('1');
    expect(catalog.lid).toBeUndefined();
  });

  test('tinyasr\'s paragraph model, listed from version 8 on, is no pack', () => {
    const catalog = buildTinyAsrCatalog([
      entry('1', ['silero-vad'], 10, 7),
      entry('5231008886487562768', ['tinypar'], 714848, 8),
      entry('3', ['ko'], 10, 9)
    ], 9);
    expect(catalog.models.map((model) => model.id)).toEqual(['ko']);
    expect(catalog.models.flatMap((model) => model.bases)).toEqual(['ko']);
  });

  test('two entries of one line: the first is the line\'s', () => {
    const catalog = buildTinyAsrCatalog([entry('1', ['fr', 'de'], 10, 1), entry('2', ['fr', 'de'], 20, 2)], 6);
    expect(catalog.models.map((model) => model.documentId)).toEqual(['1']);
  });

  test('a base two packs offer equally goes to the first of them', () => {
    const catalog = buildTinyAsrCatalog([entry('1', ['en', 'ru'], 10, 1), entry('2', ['en', 'fa'], 10, 1)], 6);
    expect(catalog.models.map((model) => model.bases)).toEqual([['en', 'ru'], ['fa']]);
  });

  test('an empty list: no packs, nothing offered', () => {
    setTinyAsrCatalog([], 6);
    expect(getTinyAsrModels()).toEqual([]);
    expect(hasTinyAsrModels()).toBe(false);
    expect(getTinyAsrBases()).toEqual([]);
  });

  test('a list without VAD offers nothing', () => {
    setTinyAsrCatalog(SERVER_LIST.filter((item) => !item.languages.includes('silero-vad')), 6);
    expect(hasTinyAsrModels()).toBe(false);
  });
});
