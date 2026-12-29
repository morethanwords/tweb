// @vitest-environment ./src/tests/domEnv.ts
import {FakeTrack, installFakeMicrophone, openDictationLanguageMenu, useComposerDictation, type ComposerDictationMountOptions} from '@/tests/helpers/composerDictation';
import {installLocalStrings} from '@/tests/helpers/localLangPack';
import {FakeSpeechRecognition, useFakeSpeechRecognition} from '@/tests/helpers/fakeSpeechRecognition';
import {hideToast, toast, toastNew} from '@components/toast';
import contextMenuController from '@helpers/contextMenuController';
import pause from '@helpers/schedulers/pause';
import getStream from '@lib/calls/helpers/getStream';
import I18n from '@lib/langPack';
import {createCaptureContext, ensureTinyAsrSessionModels, installTinyAsr, prewarmTinyAsr, refreshTinyAsrCatalog, startTinyAsr, type TinyAsrModel} from '@lib/dictation/tinyasr';
import collectUnhandledRejections from '@/tests/helpers/collectUnhandledRejections';
import {makeTabStackSlider} from '@/tests/helpers/tabStackSlider';
import {isDictationAutoDetect, selectDictationLanguage, setDictationAutoDetect, setDictationVariant} from '@lib/dictation/dictationPreferences';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {downloadDictationModel, getDictationModelDownload, getDownloadingDictationModels} from '@lib/dictation/modelDownloads';
import {isSpeechToTextAllowed} from '@lib/dictation/speechAvailability';

const engine = vi.hoisted(() => {
  const VAD_BYTES = 1945092;
  const models = [
    {id: 'en-ru-uk', languages: ['en', 'ru', 'uk'], bases: ['en', 'ru', 'uk'], bytes: 33400924},
    {id: 'en-es-it-pt', languages: ['en', 'es', 'it', 'pt'], bases: ['es', 'it', 'pt'], bytes: 32201827},
    {id: 'en-fa', languages: ['en', 'fa'], bases: ['fa'], bytes: 30111618},
    {id: 'uz', languages: ['en', 'uz-Latn', 'uz-Latin-Russian', 'uz-Cyrl'], bases: ['uz'], bytes: 34192850}
  ] as TinyAsrModel[];
  return {VAD_BYTES, models, supported: true, vad: true, installed: [] as string[], cacheError: false, spoken: '', contexts: [] as {close: ReturnType<typeof vi.fn>}[]};
});

vi.mock('@lib/dictation/tinyasr', async() => {
  const {makeTinyAsrVariants, tagBase} = await import('@/tests/helpers/tinyAsrVariants');
  const find = (lang: string) => engine.models.find((model) => model.languages.some((tag) => tag.toLowerCase() === lang.toLowerCase())) ||
    engine.models.find((model) => model.bases.includes(tagBase(lang)));
  return {
    TINYASR_MODELS: engine.models,
    getTinyAsrModels: () => engine.models,
    hasTinyAsrModels: () => !!engine.models.length && engine.vad,
    isTinyAsrSupported: () => engine.supported,
    getTinyAsrModel: find,
    getTinyAsrBases: () => engine.models.flatMap((model) => model.bases),
    getTinyAsrVariants: makeTinyAsrVariants(() => engine.models),
    getTinyAsrModelStatus: async(id: string) => engine.installed.includes(id) ? 'installed' : 'missing',
    getLastSpokenLanguage: () => engine.spoken,
    getInstalledTinyAsrModels: async() => {
      if(engine.cacheError) throw new DOMException('denied', 'SecurityError');
      return [...engine.installed];
    },
    isTinyAsrInstalled: async(id: string) => {
      if(engine.cacheError) throw new DOMException('denied', 'SecurityError');
      return engine.installed.includes(id);
    },
    createCaptureContext: vi.fn(() => {
      const context = {close: vi.fn(async() => {})};
      engine.contexts.push(context);
      return context;
    }),
    getDownloadBytes: async(id: string) => engine.installed.includes(id) ?
      0 :
      engine.models.find((model) => model.id === id)!.bytes + engine.VAD_BYTES,
    installTinyAsr: vi.fn(),
    markTinyAsrModelManual: vi.fn(),
    ensureTinyAsrSessionModels: vi.fn(async() => 'ready'),
    refreshTinyAsrCatalog: vi.fn(async() => {}),
    prewarmTinyAsr: vi.fn(),
    startTinyAsr: vi.fn()
  };
});
vi.mock('@components/toast', () => {
  const shown = document.createElement('div');
  return {
    toast: vi.fn((content: Node) => {
      shown.replaceChildren(content);
      document.body.append(shown);
    }),
    toastNew: vi.fn(),
    hideToast: vi.fn(() => shown.replaceChildren())
  };
});
vi.mock('@lib/calls/helpers/getStream', () => ({default: vi.fn()}));
vi.mock('@components/appMediaPlaybackController', async() => (await import('@/tests/helpers/composerDictationMocks')).mediaPlayback());
vi.mock('@lib/dictation/speechAvailability', () => ({
  isSpeechToTextAllowed: vi.fn(() => true),
  isOnDeviceSpeechAvailable: () => true,
  hasTinyAsrCatalog: () => true,
  canAutoDownloadSpeechModels: () => true,
  onSpeechToTextAvailabilityChange: (listener: () => void) => {
    availabilityListeners.add(listener);
    return () => availabilityListeners.delete(listener);
  }
}));
const availabilityListeners = vi.hoisted(() => new Set<() => void>());
vi.mock('@components/chat/dictation/askDictationViaGoogle', () => ({default: vi.fn()}));

type Callbacks = Parameters<typeof startTinyAsr>[1];
type Session = {
  options: Parameters<typeof startTinyAsr>[0],
  callbacks: Callbacks,
  stop: ReturnType<typeof vi.fn<() => void>>,
  abort: ReturnType<typeof vi.fn<() => void>>,
  setLanguage: ReturnType<typeof vi.fn<(options: {modelId: string, languages: string[]}) => void>>,
  pause: ReturnType<typeof vi.fn<() => void>>,
  resume: ReturnType<typeof vi.fn<() => void>>
};

describe('dictation: on-device models (tinyasr)', () => {
  const browser = useFakeSpeechRecognition();
  const {mount: mountDictation} = useComposerDictation();
  let track: FakeTrack;
  let sessions: Session[];

  beforeAll(() => {
    installLocalStrings();
  });

  beforeEach(() => {
    engine.supported = true;
    engine.vad = true;
    engine.installed = ['en-ru-uk'];
    engine.cacheError = false;
    engine.spoken = '';
    engine.contexts = [];
    vi.mocked(createCaptureContext).mockClear();
    track = installFakeMicrophone();
    vi.mocked(toastNew).mockClear();
    vi.mocked(toast).mockClear();
    vi.mocked(hideToast).mockClear();
    ['tweb-dictation-auto', 'tweb-dictation-langs', 'tweb-dictation-variant-uz'].forEach((key) => localStorage.removeItem(key));
    sessions = [];
    vi.mocked(installTinyAsr).mockReset().mockImplementation(async(id) => {
      engine.installed.push(id);
    });
    vi.mocked(startTinyAsr).mockReset().mockImplementation(async(options, callbacks) => {
      const session: Session = {
        options,
        callbacks,
        stop: vi.fn<() => void>(),
        abort: vi.fn<() => void>(),
        setLanguage: vi.fn<(options: {modelId: string, languages: string[]}) => void>(),
        pause: vi.fn<() => void>(),
        resume: vi.fn<() => void>()
      };
      sessions.push(session);
      callbacks.onStart();
      return session;
    });
  });

  afterEach(() => {
    contextMenuController.close();
  });

  const mount = (value?: string, managers?: ComposerDictationMountOptions['managers']) => mountDictation(value, {managers});

  async function startListening(value?: string, managers?: Parameters<typeof mount>[1]) {
    const context = await mount(value, managers);
    context.button.click();
    await pause(0);
    return {...context, session: sessions[sessions.length - 1]};
  }

  const hidden = async() => (await mount()).button.classList.contains('hide');

  test('the composer asks for the server\'s list of models when it is due, without waiting for it', async() => {
    vi.mocked(refreshTinyAsrCatalog).mockClear().mockReturnValue(new Promise(() => {}));
    const {button} = await mount();
    expect(refreshTinyAsrCatalog).toHaveBeenCalled();
    expect(button.classList.contains('hide')).toBe(false);
  });

  const toastKeys = () => vi.mocked(toastNew).mock.calls.map(([options]) => options.langPackKey);

  describe('which engine listens', () => {
    test('a language a model serves goes to tinyasr, with the language forced when picked', async() => {
      selectDictationLanguage('ru-RU');
      const {session, button} = await startListening();
      expect(session.options).toMatchObject({modelId: 'en-ru-uk', languages: ['ru'], track});
      expect(session.options.lid).toBeUndefined();
      expect(FakeSpeechRecognition.instances).toHaveLength(0);
      expect(button.getAttribute('aria-pressed')).toBe('true');
    });

    test('where tinyasr cannot run, the browser\'s recognizer listens as before', async() => {
      engine.supported = false;
      selectDictationLanguage('ru-RU');
      await startListening();
      expect(startTinyAsr).not.toHaveBeenCalled();
      expect(FakeSpeechRecognition.instances.map((recognition) => recognition.lang)).toEqual(['ru-RU']);
    });

    test('a list without a VAD this library reads: no session could start, so the browser\'s recognizer listens', async() => {
      engine.vad = false;
      selectDictationLanguage('ru-RU');
      await startListening();
      expect(startTinyAsr).not.toHaveBeenCalled();
      expect(FakeSpeechRecognition.instances.map((recognition) => recognition.lang)).toEqual(['ru-RU']);
    });

    test('a language no model serves goes to the browser\'s recognizer', async() => {
      selectDictationLanguage('de-DE');
      await startListening();
      expect(startTinyAsr).not.toHaveBeenCalled();
      expect(FakeSpeechRecognition.instances.map((recognition) => recognition.lang)).toEqual(['de-DE']);
    });

    test('offered where only tinyasr serves a language (Firefox, Safari), hidden where neither does', async() => {
      delete (globalThis as any).SpeechRecognition;
      browser.brands = undefined;
      expect(await hidden()).toBe(false);

      engine.supported = false;
      expect(await hidden()).toBe(true);

      engine.supported = true;
      (globalThis as any).SpeechRecognition = FakeSpeechRecognition;
      FakeSpeechRecognition.available.mockResolvedValue('unavailable');
      browser.languages = ['de-DE'];
      vi.spyOn(I18n, 'getLastRequestedNormalizedLangCode').mockReturnValue('de');
      expect(await hidden()).toBe(true);
    });

    test('hidden for want of a language, it is offered once one is picked in the settings; gone, it hears of them no more', async() => {
      delete (globalThis as any).SpeechRecognition;
      browser.brands = undefined;
      browser.languages = ['ja-JP'];
      vi.spyOn(I18n, 'getLastRequestedNormalizedLangCode').mockReturnValue('ja');
      const {button, dictation, middlewareHelper} = await mount();
      expect(button.classList.contains('hide')).toBe(true);

      selectDictationLanguage('ru');
      await pause(0);
      expect(button.classList.contains('hide')).toBe(false);

      const refresh = vi.spyOn(dictation, 'refresh');
      middlewareHelper.destroy();
      setDictationAutoDetect(true);
      selectDictationLanguage('uk');
      expect(refresh).not.toHaveBeenCalled();
    });
  });

  describe('Automatic', () => {
    test('the person\'s languages in one installed model: that model, tinylid telling them apart, starting in the first', async() => {
      browser.languages = ['ru-RU', 'uk-UA'];
      const {session} = await startListening();
      expect(session.options).toMatchObject({modelId: 'en-ru-uk', languages: ['en', 'ru', 'uk']});
      expect(session.options.lid).toEqual({modelIds: ['en-ru-uk'], candidates: ['en', 'ru', 'uk']});
      expect(installTinyAsr).not.toHaveBeenCalled();
    });

    test('an English person with a pack of other languages too: those are told apart, not English alone', async() => {
      const {session} = await startListening();
      expect(session.options).toMatchObject({modelId: 'en-ru-uk', languages: ['en', 'ru', 'uk']});
      expect(session.options.lid).toEqual({modelIds: ['en-ru-uk'], candidates: ['en']});
    });

    test('it starts in the language tinylid was last sure of (Android\'s tinylid_lang), in its model', async() => {
      engine.installed = ['en-ru-uk', 'en-fa'];
      engine.spoken = 'fa';
      const {session} = await startListening();
      expect(session.options).toMatchObject({modelId: 'en-fa', languages: ['fa', 'en', 'ru', 'uk']});
      expect(session.options.lid).toEqual({modelIds: ['en-ru-uk', 'en-fa'], candidates: ['en']});
      sessions[0].callbacks.onEnd();
      engine.spoken = 'es';
      const next = await startListening();
      expect(next.session.options).toMatchObject({modelId: 'en-ru-uk', languages: ['en', 'ru', 'uk', 'fa']});
    });

    test('across several installed models, tinylid picks among them', async() => {
      engine.installed = ['en-es-it-pt', 'en-fa'];
      browser.languages = ['es-ES', 'fa-IR'];
      const {session} = await startListening();
      expect(session.options.lid).toEqual({modelIds: ['en-es-it-pt', 'en-fa'], candidates: ['en', 'es', 'fa']});
      expect(installTinyAsr).not.toHaveBeenCalled();
    });

    test('with no model installed, the one of the first language a model serves is downloaded first', async() => {
      engine.installed = [];
      browser.languages = ['de-DE', 'es-ES'];
      const {session} = await startListening();
      expect(vi.mocked(installTinyAsr).mock.calls.map(([id]) => id)).toEqual(['en-es-it-pt']);
      expect(vi.mocked(installTinyAsr).mock.calls[0][1]).toMatchObject({missingOnly: true});
      expect(session.options).toMatchObject({modelId: 'en-es-it-pt', languages: ['en', 'es']});
    });

    test('where no model serves any of the person\'s languages, the browser\'s recognizer listens in the first', async() => {
      browser.languages = ['de-DE'];
      vi.spyOn(I18n, 'getLastRequestedNormalizedLangCode').mockReturnValue('de');
      await startListening();
      expect(startTinyAsr).not.toHaveBeenCalled();
      expect(FakeSpeechRecognition.instances.map((recognition) => recognition.lang)).toEqual(['de-DE']);
    });
  });

  const openMenu = async(button: HTMLElement) => (await openDictationLanguageMenu(button)).items;

  const checkedNames = (items: HTMLElement[]) => items.filter((item) => item.getAttribute('aria-checked') === 'true').map((item) => item.textContent);

  test('the menu: Auto-Detect first, then both engines\' languages once each (a model\'s by its base), a missing model\'s with its size; the settings are the screen\'s ⚙, not a row', async() => {
    const onDevice = new Set(['en', 'en-US', 'de']);
    FakeSpeechRecognition.available.mockImplementation(async({langs: [lang]}) => onDevice.has(lang) ? 'available' : 'unavailable');
    browser.brands = [{brand: 'Microsoft Edge'}, {brand: 'Chromium'}];
    browser.languages = ['en-US', 'es-ES'];
    const {button} = await mount();
    const items = await openMenu(button);
    const names = items.map((item) => item.textContent);
    expect(names).toEqual([
      'SpeechToText.AutoDetect',
      'English',
      'Spanish · 32.6 MB',
      'German',
      'Italian · 32.6 MB',
      'Persian · 30.6 MB',
      'Portuguese · 32.6 MB',
      'Russian',
      'Ukrainian',
      'Uzbek · 34.5 MBLatin'
    ]);
    expect(checkedNames(items)).toEqual(['SpeechToText.AutoDetect']);
    expect(items[1].getAttribute('role')).toBe('menuitemcheckbox');

    items[names.indexOf('Persian · 30.6 MB')].click();
    contextMenuController.close();
    expect(localStorage.getItem('tweb-dictation-langs')).toBe('fa');
    expect(isDictationAutoDetect()).toBe(false);
    await pause(0);
    expect(vi.mocked(installTinyAsr).mock.calls.map(([id]) => id)).toEqual(['en-fa']);
    button.click();
    await pause(0);
    expect(vi.mocked(installTinyAsr).mock.calls.map(([id]) => id)).toEqual(['en-fa']);
    expect(sessions[0].options).toMatchObject({modelId: 'en-fa', languages: ['fa']});
    sessions[0].callbacks.onEnd();

    const again = await openMenu(button);
    expect(checkedNames(again)).toEqual(['Persian']);
    again[0].click();
    contextMenuController.close();
    button.click();
    await pause(0);
    expect(sessions[1].options).toMatchObject({modelId: 'en-ru-uk', languages: ['en', 'ru', 'uk', 'fa'], lid: {candidates: ['en']}});
  });

  describe('a language written several ways (its variants)', () => {
    beforeEach(() => {
      engine.installed = ['en-ru-uk', 'uz'];
    });

    async function openVariants(button: HTMLElement) {
      const items = await openMenu(button);
      items.find((item) => item.textContent.startsWith('Uzbek'))!.click();
      await pause(0);
      await pause(0);
      const submenus = document.querySelectorAll<HTMLElement>('.btn-menu-submenu');
      return [...submenus[submenus.length - 1].querySelectorAll<HTMLElement>('.btn-menu-item')];
    }

    test('open on a page of their own; one picked is its language alone, Auto-Detect off, listened in exactly', async() => {
      const {button} = await mount();
      const variants = await openVariants(button);
      expect(variants.map((item) => item.textContent)).toEqual(['Uzbek (Latin)', 'Uzbek (Latin, Russian)', 'Uzbek (Cyrillic)']);
      expect(checkedNames(variants)).toEqual(['Uzbek (Latin)']);

      variants[2].click();
      contextMenuController.close();
      expect(isDictationAutoDetect()).toBe(false);
      expect(localStorage.getItem('tweb-dictation-langs')).toBe('uz');
      expect(localStorage.getItem('tweb-dictation-variant-uz')).toBe('uz-Cyrl');

      button.click();
      await pause(0);
      expect(sessions[0].options).toMatchObject({modelId: 'uz', languages: ['uz-Cyrl']});
      sessions[0].callbacks.onEnd();

      expect(checkedNames(await openMenu(button))).toEqual(['UzbekCyrillic']);
      contextMenuController.close();
      expect(checkedNames(await openVariants(button))).toEqual(['Uzbek (Cyrillic)']);
    });

    test('one whose model is not on the device starts downloading it as it is picked', async() => {
      engine.installed = ['en-ru-uk'];
      const {button} = await mount();
      (await openVariants(button))[1].click();
      contextMenuController.close();
      await pause(0);
      expect(vi.mocked(installTinyAsr).mock.calls.map(([id]) => id)).toEqual(['uz']);
      expect(getStream).not.toHaveBeenCalled();
    });

    test('one picked just before the tab switches to another account: nothing downloads through the next one', async() => {
      const {getCurrentAccount, setCurrentAccount} = await import('@lib/accounts/getCurrentAccount');
      engine.installed = ['en-ru-uk'];
      const {button} = await mount();
      const variants = await openVariants(button);
      const account = getCurrentAccount();
      try {
        variants[1].click();
        setCurrentAccount(account === 1 ? 2 : 1);
        contextMenuController.close();
        await pause(0);
        await pause(0);
        expect(installTinyAsr).not.toHaveBeenCalled();
      } finally {
        setCurrentAccount(account);
      }
    });

    test('one picked while tinyasr listens: all it heard is recognised again in it, replacing this dictation\'s text in one step, and it listens on', async() => {
      const {button, session, text, editor} = await startListening('Hi');
      session.callbacks.onUpdate('Salom dunyo', 'qa');
      expect(text()).toBe('Hi Salom dunyo qa');
      (await openVariants(button))[2].click();
      contextMenuController.close();
      await pause(0);
      await pause(0);
      expect(session.abort).not.toHaveBeenCalled();
      expect(sessions).toHaveLength(1);
      expect(session.setLanguage).toHaveBeenCalledWith({modelId: 'uz', languages: ['uz-Cyrl']});

      session.callbacks.onUpdate('Салом дунё', 'қа', undefined, true);
      expect(text()).toBe('Hi Салом дунё қа');
      expect(button.getAttribute('aria-pressed')).toBe('true');
      session.callbacks.onUpdate('қалайсиз', '');
      expect(text()).toBe('Hi Салом дунё қалайсиз');

      expect(editor.undo()).toBe(true);
      expect(text()).toBe('Hi Salom dunyo qa');
    });

    async function pickWhileDownloading() {
      engine.installed = ['en-ru-uk'];
      let finish: () => void;
      vi.mocked(installTinyAsr).mockImplementation((id) => new Promise<void>((resolve) => finish = () => {
        engine.installed.push(id);
        resolve();
      }));
      const {button, session, dictation} = await startListening('');
      (await openVariants(button))[2].click();
      contextMenuController.close();
      await pause(0);
      expect(session.setLanguage).not.toHaveBeenCalled();
      return {button, session, dictation, finish: () => finish()};
    }

    test('one whose model is not on the device yet: listened in once it came, its download the settings\' to show', async() => {
      const {session, finish} = await pickWhileDownloading();
      expect(getDownloadingDictationModels()).toEqual(['uz']);
      finish();
      await pause(0);
      await pause(0);
      expect(session.setLanguage).toHaveBeenCalledWith({modelId: 'uz', languages: ['uz-Cyrl']});
      expect(session.abort).not.toHaveBeenCalled();
    });

    test('a pick whose download is still going, then a pick of an installed language: the older one changes nothing when it ends', async() => {
      const {button, session, finish} = await pickWhileDownloading();

      (await openMenu(button)).find((item) => item.textContent.startsWith('Russian'))!.click();
      contextMenuController.close();
      await pause(0);
      await pause(0);
      expect(session.setLanguage).toHaveBeenCalledTimes(1);
      expect(session.setLanguage).toHaveBeenLastCalledWith({modelId: 'en-ru-uk', languages: ['ru']});

      finish();
      await pause(0);
      await pause(0);
      expect(session.setLanguage).toHaveBeenCalledTimes(1);
    });

    test('one whose model is still downloading, then the dictation is thrown away: the download is called off', async() => {
      const {dictation} = await pickWhileDownloading();
      const signal = vi.mocked(installTinyAsr).mock.calls[0][1]!.signal!;
      expect(signal.aborted).toBe(false);
      dictation.cancel();
      await pause(0);
      expect(signal.aborted).toBe(true);
      expect(toastKeys()).toEqual([]);
    });

    test('one a session cannot take up, its model downloading for the dictation started anew: thrown away, the download is called off', async() => {
      engine.installed = ['en-ru-uk'];
      vi.mocked(installTinyAsr).mockImplementation(() => new Promise<void>(() => {}));
      const startSession = vi.mocked(startTinyAsr).getMockImplementation()!;
      vi.mocked(startTinyAsr).mockImplementation(async(options, callbacks) => {
        const session = await startSession(options, callbacks);
        delete session.setLanguage;
        return session;
      });
      const {button, dictation} = await startListening('');
      (await openVariants(button))[2].click();
      contextMenuController.close();
      for(let i = 0; i < 4; ++i) await pause(0);
      expect(vi.mocked(installTinyAsr).mock.calls.map(([id]) => id)).toEqual(['uz']);
      const signal = vi.mocked(installTinyAsr).mock.calls[0][1]!.signal!;
      dictation.cancel();
      await pause(0);
      expect(signal.aborted).toBe(true);
      expect(toastKeys()).toEqual([]);
    });

    test('the browser\'s recognizer cannot hear it again: it starts anew in the language picked, the words staying', async() => {
      engine.supported = false;
      selectDictationLanguage('en');
      const {button, text} = await startListening('');
      const [recognition] = FakeSpeechRecognition.instances;
      recognition.emit([['good morning', true]]);
      const items = await openMenu(button);
      items.find((item) => item.textContent === 'Russian')!.click();
      contextMenuController.close();
      await pause(0);
      await pause(0);
      expect(FakeSpeechRecognition.instances.map((recognition) => recognition.lang)).toEqual(['en', 'ru']);
      expect(text()).toBe('Good morning');
      expect(button.getAttribute('aria-pressed')).toBe('true');
    });

    test('under Auto-Detect a session gets the variant picked, never the bare language', async() => {
      engine.installed = ['uz'];
      browser.languages = ['uz-UZ'];
      setDictationVariant('uz', 'uz-Latin-Russian');
      const {session} = await startListening();
      expect(session.options.modelId).toBe('uz');
      expect(session.options.languages).toContain('uz-Latin-Russian');
      expect(session.options.languages).not.toContain('uz');
    });

    test('where tinyasr cannot run, the browser\'s recognizer gets the base of a script variant', async() => {
      engine.supported = false;
      selectDictationLanguage('uz');
      setDictationVariant('uz', 'uz-Cyrl');
      await startListening();
      expect(FakeSpeechRecognition.instances.map((recognition) => recognition.lang)).toEqual(['uz']);
    });
  });

  test('Auto-Detect picked in the menu is only kept: what listens goes on', async() => {
    selectDictationLanguage('ru');
    const {button, session} = await startListening();
    (await openMenu(button))[0].click();
    contextMenuController.close();
    expect(isDictationAutoDetect()).toBe(true);
    expect(session.abort).not.toHaveBeenCalled();
    expect(button.getAttribute('aria-pressed')).toBe('true');
  });

  describe('the pill while a language picked is taken up (Android\'s DictationController.selectLanguage)', () => {
    const pillOf = (screen: {field: HTMLElement} | undefined) => screen!.field.querySelector<HTMLElement>('[aria-haspopup="menu"]')!;

    test('it says the language picked at once, while everything heard is recognised again in it', async() => {
      setDictationAutoDetect(true);
      engine.installed = ['en-ru-uk'];
      const {button, screen} = await mountDictation('', {screen: true});
      button.click();
      await pause(0);
      const session = sessions[sessions.length - 1];
      session.callbacks.onLanguage!('en');
      expect(pillOf(screen).textContent).toContain('English');

      (await openMenu(button)).find((item) => item.textContent.startsWith('Russian'))!.click();
      contextMenuController.close();
      await pause(0);
      await pause(0);
      expect(session.setLanguage).toHaveBeenCalledWith({modelId: 'en-ru-uk', languages: ['ru']});
      expect(pillOf(screen).textContent).toContain('Russian');
      expect(pillOf(screen).textContent).not.toContain('English');
    });

    test('its model downloading: the language picked at once; the download failing, the language listened in again', async() => {
      setDictationAutoDetect(true);
      engine.installed = ['en-ru-uk'];
      let fail!: () => void;
      vi.mocked(installTinyAsr).mockImplementation(() => new Promise<void>((_, reject) => fail = () => reject(new Error('network'))));
      const {button, screen} = await mountDictation('', {screen: true});
      button.click();
      await pause(0);
      const session = sessions[sessions.length - 1];
      session.callbacks.onLanguage!('en');

      (await openMenu(button)).find((item) => item.textContent.startsWith('Persian'))!.click();
      contextMenuController.close();
      await pause(0);
      expect(pillOf(screen).textContent).toContain('Persian');
      session.callbacks.onLanguage!('ru');
      expect(pillOf(screen).textContent).toContain('Persian');

      fail();
      await pause(0);
      await pause(0);
      expect(session.setLanguage).not.toHaveBeenCalled();
      expect(pillOf(screen).textContent).toContain('Russian');
    });
  });

  test('the screen\'s ⚙ stops the listening, keeping the words, and opens Speech to Text — once', async() => {
    class AppSpeechToTextTab {
      public open = vi.fn();
    }
    const slider = makeTabStackSlider();
    registerHotReloadGuard({appSidebarLeft: slider, tabs: {AppSpeechToTextTab}} as any);
    const pressSettings = (context: Awaited<ReturnType<typeof mountDictation>>) =>
      context.screen!.field.querySelector<HTMLElement>('[aria-label="Speech to Text Settings"]')!.click();
    const context = await mountDictation('', {screen: true});
    context.button.click();
    await pause(0);
    const session = sessions[sessions.length - 1];
    session.callbacks.onUpdate('Hello there', '');
    pressSettings(context);
    expect(session.stop).toHaveBeenCalled();
    expect(slider.createTab).toHaveBeenCalledWith(AppSpeechToTextTab);
    const [tab] = slider.history as AppSpeechToTextTab[];
    expect(tab.open).toHaveBeenCalledTimes(1);
    expect(context.dictation.isFinishingForSettings).toBe(true);
    const settingsControl = document.createElement('button');
    document.body.append(settingsControl);
    settingsControl.focus();
    session.callbacks.onEnd();
    expect(context.text()).toBe('Hello there');
    expect(document.activeElement).toBe(settingsControl);
    expect(context.dictation.isFinishingForSettings).toBe(false);
    settingsControl.remove();

    const next = await mountDictation('', {screen: true});
    next.button.click();
    await pause(0);
    pressSettings(next);
    expect(slider.createTab).toHaveBeenCalledTimes(1);
    expect(slider.closeTabsUntilTab).toHaveBeenCalledWith(tab);
    expect(tab.open).toHaveBeenCalledTimes(1);
    sessions[sessions.length - 1].callbacks.onEnd();
  });

  test('the server\'s gate going off while it listens (Premium lost, the app config): the listening stops, the words stay', async() => {
    const {session, text, button} = await startListening();
    session.callbacks.onUpdate('Hello there', '');
    const shown = text();
    expect(shown).toContain('Hello there');
    vi.mocked(isSpeechToTextAllowed).mockReturnValue(false);
    try {
      availabilityListeners.forEach((listener) => listener());
      expect(session.abort).toHaveBeenCalled();
      expect(text()).toBe(shown);
      expect(button.classList.contains('hide')).toBe(true);
    } finally {
      vi.mocked(isSpeechToTextAllowed).mockReturnValue(true);
    }
  });

  describe('a model download', () => {
    let finish: (error?: Error) => void;
    let progress: (loaded: number, total: number) => void;
    let signal: AbortSignal;

    beforeEach(() => {
      engine.installed = [];
      selectDictationLanguage('ru');
      vi.mocked(installTinyAsr).mockImplementation((id, options) => {
        signal = options!.signal!;
        progress = options!.onProgress!;
        return new Promise((resolve, reject) => finish = (error) => {
          if(error) return reject(error);
          engine.installed.push(id);
          resolve();
        });
      });
    });

    const placeholder = vi.fn<(placeholder: HTMLElement | undefined) => void>();
    const shown = () => placeholder.mock.lastCall?.[0]?.textContent;
    beforeEach(() => placeholder.mockReset());

    test('the microphone listens at once, the audio waiting for the model; the empty field says how far it is, then that it listens', async() => {
      const {button} = await mountDictation('', {setPlaceholder: placeholder});
      button.click();
      await pause(0);
      expect(getStream).toHaveBeenCalledTimes(1);
      expect(sessions).toHaveLength(1);
      expect(sessions[0].options.modelReady).toBeInstanceOf(Promise);
      expect(button.getAttribute('aria-pressed')).toBe('true');
      expect(shown()).toBe('Downloading model…');
      progress(17 * 1024 * 1024, 34 * 1024 * 1024);
      expect(shown()).toBe('Downloading model… 17 / 34 MB');
      expect(toast).not.toHaveBeenCalled();

      let ready = false;
      sessions[0].options.modelReady!.then(() => ready = true);
      finish();
      await pause(0);
      expect(ready).toBe(true);
      expect(shown()).toBe('Listening…');

      sessions[0].callbacks.onEnd();
      await pause(0);
      expect(placeholder.mock.lastCall![0]).toBeUndefined();
    });

    test('the pack downloaded at the start is the settings\' to show, and no full install is waited for', async() => {
      const {button} = await mountDictation('', {setPlaceholder: placeholder});
      button.click();
      await pause(0);
      progress(17, 34);
      expect(getDictationModelDownload('en-ru-uk')).toEqual({loaded: 17, total: 34});
      expect(getDownloadingDictationModels()).toEqual(['en-ru-uk']);
      finish();
      await pause(0);
      expect(getDownloadingDictationModels()).toEqual([]);
    });

    test('the 30 s of silence count from the model\'s arrival, not while it downloads', async() => {
      const {button} = await mountDictation('', {setPlaceholder: placeholder});
      vi.useFakeTimers();
      try {
        button.click();
        await vi.advanceTimersByTimeAsync(0);
        expect(button.getAttribute('aria-pressed')).toBe('true');
        await vi.advanceTimersByTimeAsync(45e3);
        expect(sessions[0].stop).not.toHaveBeenCalled();
        finish();
        await vi.advanceTimersByTimeAsync(29e3);
        expect(sessions[0].stop).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(2e3);
        expect(sessions[0].stop).toHaveBeenCalledTimes(1);
      } finally {
        vi.useRealTimers();
      }
    });

    test('the backlog full while the model still downloads: it finishes with the bin still there, which calls it all off', async() => {
      const {button, screen} = await mountDictation('', {setPlaceholder: placeholder, screen: true});
      const bin = () => screen!.field.querySelector<HTMLElement>('[aria-label="Delete"]');
      button.click();
      await pause(0);
      expect(bin()).not.toBeNull();
      sessions[0].callbacks.onBacklog!();
      expect(sessions[0].stop).toHaveBeenCalledTimes(1);
      expect(button.getAttribute('aria-busy')).toBe('true');
      expect(bin()).not.toBeNull();
      bin()!.click();
      expect(signal.aborted).toBe(true);
      expect(sessions[0].abort).toHaveBeenCalled();
      expect(button.getAttribute('aria-pressed')).toBe('false');
      expect(button.getAttribute('aria-busy')).toBeNull();
    });

    test('the backlog full, then the model comes: the bin goes, the last words come in', async() => {
      const {button, screen} = await mountDictation('', {setPlaceholder: placeholder, screen: true});
      const bin = () => screen!.field.querySelector<HTMLElement>('[aria-label="Delete"]');
      button.click();
      await pause(0);
      sessions[0].callbacks.onBacklog!();
      expect(bin()).not.toBeNull();
      finish();
      await pause(0);
      await vi.waitFor(() => expect(bin()).toBeNull());
      sessions[0].callbacks.onEnd();
      expect(button.getAttribute('aria-pressed')).toBe('false');
    });

    test('Auto-Detect among several languages: the pill says "Detecting…" until tinylid says which, the field "Listening…"', async() => {
      setDictationAutoDetect(true);
      engine.installed = ['en-ru-uk'];
      const {button, screen} = await mountDictation('', {setPlaceholder: placeholder, screen: true});
      button.click();
      await pause(0);
      expect(sessions[0].options.lid).toBeDefined();
      expect(shown()).toBe('Listening…');
      const pill = screen!.field.querySelector<HTMLElement>('[aria-haspopup="menu"]')!;
      expect(pill.textContent).toContain('Detecting…');
      expect(pill.getAttribute('aria-label')).toBe('Change Language, Detecting…');
      sessions[0].callbacks.onLanguage!('ru');
      expect(shown()).toBe('Listening…');
      expect(pill.textContent).not.toContain('Detecting…');
      expect(pill.getAttribute('aria-label')).not.toContain('Detecting…');
    });

    test('tinylid\'s model does not come: "Detecting…" goes, the pill says the planned language', async() => {
      setDictationAutoDetect(true);
      engine.installed = ['en-ru-uk'];
      const {button, screen} = await mountDictation('', {setPlaceholder: placeholder, screen: true});
      button.click();
      await pause(0);
      const pill = screen!.field.querySelector<HTMLElement>('[aria-haspopup="menu"]')!;
      expect(pill.getAttribute('aria-label')).toBe('Change Language, Detecting…');
      sessions[0].callbacks.onNoDetection!();
      expect(pill.getAttribute('aria-label')).not.toContain('Detecting…');
    });

    test('listening ends with no verdict: the ready screen says the language listened in, not "Detecting…"', async() => {
      setDictationAutoDetect(true);
      engine.installed = ['en-ru-uk'];
      const {button, screen} = await mountDictation('', {setPlaceholder: placeholder, screen: true});
      button.click();
      await pause(0);
      const session = sessions[0];
      session.callbacks.onUpdate('Hello there', '');
      const pill = screen!.field.querySelector<HTMLElement>('[aria-haspopup="menu"]')!;
      expect(pill.getAttribute('aria-label')).toBe('Change Language, Detecting…');
      button.click();
      session.callbacks.onEnd();
      await pause(0);
      await pause(0);
      const readyPill = screen!.field.querySelector<HTMLElement>('[aria-haspopup="menu"]')!;
      expect(readyPill.getAttribute('aria-label')).toMatch(/^Change Language, /);
      expect(readyPill.getAttribute('aria-label')).not.toContain('Detecting…');
      expect(readyPill.textContent).not.toContain('Detecting…');
    });

    test('a model on the device: "Listening…" at once, nothing to wait for', async() => {
      engine.installed = ['en-ru-uk'];
      const {button} = await mountDictation('', {setPlaceholder: placeholder});
      button.click();
      await pause(0);
      expect(sessions[0].options.modelReady).toBeUndefined();
      expect(placeholder.mock.calls.map(([element]) => element?.textContent)).toEqual(['Listening…']);
    });

    test('a model on the device is still checked for an update as it is used, never waited for', async() => {
      engine.installed = ['en-ru-uk'];
      selectDictationLanguage('ru-RU');
      vi.mocked(ensureTinyAsrSessionModels).mockClear().mockReturnValue(new Promise(() => {}));
      const {session} = await startListening();
      expect(ensureTinyAsrSessionModels).toHaveBeenCalledTimes(1);
      expect(vi.mocked(ensureTinyAsrSessionModels).mock.calls[0][0]).toEqual(['ru']);
      expect(vi.mocked(ensureTinyAsrSessionModels).mock.calls[0][1]).toMatchObject({explicit: true});
      expect(session.options.modelReady).toBeUndefined();
    });

    test('a model on the device starts loading, with tinylid, while the microphone is asked for', async() => {
      engine.installed = ['en-ru-uk'];
      setDictationAutoDetect(true);
      vi.mocked(prewarmTinyAsr).mockClear();
      vi.mocked(getStream).mockReturnValueOnce(new Promise(() => {}));
      const {button} = await mount();
      button.click();
      await pause(0);
      expect(getStream).toHaveBeenCalled();
      expect(startTinyAsr).not.toHaveBeenCalled();
      expect(prewarmTinyAsr).toHaveBeenCalledWith('en-ru-uk', true);
    });

    test('pressed again while it downloads, the download and the listening are called off, nothing said', async() => {
      const {button} = await mount();
      button.click();
      await pause(0);
      button.click();
      expect(signal.aborted).toBe(true);
      expect(sessions[0].abort).toHaveBeenCalled();
      expect(track.stop).toHaveBeenCalled();
      expect(button.getAttribute('aria-pressed')).toBe('false');
      expect(button.getAttribute('aria-busy')).toBeNull();
      finish(new DOMException('aborted', 'AbortError'));
      await pause(0);
      expect(toastKeys()).toEqual([]);
    });

    test('the screen\'s ⚙ while it downloads: called off as the Stop calls it off, nothing left waiting for the model', async() => {
      class AppSpeechToTextTab {
        public open = vi.fn();
      }
      registerHotReloadGuard({appSidebarLeft: makeTabStackSlider(), tabs: {AppSpeechToTextTab}} as any);
      const {button, screen} = await mountDictation('', {screen: true});
      button.click();
      await pause(0);
      expect(sessions[0].options.modelReady).toBeInstanceOf(Promise);
      screen!.field.querySelector<HTMLElement>('[aria-label="Speech to Text Settings"]')!.click();
      expect(signal.aborted).toBe(true);
      expect(sessions[0].abort).toHaveBeenCalled();
      expect(sessions[0].stop).not.toHaveBeenCalled();
      expect(button.getAttribute('aria-pressed')).toBe('false');
      expect(button.getAttribute('aria-busy')).toBeNull();
    });

    test('the microphone refused: the attempt ends, its download stops, and nothing it left says anything after', async() => {
      vi.mocked(getStream).mockRejectedValueOnce(new DOMException('denied', 'NotAllowedError'));
      const {button} = await mount();
      button.click();
      await pause(0);
      expect(toastKeys()).toEqual(['NoMicrophoneAccess']);
      expect(signal.aborted).toBe(true);
      expect(button.getAttribute('aria-pressed')).toBe('false');
      finish(new Error('network'));
      await pause(0);
      expect(toastKeys()).toEqual(['NoMicrophoneAccess']);
    });

    test('the microphone refused while the settings download the same model: that download goes on', async() => {
      const installs = new Map<boolean, {signal: AbortSignal, finish: () => void}>();
      vi.mocked(installTinyAsr).mockImplementation((id, options) => new Promise((resolve) => {
        installs.set(!!options!.missingOnly, {signal: options!.signal!, finish: () => {
          engine.installed.push(id);
          resolve();
        }});
      }));
      vi.mocked(getStream).mockRejectedValueOnce(new DOMException('denied', 'NotAllowedError'));
      const {button} = await mount();
      button.click();
      const settings = downloadDictationModel('en-ru-uk');
      await pause(0);
      expect(toastKeys()).toEqual(['NoMicrophoneAccess']);
      expect(installs.get(false)!.signal.aborted).toBe(false);
      installs.get(false)!.finish();
      await expect(settings).resolves.toBeUndefined();
      expect(toastKeys()).toEqual(['NoMicrophoneAccess']);
    });

    test('that fails is said, and the listening ends', async() => {
      const {button} = await mount();
      button.click();
      await pause(0);
      finish(new Error('network'));
      await pause(0);
      expect(toastKeys()).toEqual(['Dictation.DownloadFailed']);
      expect(sessions[0].abort).toHaveBeenCalled();
      expect(track.stop).toHaveBeenCalled();
      expect(button.getAttribute('aria-pressed')).toBe('false');
      expect(button.getAttribute('aria-busy')).toBeNull();
    });

    async function pickInstalledWhileDownloading() {
      engine.installed = ['en-fa'];
      const {button} = await mountDictation('', {setPlaceholder: placeholder});
      button.click();
      await pause(0);
      const [session] = sessions;
      expect(shown()).toBe('Downloading model…');
      (await openMenu(button)).find((item) => item.textContent.startsWith('Persian'))!.click();
      contextMenuController.close();
      await pause(0);
      await pause(0);
      expect(session.setLanguage).toHaveBeenCalledWith({modelId: 'en-fa', languages: ['fa']});
      return {button, session};
    }

    test('a language on the device picked while it downloads takes over: the field says it listens, Stop finishes it', async() => {
      const {button, session} = await pickInstalledWhileDownloading();
      expect(shown()).toBe('Listening…');
      progress(17 * 1024 * 1024, 34 * 1024 * 1024);
      expect(shown()).toBe('Listening…');
      button.click();
      expect(session.stop).toHaveBeenCalledTimes(1);
      expect(session.abort).not.toHaveBeenCalled();
      expect(signal.aborted).toBe(false);
    });

    test('a language on the device picked while it downloads takes over: the old download failing ends nothing', async() => {
      const {button, session} = await pickInstalledWhileDownloading();
      finish(new Error('network'));
      await pause(0);
      await pause(0);
      expect(toastKeys()).not.toContain('Dictation.DownloadFailed');
      expect(session.abort).not.toHaveBeenCalled();
      expect(track.stop).not.toHaveBeenCalled();
      expect(button.getAttribute('aria-pressed')).toBe('true');
    });
  });

  test('what it hears is written as the browser\'s recognizer\'s is, spoken commands included', async() => {
    const {session, text} = await startListening();
    session.callbacks.onUpdate('', 'Hello');
    expect(text()).toBe('Hi Hello');
    session.callbacks.onUpdate('Hello there.', 'How');
    expect(text()).toBe('Hi Hello there. How');
    session.callbacks.onUpdate('How are you question mark', '');
    expect(text()).toBe('Hi Hello there. How are you?');
  });

  describe('once it ends', () => {
    const prompt = vi.fn(async(text: string) => text + '!!');

    beforeEach(() => {
      prompt.mockClear();
      (globalThis as any).LanguageModel = {
        availability: async() => 'available',
        create: async() => {
          const session = {prompt, clone: async() => session, destroy: () => {}};
          return session;
        }
      };
    });

    afterEach(() => {
      delete (globalThis as any).LanguageModel;
    });

    test('the browser\'s model is not asked for punctuation: tinyasr put it in', async() => {
      const {session, button, text} = await startListening('');
      session.callbacks.onUpdate('Hello there, friend.', '');
      button.click();
      expect(session.stop).toHaveBeenCalled();
      session.callbacks.onEnd();
      await pause(0);
      await pause(0);
      expect(prompt).not.toHaveBeenCalled();
      expect(text()).toBe('Hello there, friend.');
      expect(button.getAttribute('aria-pressed')).toBe('false');
    });

    test('nothing asks the server to put right what was dictated', async() => {
      const compose = vi.fn();
      const managers = {aiTonesManager: {composeMessageWithAi: compose}} as any;
      const {session, button, text} = await startListening('', managers);
      session.callbacks.onUpdate('Hello there, friend.', '');
      button.click();
      session.callbacks.onEnd();
      await pause(0);
      expect(compose).not.toHaveBeenCalled();
      expect(text()).toBe('Hello there, friend.');
    });

    test('stopped, it waits for the last words as long as the engine hands them over, busy meanwhile', async() => {
      const {session, button, text} = await startListening('');
      vi.useFakeTimers();
      try {
        button.click();
        expect(session.stop).toHaveBeenCalled();
        vi.advanceTimersByTime(15e3);
        expect(button.getAttribute('aria-pressed')).toBe('true');
        expect(button.getAttribute('aria-busy')).toBe('true');
        expect(session.abort).not.toHaveBeenCalled();
        session.callbacks.onUpdate('The very last words.', '');
        session.callbacks.onEnd();
      } finally {
        vi.useRealTimers();
      }

      expect(text()).toBe('The very last words.');
      expect(button.getAttribute('aria-pressed')).toBe('false');
      expect(button.getAttribute('aria-busy')).toBeNull();
      expect(track.stop).toHaveBeenCalled();
    });

    test('stopped, the microphone goes once the capture has the last audio; the last words still come in', async() => {
      const {session, button, text} = await startListening('');
      button.click();
      expect(session.stop).toHaveBeenCalled();
      expect(track.stop).not.toHaveBeenCalled();
      session.callbacks.onCaptured!();
      expect(track.stop).toHaveBeenCalled();
      expect(button.getAttribute('aria-busy')).toBe('true');
      expect(session.abort).not.toHaveBeenCalled();
      session.callbacks.onUpdate('The last words.', '');
      session.callbacks.onEnd();
      expect(text()).toBe('The last words.');
      expect(button.getAttribute('aria-pressed')).toBe('false');
    });

    test('the engine minutes behind: it stops as the stop button stops it, and what it heard still comes in', async() => {
      const {session, button, text} = await startListening('');
      session.callbacks.onBacklog!();
      expect(session.stop).toHaveBeenCalledTimes(1);
      expect(button.getAttribute('aria-busy')).toBe('true');
      session.callbacks.onUpdate('Every word.', '');
      session.callbacks.onEnd();
      expect(text()).toBe('Every word.');
      expect(button.getAttribute('aria-pressed')).toBe('false');
    });

    test('a microphone that fails is said', async() => {
      const {session} = await startListening();
      session.callbacks.onEnd('audio');
      expect(toastKeys()).toEqual(['CallSettings.MicrophoneUnavailable']);
    });
  });

  test('the capture\'s AudioContext is made in the press itself, before anything is awaited, and closed at the end', async() => {
    const {button} = await mount();
    button.click();
    // * no await yet: Firefox and Safari start an AudioContext only in the press
    expect(createCaptureContext).toHaveBeenCalledTimes(1);
    await pause(0);
    const [context] = engine.contexts;
    const session = sessions[0];
    expect(session.options.context).toBe(context);
    expect(context.close).not.toHaveBeenCalled();
    session.callbacks.onEnd();
    expect(context.close).toHaveBeenCalledTimes(1);
  });

  test('where tinyasr cannot run, only the level\'s AudioContext is made, and closed once it is over', async() => {
    engine.supported = false;
    await startListening();
    expect(createCaptureContext).toHaveBeenCalledTimes(1);
    expect(engine.contexts[0].close).not.toHaveBeenCalled();
    FakeSpeechRecognition.instances[0].end();
    expect(engine.contexts[0].close).toHaveBeenCalledTimes(1);
  });

  describe('a models\' cache that cannot be read', () => {
    test('the browser\'s recognizer listens instead, where it has the language; nothing is left unhandled', async() => {
      engine.cacheError = true;
      const unhandled = await collectUnhandledRejections(async() => {
        const {button} = await startListening();
        expect(startTinyAsr).not.toHaveBeenCalled();
        expect(FakeSpeechRecognition.instances.map((recognition) => recognition.lang)).toEqual(['en-US']);
        expect(button.getAttribute('aria-pressed')).toBe('true');
      });
      expect(unhandled).toEqual([]);
      FakeSpeechRecognition.instances[0].end();
      expect(engine.contexts[0].close).toHaveBeenCalled();
    });

    test('nothing else listens: the button is let go with the failure said; nothing is left unhandled', async() => {
      engine.cacheError = true;
      delete (globalThis as any).SpeechRecognition;
      const unhandled = await collectUnhandledRejections(async() => {
        const {button} = await startListening();
        expect(toastKeys()).toEqual(['Dictation.Failed']);
        expect(button.getAttribute('aria-busy')).toBeNull();
        expect(button.getAttribute('aria-pressed')).toBe('false');
        expect(getStream).not.toHaveBeenCalled();
      });
      expect(unhandled).toEqual([]);
    });
  });
});
