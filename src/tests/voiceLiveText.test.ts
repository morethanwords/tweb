// @vitest-environment ./src/tests/domEnv.ts
import VoiceLiveText, {prewarmLiveText, type LiveTextSource} from '@components/chat/dictation/liveText';
import {installLocalStrings} from '@/tests/helpers/localLangPack';
import liteMode from '@helpers/liteMode';
import pause from '@helpers/schedulers/pause';
import {ensureTinyAsrSessionModels, getTinyAsrModelStatus, prewarmTinyAsr, startTinyAsr} from '@lib/dictation/tinyasr';
import {canAutoDownloadSpeechModels, canOnDeviceSpeechBeAvailable, isOnDeviceSpeechAvailable, isTinyAsrCatalogPending} from '@lib/dictation/speechAvailability';
import Modes from '@config/modes';
import {isLiveTextEnabled, selectDictationLanguage, setDictationAutoDetect} from '@lib/dictation/dictationPreferences';
import {planAutomaticDictation, planChosenDictation} from '@lib/dictation/dictationEngine';
import createEnhanceControl from '@components/chat/dictation/enhance/control';
import type {EnhanceTarget} from '@components/chat/dictation/enhance/controller';
import {toast, toastNew} from '@components/toast';
import {CLICK_EVENT_NAME} from '@helpers/dom/clickEvent';
import type {TextWithEntities} from '@layer';

const model = vi.hoisted(() => ({id: 'en-ru-uk', languages: ['en', 'ru', 'uk'], bases: ['en', 'ru', 'uk'], bytes: 33e6}));

vi.mock('@lib/dictation/tinyasr', () => ({
  isTinyAsrSupported: vi.fn(() => true),
  getTinyAsrBases: () => model.bases,
  getTinyAsrModel: () => model,
  getTinyAsrModels: () => [model],
  hasTinyAsrModels: () => true,
  getTinyAsrVariants: (): string[] => [],
  getInstalledTinyAsrModels: vi.fn(async() => [model.id]),
  getLastSpokenLanguage: () => '',
  getTinyAsrModelStatus: vi.fn(async() => 'installed'),
  ensureTinyAsrSessionModels: vi.fn(),
  prewarmTinyAsr: vi.fn(),
  startTinyAsr: vi.fn()
}));
const availability = vi.hoisted(() => ({listeners: new Set<() => void>()}));
vi.mock('@lib/dictation/speechAvailability', () => ({
  isOnDeviceSpeechAvailable: vi.fn(() => true),
  canOnDeviceSpeechBeAvailable: vi.fn(() => true),
  isTinyAsrCatalogPending: vi.fn(() => false),
  canAutoDownloadSpeechModels: vi.fn(() => true),
  onSpeechToTextAvailabilityChange: (listener: () => void) => {
    availability.listeners.add(listener);
    return () => availability.listeners.delete(listener);
  }
}));
const preferences = vi.hoisted(() => ({listeners: new Set<() => void>()}));
vi.mock('@lib/dictation/dictationPreferences', () => ({
  isLiveTextEnabled: vi.fn(() => true),
  onDictationPreferencesChange: (listener: () => void) => {
    preferences.listeners.add(listener);
    return () => preferences.listeners.delete(listener);
  },
  isDictationAutoDetect: () => true,
  readPickedDictationLanguages: async() => ({autoDetect: true, installed: [] as string[], picked: [] as string[]}),
  hasDictationVariants: () => false,
  getDictationVariant: (base: string) => base,
  getDictationTag: (lang: string) => lang,
  selectDictationLanguage: vi.fn(),
  setDictationAutoDetect: vi.fn(),
  setDictationVariant: vi.fn()
}));
vi.mock('@lib/dictation/dictationEngine', () => {
  const planAutomaticDictation = vi.fn(async(..._: unknown[]) => ({engine: 'tinyasr', lang: 'en', model, languages: ['en', 'ru']}));
  return {
    getDictationModel: () => model,
    getModelServedLanguages: (languages: string[]) => languages,
    getDictationModelLanguages: () => model.bases,
    planAutomaticDictation,
    planChosenDictation: vi.fn(),
    // * under Auto-Detect, as this file's preferences are
    planOnDeviceDictation: async(candidates: string[]) => ({plan: await planAutomaticDictation(candidates), chosen: [] as string[]})
  };
});
vi.mock('@components/buttonMenu', async() => {
  const {i18n} = await import('@lib/langPack');
  const {CLICK_EVENT_NAME} = await import('@helpers/dom/clickEvent');
  return {
    isButtonMenuItemDisabled: () => false,
    default: async({buttons}: {buttons: any[]}) => {
      const menu = document.createElement('div');
      menu.className = 'btn-menu';
      for(const button of buttons) {
        const item = button.element = document.createElement('div');
        item.className = 'btn-menu-item';
        const text = document.createElement('span');
        text.className = 'btn-menu-item-text';
        text.append(button.regularText ?? i18n(button.text));
        item.append(text);
        item.addEventListener(CLICK_EVENT_NAME, () => button.onClick?.());
        menu.append(item);
      }

      return menu;
    }
  };
});
vi.mock('@components/chat/dictation/enhance/control', () => ({
  default: vi.fn((target: unknown) => {
    const element = document.createElement('div');
    element.className = 'enhance-control';
    return {element, target, reset: vi.fn(), refresh: vi.fn(), closeMenu: vi.fn(), leave: vi.fn(async() => {}), dispose: vi.fn()};
  })
}));
vi.mock('@components/toast', () => ({toast: vi.fn(), toastNew: vi.fn(), hideToast: vi.fn()}));

type Session = {
  options: Parameters<typeof startTinyAsr>[0],
  callbacks: Parameters<typeof startTinyAsr>[1],
  stop: ReturnType<typeof vi.fn>,
  abort: ReturnType<typeof vi.fn>,
  pause: ReturnType<typeof vi.fn>,
  resume: ReturnType<typeof vi.fn>,
  setLanguage: ReturnType<typeof vi.fn>
};

const MB = 1024 * 1024;

describe('the text of a voice message while it is recorded', () => {
  const source: LiveTextSource = {kind: 'samples', sampleRate: 48000, listen: () => () => {}};
  let container: HTMLElement;
  let sessions: Session[];
  let ensure: {resolve: (result: string) => void, options: Parameters<typeof ensureTinyAsrSessionModels>[1]};
  const onSend = vi.fn();
  const onEdit = vi.fn();
  const onSettings = vi.fn();

  beforeAll(() => {
    installLocalStrings();
  });

  beforeEach(() => {
    vi.spyOn(liteMode, 'getAnimationLevel').mockReturnValue(0);
    container = document.createElement('div');
    document.body.append(container);
    sessions = [];
    onSend.mockReset();
    onEdit.mockReset();
    onSettings.mockReset();
    vi.mocked(createEnhanceControl).mockClear();
    vi.mocked(selectDictationLanguage).mockClear();
    vi.mocked(setDictationAutoDetect).mockClear();
    vi.mocked(isOnDeviceSpeechAvailable).mockReturnValue(true);
    vi.mocked(isTinyAsrCatalogPending).mockReturnValue(false);
    availability.listeners.clear();
    vi.mocked(canAutoDownloadSpeechModels).mockReturnValue(true);
    vi.mocked(isLiveTextEnabled).mockReturnValue(true);
    vi.mocked(getTinyAsrModelStatus).mockResolvedValue('installed');
    vi.mocked(planAutomaticDictation).mockResolvedValue({engine: 'tinyasr', lang: 'en', model: model as any, languages: ['en', 'ru']});
    vi.mocked(ensureTinyAsrSessionModels).mockReset().mockImplementation((tags, options) => new Promise((resolve) => {
      ensure = {resolve: resolve as (result: string) => void, options};
    }));
    vi.mocked(startTinyAsr).mockReset().mockImplementation(async(options, callbacks) => {
      const session: Session = {options, callbacks, stop: vi.fn(), abort: vi.fn(), pause: vi.fn(), resume: vi.fn(), setLanguage: vi.fn()};
      sessions.push(session);
      return session as any;
    });
    vi.mocked(toast).mockClear();
    vi.mocked(toastNew).mockClear();
  });

  afterEach(() => {
    container.remove();
  });

  const managers = {} as any;
  let enhanceAllowed = true;
  const options = () => ({container, managers, peerId: 42 as PeerId, onSend, onEdit, onSettings, isEnhanceAllowed: () => enhanceAllowed});

  async function start() {
    const liveText = new VoiceLiveText(options());
    await liveText.start(source);
    await pause(0);
    return {liveText, session: sessions[sessions.length - 1]};
  }

  async function startDetecting() {
    vi.mocked(planAutomaticDictation).mockResolvedValue({
      engine: 'tinyasr', lang: 'en', model: model as any, languages: ['en', 'ru', 'uk'],
      lid: {modelIds: ['en-ru-uk'], candidates: ['en']}
    });
    const started = await start();
    ensure.resolve('ready');
    await started.session.options.plan;
    return started;
  }

  const card = () => container.querySelector<HTMLElement>('[role="group"]');
  const settings = () => card()!.querySelector<HTMLElement>('[aria-label="Speech to Text Settings"]')!;
  const pill = () => card()!.querySelector<HTMLElement>('[aria-label^="Change Language"]')!;
  const enhanceControl = () => card()?.querySelector<HTMLElement>('.enhance-control');
  const isShown = (element: HTMLElement | null | undefined) => !!element && !element.closest('[hidden]');
  const lastControl = () => vi.mocked(createEnhanceControl).mock.results.slice(-1)[0].value as ReturnType<typeof createEnhanceControl> & {target: EnhanceTarget};
  const enhanceTarget = () => lastControl().target;
  const textElement = () => card()!.querySelector<HTMLElement>('[id^="live-text-"]')!;
  const cardText = () => card() && textElement().textContent;
  const status = () => {
    const element = textElement().nextElementSibling as HTMLElement;
    return element.hidden ? '' : element.textContent;
  };
  const button = (text: string) => [...card()!.querySelectorAll<HTMLElement>('button, [role="button"]')]
  .find((button) => button.textContent === text || button.getAttribute('aria-label') === text);
  const isDisabled = (element: HTMLElement) => element.getAttribute('aria-disabled') === 'true';
  const press = (element: HTMLElement) => element.dispatchEvent(new MouseEvent(CLICK_EVENT_NAME, {bubbles: true, cancelable: true}));
  const click = (element: HTMLElement) => element.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true, detail: 1}));

  describe('when it is shown', () => {
    test('listening on the recorder\'s own audio, in the dictation\'s languages; "Listening…" until words come', async() => {
      const {session} = await start();
      expect(session.options.source).toBe(source);
      expect(card()).not.toBeNull();
      expect(card()!.getAttribute('aria-label')).toBe('Text of the voice message');
      expect(status()).toBe('Listening…');
      expect(vi.mocked(ensureTinyAsrSessionModels).mock.calls[0][1]).toMatchObject({explicit: false});
      expect(isShown(button('Send'))).toBe(false);
      ensure.resolve('ready');
      await expect(session.options.plan).resolves.toEqual({modelId: 'en-ru-uk', languages: ['en', 'ru'], lid: undefined});
    });

    test('Auto-Detect among several languages: "Listening…" in the text\'s place, "Detecting…" in the pill only until tinylid says which', async() => {
      const {session} = await startDetecting();
      expect(status()).toBe('Listening…');
      expect(pill().getAttribute('aria-label')).toBe('Change Language, Detecting…');
      session.callbacks.onLanguage!('ru');
      expect(status()).toBe('Listening…');
      expect(pill().getAttribute('aria-label')).toBe('Change Language, Russian');
      session.callbacks.onUpdate('Привет', '');
      expect(status()).toBe('');
    });

    test('the language detector is not waited for: the packs and the voice detector start it, detection joins if it can', async() => {
      const {session} = await startDetecting();
      expect(ensure.options).not.toHaveProperty('lid');
      expect(session.options.automatic).toBe(true);
      session.callbacks.onNoDetection!();
      expect(pill().getAttribute('aria-label')).toBe('Change Language, English');
      expect(status()).toBe('Listening…');
    });

    test('listening ends with no verdict: "Detecting…" goes, the pill says the language listened in', async() => {
      const {liveText, session} = await startDetecting();
      session.callbacks.onUpdate('Hello', '');
      expect(pill().getAttribute('aria-label')).toBe('Change Language, Detecting…');
      liveText.pause();
      (liveText as any).stopListening();
      expect(pill().getAttribute('aria-label')).toBe('Change Language, English');
    });

    test('listening starts with the recording, before what to listen in is known: nothing said at the start is lost', async() => {
      let planned!: (plan: any) => void;
      vi.mocked(planAutomaticDictation).mockReturnValue(new Promise((resolve) => planned = resolve));
      const {session} = await start();
      expect(session.options.source).toBe(source);
      expect(session.options.plan).toBeInstanceOf(Promise);
      expect(card()).toBeNull();
      planned({engine: 'tinyasr', lang: 'en', model, languages: ['en']});
      await pause(0);
      expect(card()).not.toBeNull();
      ensure.resolve('ready');
      await expect(session.options.plan).resolves.toMatchObject({modelId: 'en-ru-uk', languages: ['en']});
    });

    test.each([
      ['speech is not recognised on this device (the server, its list, the browser)', () => vi.mocked(isOnDeviceSpeechAvailable).mockReturnValue(false)],
      ['the setting is off', () => vi.mocked(isLiveTextEnabled).mockReturnValue(false)],
      ['no language of the person\'s is served by a model', () => vi.mocked(planAutomaticDictation).mockResolvedValue({engine: 'webSpeech', lang: 'de-DE'})]
    ])('not where %s', async(_, arrange) => {
      arrange();
      await start();
      expect(card()).toBeNull();
      sessions.forEach((session) => expect(session.abort).toHaveBeenCalled());
    });

    test.each([
      ['speech is not recognised on this device', () => vi.mocked(isOnDeviceSpeechAvailable).mockReturnValue(false)],
      ['the setting is off', () => vi.mocked(isLiveTextEnabled).mockReturnValue(false)]
    ])('nothing listens at all where %s', async(_, arrange) => {
      arrange();
      await start();
      expect(startTinyAsr).not.toHaveBeenCalled();
    });

    test('a model not on the device: none where downloads do not go by themselves', async() => {
      vi.mocked(getTinyAsrModelStatus).mockResolvedValue('missing');
      vi.mocked(canAutoDownloadSpeechModels).mockReturnValue(false);
      await start();
      expect(card()).toBeNull();
      expect(ensureTinyAsrSessionModels).not.toHaveBeenCalled();
      sessions.forEach((session) => expect(session.abort).toHaveBeenCalled());
    });

    test('a model not on the device where they do: the card says how far its download is, the audio waiting for it', async() => {
      vi.mocked(getTinyAsrModelStatus).mockResolvedValue('missing');
      const {session} = await start();
      expect(session.options.plan).toBeInstanceOf(Promise);
      ensure.options.onProgress!(3 * MB, 30 * MB);
      expect(status()).toBe('Downloading model… 3 / 30 MB');
      ensure.resolve('ready');
      await pause(0);
      expect(status()).toBe('Listening…');
    });

    test('a download that may not go after all: the card goes quietly, the recording on', async() => {
      vi.mocked(getTinyAsrModelStatus).mockResolvedValue('missing');
      const {session} = await start();
      ensure.resolve('not-allowed');
      await pause(0);
      expect(card()).toBeNull();
      expect(session.abort).toHaveBeenCalled();
      expect(toast).not.toHaveBeenCalled();
      expect(toastNew).not.toHaveBeenCalled();
    });
  });

  test('the words come in as the composer\'s dictation types them', async() => {
    const {session} = await start();
    ensure.resolve('ready');
    session.callbacks.onUpdate('', 'hello');
    expect(cardText()).toBe('Hello');
    expect(status()).toBe('');
    session.callbacks.onUpdate('hello there.', 'how');
    expect(cardText()).toBe('Hello there. How');
    session.callbacks.onUpdate('how are you question mark', '');
    expect(cardText()).toBe('Hello there. How are you?');
    expect(isShown(button('Send'))).toBe(true);
  });

  describe('its buttons', () => {
    async function withText() {
      const started = await start();
      ensure.resolve('ready');
      started.session.callbacks.onUpdate('so um I will be late.', 'see you');
      return started;
    }

    test('Send: the text, as shown, goes as a message in place of the voice message; the card and the listening end', async() => {
      const {session} = await withText();
      press(button('Send')!);
      expect(onSend.mock.calls).toEqual([['So um I will be late. See you', false]]);
      expect(session.abort).toHaveBeenCalled();
      expect(card()).toBeNull();
      expect(onEdit).not.toHaveBeenCalled();
    });

    test('Edit: the text goes into the composer in place of the voice message', async() => {
      Modes.a11y = true;
      try {
        const {session} = await withText();
        const edit = button('Edit')!;
        expect(edit).toBe(textElement().parentElement);
        expect(edit.tabIndex).toBe(0);
        expect(document.getElementById(edit.getAttribute('aria-describedby')!)).toBe(textElement());
        expect(isDisabled(edit)).toBe(false);
        const controls = [...card()!.querySelectorAll<HTMLElement>('button, [role="button"]')];
        expect(controls.indexOf(edit)).toBeLessThan(controls.indexOf(button('Send')!));
        click(edit);
        expect(onEdit.mock.calls).toEqual([['So um I will be late. See you', false]]);
        expect(session.abort).toHaveBeenCalled();
        expect(card()).toBeNull();
        expect(onSend).not.toHaveBeenCalled();
      } finally {
        Modes.a11y = false;
      }
    });

    test('with the a11y layer and no text yet, the text can do nothing: said so', async() => {
      Modes.a11y = true;
      try {
        const {session} = await start();
        ensure.resolve('ready');
        await session.options.plan;
        expect(isDisabled(button('Edit')!)).toBe(true);
        session.callbacks.onUpdate('', 'hello');
        expect(isDisabled(button('Edit')!)).toBe(false);
      } finally {
        Modes.a11y = false;
      }
    });

    test('Send goes once the text is gone, and comes back with it', async() => {
      const {session} = await withText();
      expect(isShown(button('Send'))).toBe(true);
      session.callbacks.onUpdate('', '', undefined, true);
      expect(isShown(button('Send'))).toBe(false);
      press(card()!.querySelector<HTMLElement>('[aria-label="Send"]')!);
      expect(onSend).not.toHaveBeenCalled();
      session.callbacks.onUpdate('', 'again');
      expect(isShown(button('Send'))).toBe(true);
    });

    test('Send with the focus on the card (which goes): it says so, for the focus to go to the composer', async() => {
      await withText();
      const send = button('Send')!;
      send.tabIndex = 0;
      send.focus();
      press(send);
      expect(onSend.mock.calls).toEqual([['So um I will be late. See you', true]]);
    });

    test('without the a11y layer they are no tab stops; with it, native buttons', async() => {
      const first = await withText();
      expect(button('Send')!.tagName).not.toBe('BUTTON');
      expect(button('Send')!.hasAttribute('tabindex')).toBe(false);
      expect(button('Send')!.getAttribute('role')).toBe('button');
      expect(settings().tagName).not.toBe('BUTTON');
      expect(button('Edit')).toBeUndefined();
      first.liveText.close(true);

      Modes.a11y = true;
      try {
        await withText();
        expect(button('Send')!.tagName).toBe('BUTTON');
        expect(button('Edit')!.tabIndex).toBe(0);
        expect(settings().tagName).toBe('BUTTON');
        expect(pill().tagName).toBe('BUTTON');
      } finally {
        Modes.a11y = false;
      }
    });

    test('a press on the text (a touch-capable device\'s mousedown) that may start a selection: nothing yet; its click: Edit', async() => {
      await withText();
      textElement().dispatchEvent(new MouseEvent('mousedown', {bubbles: true, cancelable: true, detail: 1}));
      expect(onEdit).not.toHaveBeenCalled();
      expect(card()).not.toBeNull();
      click(textElement());
      expect(onEdit.mock.calls).toEqual([['So um I will be late. See you', false]]);
    });

    test('a tap on the text: Edit', async() => {
      await withText();
      click(textElement());
      expect(onEdit.mock.calls).toEqual([['So um I will be late. See you', false]]);
      expect(card()).toBeNull();
    });

    test('a tap on it while there is no text does nothing', async() => {
      const {session} = await start();
      ensure.resolve('ready');
      await session.options.plan;
      click(textElement());
      expect(onEdit).not.toHaveBeenCalled();
      expect(card()).not.toBeNull();
    });

    test('⚙: the settings (the recording pausing is its owner\'s)', async() => {
      await withText();
      expect(isShown(settings())).toBe(true);
      press(settings());
      expect(onSettings).toHaveBeenCalledTimes(1);
      expect(card()).not.toBeNull();
    });
  });

  describe('Enhance (Android: over the paused field, its styles and Revert acting on the final text, the voice kept)', () => {
    async function paused() {
      const started = await start();
      ensure.resolve('ready');
      started.session.callbacks.onUpdate('so um I will be late.', 'see you');
      started.liveText.pause();
      return started;
    }

    test('not while it listens; once the recording pauses, with final text, in the language pill\'s place; gone again on resume', async() => {
      const {liveText, session} = await start();
      ensure.resolve('ready');
      await session.options.plan;
      session.callbacks.onUpdate('so um I will be late.', '');
      expect(enhanceControl()).toBeFalsy();
      expect(isShown(pill())).toBe(true);

      liveText.pause();
      expect(isShown(enhanceControl())).toBe(true);
      expect(isShown(pill())).toBe(false);
      expect(isShown(settings())).toBe(true);
      expect(enhanceTarget().peerId).toBe(42);
      expect(enhanceTarget().managers).toBe(managers);

      expect(lastControl().closeMenu).not.toHaveBeenCalled();
      liveText.resume();
      expect(isShown(enhanceControl())).toBe(false);
      expect(lastControl().closeMenu).toHaveBeenCalled();
      expect(isShown(pill())).toBe(true);
      liveText.pause();
      expect(isShown(enhanceControl())).toBe(true);
      expect(createEnhanceControl).toHaveBeenCalledTimes(1);
    });

    test('in a chat the composer offers no AI editor in: no Enhance', async() => {
      enhanceAllowed = false;
      try {
        const {liveText, session} = await start();
        ensure.resolve('ready');
        session.callbacks.onUpdate('I will be late.', '');
        liveText.pause();
        expect(enhanceControl()).toBeFalsy();
      } finally {
        enhanceAllowed = true;
      }
    });

    test('nothing final to act on: no Enhance, paused or not', async() => {
      const {liveText, session} = await start();
      ensure.resolve('ready');
      session.callbacks.onUpdate('', 'so um');
      liveText.pause();
      expect(enhanceControl()).toBeFalsy();
    });

    test('the listening over (the recording goes on): Enhance on what it heard', async() => {
      const {session} = await start();
      ensure.resolve('ready');
      session.callbacks.onUpdate('first part.', '');
      session.callbacks.onEnd();
      expect(isShown(enhanceControl())).toBe(true);
    });

    test('a style acts on the final text; what is said meanwhile stays after it; Revert puts the text it was made of back', async() => {
      const {liveText, session} = await paused();
      const target = enhanceTarget();
      const source = target.takeText!();
      expect(source).toEqual({_: 'textWithEntities', text: 'So um I will be late.', entities: []});
      target.setBusy(true, 'Enhancing…');
      expect(card()!.querySelector('[role="status"]')!.textContent).toBe('Enhancing…');
      expect(textElement().closest('[aria-busy="true"]')).not.toBeNull();

      liveText.resume();
      expect(isShown(enhanceControl())).toBe(true);
      session.callbacks.onUpdate('see you soon.', '');
      target.getText();
      target.setBusy(false);
      await expect(target.applyText({_: 'textWithEntities', text: 'I\'ll be late.', entities: []}, 'enhance', source)).resolves.toBe(true);
      expect(card()!.querySelector('[role="status"]')!.textContent).toBe('');
      expect(cardText()).toBe('I\'ll be late. See you soon.');
      expect(isShown(enhanceControl())).toBe(false);

      session.callbacks.onUpdate('bye', '');
      liveText.pause();
      await expect(target.applyText({_: 'textWithEntities', text: 'I will be late, sorry.', entities: []}, 'enhance', source)).resolves.toBe(true);
      expect(cardText()).toBe('I will be late, sorry. See you soon. Bye');
      await expect(target.applyText(source, 'revert', source)).resolves.toBe(true);
      expect(cardText()).toBe('So um I will be late. See you soon. Bye');
    });

    test('a style asked before the language was picked again has nothing to replace: refused, the text as it is', async() => {
      const {session} = await paused();
      const target = enhanceTarget();
      const source = target.takeText!();
      target.setBusy(true, 'Enhancing…');
      session.callbacks.onUpdate('tak ya opozdayu.', '', undefined, true);
      target.setBusy(false);
      await expect(target.applyText({_: 'textWithEntities', text: 'I\'ll be late.', entities: []}, 'enhance', source)).resolves.toBe(false);
      expect(cardText()).toBe('Tak ya opozdayu.');
    });

    test('a style takes the place of the text it was made of, whatever was asked for since and with no busy said', async() => {
      const {liveText, session} = await paused();
      const target = enhanceTarget();
      const source = target.takeText!();
      liveText.resume();
      session.callbacks.onUpdate('see you soon.', '');
      target.getText();
      target.getText();
      liveText.pause();
      await expect(target.applyText({_: 'textWithEntities', text: 'I\'ll be late.', entities: []}, 'enhance', source)).resolves.toBe(true);
      expect(cardText()).toBe('I\'ll be late. See you soon.');
    });

    test('a style of a text never given has nothing to replace: refused', async() => {
      await paused();
      const target = enhanceTarget();
      target.takeText!();
      const other: TextWithEntities = {_: 'textWithEntities', text: 'Something else.', entities: []};
      await expect(target.applyText({_: 'textWithEntities', text: 'x', entities: []}, 'enhance', other)).resolves.toBe(false);
      expect(cardText()).toBe('So um I will be late. See you');
    });

    test('a text only read for drawing the control is kept for nothing: a style of it has nothing to replace', async() => {
      await paused();
      const target = enhanceTarget();
      const drawn = target.getText();
      expect(drawn).toEqual({_: 'textWithEntities', text: 'So um I will be late.', entities: []});
      await expect(target.applyText({_: 'textWithEntities', text: 'x', entities: []}, 'enhance', drawn)).resolves.toBe(false);
      expect(cardText()).toBe('So um I will be late. See you');
    });

    test('Revert with no style applied changes nothing', async() => {
      await paused();
      const x: TextWithEntities = {_: 'textWithEntities', text: 'x', entities: []};
      await expect(enhanceTarget().applyText(x, 'revert', x)).resolves.toBe(false);
      expect(cardText()).toBe('So um I will be late. See you');
    });

    test('the card going takes the control with it', async() => {
      const {liveText} = await paused();
      const control = lastControl();
      liveText.close();
      expect(control.dispose).toHaveBeenCalled();
    });
  });

  describe('the language pill (Android: while it listens, over the card)', () => {
    test('"Detecting…", dim, until tinylid says which; then its name', async() => {
      const {session} = await startDetecting();
      expect(pill().getAttribute('aria-label')).toBe('Change Language, Detecting…');
      session.callbacks.onLanguage!('ru');
      expect(pill().getAttribute('aria-label')).toBe('Change Language, Russian');
    });

    test('one language planned: its name at once', async() => {
      const {session} = await start();
      ensure.resolve('ready');
      await session.options.plan;
      expect(pill().getAttribute('aria-label')).toBe('Change Language, English');
    });

    test('everything heard is kept for a language picked anew', async() => {
      const {session} = await start();
      expect(session.options.fixedLanguage).toBeFalsy();
    });

    const itemText = (item: HTMLElement) => item.querySelector('.btn-menu-item-text')!.textContent!.trim();

    async function pick(name: string) {
      press(pill());
      await pause(0);
      await pause(0);
      const item = [...document.querySelectorAll<HTMLElement>('.btn-menu-item')].find((item) => itemText(item) === name);
      expect(item).toBeDefined();
      press(item!);
      await pause(0);
    }

    test('its menu: Auto-Detect (checked), then the languages the models serve', async() => {
      const {session} = await start();
      ensure.resolve('ready');
      await session.options.plan;
      press(pill());
      await pause(0);
      await pause(0);
      const items = [...document.querySelectorAll<HTMLElement>('.btn-menu-item')].map(itemText);
      expect(items[0]).toBe('Auto-Detect');
      expect(items).toEqual(expect.arrayContaining(['English', 'Russian', 'Ukrainian']));
      expect(items).toHaveLength(4);
      document.querySelectorAll('.btn-menu').forEach((menu) => menu.remove());
    });

    test('a language picked: it alone from now on, its model made ready (asked for by the person), everything heard recognised again in it', async() => {
      const {session} = await start();
      ensure.resolve('ready');
      await session.options.plan;
      session.callbacks.onUpdate('privet.', '');
      vi.mocked(planChosenDictation).mockResolvedValue({engine: 'tinyasr', lang: 'ru', model: model as any, languages: ['ru']});
      vi.mocked(ensureTinyAsrSessionModels).mockResolvedValueOnce('ready');
      await pick('Russian');
      await pause(0);
      expect(selectDictationLanguage).toHaveBeenCalledWith('ru');
      expect(vi.mocked(ensureTinyAsrSessionModels).mock.lastCall).toEqual([['ru'], expect.objectContaining({explicit: true, modelIds: ['en-ru-uk']})]);
      expect(session.setLanguage).toHaveBeenCalledWith({modelId: 'en-ru-uk', languages: ['ru']});
      expect(pill().getAttribute('aria-label')).toBe('Change Language, Russian');
      session.callbacks.onUpdate('привет.', '', undefined, true);
      expect(cardText()).toBe('Привет.');
      document.querySelectorAll('.btn-menu').forEach((menu) => menu.remove());
    });

    test('a verdict of the recognizer a pick replaced, late: the pill keeps the picked language; while the pick is made ready, it keeps saying it too', async() => {
      const {session} = await startDetecting();
      vi.mocked(planChosenDictation).mockResolvedValue({engine: 'tinyasr', lang: 'ru', model: model as any, languages: ['ru']});
      let ready!: (result: string) => void;
      vi.mocked(ensureTinyAsrSessionModels).mockImplementationOnce(() => new Promise((resolve) => ready = resolve as typeof ready));
      await pick('Russian');
      await pause(0);
      session.callbacks.onLanguage!('en');
      expect(pill().getAttribute('aria-label')).toBe('Change Language, Russian');
      ready('ready');
      await pause(0);
      await pause(0);
      expect(session.setLanguage).toHaveBeenCalledWith({modelId: 'en-ru-uk', languages: ['ru']});
      session.callbacks.onLanguage!('uk');
      expect(pill().getAttribute('aria-label')).toBe('Change Language, Russian');
      session.callbacks.onLanguage!('ru');
      expect(pill().getAttribute('aria-label')).toBe('Change Language, Russian');
      document.querySelectorAll('.btn-menu').forEach((menu) => menu.remove());
    });

    test('a language whose model does not come: said, the listening goes on as it was', async() => {
      const {session} = await start();
      ensure.resolve('ready');
      await session.options.plan;
      vi.mocked(planChosenDictation).mockResolvedValue({engine: 'tinyasr', lang: 'ru', model: model as any, languages: ['ru']});
      vi.mocked(ensureTinyAsrSessionModels).mockResolvedValueOnce('unavailable');
      await pick('Russian');
      await pause(0);
      expect(session.setLanguage).not.toHaveBeenCalled();
      expect(toastNew).toHaveBeenCalledWith(expect.objectContaining({langPackKey: 'Dictation.DownloadFailed'}));
      expect(pill().getAttribute('aria-label')).toBe('Change Language, English');
      document.querySelectorAll('.btn-menu').forEach((menu) => menu.remove());
    });

    test('a language picked while the planned one\'s packs download: that download is no longer the card\'s, its failure ends nothing', async() => {
      vi.mocked(getTinyAsrModelStatus).mockResolvedValue('missing');
      const {session} = await start();
      const planned = ensure;
      vi.mocked(planChosenDictation).mockResolvedValue({engine: 'tinyasr', lang: 'ru', model: model as any, languages: ['ru']});
      vi.mocked(ensureTinyAsrSessionModels).mockResolvedValueOnce('ready');
      await pick('Russian');
      await pause(0);
      expect(session.setLanguage).toHaveBeenCalledWith({modelId: 'en-ru-uk', languages: ['ru']});
      expect(status()).toBe('Listening…');
      planned.options.onProgress!(3 * MB, 30 * MB);
      expect(status()).toBe('Listening…');
      planned.resolve('unavailable');
      await pause(0);
      expect(card()).not.toBeNull();
      expect(session.abort).not.toHaveBeenCalled();
      expect(pill().getAttribute('aria-label')).toBe('Change Language, Russian');
      document.querySelectorAll('.btn-menu').forEach((menu) => menu.remove());
    });

    test('the planned packs failing while a picked language\'s still download: the pick decides, its packs come and it listens', async() => {
      vi.mocked(getTinyAsrModelStatus).mockResolvedValue('missing');
      const {session} = await start();
      const planned = ensure;
      vi.mocked(planChosenDictation).mockResolvedValue({engine: 'tinyasr', lang: 'ru', model: model as any, languages: ['ru']});
      await pick('Russian');
      await pause(0);
      const picked = ensure;
      expect(picked).not.toBe(planned);
      planned.resolve('unavailable');
      await pause(0);
      expect(card()).not.toBeNull();
      expect(session.abort).not.toHaveBeenCalled();
      expect(picked.options.signal!.aborted).toBe(false);
      picked.resolve('ready');
      await pause(0);
      expect(session.setLanguage).toHaveBeenCalledWith({modelId: 'en-ru-uk', languages: ['ru']});
      expect(card()).not.toBeNull();
      expect(session.abort).not.toHaveBeenCalled();
      document.querySelectorAll('.btn-menu').forEach((menu) => menu.remove());
    });

    test('the planned packs failing, then a picked language\'s too: the card goes', async() => {
      vi.mocked(getTinyAsrModelStatus).mockResolvedValue('missing');
      const {session} = await start();
      const planned = ensure;
      vi.mocked(planChosenDictation).mockResolvedValue({engine: 'tinyasr', lang: 'ru', model: model as any, languages: ['ru']});
      await pick('Russian');
      await pause(0);
      const picked = ensure;
      planned.resolve('unavailable');
      await pause(0);
      picked.resolve('unavailable');
      await pause(0);
      expect(session.setLanguage).not.toHaveBeenCalled();
      expect(card()).toBeNull();
      document.querySelectorAll('.btn-menu').forEach((menu) => menu.remove());
    });

    test('a language picked while the capture still starts (the card up, nothing listening yet): it listens in it once it does', async() => {
      let capture!: () => void;
      vi.mocked(startTinyAsr).mockImplementationOnce((options, callbacks) => new Promise((resolve) => capture = () => {
        const session: Session = {options, callbacks, stop: vi.fn(), abort: vi.fn(), pause: vi.fn(), resume: vi.fn(), setLanguage: vi.fn()};
        sessions.push(session);
        resolve(session as any);
      }));
      const liveText = new VoiceLiveText(options());
      const started = liveText.start(source);
      await pause(0);
      ensure.resolve('ready');
      await pause(0);
      vi.mocked(planChosenDictation).mockResolvedValue({engine: 'tinyasr', lang: 'ru', model: model as any, languages: ['ru']});
      vi.mocked(ensureTinyAsrSessionModels).mockResolvedValueOnce('ready');
      await pick('Russian');
      expect(selectDictationLanguage).toHaveBeenCalledWith('ru');
      capture();
      await started;
      await pause(0);
      await pause(0);
      expect(sessions[0].setLanguage).toHaveBeenCalledWith({modelId: 'en-ru-uk', languages: ['ru']});
      expect(pill().getAttribute('aria-label')).toBe('Change Language, Russian');
      document.querySelectorAll('.btn-menu').forEach((menu) => menu.remove());
    });

    test('Auto-Detect picked: only kept, what listens goes on as it is', async() => {
      const {session} = await start();
      ensure.resolve('ready');
      await session.options.plan;
      await pick('Auto-Detect');
      expect(setDictationAutoDetect).toHaveBeenCalledWith(true);
      expect(session.setLanguage).not.toHaveBeenCalled();
      document.querySelectorAll('.btn-menu').forEach((menu) => menu.remove());
    });
  });

  test('the recognizer too far behind the recording: it stops and finishes what it heard, the recording and the card go on', async() => {
    const {liveText, session} = await start();
    ensure.resolve('ready');
    session.callbacks.onUpdate('first part.', 'and');
    session.callbacks.onBacklog!();
    expect(session.stop).toHaveBeenCalledTimes(1);
    expect(session.abort).not.toHaveBeenCalled();
    session.callbacks.onUpdate('and more.', '');
    session.callbacks.onEnd();
    expect(cardText()).toBe('First part. And more.');
    expect(card()).not.toBeNull();
    liveText.pause();
    liveText.resume();
    expect(session.pause).not.toHaveBeenCalled();
    expect(session.resume).not.toHaveBeenCalled();
  });

  describe('the server\'s first list of models still on its way', () => {
    const settle = (available: boolean) => {
      vi.mocked(isTinyAsrCatalogPending).mockReturnValue(false);
      vi.mocked(isOnDeviceSpeechAvailable).mockReturnValue(available);
      availability.listeners.forEach((listener) => listener());
    };

    beforeEach(() => {
      vi.mocked(isOnDeviceSpeechAvailable).mockReturnValue(false);
      vi.mocked(isTinyAsrCatalogPending).mockReturnValue(true);
      return () => {
        vi.mocked(canOnDeviceSpeechBeAvailable).mockReturnValue(true);
      };
    });

    test('known not to be there without it: nothing listens, nothing is asked for, nothing waits', async() => {
      vi.mocked(canOnDeviceSpeechBeAvailable).mockReturnValue(false);
      vi.mocked(planAutomaticDictation).mockClear();
      const liveText = new VoiceLiveText(options());
      await liveText.start(source);
      expect(sessions).toHaveLength(0);
      expect(startTinyAsr).not.toHaveBeenCalled();
      expect(planAutomaticDictation).not.toHaveBeenCalled();
      expect(availability.listeners.size).toBe(0);
      expect(card()).toBeNull();
    });

    test('the same recording gets its text once the list comes with a pack, heard from its start', async() => {
      const liveText = new VoiceLiveText(options());
      const started = liveText.start(source);
      await pause(0);
      expect(card()).toBeNull();
      expect(sessions[0].options.source).toBe(source);
      expect(sessions[0].abort).not.toHaveBeenCalled();
      settle(true);
      await started;
      await pause(0);
      expect(card()).not.toBeNull();
      expect(sessions[0].abort).not.toHaveBeenCalled();
    });

    test('a list with none: no card, quietly, the listening ended', async() => {
      const liveText = new VoiceLiveText(options());
      const started = liveText.start(source);
      await started;
      settle(false);
      await pause(0);
      expect(card()).toBeNull();
      expect(availability.listeners.size).toBe(0);
      sessions.forEach((session) => expect(session.abort).toHaveBeenCalled());
    });

    test('the recording over before it comes: nothing goes on', async() => {
      const liveText = new VoiceLiveText(options());
      const started = liveText.start(source);
      liveText.close();
      await started;
      settle(true);
      await pause(0);
      expect(card()).toBeNull();
      sessions.forEach((session) => expect(session.abort).toHaveBeenCalled());
      expect(availability.listeners.size).toBe(0);
    });
  });

  describe('the server\'s gate going off while it listens (the app config, or Premium lost where it is Premium\'s)', () => {
    afterEach(() => {
      vi.mocked(canOnDeviceSpeechBeAvailable).mockReturnValue(true);
    });

    const revoke = () => {
      vi.mocked(isOnDeviceSpeechAvailable).mockReturnValue(false);
      vi.mocked(canOnDeviceSpeechBeAvailable).mockReturnValue(false);
      availability.listeners.forEach((listener) => listener());
    };

    test('the listening stops with what it heard, the card unlit; the recording goes on', async() => {
      const {liveText, session} = await start();
      ensure.resolve('ready');
      await session.options.plan;
      session.callbacks.onUpdate('first part.', '');
      revoke();
      expect(session.stop).toHaveBeenCalledTimes(1);
      expect(session.abort).not.toHaveBeenCalled();
      session.callbacks.onEnd();
      expect(cardText()).toBe('First part.');
      expect(session.abort).not.toHaveBeenCalled();
      liveText.pause();
      liveText.resume();
      expect(session.resume).not.toHaveBeenCalled();
    });

    test('nothing heard: the card goes once the listening ends', async() => {
      const {session} = await start();
      ensure.resolve('ready');
      await session.options.plan;
      revoke();
      expect(session.stop).toHaveBeenCalledTimes(1);
      session.callbacks.onEnd();
      expect(card()).toBeNull();
    });

    test('a change that leaves it allowed changes nothing; once closed, it listens to no change', async() => {
      const {liveText, session} = await start();
      ensure.resolve('ready');
      availability.listeners.forEach((listener) => listener());
      expect(session.stop).not.toHaveBeenCalled();
      liveText.close();
      expect(availability.listeners.size).toBe(0);
    });
  });

  test('"Transcribe while recording" turned off (in another tab) while it listens: the listening stops with what it heard, the recording goes on', async() => {
    const {liveText, session} = await start();
    ensure.resolve('ready');
    await session.options.plan;
    session.callbacks.onUpdate('first part.', '');
    preferences.listeners.forEach((listener) => listener());
    expect(session.stop).not.toHaveBeenCalled();
    vi.mocked(isLiveTextEnabled).mockReturnValue(false);
    preferences.listeners.forEach((listener) => listener());
    expect(session.stop).toHaveBeenCalledTimes(1);
    expect(session.abort).not.toHaveBeenCalled();
    session.callbacks.onEnd();
    expect(cardText()).toBe('First part.');
    expect(session.abort).not.toHaveBeenCalled();
    const listening = preferences.listeners.size;
    liveText.close();
    expect(preferences.listeners.size).toBe(listening - 1);
  });

  test('the recording sent while the first models download: they go on coming, for the next one', async() => {
    vi.mocked(getTinyAsrModelStatus).mockResolvedValue('missing');
    const {liveText} = await start();
    liveText.close();
    expect(ensure.options.signal!.aborted).toBe(false);
    expect(card()).toBeNull();
    vi.mocked(isLiveTextEnabled).mockReturnValue(false);
    preferences.listeners.forEach((listener) => listener());
    expect(ensure.options.signal!.aborted).toBe(true);
  });

  test('"Transcribe while recording" turned off while the first models download: nothing is recognised once they come, the card goes, the recording goes on', async() => {
    vi.mocked(getTinyAsrModelStatus).mockResolvedValue('missing');
    const {liveText, session} = await start();
    expect(card()).not.toBeNull();
    vi.mocked(isLiveTextEnabled).mockReturnValue(false);
    preferences.listeners.forEach((listener) => listener());
    expect(session.stop).not.toHaveBeenCalled();
    expect(session.abort).toHaveBeenCalled();
    expect(ensure.options.signal!.aborted).toBe(true);
    expect(availability.listeners.size).toBe(0);
    expect(card()).toBeNull();
  });

  test('the recording paused: the text so far is final; resumed, what is said goes after it', async() => {
    const {liveText, session} = await start();
    ensure.resolve('ready');
    session.callbacks.onUpdate('first part.', '');
    liveText.pause();
    expect(session.pause).toHaveBeenCalledTimes(1);
    liveText.resume();
    expect(session.resume).toHaveBeenCalledTimes(1);
    session.callbacks.onUpdate('second part.', '');
    expect(cardText()).toBe('First part. Second part.');
  });

  test('the setting turned off while paused: resumed, nothing listens again; what was heard stays, the card unlit', async() => {
    const {liveText, session} = await start();
    ensure.resolve('ready');
    await session.options.plan;
    session.callbacks.onUpdate('first part.', '');
    liveText.pause();
    vi.mocked(isLiveTextEnabled).mockReturnValue(false);
    liveText.resume();
    expect(session.resume).not.toHaveBeenCalled();
    expect(session.stop).toHaveBeenCalledTimes(1);
    expect(session.abort).not.toHaveBeenCalled();
    session.callbacks.onEnd();
    expect(cardText()).toBe('First part.');
    liveText.pause();
    liveText.resume();
    expect(session.resume).not.toHaveBeenCalled();
  });

  test('the setting turned off while paused, nothing heard: resumed, the listening ends and the card goes', async() => {
    const {liveText, session} = await start();
    ensure.resolve('ready');
    await session.options.plan;
    liveText.pause();
    vi.mocked(isLiveTextEnabled).mockReturnValue(false);
    liveText.resume();
    expect(session.resume).not.toHaveBeenCalled();
    expect(session.stop).toHaveBeenCalledTimes(1);
    session.callbacks.onEnd();
    expect(card()).toBeNull();
  });

  test('paused before its capture was tapped: the capture starts paused, and is not told again', async() => {
    const liveText = new VoiceLiveText(options());
    liveText.pause();
    vi.mocked(startTinyAsr).mockImplementationOnce(async(options, callbacks) => {
      expect(options.paused!()).toBe(true);
      const session: Session = {options, callbacks, stop: vi.fn(), abort: vi.fn(), pause: vi.fn(), resume: vi.fn(), setLanguage: vi.fn()};
      sessions.push(session);
      return session as any;
    });
    await liveText.start(source);
    expect(sessions[0].pause).not.toHaveBeenCalled();
    liveText.resume();
    expect(sessions[0].resume).toHaveBeenCalledTimes(1);
  });

  test('tapped paused, resumed before the session was there: it resumes', async() => {
    const liveText = new VoiceLiveText(options());
    liveText.pause();
    let tapped!: () => void;
    vi.mocked(startTinyAsr).mockImplementationOnce((options, callbacks) => new Promise((resolve) => tapped = () => {
      options.paused!();
      const session: Session = {options, callbacks, stop: vi.fn(), abort: vi.fn(), pause: vi.fn(), resume: vi.fn(), setLanguage: vi.fn()};
      sessions.push(session);
      resolve(session as any);
    }));
    const started = liveText.start(source);
    await pause(0);
    tapped();
    liveText.resume();
    await started;
    expect(sessions[0].resume).toHaveBeenCalledTimes(1);
    expect(sessions[0].pause).not.toHaveBeenCalled();
  });

  test('its readiness is of the packs its plan chose', async() => {
    vi.mocked(planAutomaticDictation).mockResolvedValue({
      engine: 'tinyasr', lang: 'en', model: model as any, languages: ['en', 'es'],
      lid: {modelIds: ['en-ru-uk', 'en-es-it-pt'], candidates: ['en', 'es']}
    });
    await start();
    expect(ensure.options.modelIds).toEqual(['en-ru-uk', 'en-es-it-pt']);
  });

  test('paused before the listening started: it starts paused', async() => {
    const liveText = new VoiceLiveText(options());
    const started = liveText.start(source);
    liveText.pause();
    await started;
    expect(sessions[0].pause).toHaveBeenCalledTimes(1);
  });

  test('the voice message sent or dropped: the card goes, the listening ends, no text goes anywhere', async() => {
    const {liveText, session} = await start();
    session.callbacks.onUpdate('hello', '');
    liveText.close();
    expect(session.abort).toHaveBeenCalled();
    expect(card()).toBeNull();
    expect(onSend).not.toHaveBeenCalled();
    expect(onEdit).not.toHaveBeenCalled();
  });

  test.each([
    ['the engine failed', 'engine', 'hello'],
    ['nothing was heard', undefined, ''],
    ['nothing was heard (said so)', 'no-speech', '']
  ])('%s: the card goes quietly', async(_, error, said) => {
    const {session} = await start();
    if(said) session.callbacks.onUpdate(said, '');
    session.callbacks.onEnd(error as any);
    expect(card()).toBeNull();
    expect(toast).not.toHaveBeenCalled();
    expect(toastNew).not.toHaveBeenCalled();
  });

  test('a start that fails: no card, nothing said', async() => {
    vi.mocked(startTinyAsr).mockRejectedValue(new Error('no'));
    await start();
    expect(card()).toBeNull();
    expect(toastNew).not.toHaveBeenCalled();
  });
});

describe('the card leaving', () => {
  test('fading out, it is inert at once: no press acts, no tab stop, nothing read out', async() => {
    installLocalStrings();
    const {default: LiveTextCard} = await import('@components/chat/dictation/liveTextCard');
    const options = {onSend: vi.fn(), onEdit: vi.fn(), onSettings: vi.fn(), onPickLanguage: vi.fn(), onAutoDetect: vi.fn()};
    const card = new LiveTextCard(options);
    const container = document.createElement('div');
    document.body.append(container);
    const level = vi.spyOn(liteMode, 'getAnimationLevel').mockReturnValue(0);
    card.mount(container);
    card.setText('I will be late.');
    level.mockReturnValue(2);
    let finish!: () => void;
    const animate = vi.fn(() => ({finished: new Promise<void>((resolve) => finish = resolve)}));
    (card.element as any).animate = animate;
    (card.element as any).getAnimations = (): Animation[] => [];
    try {
      card.remove();
      expect(animate).toHaveBeenCalled();
      expect(card.element.isConnected).toBe(true);
      expect(card.element.hasAttribute('inert')).toBe(true);
      for(const element of card.element.querySelectorAll<HTMLElement>('.btn-primary, [role="button"], button')) {
        element.dispatchEvent(new MouseEvent(CLICK_EVENT_NAME, {bubbles: true, cancelable: true}));
      }

      expect(options.onSend).not.toHaveBeenCalled();
      expect(options.onEdit).not.toHaveBeenCalled();
      expect(options.onSettings).not.toHaveBeenCalled();
      finish();
      await pause(0);
      expect(card.element.isConnected).toBe(false);
    } finally {
      level.mockRestore();
      container.remove();
    }
  });
});

describe('the press of a voice recording', () => {
  beforeEach(() => {
    vi.mocked(prewarmTinyAsr).mockClear();
    vi.mocked(isOnDeviceSpeechAvailable).mockReturnValue(true);
    vi.mocked(isLiveTextEnabled).mockReturnValue(true);
  });

  test('where the text can be shown, the recognizer starts loading', () => {
    prewarmLiveText();
    expect(prewarmTinyAsr).toHaveBeenCalledOnce();
  });

  test.each([
    ['the setting is off', () => vi.mocked(isLiveTextEnabled).mockReturnValue(false)],
    ['speech is not recognised on this device', () => vi.mocked(isOnDeviceSpeechAvailable).mockReturnValue(false)]
  ])('nothing loads where %s', (_, arrange) => {
    arrange();
    prewarmLiveText();
    expect(prewarmTinyAsr).not.toHaveBeenCalled();
  });
});
