import {vi, beforeEach, describe, test, expect} from 'vitest';

const device = vi.hoisted(() => ({installed: [] as string[], manual: [] as string[], candidates: ['ja-JP'], spoken: ''}));

vi.mock('@lib/dictation/tinyasr', async() => {
  const catalog = await vi.importActual<typeof import('@lib/dictation/tinyasr/catalog')>('@lib/dictation/tinyasr/catalog');
  return {
    getTinyAsrBases: catalog.getTinyAsrBases,
    getTinyAsrModel: catalog.getTinyAsrModel,
    getTinyAsrModels: catalog.getTinyAsrModels,
    hasTinyAsrModels: catalog.hasTinyAsrModels,
    getTinyAsrVariants: catalog.getTinyAsrVariants,
    getInstalledTinyAsrModels: async() => device.installed,
    getManualTinyAsrModels: () => device.manual,
    getLastSpokenLanguage: () => device.spoken,
    isTinyAsrSupported: () => true,
    whenTinyAsrCatalogReady: async() => {},
    onTinyAsrStoreChange: () => () => {},
    ensureTinyAsrModels: vi.fn(),
    transcribeTinyAsrFile: vi.fn(),
    startTinyAsr: vi.fn()
  };
});
vi.mock('@lib/dictation/speechAvailability', () => ({
  isSpeechToTextAllowed: () => true,
  hasTinyAsrCatalog: () => true,
  isTinyAsrCatalogKnown: () => true,
  isOnDeviceSpeechAvailable: () => true
}));
vi.mock('@lib/dictation/dictationLanguages', () => ({
  getDictationCandidates: () => device.candidates,
  getInstalledBases: (): string[] => []
}));
vi.mock('@lib/dictation/decodeMessageAudio', () => ({default: vi.fn()}));
vi.mock('@lib/rootScope', () => ({
  default: {dispatchEventSingle: () => {}, addEventListener: () => {}, removeEventListener: () => {}}
}));
vi.mock('@lib/accounts/getCurrentAccount', () => ({getManagersSession: () => ({accountNumber: 1, ended: false})}));

import {setTinyAsrCatalog} from '@lib/dictation/tinyasr/catalog';
import {planFileTranscription} from '@lib/dictation/messageTranscription';
import {planAutomaticDictation} from '@lib/dictation/dictationEngine';
import {selectDictationLanguage, setDictationAutoDetect, setDictationLanguageEnabled} from '@lib/dictation/dictationPreferences';

const entry = (id: string, documentId: string) => ({documentId, languages: [id], bytes: 1, version: 0});

beforeEach(() => {
  localStorage.clear();
  setDictationAutoDetect(true);
  setTinyAsrCatalog([entry('en', '1'), entry('de', '2'), entry('fr', '3'), entry('silero-vad', '9')], 1);
  device.installed = [];
  device.manual = [];
  device.candidates = ['ja-JP'];
  device.spoken = '';
});

describe('Auto-Detect with none of the person\'s languages served', () => {
  test('nothing on the device: the first pack of the list', async() => {
    const plan = await planFileTranscription();
    expect(plan?.languages).toEqual(['en']);
    expect(plan?.lid?.modelIds).toEqual(['en']);
    expect(plan?.autoDetect).toBe(true);
  });

  test('a pack on the device: that one, not the first of the list', async() => {
    device.installed = ['fr'];
    expect((await planFileTranscription())?.languages).toEqual(['fr']);
  });

  test('several on the device: the one asked for by hand before one that came by itself', async() => {
    device.installed = ['de', 'fr'];
    device.manual = ['fr'];
    expect((await planFileTranscription())?.languages).toEqual(['fr']);
  });

  test('several on the device, none asked for by hand: the first of them in the list', async() => {
    device.installed = ['fr', 'de'];
    expect((await planFileTranscription())?.languages).toEqual(['de']);
  });

  test('one asked for by hand but no longer on the device does not count', async() => {
    device.installed = ['de'];
    device.manual = ['fr'];
    expect((await planFileTranscription())?.languages).toEqual(['de']);
  });

  test('one of the person\'s languages served: that one, as before', async() => {
    device.candidates = ['ja-JP', 'de-DE'];
    device.installed = ['fr'];
    device.manual = ['fr'];
    expect((await planFileTranscription())?.languages).toEqual(['de']);
  });
});

describe('Auto-Detect for an English person with packs of other languages', () => {
  beforeEach(() => {
    setTinyAsrCatalog([
      {documentId: '1', languages: ['en', 'ru', 'uk'], bytes: 1, version: 0},
      entry('fr', '3'),
      entry('silero-vad', '9')
    ], 1);
    device.candidates = ['en-US'];
    device.installed = ['en-ru-uk', 'fr'];
  });

  test('a voice message: tinylid chooses among English and the packs\' languages, of one pack too', async() => {
    const plan = await planFileTranscription();
    expect(plan.languages).toEqual(['en', 'ru', 'uk', 'fr']);
    expect(plan.lid).toEqual({modelIds: ['en-ru-uk'], candidates: ['en']});
    expect(plan.modelIds).toEqual(['en-ru-uk']);
  });

  test('a voice message with several packs: the pack it starts in is the last-heard language\'s, carried apart from the candidates', async() => {
    device.spoken = 'fr';
    const plan = await planFileTranscription();
    expect(plan.lid.modelIds).toEqual(['en-ru-uk', 'fr']);
    expect(plan.modelId).toBe('fr');
  });

  test('the dictation: the same, starting in the language tinylid was last sure of', async() => {
    device.spoken = 'ru';
    const plan = await planAutomaticDictation(['en-US']);
    expect(plan).toMatchObject({engine: 'tinyasr', lang: 'ru', languages: ['ru', 'en', 'uk', 'fr']});
    expect(plan.engine === 'tinyasr' && plan.model.id).toBe('en-ru-uk');
    expect(plan.engine === 'tinyasr' && plan.lid).toEqual({modelIds: ['en-ru-uk'], candidates: ['en']});
  });
});

describe('Auto-Detect off, the languages switched on taking several packs', () => {
  test('a voice message starts in the person\'s own language\'s pack, not the first switched on; the others stay candidates', async() => {
    device.installed = ['en', 'fr'];
    device.candidates = ['fr-FR'];
    setDictationLanguageEnabled('en', true, []);
    setDictationLanguageEnabled('fr', true, ['en']);
    setDictationAutoDetect(false);

    const plan = await planFileTranscription();
    expect(plan.modelId).toBe('fr');
    expect([...plan.modelIds].sort()).toEqual(['en', 'fr']);
    expect([...plan.lid.modelIds].sort()).toEqual(['en', 'fr']);
    expect(plan.autoDetect).toBe(false);
  });
});

describe('Auto-Detect off, the languages switched on served by no pack', () => {
  test('a voice message gets no plan: never one in a language the person did not pick', async() => {
    device.installed = ['fr'];
    selectDictationLanguage('ja');
    expect(await planFileTranscription()).toBeUndefined();
  });

  test('none switched on: planned as under Auto-Detect', async() => {
    setDictationAutoDetect(false);
    expect((await planFileTranscription())?.languages).toEqual(['en']);
  });
});
