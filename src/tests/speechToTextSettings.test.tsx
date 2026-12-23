import {delegateEvents, render} from 'solid-js/web';
import {installLocalStrings} from '@/tests/helpers/localLangPack';
import I18n from '@lib/langPack';
import pause from '@helpers/schedulers/pause';
import Modes from '@config/modes';
import {deleteAllTinyAsrModels, installTinyAsr, refreshTinyAsrCatalog, type TinyAsrModel} from '@lib/dictation/tinyasr';
import {
  getDictationVariant,
  getVoiceTranscriptionMode,
  isDictationAutoDetect,
  isLiveTextEnabled
} from '@lib/dictation/dictationPreferences';
import confirmationPopup from '@components/confirmationPopup';
import {abortTinyAsrTransfers, shareTinyAsrTransfer} from '@lib/dictation/tinyasr/transfers';
import rootScope from '@lib/rootScope';
import {toast, toastNew} from '@components/toast';
import showSpeechPrivacySheet from '@components/popups/speechPrivacy';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {SuperTabProvider} from '@components/solidJsTabs/superTabProvider';
import {getCurrentAccount, setCurrentAccount} from '@lib/accounts/getCurrentAccount';
import {makeTabStackSlider} from '@/tests/helpers/tabStackSlider';
import type SliderSuperTab from '@components/sliderTab';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';

const engine = vi.hoisted(() => {
  const model = (id: string, languages: string[], bases: string[], bytes: number): TinyAsrModel =>
    ({id, documentId: id + '-doc', version: 6, languages, bases, bytes});
  const models: TinyAsrModel[] = [
    model('en-ru-uk', ['en', 'ru', 'uk'], ['en', 'ru', 'uk'], 33400935),
    model('en-fa', ['en', 'fa'], ['fa'], 30111631),
    model('uz', ['en', 'uz-Latn', 'uz-Latin-Russian', 'uz-Cyrl'], ['uz'], 34192850)
  ];
  return {
    models,
    listed: models,
    statuses: {} as {[id: string]: 'missing' | 'installed' | 'update'},
    VAD: 1945092,
    LID: 3873157,
    isPremium: false,
    allowed: true,
    availabilityListeners: new Set<() => void>(),
    catalogListeners: new Set<() => void>(),
    storeListeners: new Set<() => void>(),
    overview: null as () => Promise<any>
  };
});

const menus = vi.hoisted(() => [] as {props: {onValueChange: (value: string[]) => void, value: string[]}, open: ReturnType<typeof vi.fn>}[]);

vi.mock('@lib/dictation/tinyasr', async() => {
  const {makeTinyAsrVariants, tagBase} = await import('@/tests/helpers/tinyAsrVariants');
  const {abortTinyAsrTransfers} = await import('@lib/dictation/tinyasr/transfers');
  const find = (lang: string) => engine.listed.find((model) => model.bases.includes(tagBase(lang)));
  const status = async(id: string) => engine.statuses[id] || 'missing';
  const downloadBytes = async(id: string) => {
    const status = engine.statuses[id] || 'missing';
    const model = [...engine.models, ...engine.listed].find((model) => model.id === id);
    if(status === 'installed') return 0;
    if(status === 'update') return model.bytes;
    const others = Object.keys(engine.statuses).filter((other) => other !== id && engine.statuses[other] !== 'missing');
    return model.bytes + (others.length ? engine.LID : engine.VAD);
  };
  engine.overview = async() => ({
    models: await Promise.all(engine.listed.map(async(model) => ({
      id: model.id,
      status: await status(model.id),
      bytes: await downloadBytes(model.id)
    }))),
    anyInstalled: Object.values(engine.statuses).some((status) => status !== 'missing')
  });
  return {
    getTinyAsrModels: () => engine.listed,
    hasTinyAsrModels: () => !!engine.listed.length,
    getTinyAsrBases: () => engine.listed.flatMap((model) => model.bases),
    getTinyAsrModel: find,
    getTinyAsrVariants: makeTinyAsrVariants(() => engine.listed),
    getTinyAsrModelStatus: status,
    getDownloadBytes: downloadBytes,
    getTinyAsrModelsOverview: () => engine.overview(),
    deleteAllTinyAsrModels: vi.fn(async() => {
      abortTinyAsrTransfers();
      engine.statuses = {};
    }),
    installTinyAsr: vi.fn(),
    markTinyAsrModelManual: vi.fn(),
    whenTinyAsrCatalogReady: async() => {},
    refreshTinyAsrCatalog: vi.fn(async() => {}),
    onTinyAsrCatalogChange: (listener: () => void) => {
      engine.catalogListeners.add(listener);
      return () => engine.catalogListeners.delete(listener);
    },
    onTinyAsrStoreChange: (listener: () => void) => {
      engine.storeListeners.add(listener);
      return () => engine.storeListeners.delete(listener);
    },
    isTinyAsrSupported: () => true
  };
});
vi.mock('@lib/dictation/speechAvailability', () => ({
  isSpeechToTextAllowed: () => engine.allowed,
  hasTinyAsrCatalog: () => engine.listed.length > 0,
  isOnDeviceSpeechAvailable: () => engine.allowed && engine.listed.length > 0,
  onSpeechToTextAvailabilityChange: (listener: () => void) => {
    engine.availabilityListeners.add(listener);
    return () => engine.availabilityListeners.delete(listener);
  }
}));
vi.mock('@stores/premium', () => ({default: () => () => engine.isPremium}));
vi.mock('@components/solidJsTabs/promiseCollector', () => ({
  usePromiseCollector: () => ({collect: (promise: Promise<unknown>) => promise})
}));
vi.mock('@components/toast', () => ({toastNew: vi.fn(), toast: vi.fn(), hideToast: vi.fn()}));
vi.mock('@components/confirmationPopup', () => ({default: vi.fn()}));
vi.mock('@components/popups/speechPrivacy', () => ({default: vi.fn()}));
vi.mock('@lib/rootScope', () => ({default: {managers: {}, myId: 0, addEventListener: vi.fn(), removeEventListener: vi.fn()}}));
vi.mock('@lib/apiManagerProxy', () => ({default: {}}));
vi.mock('@components/buttonMenuSelect', () => ({
  createButtonMenuSelect: (props: (typeof menus)[number]['props']) => {
    const menu = {props, open: vi.fn()};
    menus.push(menu);
    return {open: menu.open, close: () => {}};
  }
}));

const text = (element: Element) => element.textContent.replace(/[‎‏⁦-⁩-]/g, '').replace(/\s+/g, ' ').trim();

const KEYS = [
  'tweb-dictation-auto', 'tweb-dictation-langs', 'tweb-dictation-variant-uz', 'tweb-dictation-live-text',
  'tweb-transcription-premium'
];

const showPremiumPopup = vi.fn();

let SpeechToText: typeof import('@components/sidebarLeft/tabs/speechToText')['default'];
// * the rows' graph wants the browser APIs jsdom lacks on import
beforeAll(async() => {
  stubBrowserGlobals();
  SpeechToText = (await import('@components/sidebarLeft/tabs/speechToText')).default;
  installLocalStrings();
  registerHotReloadGuard({showPremiumPopup} as any);
}, 60_000);

const flush = async() => {
  for(let i = 0; i < 4; ++i) await pause(0);
};

let container: HTMLElement, dispose: () => void;

const mount = async() => {
  container = document.createElement('div');
  document.body.append(container);
  const tab = {managers: {}} as SliderSuperTab;
  tab.slider = makeTabStackSlider([tab]) as any;
  dispose = render(() => <SuperTabProvider self={tab}><SpeechToText /></SuperTabProvider>, container);
  await flush();
};

beforeEach(() => {
  KEYS.forEach((key) => localStorage.removeItem(key));
  engine.listed = engine.models;
  engine.statuses = {'en-ru-uk': 'installed'};
  engine.isPremium = false;
  engine.allowed = true;
  menus.length = 0;
  vi.mocked(installTinyAsr).mockReset().mockImplementation(async(id) => {
    engine.statuses[id] = 'installed';
  });
  vi.mocked(deleteAllTinyAsrModels).mockClear();
  vi.mocked(refreshTinyAsrCatalog).mockClear();
  vi.mocked(confirmationPopup).mockReset();
  vi.mocked(toast).mockReset();
  vi.mocked(toastNew).mockReset();
  vi.mocked(showSpeechPrivacySheet).mockReset();
  showPremiumPopup.mockReset();
});

afterEach(() => {
  dispose();
  container.remove();
  // * a download a test left going (one that never ends) is not the next test's
  abortTinyAsrTransfers();
});

const rowOf = (title: string) => [...container.querySelectorAll<HTMLElement>('.row')]
.find((row) => {
  const element = row.querySelector('.row-title');
  return element && text(element) === title;
});
const deleteAllButton = () => [...container.querySelectorAll<HTMLElement>('.btn-transparent.danger')]
.find((button) => text(button) === 'Delete All Languages');
const row = (name: string) => {
  const control = [...container.querySelectorAll<HTMLElement>('[aria-label]')]
  .find((element) => element.getAttribute('aria-label').startsWith(name) && /checkbox|button/.test(element.getAttribute('role')));
  return {control, row: control.closest<HTMLElement>('.row')};
};
const subtitle = (row: HTMLElement) => text(row.querySelector('.row-subtitle'));
const autoDetect = () => container.querySelector<HTMLElement>('.row[role="checkbox"]');
const checked = () => [...container.querySelectorAll<HTMLElement>('[role="checkbox"][aria-checked="true"]')]
.map((element) => element.getAttribute('aria-label') || text(element));
const radio = (value: string) => container.querySelector<HTMLInputElement>(`input[type="radio"][value="${value}"]`);

describe('Transcription settings: the screen', () => {
  test('the plates, the live text switch, the languages, then where voice messages are transcribed, in that order', async() => {
    await mount();
    const content = text(container);
    const order = [
      'Dictation', 'Speak a voice message and send it as text.',
      '100% Private', 'Everything is processed on this device.', 'Learn More',
      'Transcribe while recording', 'Lets you send text instead of a voice message.',
      'Supported Languages', 'Auto-Detect', 'English',
      'Delete All Languages',
      'Voice message transcription', 'On Device', 'Cloud-based',
      'Cloud-based transcription (Premium only) is more accurate and supports more languages.'
    ];
    let at = -1;
    for(const part of order) {
      const index = content.indexOf(part, at + 1);
      expect(index, part).toBeGreaterThan(at);
      at = index;
    }
    expect(content).not.toContain('Captions');
  });

  test('opening it asks for the newest list of models', async() => {
    await mount();
    expect(refreshTinyAsrCatalog).toHaveBeenCalledWith({force: true});
  });

  test('Learn More opens the privacy sheet', async() => {
    await mount();
    const learnMore = [...container.querySelectorAll<HTMLElement>('span, button')].find((element) => text(element) === 'Learn More');
    learnMore.click();
    await flush();
    expect(showSpeechPrivacySheet).toHaveBeenCalledTimes(1);
  });

  test('Learn More, and the account switched away from while the sheet comes: nothing opens over the next account', async() => {
    await mount();
    const account = getCurrentAccount();
    const learnMore = [...container.querySelectorAll<HTMLElement>('span, button')].find((element) => text(element) === 'Learn More');
    learnMore.click();
    setCurrentAccount(account === 1 ? 2 : 1);
    try {
      await flush();
      expect(showSpeechPrivacySheet).not.toHaveBeenCalled();
    } finally {
      setCurrentAccount(account);
    }
  });

  // * a row's subtitle lets the pointer through (pointer-events: none), so a control in it must take the pointer itself;
  // * jsdom draws no stylesheet, so the rule is read from the source
  test('Learn More is a text link (the app\'s link press and hover), taking the pointer the row\'s subtitle lets through', async() => {
    const scss = (await import('node:fs')).readFileSync('src/components/sidebarLeft/tabs/speechToText.module.scss', 'utf8');
    const block = scss.match(/\.learnMore \{[^}]*\}/)[0];
    expect(block).toMatch(/pointer-events:\s*auto/);
    await mount();
    const link = [...container.querySelectorAll('a')].find((a) => a.textContent.includes('Learn More'));
    expect(link).toBeDefined();
    expect(link.classList.contains('btn-transparent')).toBe(false);
    expect(link.querySelector('.tgico, [data-icon="next"]')).not.toBeNull();
  });

  test('Transcribe while recording is on by default, and turns off', async() => {
    await mount();
    const toggle = rowOf('Transcribe while recording').querySelector<HTMLInputElement>('input[type="checkbox"]');
    expect(toggle.checked).toBe(true);
    toggle.click();
    expect(isLiveTextEnabled()).toBe(false);
  });

  test('a list with no pack and nothing on the device: no languages, the rest stays', async() => {
    engine.listed = [];
    engine.statuses = {};
    await mount();
    expect(text(container)).not.toContain('Supported Languages');
    expect(rowOf('Transcribe while recording')).toBeDefined();
    expect(rowOf('On Device')).toBeDefined();
  });

  test('a list with no pack but languages on the device: no language rows, Delete All stays', async() => {
    engine.listed = [];
    await mount();
    expect(text(container)).toContain('Supported Languages');
    expect(autoDetect()).toBeNull();
    expect(deleteAllButton()).toBeDefined();
  });
});

describe('Transcription settings: the languages', () => {
  test('speech to text turned off for the account while the screen is open: nothing downloads from it, Download goes', async() => {
    engine.statuses = {'en-ru-uk': 'installed', 'uz': 'update'};
    await mount();
    const button = row('Persian').row.querySelector<HTMLElement>('.btn-control-small');
    engine.allowed = false;
    button.click();
    row('Persian').row.click();
    await flush();
    expect(installTinyAsr).not.toHaveBeenCalled();
    engine.availabilityListeners.forEach((listener) => listener());
    await flush();
    expect(container.querySelector('.btn-control-small')).toBeNull();
    row('Persian').row.click();
    await flush();
    expect(installTinyAsr).not.toHaveBeenCalled();
  });

  test('Auto-Detect, then every language: one not downloaded is a button with what its download takes, one on the device says so', async() => {
    await mount();
    expect(checked()).toEqual(['Auto-Detect']);
    expect(row('English').control.getAttribute('aria-label')).toBe('English');
    expect(subtitle(row('English').row)).toBe('Downloaded');
    expect(row('Persian').control).toMatchObject({role: 'button'});
    expect(row('Persian').control.getAttribute('aria-label')).toBe('Persian, 32.4 MB, Not downloaded');
    expect(row('Persian').row.querySelector('.row-subtitle [dir="ltr"]').textContent).toBe('32.4 MB');
    expect(row('Persian').row.querySelector('.btn-control-small').textContent).toBe('Download');
  });

  test('a new list that moves a language to another pack, with variants now: its row reads the new pack and variants', async() => {
    await mount();
    expect(row('Persian').row.querySelector('[aria-haspopup="listbox"]')).toBeNull();
    const fa = {id: 'fa', documentId: 'fa-doc', version: 6, languages: ['en', 'fa-IR', 'fa-AF'], bases: ['fa'], bytes: 25000000};
    engine.listed = [engine.models[0], fa, engine.models[2]];
    engine.catalogListeners.forEach((listener) => listener());
    await flush();
    expect(row('Persian').row.querySelector('[aria-haspopup="listbox"]')).not.toBeNull();
    expect(row('Persian').control.getAttribute('aria-label')).toBe('Persian (Iran), 27.5 MB, Not downloaded');
    row('Persian').row.click();
    expect(vi.mocked(installTinyAsr).mock.calls.map(([id]) => id)).toEqual(['fa']);
    await flush();
    expect(subtitle(row('Persian').row)).toBe('Downloaded');
  });

  test('the languages another tab deleted are shown as not downloaded: a tap downloads, not picks', async() => {
    await mount();
    expect(subtitle(row('English').row)).toBe('Downloaded');
    engine.statuses = {};
    engine.storeListeners.forEach((listener) => listener());
    await flush();
    expect(row('English').row.querySelector('.btn-control-small').textContent).toBe('Download');
    row('English').row.click();
    expect(vi.mocked(installTinyAsr).mock.calls.map(([id]) => id)).toEqual(['en-ru-uk']);
  });

  test('an older reading of what is on the device finishing last does not bring back what the newer one saw gone', async() => {
    await mount();
    expect(subtitle(row('English').row)).toBe('Downloaded');
    const original = engine.overview;
    let release: () => void;
    engine.overview = async() => {
      const result = await original();
      await new Promise<void>((resolve) => release = resolve);
      return result;
    };
    engine.storeListeners.forEach((listener) => listener());
    await flush();
    engine.statuses = {};
    engine.overview = original;
    engine.storeListeners.forEach((listener) => listener());
    await flush();
    release();
    await flush();
    expect(row('English').row.querySelector('.btn-control-small').textContent).toBe('Download');
  });

  test('a language not downloaded downloads as it is tapped, and is not picked', async() => {
    await mount();
    row('Persian').row.click();
    expect(vi.mocked(installTinyAsr).mock.calls.map(([id]) => id)).toEqual(['en-fa']);
    await flush();
    expect(isDictationAutoDetect()).toBe(true);
    expect(localStorage.getItem('tweb-dictation-langs')).toBeNull();
    expect(row('Persian').control.getAttribute('role')).toBe('checkbox');
    expect(subtitle(row('Persian').row)).toBe('Downloaded');
  });

  test('a downloaded one under Auto-Detect is picked alone; others are ticked and unticked; the last unticked is Auto-Detect', async() => {
    await mount();
    row('Russian').row.click();
    expect(isDictationAutoDetect()).toBe(false);
    expect(checked()).toEqual(['Russian']);

    row('English').row.click();
    expect(checked()).toEqual(['English', 'Russian']);
    row('Russian').row.click();
    row('English').row.click();
    expect(isDictationAutoDetect()).toBe(true);
    expect(checked()).toEqual(['Auto-Detect']);
  });

  test('Auto-Detect turned off with none picked: the downloaded languages are the ones on', async() => {
    await mount();
    autoDetect().click();
    expect(checked()).toEqual(['English', 'Russian', 'Ukrainian']);
  });

  test('a variant picked is only kept: the language is neither ticked nor downloaded', async() => {
    await mount();
    const anchor = row('Uzbek (Latin)').row.querySelector<HTMLElement>('[aria-haspopup]');
    expect(anchor.getAttribute('aria-label')).toBe('Choose variant: Latin');
    anchor.click();
    expect(menus[0].open).toHaveBeenCalledWith(anchor);
    expect(menus[0].props.value).toEqual(['uz-Latn']);

    menus[0].props.onValueChange(['uz-Cyrl']);
    expect(getDictationVariant('uz')).toBe('uz-Cyrl');
    expect(isDictationAutoDetect()).toBe(true);
    expect(installTinyAsr).not.toHaveBeenCalled();
    expect(text(anchor)).toBe('Cyrillic');
    expect(row('Uzbek (Cyrillic)').control).toBeDefined();
  });

  test('while it downloads: "Downloading… N%" and a spinner instead of the button', async() => {
    let progress: (loaded: number, total: number) => void;
    vi.mocked(installTinyAsr).mockImplementation((_, options) => {
      progress = options.onProgress;
      return new Promise(() => {});
    });
    await mount();
    row('Persian').row.click();
    progress(16 * 1024 * 1024, 32 * 1024 * 1024);
    expect(subtitle(row('Persian').row)).toBe('Downloading… 50%');
    expect(row('Persian').control.getAttribute('aria-label')).toBe('Persian, 32.4 MB, Downloading, 50%');
    expect(row('Persian').row.querySelector('.btn-control-small')).toBeNull();
  });

  test('a model with a newer file shows Update, which downloads it again; the row itself still ticks', async() => {
    engine.statuses = {'en-ru-uk': 'update'};
    await mount();
    expect(row('English').control.getAttribute('aria-label')).toBe('English, Update available');
    const update = row('English').row.querySelector<HTMLElement>('.btn-control-small');
    expect(update.textContent).toBe('Update');
    update.click();
    expect(vi.mocked(installTinyAsr).mock.calls.map(([id]) => id)).toEqual(['en-ru-uk']);
    expect(isDictationAutoDetect()).toBe(true);
  });

  test('Update (and Download, the same pill) is a native button, tab stops, only with the a11y layer', async() => {
    engine.statuses = {'en-ru-uk': 'update'};
    await mount();
    const pill = row('English').row.querySelector('.btn-control-small');
    expect(pill.tagName).not.toBe('BUTTON');
    expect(pill.hasAttribute('tabindex')).toBe(false);

    dispose();
    container.remove();
    Modes.a11y = true;
    try {
      await mount();
      expect(row('English').row.querySelector('.btn-control-small').tagName).toBe('BUTTON');
    } finally {
      Modes.a11y = false;
    }
  });

  test('with the a11y layer, Update (or Download) pressed from the keyboard leaves the focus on its language, not the document', async() => {
    engine.statuses = {'en-ru-uk': 'update'};
    let finish: () => void;
    vi.mocked(installTinyAsr).mockImplementation((id) => new Promise<void>((resolve) => finish = () => {
      engine.statuses[id] = 'installed';
      resolve();
    }));
    Modes.a11y = true;
    try {
      await mount();
      const update = row('English').row.querySelector<HTMLElement>('.btn-control-small');
      update.focus();
      update.click();
      await flush();
      expect(row('English').row.querySelector('.btn-control-small')).toBeNull();
      expect(document.activeElement).toBe(row('English').control);
    } finally {
      Modes.a11y = false;
      finish?.();
      await flush();
    }
  });

  test('with the a11y layer, the same in a Document PiP: the focus read is the button\'s own document\'s', async() => {
    engine.statuses = {'en-ru-uk': 'update'};
    let finish: () => void;
    vi.mocked(installTinyAsr).mockImplementation((id) => new Promise<void>((resolve) => finish = () => {
      engine.statuses[id] = 'installed';
      resolve();
    }));
    Modes.a11y = true;
    const pip = document.createElement('iframe');
    document.body.append(pip);
    delegateEvents(['click'], pip.contentDocument);
    try {
      await mount();
      pip.contentDocument.body.append(container);
      const update = row('English').row.querySelector<HTMLElement>('.btn-control-small');
      update.focus();
      expect(pip.contentDocument.activeElement).toBe(update);
      update.click();
      await flush();
      expect(row('English').row.querySelector('.btn-control-small')).toBeNull();
      expect(pip.contentDocument.activeElement).toBe(row('English').control);
    } finally {
      Modes.a11y = false;
      finish?.();
      await flush();
      pip.remove();
    }
  });
});

describe('Transcription settings: Delete All Languages', () => {
  test('not there with nothing on the device', async() => {
    engine.statuses = {};
    await mount();
    expect(deleteAllButton()).toBeUndefined();
  });

  test('a native button, a tab stop, only with the a11y layer', async() => {
    await mount();
    expect(deleteAllButton().tagName).not.toBe('BUTTON');
    expect(deleteAllButton().hasAttribute('tabindex')).toBe(false);

    dispose();
    container.remove();
    Modes.a11y = true;
    try {
      await mount();
      expect(deleteAllButton().tagName).toBe('BUTTON');
    } finally {
      Modes.a11y = false;
    }
  });

  test('asks first; Delete deletes them all, and the button goes with them', async() => {
    vi.mocked(confirmationPopup).mockResolvedValue(undefined);
    await mount();
    deleteAllButton().click();
    await flush();
    const [options] = vi.mocked(confirmationPopup).mock.calls[0];
    expect(options.noTitle).toBeFalsy();
    expect(I18n.format(options.titleLangKey, true)).toBe('Delete All Languages');
    expect(I18n.format(options.descriptionLangKey, true)).toBe('Delete the downloaded languages? They download again when you need them.');
    expect(I18n.format(options.button.langKey, true)).toBe('Delete');
    expect(options.button.isDanger).toBe(true);
    expect(deleteAllTinyAsrModels).toHaveBeenCalledTimes(1);
    expect(deleteAllButton()).toBeUndefined();
    expect(row('English').control.getAttribute('role')).toBe('button');
  });

  test('with the a11y layer, the focus goes from the button it takes away to Auto-Detect; without it, nowhere', async() => {
    vi.mocked(confirmationPopup).mockResolvedValue(undefined);
    const autoDetectRow = () => rowOf('Auto-Detect');
    Modes.a11y = true;
    try {
      await mount();
      const button = deleteAllButton();
      button.focus();
      button.click();
      await flush();
      expect(deleteAllButton()).toBeUndefined();
      expect(document.activeElement).toBe(autoDetectRow());
    } finally {
      Modes.a11y = false;
    }

    dispose();
    container.remove();
    engine.statuses = {'en-ru-uk': 'installed'};
    await mount();
    deleteAllButton().focus();
    deleteAllButton().click();
    await flush();
    expect(deleteAllButton()).toBeUndefined();
    expect(document.activeElement).not.toBe(autoDetectRow());
  });

  test('a download still going is called off by it (iOS), quietly: nothing comes back after the delete', async() => {
    let signal: AbortSignal;
    vi.mocked(installTinyAsr).mockImplementation((_, options) => {
      signal = options.signal;
      return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
    });
    vi.mocked(confirmationPopup).mockResolvedValue(undefined);
    await mount();
    row('Persian').row.click();
    await flush();
    expect(row('Persian').row.querySelector('.btn-control-small')).toBeNull();

    deleteAllButton().click();
    await flush();
    expect(signal.aborted).toBe(true);
    expect(deleteAllTinyAsrModels).toHaveBeenCalledTimes(1);
    expect(row('Persian').row.querySelector('.btn-control-small').textContent).toBe('Download');
    expect(toastNew).not.toHaveBeenCalled();
  });

  test('the first download, nothing on the device yet: Delete All is there to call it off (iOS), and goes with it', async() => {
    engine.statuses = {};
    let signal: AbortSignal;
    vi.mocked(installTinyAsr).mockImplementation((_, options) => {
      signal = options.signal;
      return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
    });
    vi.mocked(confirmationPopup).mockResolvedValue(undefined);
    await mount();
    expect(deleteAllButton()).toBeUndefined();
    row('Persian').row.click();
    await flush();
    expect(deleteAllButton()).toBeDefined();

    deleteAllButton().click();
    await flush();
    expect(signal.aborted).toBe(true);
    expect(deleteAllButton()).toBeUndefined();
    expect(row('Persian').row.querySelector('.btn-control-small').textContent).toBe('Download');
    expect(toastNew).not.toHaveBeenCalled();
  });

  test('the first model a live session downloads, nothing on the device yet: Delete All is there to call it off', async() => {
    engine.statuses = {};
    await mount();
    expect(deleteAllButton()).toBeUndefined();
    let done: () => void;
    const vad = shareTinyAsrTransfer({kind: 'file', documentId: 'vad-doc', owner: rootScope.managers}, () => new Promise((resolve) => done = resolve));
    await flush();
    expect(deleteAllButton()).toBeDefined();

    done();
    await vad;
    await flush();
    expect(deleteAllButton()).toBeUndefined();
  });

  test('with the a11y layer, the button stays enabled while it asks, and a second press asks nothing more', async() => {
    let answer: (value?: unknown) => void;
    vi.mocked(confirmationPopup).mockImplementation(() => new Promise((_, reject) => answer = reject));
    Modes.a11y = true;
    try {
      await mount();
      const button = deleteAllButton() as HTMLButtonElement;
      button.focus();
      button.click();
      await flush();
      expect(button.disabled).toBe(false);
      button.click();
      await flush();
      expect(confirmationPopup).toHaveBeenCalledTimes(1);

      answer();
      await flush();
      expect(deleteAllTinyAsrModels).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(button);
      button.click();
      await flush();
      expect(confirmationPopup).toHaveBeenCalledTimes(2);
      answer();
      await flush();
    } finally {
      Modes.a11y = false;
    }
  });

  test('Cancel deletes nothing', async() => {
    vi.mocked(confirmationPopup).mockRejectedValue(undefined);
    await mount();
    deleteAllButton().click();
    await flush();
    expect(deleteAllTinyAsrModels).not.toHaveBeenCalled();
    expect(deleteAllButton()).toBeDefined();
  });
});

describe('Transcription settings: voice message transcription', () => {
  test('without Premium: On Device; Cloud-based offers Premium instead of being picked', async() => {
    await mount();
    expect(radio('device').checked).toBe(true);
    expect(radio('cloud').checked).toBe(false);

    rowOf('Cloud-based').click();
    expect(radio('device').checked).toBe(true);
    expect(radio('cloud').checked).toBe(false);
    expect(getVoiceTranscriptionMode(false)).toBe('device');

    expect(toast).toHaveBeenCalledTimes(1);
    const content = vi.mocked(toast).mock.calls[0][0] as HTMLElement;
    expect(text(content)).toBe('Subscribe to Telegram Premium to unlock cloud-based transcription. View');
    expect(content.querySelector('b, strong').textContent).toBe('Telegram Premium');
    const view = [...content.querySelectorAll<HTMLElement>('a')].find((element) => text(element) === 'View');
    view.click();
    expect(showPremiumPopup).toHaveBeenCalledWith({feature: 'voice_to_text'});
  });

  test('without Premium, picked by the keyboard: the device stays picked', async() => {
    await mount();
    const cloud = radio('cloud');
    cloud.checked = true;
    cloud.dispatchEvent(new Event('change', {bubbles: true}));
    expect(cloud.checked).toBe(false);
    expect(radio('device').checked).toBe(true);
    expect(toast).toHaveBeenCalledTimes(1);
  });

  test('with Premium: Cloud-based by default; On Device picked is kept for Premium, without it is always the device', async() => {
    engine.isPremium = true;
    await mount();
    expect(radio('cloud').checked).toBe(true);

    rowOf('On Device').click();
    expect(radio('device').checked).toBe(true);
    expect(getVoiceTranscriptionMode(true)).toBe('device');
    expect(toast).not.toHaveBeenCalled();

    rowOf('Cloud-based').click();
    expect(getVoiceTranscriptionMode(true)).toBe('cloud');
    expect(getVoiceTranscriptionMode(false)).toBe('device');
  });
});
