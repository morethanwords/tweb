import {vi, beforeEach, describe, test, expect} from 'vitest';
import {getMiddleware} from '@helpers/middleware';
import {TinyAsrFileError} from '@lib/dictation/tinyasr/fileTranscription';

const storeListeners = vi.hoisted(() => new Set<() => void>());
const tinyasr = vi.hoisted(() => ({
  onTinyAsrStoreChange: (listener: () => void) => {
    storeListeners.add(listener);
    return () => storeListeners.delete(listener);
  },
  ensureTinyAsrModels: vi.fn(),
  transcribeTinyAsrFile: vi.fn(),
  getInstalledTinyAsrModels: vi.fn(async(): Promise<string[]> => ['en']),
  getLastSpokenLanguage: () => '',
  isTinyAsrSupported: vi.fn(() => true),
  whenTinyAsrCatalogReady: vi.fn(async() => {}),
  getTinyAsrBases: () => ['en', 'de'],
  hasTinyAsrModels: () => true,
  getTinyAsrVariants: (): string[] => []
}));
const installedBases = vi.hoisted(() => ({value: ['en']}));
const availability = vi.hoisted(() => ({allowed: true, catalog: true, known: true}));
const decode = vi.hoisted(() => ({fn: vi.fn(async() => new Float32Array(16000))}));
const dispatched = vi.hoisted(() => [] as any[]);

vi.mock('@lib/dictation/tinyasr', () => tinyasr);
vi.mock('@lib/dictation/speechAvailability', () => ({
  isSpeechToTextAllowed: () => availability.allowed,
  hasTinyAsrCatalog: () => availability.catalog,
  isTinyAsrCatalogKnown: () => availability.known,
  isOnDeviceSpeechAvailable: () => availability.allowed && availability.catalog && tinyasr.isTinyAsrSupported()
}));
vi.mock('@lib/dictation/dictationEngine', () => {
  const planAutomaticDictation = async(_?: string[]) => ({engine: 'tinyasr', lang: 'en', model: {id: 'en'}, languages: ['en']});
  const planChosenDictation = async(chosen: string[], _?: string[]) => {
    const lang = chosen.find((lang) => lang.startsWith('en')) ?? chosen[0] ?? 'en';
    return {engine: 'tinyasr', lang, model: {id: lang.startsWith('de') ? 'de' : 'en'}, languages: [lang]};
  };
  return {
    getDictationModel: () => ({id: 'en'}),
    getModelServedLanguages: (languages: string[]) => languages,
    pickDictationModel: (lang: string) => ({id: lang.startsWith('de') ? 'de' : 'en'}),
    planAutomaticDictation,
    planChosenDictation,
    planOnDeviceDictation: async(candidates: string[], picked: string[]) => ({
      plan: await planChosenDictation(picked, candidates),
      chosen: picked
    })
  };
});
vi.mock('@lib/dictation/dictationLanguages', () => ({
  getDictationCandidates: () => ['en-US'],
  getInstalledBases: () => installedBases.value
}));
vi.mock('@lib/dictation/decodeMessageAudio', () => ({default: decode.fn}));
const containerDuration = vi.hoisted(() => ({fn: vi.fn(async(): Promise<number> => undefined)}));
vi.mock('@lib/dictation/messageAudioDuration', () => ({default: containerDuration.fn}));
const opus = vi.hoisted(() => ({supported: true}));
vi.mock('@environment/opusSupport', () => ({get default() {
  return opus.supported;
}}));
vi.mock('@lib/rootScope', () => ({
  default: {
    dispatchEventSingle: (name: string, payload: any) => dispatched.push({name, ...payload}),
    addEventListener: () => {},
    removeEventListener: () => {}
  }
}));
vi.mock('@lib/accounts/getCurrentAccount', () => ({getManagersSession: () => ({accountNumber: 1, ended: false})}));

import {
  getStoredLocalTranscription,
  getTranscriptionRoute,
  resolveTranscriptionRoute,
  isTranscriptionCancelled,
  MAX_DEVICE_TRANSCRIPTION_DURATION,
  transcribeMessageOnDevice
} from '@lib/dictation/messageTranscription';
import {selectDictationLanguage, setDictationAutoDetect, setDictationLanguageEnabled, setVoiceTranscriptionMode} from '@lib/dictation/dictationPreferences';
import {canRetryTranscription, getTranscriptionSettingsVersion, isTranscriptionUpdateFor, type TranscriptionFailure} from '@lib/dictation/transcriptionTypes';

let nextMid = 1;
function voiceMessage(duration = 5): any {
  return {_: 'message', peerId: 100, mid: nextMid++, media: {_: 'messageMediaDocument', document: {_: 'document', id: '1', type: 'voice', duration}}};
}

function makeManagers(stored?: any) {
  return {
    appMessagesManager: {
      getLocalTranscription: vi.fn(async() => stored),
      saveLocalTranscription: vi.fn(async() => {})
    },
    apiFileManager: {downloadMediaWaiting: vi.fn(async() => new Blob([new Uint8Array(4)])), stopWaitingForDownload: vi.fn()}
  } as any;
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  availability.allowed = availability.catalog = true;
  availability.known = true;
  tinyasr.whenTinyAsrCatalogReady.mockReset().mockResolvedValue(undefined);
  tinyasr.isTinyAsrSupported.mockReturnValue(true);
  tinyasr.ensureTinyAsrModels.mockReset().mockResolvedValue('ready');
  tinyasr.transcribeTinyAsrFile.mockReset().mockResolvedValue({text: 'hello there', language: 'en', words: [{text: 'hello', start: 0, end: 0.4}]});
  decode.fn.mockReset().mockResolvedValue(new Float32Array(16000));
  containerDuration.fn.mockReset().mockResolvedValue(undefined);
  dispatched.length = 0;
  installedBases.value = ['en'];
  localStorage.clear();
  opus.supported = true;
});

describe('which way Transcribe goes', () => {
  test('a free account transcribes on the device wherever it runs: no Premium offer', () => {
    expect(getTranscriptionRoute(false)).toBe('device');
  });

  test('a free account cannot pick the cloud: still the device', () => {
    setVoiceTranscriptionMode(false, 'cloud');
    expect(getTranscriptionRoute(false)).toBe('device');
  });

  test('Premium goes to the cloud by default, to the device when picked', () => {
    expect(getTranscriptionRoute(true)).toBe('cloud');
    setVoiceTranscriptionMode(true, 'device');
    expect(getTranscriptionRoute(true)).toBe('device');
  });

  test.each([
    ['the server gate is off', () => availability.allowed = false],
    ['the catalog lists no model', () => availability.catalog = false],
    ['tinyasr does not run here', () => tinyasr.isTinyAsrSupported.mockReturnValue(false)]
  ])('where it cannot run (%s): Premium gets the cloud, a free account the Premium offer as before', (_, setUp) => {
    setVoiceTranscriptionMode(true, 'device');
    setUp();
    expect(getTranscriptionRoute(true)).toBe('cloud');
    expect(getTranscriptionRoute(false)).toBe('premium');
  });
});

describe('while the first list of models is being asked for', () => {
  test('On Device never falls to the cloud: Premium and free both go to the device', () => {
    availability.catalog = false;
    availability.known = false;
    setVoiceTranscriptionMode(true, 'device');
    expect(getTranscriptionRoute(true)).toBe('device');
    expect(getTranscriptionRoute(false)).toBe('device');
  });

  test('Cloud-based chosen by Premium stays the cloud', () => {
    availability.catalog = false;
    availability.known = false;
    setVoiceTranscriptionMode(true, 'cloud');
    expect(getTranscriptionRoute(true)).toBe('cloud');
  });

  test('the route is said once the list came: an empty list sends Premium to the cloud', async() => {
    availability.catalog = false;
    availability.known = false;
    setVoiceTranscriptionMode(true, 'device');
    tinyasr.whenTinyAsrCatalogReady.mockImplementation(async() => {
      availability.known = true;
    });
    await expect(resolveTranscriptionRoute(true)).resolves.toBe('cloud');
    expect(tinyasr.whenTinyAsrCatalogReady).toHaveBeenCalled();
  });

  test('Cloud-based chosen by Premium: the route is said at once, the list not waited for', async() => {
    availability.catalog = false;
    availability.known = false;
    setVoiceTranscriptionMode(true, 'cloud');
    tinyasr.whenTinyAsrCatalogReady.mockReturnValue(new Promise(() => {}));
    await expect(resolveTranscriptionRoute(true)).resolves.toBe('cloud');
    expect(tinyasr.whenTinyAsrCatalogReady).not.toHaveBeenCalled();
  });

  test.each([
    ['tinyasr does not run in this browser', () => tinyasr.isTinyAsrSupported.mockReturnValue(false)],
    ['the server\'s switch rules it out', () => availability.allowed = false]
  ])('the list cannot change the way (%s): said at once, the list not waited for', async(_, setUp) => {
    availability.catalog = false;
    availability.known = false;
    setUp();
    tinyasr.whenTinyAsrCatalogReady.mockReturnValue(new Promise(() => {}));
    await expect(resolveTranscriptionRoute(false)).resolves.toBe('premium');
    setVoiceTranscriptionMode(true, 'device');
    await expect(resolveTranscriptionRoute(true)).resolves.toBe('cloud');
    expect(tinyasr.whenTinyAsrCatalogReady).not.toHaveBeenCalled();
  });

  test('a job started meanwhile waits for the list before it plans', async() => {
    availability.known = false;
    let arrive: () => void;
    tinyasr.whenTinyAsrCatalogReady.mockImplementation(() => new Promise<void>((resolve) => arrive = () => {
      availability.known = true;
      resolve();
    }));
    const managers = makeManagers();
    const promise = transcribeMessageOnDevice(voiceMessage(), {managers, middleware: getMiddleware().get()});
    await flush();
    expect(managers.appMessagesManager.getLocalTranscription).not.toHaveBeenCalled();
    arrive();
    await expect(promise).resolves.toBe('hello there');
  });
});

describe('the list of models did not come (its request failed, nothing kept)', () => {
  beforeEach(() => {
    availability.known = false;
    availability.catalog = false;
    setVoiceTranscriptionMode(true, 'device');
  });

  test('On Device stays the device, for Premium too: never the server instead', async() => {
    expect(getTranscriptionRoute(true)).toBe('device');
    await expect(resolveTranscriptionRoute(true)).resolves.toBe('device');
  });

  test('the press says the device could not, and a press later tries again', async() => {
    const managers = makeManagers();
    const message = voiceMessage();
    await expect(transcribeMessageOnDevice(message, {managers, middleware: getMiddleware().get()}))
    .rejects.toEqual(expect.objectContaining({reason: 'failed'}));
    expect(managers.apiFileManager.downloadMediaWaiting).not.toHaveBeenCalled();
    expect(managers.appMessagesManager.saveLocalTranscription).not.toHaveBeenCalled();
    expect(dispatched[dispatched.length - 1]).toEqual(expect.objectContaining({pending: false, failure: expect.objectContaining({reason: 'failed'})}));

    tinyasr.whenTinyAsrCatalogReady.mockImplementation(async() => {
      availability.known = availability.catalog = true;
    });
    await expect(transcribeMessageOnDevice(message, {managers, middleware: getMiddleware().get()})).resolves.toBe('hello there');
  });

  test('the server\'s answer an empty list: the server for Premium, as before', async() => {
    tinyasr.whenTinyAsrCatalogReady.mockImplementation(async() => {
      availability.known = true;
    });
    await expect(resolveTranscriptionRoute(true)).resolves.toBe('cloud');
  });
});

describe('an ephemeral message standing in for an ordinary one (anchored)', () => {
  const anchored = () => {
    const message = voiceMessage();
    message.pFlags = {ephemeral_anchored: true};
    message.ephemeral_id = 7;
    return message;
  };

  test('what is made of it is never kept on the disk, nor the original\'s read for it', async() => {
    const managers = makeManagers({text: 'the original\'s own'});
    const message = anchored();
    await expect(transcribeMessageOnDevice(message, {managers, middleware: getMiddleware().get()})).resolves.toBe('hello there');
    expect(managers.appMessagesManager.getLocalTranscription).not.toHaveBeenCalled();
    expect(managers.appMessagesManager.saveLocalTranscription).not.toHaveBeenCalled();
    await expect(getStoredLocalTranscription(message, managers)).resolves.toBeUndefined();
  });

  test('nothing heard in it is not kept either', async() => {
    tinyasr.transcribeTinyAsrFile.mockResolvedValue({text: '', language: 'en', words: []});
    const managers = makeManagers();
    await expect(transcribeMessageOnDevice(anchored(), {managers, middleware: getMiddleware().get()}))
    .rejects.toEqual(expect.objectContaining({reason: 'no-speech'}));
    expect(managers.appMessagesManager.saveLocalTranscription).not.toHaveBeenCalled();
  });

  test('what is made of it is said of it alone: neither of the original under its id, nor the other way round', async() => {
    const message = anchored();
    const original = {...message, pFlags: {}, ephemeral_id: undefined as number};
    await transcribeMessageOnDevice(message, {managers: makeManagers(), middleware: getMiddleware().get()});
    const ofEphemeral = dispatched.filter((event) => event.mid === message.mid);
    expect(ofEphemeral.length).toBeGreaterThan(0);
    for(const event of ofEphemeral) {
      expect(isTranscriptionUpdateFor(event, message)).toBe(true);
      expect(isTranscriptionUpdateFor(event, original)).toBe(false);
      expect(isTranscriptionUpdateFor(event, {...message, ephemeral_id: 8})).toBe(false);
    }

    dispatched.length = 0;
    await transcribeMessageOnDevice(original, {managers: makeManagers(), middleware: getMiddleware().get()});
    const ofOriginal = dispatched.filter((event) => event.mid === message.mid);
    expect(ofOriginal.length).toBeGreaterThan(0);
    for(const event of ofOriginal) {
      expect(isTranscriptionUpdateFor(event, original)).toBe(true);
      expect(isTranscriptionUpdateFor(event, message)).toBe(false);
    }
  });

  test('the original, once it is back, reads what was kept of its own', async() => {
    const managers = makeManagers({text: 'the original\'s own', documentId: '1'});
    const original = voiceMessage();
    await expect(getStoredLocalTranscription(original, managers)).resolves.toEqual({text: 'the original\'s own', documentId: '1'});
  });
});

describe('an ephemeral message of its own (not standing in for another)', () => {
  const ephemeral = () => {
    const message = voiceMessage();
    message.pFlags = {ephemeral: true};
    message.ephemeral_id = 11;
    return message;
  };

  test('what is made of it is never kept on the disk, nor read from it: it goes when the message expires', async() => {
    const managers = makeManagers({text: 'another message\'s under the id'});
    const message = ephemeral();
    await expect(transcribeMessageOnDevice(message, {managers, middleware: getMiddleware().get()})).resolves.toBe('hello there');
    expect(managers.appMessagesManager.getLocalTranscription).not.toHaveBeenCalled();
    expect(managers.appMessagesManager.saveLocalTranscription).not.toHaveBeenCalled();
    await expect(getStoredLocalTranscription(message, managers)).resolves.toBeUndefined();
  });

  test('nothing heard in it is not kept either', async() => {
    tinyasr.transcribeTinyAsrFile.mockResolvedValue({text: '', language: 'en', words: []});
    const managers = makeManagers();
    await expect(transcribeMessageOnDevice(ephemeral(), {managers, middleware: getMiddleware().get()}))
    .rejects.toEqual(expect.objectContaining({reason: 'no-speech'}));
    expect(managers.appMessagesManager.saveLocalTranscription).not.toHaveBeenCalled();
  });
});

describe('a scheduled message (its id one a message of the history may share)', () => {
  const scheduled = (mid: number) => {
    const message = voiceMessage();
    message.mid = mid;
    message.pFlags = {is_scheduled: true};
    return message;
  };

  test('nothing is read from or written to the disk for it: the history message\'s text is not its own', async() => {
    const managers = makeManagers({text: 'the history message\'s own'});
    const message = scheduled(nextMid++);
    await expect(transcribeMessageOnDevice(message, {managers, middleware: getMiddleware().get()})).resolves.toBe('hello there');
    expect(managers.appMessagesManager.getLocalTranscription).not.toHaveBeenCalled();
    expect(managers.appMessagesManager.saveLocalTranscription).not.toHaveBeenCalled();
    await expect(getStoredLocalTranscription(message, managers)).resolves.toBeUndefined();
  });

  test('its progress is marked scheduled, and is never taken for the history message of the same id', async() => {
    const mid = nextMid++;
    const message = scheduled(mid);
    await transcribeMessageOnDevice(message, {managers: makeManagers(), middleware: getMiddleware().get()});
    const events = dispatched.filter((event) => event.mid === mid);
    expect(events.length).toBeGreaterThan(0);
    for(const event of events) {
      expect(isTranscriptionUpdateFor(event, message)).toBe(true);
      expect(isTranscriptionUpdateFor(event, {...message, pFlags: {}})).toBe(false);
    }
  });

  test('a history message\'s update is not the scheduled one\'s', () => {
    expect(isTranscriptionUpdateFor({peerId: 100, mid: 5}, {peerId: 100, mid: 5, pFlags: {is_scheduled: true}})).toBe(false);
    expect(isTranscriptionUpdateFor({peerId: 100, mid: 5}, {peerId: 100, mid: 5, pFlags: {}})).toBe(true);
  });

  test('the history message and the scheduled one of the same id are two jobs', async() => {
    const mid = nextMid++;
    const history = voiceMessage();
    history.mid = mid;
    await Promise.all([
      transcribeMessageOnDevice(history, {managers: makeManagers(), middleware: getMiddleware().get()}),
      transcribeMessageOnDevice(scheduled(mid), {managers: makeManagers(), middleware: getMiddleware().get()})
    ]);
    expect(tinyasr.transcribeTinyAsrFile).toHaveBeenCalledTimes(2);
  });
});

describe('the voice a web page preview plays', () => {
  test('is the one downloaded and transcribed, as its row plays it', async() => {
    const managers = makeManagers();
    const document = {_: 'document', id: '9', type: 'voice', duration: 5};
    const message = {_: 'message', peerId: 100, mid: nextMid++, media: {_: 'messageMediaWebPage', webpage: {_: 'webPage', document}}};
    await expect(transcribeMessageOnDevice(message as any, {managers, middleware: getMiddleware().get()})).resolves.toBe('hello there');
    expect(managers.apiFileManager.downloadMediaWaiting).toHaveBeenCalledWith({media: document}, expect.any(String), expect.any(Number));
  });
});

describe('transcribing a message on the device', () => {
  test('downloads, transcribes, shows the text growing, keeps the final one', async() => {
    tinyasr.transcribeTinyAsrFile.mockImplementation(async(_pcm: Float32Array, options: any) => {
      options.onPartial('hello');
      return {text: 'hello there', language: 'en', words: [{text: 'hello', start: 0, end: 0.4}]};
    });
    const managers = makeManagers();
    const message = voiceMessage();
    const text = await transcribeMessageOnDevice(message, {managers, middleware: getMiddleware().get()});

    expect(text).toBe('hello there');
    expect(managers.apiFileManager.downloadMediaWaiting).toHaveBeenCalledWith({media: message.media.document}, expect.any(String), expect.any(Number));
    expect(tinyasr.ensureTinyAsrModels.mock.calls[0][1].explicit).toBe(true);
    expect(dispatched).toEqual([
      expect.objectContaining({name: 'message_transcribed', peerId: 100, mid: message.mid, text: 'hello', pending: true}),
      expect.objectContaining({text: 'hello there', pending: false})
    ]);
    expect(managers.appMessagesManager.saveLocalTranscription).toHaveBeenCalledWith(
      100, message.mid, {text: 'hello there', language: 'en', words: [['hello', 0, 0.4]], documentId: '1'}, expect.any(Number),
      expect.objectContaining({_: 'message', mid: message.mid})
    );
  });

  test('the model downloading first is shown where the text will be', async() => {
    tinyasr.ensureTinyAsrModels.mockImplementation(async(_tags: string[], options: any) => {
      options.onProgress(3 * 1024 * 1024, 30 * 1024 * 1024);
      return 'ready';
    });
    await transcribeMessageOnDevice(voiceMessage(), {managers: makeManagers(), middleware: getMiddleware().get()});
    expect(dispatched[0]).toEqual(expect.objectContaining({pending: true, text: '', download: {loaded: 3 * 1024 * 1024, total: 30 * 1024 * 1024}}));
  });

  test('languages switched on by hand in two packs (Auto-Detect off): both packs and tinylid to tell them apart are readied', async() => {
    selectDictationLanguage('en');
    setDictationLanguageEnabled('de', true, ['en']);
    await transcribeMessageOnDevice(voiceMessage(), {managers: makeManagers(), middleware: getMiddleware().get()});
    const options = tinyasr.ensureTinyAsrModels.mock.calls[0][1];
    expect(options.lid).toBe(true);
    expect(options.modelIds).toEqual(['en', 'de']);
  });

  test('Auto-Detect off, one pack: no tinylid', async() => {
    selectDictationLanguage('en');
    await transcribeMessageOnDevice(voiceMessage(), {managers: makeManagers(), middleware: getMiddleware().get()});
    const options = tinyasr.ensureTinyAsrModels.mock.calls[0][1];
    expect(options.lid).toBe(false);
    expect(options.modelIds).toEqual(['en']);
    expect(tinyasr.transcribeTinyAsrFile.mock.calls[0][1]).toMatchObject({modelId: 'en', lid: undefined});
  });

  test('the language changed while its model downloads: the file is recognised in the pack readied, not in one not on the device', async() => {
    selectDictationLanguage('en');
    tinyasr.ensureTinyAsrModels.mockImplementation(async() => {
      selectDictationLanguage('de');
      return 'ready';
    });
    expect(await transcribeMessageOnDevice(voiceMessage(), {managers: makeManagers(), middleware: getMiddleware().get()})).toBe('hello there');
    expect(tinyasr.transcribeTinyAsrFile.mock.calls[0][1]).toMatchObject({modelId: 'en'});
  });

  test('the plan made again over models all on the device is taken', async() => {
    selectDictationLanguage('en');
    tinyasr.getInstalledTinyAsrModels.mockResolvedValue(['en', 'de']);
    tinyasr.ensureTinyAsrModels.mockImplementation(async() => {
      selectDictationLanguage('de');
      return 'ready';
    });
    try {
      await transcribeMessageOnDevice(voiceMessage(), {managers: makeManagers(), middleware: getMiddleware().get()});
    } finally {
      tinyasr.getInstalledTinyAsrModels.mockResolvedValue(['en']);
    }
    expect(tinyasr.transcribeTinyAsrFile.mock.calls[0][1]).toMatchObject({modelId: 'de'});
  });

  test('a kept transcription comes back without the file or the engine', async() => {
    const managers = makeManagers({text: 'kept text', documentId: '1'});
    const text = await transcribeMessageOnDevice(voiceMessage(), {managers, middleware: getMiddleware().get()});
    expect(text).toBe('kept text');
    expect(managers.apiFileManager.downloadMediaWaiting).not.toHaveBeenCalled();
    expect(tinyasr.transcribeTinyAsrFile).not.toHaveBeenCalled();
  });

  test('a kept transcription of other audio (an edit put a new document under the id) is not this one\'s: read anew, shown nowhere', async() => {
    const managers = makeManagers({text: 'the old audio', documentId: 'old'});
    const message = voiceMessage();
    await expect(getStoredLocalTranscription(message, managers)).resolves.toBeUndefined();
    const text = await transcribeMessageOnDevice(message, {managers, middleware: getMiddleware().get()});
    expect(text).toBe('hello there');
    expect(managers.apiFileManager.downloadMediaWaiting).toHaveBeenCalledWith({media: message.media.document}, expect.any(String), expect.any(Number));
  });

  test('longer than 20 minutes: too long, and the file is not even downloaded', async() => {
    const managers = makeManagers();
    await expect(transcribeMessageOnDevice(voiceMessage(20 * 60 + 1), {managers, middleware: getMiddleware().get()}))
    .rejects.toEqual({reason: 'too-long', language: undefined});
    expect(managers.apiFileManager.downloadMediaWaiting).not.toHaveBeenCalled();
    expect(dispatched[dispatched.length - 1]).toEqual(expect.objectContaining({pending: false, failure: {reason: 'too-long', language: undefined}}));
  });

  test('exactly 20 minutes is transcribed', async() => {
    expect(MAX_DEVICE_TRANSCRIPTION_DURATION).toBe(1200);
    await expect(transcribeMessageOnDevice(voiceMessage(20 * 60), {managers: makeManagers(), middleware: getMiddleware().get()}))
    .resolves.toBe('hello there');
  });

  test('an Ogg Opus where the browser plays none: its own bytes are downloaded, measured, and only then decoded', async() => {
    opus.supported = false;
    containerDuration.fn.mockResolvedValue(25 * 60);
    const managers = makeManagers();
    const message = voiceMessage(60);
    message.media.document.mime_type = 'audio/ogg';
    await expect(transcribeMessageOnDevice(message, {managers, middleware: getMiddleware().get()}))
    .rejects.toEqual(expect.objectContaining({reason: 'too-long'}));
    expect(managers.apiFileManager.downloadMediaWaiting).toHaveBeenCalledWith({media: message.media.document, original: true}, expect.any(String), expect.any(Number));
    expect(decode.fn).not.toHaveBeenCalled();
  });

  test('an Ogg Opus where the browser plays it: the player\'s own file', async() => {
    const managers = makeManagers();
    const message = voiceMessage();
    message.media.document.mime_type = 'audio/ogg';
    await transcribeMessageOnDevice(message, {managers, middleware: getMiddleware().get()});
    expect(managers.apiFileManager.downloadMediaWaiting).toHaveBeenCalledWith({media: message.media.document}, expect.any(String), expect.any(Number));
  });

  test('a file that did not say its length is measured once decoded', async() => {
    decode.fn.mockResolvedValue(new Float32Array(1201 * 16000));
    await expect(transcribeMessageOnDevice(voiceMessage(0), {managers: makeManagers(), middleware: getMiddleware().get()}))
    .rejects.toEqual(expect.objectContaining({reason: 'too-long'}));
  });

  test('a file whose message understates its length: too long by its container, before a sample is decoded', async() => {
    containerDuration.fn.mockResolvedValue(25 * 60);
    await expect(transcribeMessageOnDevice(voiceMessage(60), {managers: makeManagers(), middleware: getMiddleware().get()}))
    .rejects.toEqual(expect.objectContaining({reason: 'too-long'}));
    expect(containerDuration.fn).toHaveBeenCalledTimes(1);
    expect(decode.fn).not.toHaveBeenCalled();
  });

  test('a container of 20 minutes or less (or one that does not say) is decoded', async() => {
    containerDuration.fn.mockResolvedValue(20 * 60);
    await expect(transcribeMessageOnDevice(voiceMessage(60), {managers: makeManagers(), middleware: getMiddleware().get()}))
    .resolves.toBe('hello there');
    expect(decode.fn).toHaveBeenCalledTimes(1);
  });

  test('nothing heard: "no speech", and that is kept as final', async() => {
    tinyasr.transcribeTinyAsrFile.mockResolvedValue({text: '  ', language: 'en', words: []});
    const managers = makeManagers();
    const message = voiceMessage();
    await expect(transcribeMessageOnDevice(message, {managers, middleware: getMiddleware().get()}))
    .rejects.toEqual(expect.objectContaining({reason: 'no-speech'}));
    expect(managers.appMessagesManager.saveLocalTranscription).toHaveBeenCalledWith(100, message.mid, {text: '', noSpeech: true, documentId: '1'}, expect.any(Number), expect.anything());
    expect(managers.appMessagesManager.saveLocalTranscription).toHaveBeenCalledTimes(1);
  });

  test('what is made of other audio under the id (an edit) is not said of the message as it is now', async() => {
    const message = voiceMessage();
    await transcribeMessageOnDevice(message, {managers: makeManagers(), middleware: getMiddleware().get()});
    const events = dispatched.filter((event) => event.mid === message.mid);
    expect(events.length).toBeGreaterThan(0);
    const edited = {...message, media: {_: 'messageMediaDocument', document: {_: 'document', id: '2', type: 'voice', duration: 5}}};
    for(const event of events) {
      expect(isTranscriptionUpdateFor(event, message)).toBe(true);
      expect(isTranscriptionUpdateFor(event, edited)).toBe(false);
    }

    expect(isTranscriptionUpdateFor({peerId: 100, mid: message.mid}, edited)).toBe(true);
  });

  test('tinyasr saying no speech is the same', async() => {
    tinyasr.transcribeTinyAsrFile.mockRejectedValue(new TinyAsrFileError('no-speech'));
    await expect(transcribeMessageOnDevice(voiceMessage(), {managers: makeManagers(), middleware: getMiddleware().get()}))
    .rejects.toEqual(expect.objectContaining({reason: 'no-speech'}));
  });

  test('a language no model writes: its reason with the language tinylid heard, nothing kept', async() => {
    tinyasr.transcribeTinyAsrFile.mockRejectedValue(new TinyAsrFileError('unsupported-language', 'de'));
    const managers = makeManagers();
    await expect(transcribeMessageOnDevice(voiceMessage(), {managers, middleware: getMiddleware().get()}))
    .rejects.toEqual({reason: 'language', language: 'de', languageName: 'German', settings: getTranscriptionSettingsVersion()});
    expect(managers.appMessagesManager.saveLocalTranscription).not.toHaveBeenCalled();
  });

  test('a language no model writes may be tried again once the languages switched on change, not before', async() => {
    tinyasr.transcribeTinyAsrFile.mockRejectedValue(new TinyAsrFileError('unsupported-language', 'de'));
    const failure = await transcribeMessageOnDevice(voiceMessage(), {managers: makeManagers(), middleware: getMiddleware().get()})
    .catch((error: TranscriptionFailure) => error);
    expect(canRetryTranscription(failure as TranscriptionFailure)).toBe(false);
    setDictationLanguageEnabled('de', true, []);
    expect(canRetryTranscription(failure as TranscriptionFailure)).toBe(true);
  });

  test('a language no model writes may be tried again once another tab installs a model', async() => {
    tinyasr.transcribeTinyAsrFile.mockRejectedValue(new TinyAsrFileError('unsupported-language', 'de'));
    const failure = await transcribeMessageOnDevice(voiceMessage(), {managers: makeManagers(), middleware: getMiddleware().get()})
    .catch((error: TranscriptionFailure) => error);
    expect(canRetryTranscription(failure as TranscriptionFailure)).toBe(false);
    storeListeners.forEach((listener) => listener());
    expect(canRetryTranscription(failure as TranscriptionFailure)).toBe(true);
  });

  test('no model to be had for the languages: the language failure', async() => {
    tinyasr.ensureTinyAsrModels.mockResolvedValue('unavailable');
    await expect(transcribeMessageOnDevice(voiceMessage(), {managers: makeManagers(), middleware: getMiddleware().get()}))
    .rejects.toEqual(expect.objectContaining({reason: 'language'}));
  });

  test('the engine failing: the on-device failure, not the server', async() => {
    tinyasr.transcribeTinyAsrFile.mockRejectedValue(new TinyAsrFileError('engine', 'boom'));
    await expect(transcribeMessageOnDevice(voiceMessage(), {managers: makeManagers(), middleware: getMiddleware().get()}))
    .rejects.toEqual(expect.objectContaining({reason: 'failed'}));
  });

  test('a file that does not decode: the on-device failure', async() => {
    decode.fn.mockRejectedValue(new Error('EncodingError'));
    await expect(transcribeMessageOnDevice(voiceMessage(), {managers: makeManagers(), middleware: getMiddleware().get()}))
    .rejects.toEqual(expect.objectContaining({reason: 'failed'}));
  });
});

describe('one at a time, and called off with its chat', () => {
  test('a second message waits until the first is done', async() => {
    let finishFirst: (value: any) => void;
    tinyasr.transcribeTinyAsrFile.mockImplementationOnce(() => new Promise((resolve) => finishFirst = resolve));
    const first = makeManagers(), second = makeManagers();
    const a = transcribeMessageOnDevice(voiceMessage(), {managers: first, middleware: getMiddleware().get()});
    const b = transcribeMessageOnDevice(voiceMessage(), {managers: second, middleware: getMiddleware().get()});
    await flush();
    expect(first.apiFileManager.downloadMediaWaiting).toHaveBeenCalled();
    expect(second.apiFileManager.downloadMediaWaiting).not.toHaveBeenCalled();

    await vi.waitFor(() => expect(finishFirst).toBeDefined());
    finishFirst({text: 'one', language: 'en', words: []});
    await expect(a).resolves.toBe('one');
    await expect(b).resolves.toBe('hello there');
    expect(second.apiFileManager.downloadMediaWaiting).toHaveBeenCalled();
  });

  test('preempted by a dictation, tinyasr gives the text later: the job just waits for it', async() => {
    let resume: () => void;
    tinyasr.transcribeTinyAsrFile.mockImplementationOnce(() => new Promise((resolve) => {
      resume = () => resolve({text: 'after the dictation', language: 'en', words: []});
    }));
    const done = transcribeMessageOnDevice(voiceMessage(), {managers: makeManagers(), middleware: getMiddleware().get()});
    await flush();
    resume();
    await expect(done).resolves.toBe('after the dictation');
  });

  test('the chat closing (its renderings gone) calls the job off: aborted, nothing kept, the message as before', async() => {
    let signal: AbortSignal;
    tinyasr.transcribeTinyAsrFile.mockImplementationOnce((_pcm: Float32Array, options: any) => {
      signal = options.signal;
      return new Promise(() => {});
    });
    const managers = makeManagers();
    const helper = getMiddleware();
    const message = voiceMessage();
    const done = transcribeMessageOnDevice(message, {managers, middleware: helper.get()});
    await flush();
    helper.destroy();

    const error = await done.catch((err) => err);
    expect(isTranscriptionCancelled(error)).toBe(true);
    expect(signal.aborted).toBe(true);
    expect(managers.appMessagesManager.saveLocalTranscription).not.toHaveBeenCalled();
    expect(dispatched[dispatched.length - 1]).toEqual(expect.objectContaining({mid: message.mid, cancelled: true}));
  });

  test('a message still shown elsewhere goes on when one of its renderings goes', async() => {
    let finish: (value: any) => void;
    tinyasr.transcribeTinyAsrFile.mockImplementationOnce(() => new Promise((resolve) => finish = resolve));
    const managers = makeManagers();
    const message = voiceMessage();
    const one = getMiddleware(), other = getMiddleware();
    const a = transcribeMessageOnDevice(message, {managers, middleware: one.get()});
    const b = transcribeMessageOnDevice(message, {managers, middleware: other.get()});
    await flush();
    one.destroy();
    expect(isTranscriptionCancelled(await a.catch((err) => err))).toBe(true);
    await vi.waitFor(() => expect(finish).toBeDefined());
    finish({text: 'still here', language: 'en', words: []});
    await expect(b).resolves.toBe('still here');
    expect(tinyasr.transcribeTinyAsrFile).toHaveBeenCalledTimes(1);
  });

  test('the chat closing while the file downloads gives the download up: the worker stops it unless another wants it', async() => {
    const managers = makeManagers();
    managers.apiFileManager.downloadMediaWaiting.mockReturnValue(new Promise(() => {}));
    const helper = getMiddleware();
    const message = voiceMessage();
    const done = transcribeMessageOnDevice(message, {managers, middleware: helper.get()});
    await vi.waitFor(() => expect(managers.apiFileManager.downloadMediaWaiting).toHaveBeenCalled());
    expect(managers.apiFileManager.stopWaitingForDownload).not.toHaveBeenCalled();
    helper.destroy();
    expect(isTranscriptionCancelled(await done.catch((err) => err))).toBe(true);
    expect(managers.apiFileManager.stopWaitingForDownload).toHaveBeenCalledTimes(1);
    const waiterId = managers.apiFileManager.downloadMediaWaiting.mock.calls[0][1];
    expect(waiterId).toBeTruthy();
    expect(managers.apiFileManager.stopWaitingForDownload).toHaveBeenCalledWith(waiterId);
  });

  test('two jobs join with ids of their own', async() => {
    const first = makeManagers(), second = makeManagers();
    await transcribeMessageOnDevice(voiceMessage(), {managers: first, middleware: getMiddleware().get()});
    await transcribeMessageOnDevice(voiceMessage(), {managers: second, middleware: getMiddleware().get()});
    expect(first.apiFileManager.downloadMediaWaiting.mock.calls[0][1]).not.toBe(second.apiFileManager.downloadMediaWaiting.mock.calls[0][1]);
  });

  test('called off while its file decodes: it ends at once, the next file decodes only once that decode is over, and its result is dropped', async() => {
    let finishDecode: (pcm: Float32Array<ArrayBuffer>) => void;
    decode.fn.mockImplementationOnce(() => new Promise<Float32Array<ArrayBuffer>>((resolve) => finishDecode = resolve));
    const helper = getMiddleware();
    const a = transcribeMessageOnDevice(voiceMessage(), {managers: makeManagers(), middleware: helper.get()});
    await vi.waitFor(() => expect(finishDecode).toBeDefined());
    helper.destroy();
    expect(isTranscriptionCancelled(await a.catch((err) => err))).toBe(true);

    const second = makeManagers();
    const b = transcribeMessageOnDevice(voiceMessage(), {managers: second, middleware: getMiddleware().get()});
    await flush();
    await flush();
    expect(decode.fn).toHaveBeenCalledTimes(1);
    expect(second.apiFileManager.downloadMediaWaiting).not.toHaveBeenCalled();

    finishDecode(new Float32Array(16000));
    await expect(b).resolves.toBe('hello there');
    expect(decode.fn).toHaveBeenCalledTimes(2);
    expect(tinyasr.transcribeTinyAsrFile).toHaveBeenCalledTimes(1);
  });

  test('a file downloaded to the end is not given up afterwards', async() => {
    const managers = makeManagers();
    const helper = getMiddleware();
    await transcribeMessageOnDevice(voiceMessage(), {managers, middleware: helper.get()});
    helper.destroy();
    expect(managers.apiFileManager.stopWaitingForDownload).not.toHaveBeenCalled();
  });

  test('called off while waiting its turn, it ends at once and never downloads', async() => {
    let finishFirst: (value: any) => void;
    tinyasr.transcribeTinyAsrFile.mockImplementationOnce(() => new Promise((resolve) => finishFirst = resolve));
    const second = makeManagers();
    const a = transcribeMessageOnDevice(voiceMessage(), {managers: makeManagers(), middleware: getMiddleware().get()});
    const helper = getMiddleware();
    const b = transcribeMessageOnDevice(voiceMessage(), {managers: second, middleware: helper.get()});
    await flush();
    helper.destroy();
    expect(isTranscriptionCancelled(await b.catch((err) => err))).toBe(true);

    await vi.waitFor(() => expect(finishFirst).toBeDefined());
    finishFirst({text: 'one', language: 'en', words: []});
    await a;
    await flush();
    expect(second.apiFileManager.downloadMediaWaiting).not.toHaveBeenCalled();
  });
});
