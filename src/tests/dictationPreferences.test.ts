import {installLocalStrings} from '@/tests/helpers/localLangPack';
import {installTinyAsr} from '@lib/dictation/tinyasr';
import {
  getDictationTag,
  getDictationVariant,
  getEnabledDictationLanguages,
  getVoiceTranscriptionMode,
  getWebSpeechTag,
  isDictationAutoDetect,
  isLiveTextEnabled,
  onDictationPreferencesChange,
  selectDictationLanguage,
  setDictationAutoDetect,
  setDictationLanguageEnabled,
  setDictationVariant,
  setLiveTextEnabled,
  setVoiceTranscriptionMode,
  toWebSpeechTag
} from '@lib/dictation/dictationPreferences';
import {downloadDictationModel, getDictationModelDownload} from '@lib/dictation/modelDownloads';
import {getDictationLanguageName, getVariantFullName, getVariantName} from '@components/chat/dictation/languageNames';

vi.mock('@lib/dictation/tinyasr', async() => {
  const {makeTinyAsrVariants} = await import('@/tests/helpers/tinyAsrVariants');
  const models = [
    {id: 'en-ru-uk', languages: ['en', 'ru', 'uk'], bases: ['en', 'ru', 'uk']},
    {id: 'uz', languages: ['en', 'uz-Latn', 'uz-Latin-Russian', 'uz-Cyrl'], bases: ['uz']},
    {id: 'ar', languages: ['ar', 'ar-EG', 'ar-Levantine', 'ar-Gulf'], bases: ['ar']}
  ];
  return {
    getTinyAsrBases: () => models.flatMap((model) => model.bases),
    getTinyAsrVariants: makeTinyAsrVariants(() => models),
    installTinyAsr: vi.fn()
  };
});

const accountSession = vi.hoisted(() => ({current: {} as object, ended: new WeakSet<object>()}));
vi.mock('@lib/accounts/bindManagersToAccount', () => ({
  bindManagersToSession: () => accountSession.current,
  getSessionOf: (managers: object) => ({ended: accountSession.ended.has(managers)})
}));

const KEYS = ['tweb-dictation-auto', 'tweb-dictation-langs', 'tweb-dictation-variant-uz', 'tweb-dictation-variant-ar'];

describe('dictation: the preferences', () => {
  beforeEach(() => KEYS.forEach((key) => localStorage.removeItem(key)));

  test('Auto-Detect is on by default; a value that is not one is the default', () => {
    expect(isDictationAutoDetect()).toBe(true);
    localStorage.setItem('tweb-dictation-auto', 'maybe');
    expect(isDictationAutoDetect()).toBe(true);
    setDictationAutoDetect(false);
    expect(isDictationAutoDetect()).toBe(false);
    expect(localStorage.getItem('tweb-dictation-auto')).toBe('0');
  });

  test('none picked yet, the downloaded languages are the enabled ones; picked ones are kept, stale ones left out', () => {
    expect(getEnabledDictationLanguages(['en', 'ru', 'uk'])).toEqual(['en', 'ru', 'uk']);
    localStorage.setItem('tweb-dictation-langs', 'ru,xx,uz');
    expect(getEnabledDictationLanguages(['en'])).toEqual(['ru', 'uz']);
    localStorage.setItem('tweb-dictation-langs', 'de-DE');
    expect(getEnabledDictationLanguages([], (lang) => lang === 'de-DE')).toEqual(['de-DE']);
  });

  test('a language picked is it alone, Auto-Detect off; toggled ones keep the catalog\'s order; the last one off is Auto-Detect again', () => {
    const changes = vi.fn();
    const off = onDictationPreferencesChange(changes);
    selectDictationLanguage('ru');
    expect(isDictationAutoDetect()).toBe(false);
    expect(getEnabledDictationLanguages([])).toEqual(['ru']);

    setDictationLanguageEnabled('en', true, getEnabledDictationLanguages([]));
    expect(getEnabledDictationLanguages([])).toEqual(['en', 'ru']);
    setDictationLanguageEnabled('ru', false, getEnabledDictationLanguages([]));
    expect(getEnabledDictationLanguages([])).toEqual(['en']);
    expect(isDictationAutoDetect()).toBe(false);
    setDictationLanguageEnabled('en', false, getEnabledDictationLanguages([]));
    expect(isDictationAutoDetect()).toBe(true);
    expect(changes).toHaveBeenCalledTimes(4);
    off();
  });

  test('a variant per language: the first by default, the one picked (in any case) while the model has it', () => {
    expect(getDictationVariant('uz')).toBe('uz-Latn');
    setDictationVariant('uz', 'uz-Cyrl');
    expect(getDictationVariant('uz')).toBe('uz-Cyrl');
    localStorage.setItem('tweb-dictation-variant-uz', 'UZ-CYRL');
    expect(getDictationVariant('uz')).toBe('uz-Cyrl');
    localStorage.setItem('tweb-dictation-variant-uz', 'uz-Arab');
    expect(getDictationVariant('uz')).toBe('uz-Latn');
    expect(isDictationAutoDetect()).toBe(true);
    expect(localStorage.getItem('tweb-dictation-langs')).toBeNull();
  });

  test('a session is given the exact tag: the variant of a base, a tag the model has as it is', () => {
    setDictationVariant('uz', 'uz-Latin-Russian');
    expect(getDictationTag('uz')).toBe('uz-Latin-Russian');
    expect(getDictationTag('uz-UZ')).toBe('uz-Latin-Russian');
    expect(getDictationTag('ar-EG')).toBe('ar-EG');
    expect(getDictationTag('en-US')).toBe('en');
    expect(getDictationTag('de-DE')).toBe('de-DE');
  });

  test('the browser\'s recognizer gets a region as it is, the base for a script or a dialect of tinyasr\'s', () => {
    expect(toWebSpeechTag('ar-EG')).toBe('ar-EG');
    expect(toWebSpeechTag('ar-Levantine')).toBe('ar');
    expect(toWebSpeechTag('ar-Gulf')).toBe('ar');
    expect(toWebSpeechTag('uz-Cyrl')).toBe('uz');
    expect(toWebSpeechTag('uz-Latin-Russian')).toBe('uz');
    expect(toWebSpeechTag('es-419')).toBe('es-419');

    setDictationVariant('ar', 'ar-EG');
    expect(getWebSpeechTag('ar')).toBe('ar-EG');
    setDictationVariant('ar', 'ar-Levantine');
    expect(getWebSpeechTag('ar')).toBe('ar');
    expect(getWebSpeechTag('de-DE')).toBe('de-DE');
  });
});

describe('dictation: the names of languages and their variants', () => {
  beforeAll(() => {
    installLocalStrings();
  });

  test('standard subtags by the browser\'s names, tinyasr\'s own by their keys, the rest as written', () => {
    expect(getVariantFullName('uz-Cyrl')).toBe('Uzbek (Cyrillic)');
    expect(getVariantFullName('uz-Latn')).toBe('Uzbek (Latin)');
    expect(getVariantFullName('ar-EG')).toBe('Arabic (Egypt)');
    expect(getVariantFullName('ar-Levantine')).toBe('Arabic (Levantine)');
    expect(getVariantFullName('uz-Latin-Russian')).toBe('Uzbek (Latin, Russian)');
    expect(getVariantFullName('no-Bokmal')).toBe('Norwegian (Bokmål)');
    expect(getVariantFullName('no-Nynorsk')).toBe('Norwegian (Nynorsk)');
    expect(getVariantFullName('sr-Cyrl')).toBe('Serbian (Cyrillic)');
    expect(getVariantFullName('sr-Latn')).toBe('Serbian (Latin)');
    expect(getVariantName('ar-Najdi')).toBe('Najdi');
    expect(getVariantName('ar')).toBe('Arabic');
    expect(getVariantFullName('ar')).toBe('Arabic');
    expect(getDictationLanguageName('uz-Cyrl')).toBe('Uzbek (Cyrillic)');
    expect(getDictationLanguageName('en-US')).toBe('American English');
  });
});

describe('dictation: model downloads', () => {
  test('one download per model however many wait; one waiter giving up does not stop it for another', async() => {
    let finish: () => void;
    let signal: AbortSignal;
    vi.mocked(installTinyAsr).mockImplementation((_, options) => {
      signal = options.signal;
      options.onProgress(5, 10);
      return new Promise<void>((resolve) => finish = resolve);
    });

    const waiter = new AbortController();
    const progress = vi.fn();
    const first = downloadDictationModel('uz', {signal: waiter.signal, onProgress: progress});
    const kept = downloadDictationModel('uz');
    expect(installTinyAsr).toHaveBeenCalledTimes(1);
    expect(getDictationModelDownload('uz')).toEqual({loaded: 5, total: 10});

    waiter.abort();
    await expect(first).rejects.toMatchObject({name: 'AbortError'});
    expect(signal.aborted).toBe(false);
    finish();
    await kept;
    expect(getDictationModelDownload('uz')).toBeUndefined();
  });

  test('a dictation never waits for the whole install the settings run: it has its own, which a failure of the other leaves going', async() => {
    const installs: {missingOnly: boolean, settle: (err?: Error) => void}[] = [];
    vi.mocked(installTinyAsr).mockReset().mockImplementation((_, options) => new Promise<void>((resolve, reject) => {
      installs.push({missingOnly: !!options.missingOnly, settle: (err) => err ? reject(err) : resolve()});
    }));
    const settings = downloadDictationModel('uz');
    settings.catch(() => {});
    const dictation = downloadDictationModel('uz', {missingOnly: true, signal: new AbortController().signal});
    expect(installs.map((install) => install.missingOnly)).toEqual([false, true]);
    installs[0].settle(new Error('tinylid'));
    await expect(settings).rejects.toThrow('tinylid');
    installs[1].settle();
    await expect(dictation).resolves.toBeUndefined();
    expect(getDictationModelDownload('uz')).toBeUndefined();
  });

  test('a download of one account session is never joined by another\'s: once the tab switched, the model downloads anew', async() => {
    const installs: (() => void)[] = [];
    vi.mocked(installTinyAsr).mockReset().mockImplementation(() => new Promise<void>((resolve) => installs.push(resolve)));
    const before = downloadDictationModel('uz');
    accountSession.current = {};
    const after = downloadDictationModel('uz');
    expect(installs).toHaveLength(2);
    installs.forEach((resolve) => resolve());
    await Promise.all([before, after]);
  });

  test('a whole install waiting for a dictation\'s own goes on in the account session it was asked in, and not once that is over', async() => {
    const installs: {managers: object, resolve: () => void}[] = [];
    vi.mocked(installTinyAsr).mockReset().mockImplementation((_, options) => new Promise<void>((resolve) => {
      installs.push({managers: options.managers, resolve});
    }));
    const first = accountSession.current = {};
    const dictation = downloadDictationModel('en-ru-uk', {missingOnly: true});
    const settings = downloadDictationModel('en-ru-uk');
    settings.catch(() => {});
    expect(installs.map((install) => install.managers)).toEqual([first]);
    accountSession.current = {};
    installs[0].resolve();
    await dictation;
    await vi.waitFor(() => expect(installs).toHaveLength(2));
    expect(installs[1].managers).toBe(first);
    installs[1].resolve();
    await settings;

    const dictation2 = downloadDictationModel('ar', {missingOnly: true});
    const settings2 = downloadDictationModel('ar');
    settings2.catch(() => {});
    const session = accountSession.current;
    accountSession.current = {};
    accountSession.ended.add(session);
    installs[2].resolve();
    await dictation2;
    await expect(settings2).rejects.toMatchObject({name: 'AbortError'});
    expect(installs).toHaveLength(3);
  });

  test('the last waiter that may give up giving up stops it', async() => {
    let signal: AbortSignal;
    vi.mocked(installTinyAsr).mockReset().mockImplementation((_, options) => {
      signal = options.signal;
      return new Promise<void>((_, reject) => options.signal.addEventListener('abort', () => reject(new DOMException('', 'AbortError'))));
    });
    const waiter = new AbortController();
    const download = downloadDictationModel('ar', {signal: waiter.signal});
    waiter.abort();
    await expect(download).rejects.toMatchObject({name: 'AbortError'});
    expect(signal.aborted).toBe(true);
  });
});

describe('dictation: Transcription\'s own preferences', () => {
  const OWN_KEYS = ['tweb-dictation-live-text', 'tweb-transcription-premium'];
  beforeEach(() => OWN_KEYS.forEach((key) => localStorage.removeItem(key)));

  test('Transcribe while recording is on by default, turns off and on, and says it changed', () => {
    const listener = vi.fn();
    const unsubscribe = onDictationPreferencesChange(listener);
    expect(isLiveTextEnabled()).toBe(true);
    setLiveTextEnabled(false);
    expect(isLiveTextEnabled()).toBe(false);
    setLiveTextEnabled(true);
    expect(isLiveTextEnabled()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(2);
    unsubscribe();
  });

  test('another tab\'s change of a speech preference is told here too; other keys are not', () => {
    const listener = vi.fn();
    const unsubscribe = onDictationPreferencesChange(listener);
    localStorage.setItem('tweb-transcription-premium', 'device');
    const fromOtherTab = (key: string) => window.dispatchEvent(new StorageEvent('storage', {key, storageArea: localStorage}));
    fromOtherTab('tweb-transcription-premium');
    expect(listener).toHaveBeenCalledTimes(1);
    expect(getVoiceTranscriptionMode(true)).toBe('device');
    fromOtherTab('tweb-dictation-live-text');
    fromOtherTab('tweb-dictation-auto');
    fromOtherTab('tweb-dictation-langs');
    fromOtherTab('tweb-dictation-variant-uz');
    expect(listener).toHaveBeenCalledTimes(5);
    fromOtherTab('tweb-something-else');
    expect(listener).toHaveBeenCalledTimes(5);
    unsubscribe();
  });

  test('voice messages: on the device without Premium, whatever is kept; in the cloud by default with it', () => {
    expect(getVoiceTranscriptionMode(false)).toBe('device');
    expect(getVoiceTranscriptionMode(true)).toBe('cloud');
    setVoiceTranscriptionMode(false, 'cloud');
    expect(getVoiceTranscriptionMode(false)).toBe('device');
    expect(getVoiceTranscriptionMode(true)).toBe('cloud');
    setVoiceTranscriptionMode(true, 'device');
    expect(getVoiceTranscriptionMode(true)).toBe('device');
    expect(getVoiceTranscriptionMode(false)).toBe('device');
    setVoiceTranscriptionMode(true, 'cloud');
    expect(getVoiceTranscriptionMode(true)).toBe('cloud');
    expect(getVoiceTranscriptionMode(false)).toBe('device');
  });

  test('a picked mode says it changed', () => {
    const listener = vi.fn();
    const unsubscribe = onDictationPreferencesChange(listener);
    setVoiceTranscriptionMode(true, 'device');
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
  });
});
