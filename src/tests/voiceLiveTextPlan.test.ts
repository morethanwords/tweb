import {planLiveText} from '@components/chat/dictation/liveText';

const tinyasr = vi.hoisted(() => {
  const model = {id: 'en-ru-uk', languages: ['en', 'ru', 'uk'], bases: ['en', 'ru', 'uk'], bytes: 33e6};
  return {
    getInstalledTinyAsrModels: async(): Promise<string[]> => [],
    getLastSpokenLanguage: (): string => undefined,
    getTinyAsrBases: () => model.bases,
    getTinyAsrModel: (lang: string) => model.bases.includes(lang.split('-')[0]) ? model : undefined,
    getTinyAsrModels: () => [model],
    getTinyAsrVariants: (): string[] => [],
    isTinyAsrSupported: () => true,
    hasTinyAsrModels: () => true
  };
});

vi.mock('@lib/dictation/tinyasr', () => tinyasr);
vi.mock('@lib/dictation/dictationLanguages', () => ({
  getDictationCandidates: () => ['en'],
  getInstalledBases: (installed: string[]) => installed
}));
vi.mock('@lib/dictation/speechAvailability', () => ({
  isSpeechToTextAllowed: () => true,
  isOnDeviceSpeechAvailable: () => true,
  canOnDeviceSpeechBeAvailable: () => true,
  isTinyAsrCatalogPending: () => false,
  canAutoDownloadSpeechModels: () => true,
  onSpeechToTextAvailabilityChange: () => () => {}
}));
vi.mock('@components/buttonMenu', () => ({isButtonMenuItemDisabled: () => false, default: async() => document.createElement('div')}));
vi.mock('@components/chat/dictation/enhance/control', () => ({default: vi.fn()}));
vi.mock('@components/toast', () => ({toast: vi.fn(), toastNew: vi.fn(), hideToast: vi.fn()}));

function pick(languages?: string[]) {
  localStorage.setItem('tweb-dictation-auto', '0');
  if(languages) localStorage.setItem('tweb-dictation-langs', languages.join(','));
}

beforeEach(() => {
  localStorage.clear();
});

describe('the languages of a voice message\'s live text', () => {
  test('a language picked that no model serves: no text, and nothing planned as Auto-Detect would', async() => {
    pick(['ka']);
    expect(await planLiveText()).toBeUndefined();
  });

  test('of the languages picked, those a model serves', async() => {
    pick(['ka', 'ru']);
    const plan = await planLiveText();
    expect(plan).toMatchObject({lang: 'ru', languages: ['ru']});
    expect(plan.lid).toBeUndefined();
  });

  test('Auto-Detect off with nothing picked or installed: planned as Auto-Detect', async() => {
    pick();
    const plan = await planLiveText();
    expect(plan).toMatchObject({lang: 'en', languages: ['en', 'ru', 'uk']});
    expect(plan.lid).toBeDefined();
  });
});
