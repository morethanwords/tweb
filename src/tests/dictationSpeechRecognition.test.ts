import {FakeSpeechRecognition, useFakeSpeechRecognition} from '@/tests/helpers/fakeSpeechRecognition';
import {
  canRecognizeOnGoogleServers,
  getLocalSpeechRecognition,
  getSpeechLanguages,
  getSpeechLanguagesAvailability,
  getSpeechAvailability,
  getSpeechLanguageCandidates,
  startSpeechRecognition
} from '@lib/dictation/speechRecognition';

describe('dictation: the browser recognizer', () => {
  const browser = useFakeSpeechRecognition();

  test('is offered only where the browser can recognise on the device', () => {
    expect(getLocalSpeechRecognition()).toBe(FakeSpeechRecognition);

    delete (globalThis as any).SpeechRecognition;
    (globalThis as any).webkitSpeechRecognition = class extends EventTarget {};
    expect(getLocalSpeechRecognition()).toBeUndefined();

    delete (globalThis as any).webkitSpeechRecognition;
    expect(getLocalSpeechRecognition()).toBeUndefined();
  });

  test('is never asked in an embedder whose renderer it would kill', async() => {
    const chrome = browser.userAgent;
    for(const ua of [chrome.replace('Chrome/', 'HeadlessChrome/'), chrome + ' tweb/1.0 Electron/38.2.0']) {
      browser.userAgent = ua;
      expect(getLocalSpeechRecognition()).toBeUndefined();
      expect(await getSpeechAvailability('en-US')).toBe('unavailable');
    }

    browser.userAgent = chrome;
    const scope = globalThis as typeof globalThis & {ferdium?: {setBadge: () => void}};
    scope.ferdium = {setBadge: vi.fn()};
    try {
      expect(await getSpeechLanguagesAvailability(['en-US'])).toEqual({onDevice: [], server: []});
      expect(FakeSpeechRecognition.available).not.toHaveBeenCalled();
    } finally {
      delete scope.ferdium;
    }
  });

  test('is never asked in the headless shell dressed as desktop Chrome', async() => {
    browser.brands = [{brand: 'HeadlessChrome'}, {brand: 'Chromium'}, {brand: 'Not)A;Brand'}];
    expect(getLocalSpeechRecognition()).toBeUndefined();
    expect(await getSpeechAvailability('en-US')).toBe('unavailable');
    expect(FakeSpeechRecognition.available).not.toHaveBeenCalled();

    for(const brands of [
      [{brand: 'Chromium'}, {brand: 'Not)A;Brand'}],
      [{brand: 'Microsoft Edge'}, {brand: 'Chromium'}, {brand: 'Not=A?Brand'}]
    ]) {
      browser.brands = brands;
      expect(getLocalSpeechRecognition()).toBe(FakeSpeechRecognition);
    }
  });

  test('asks about recognition on the device only', async() => {
    FakeSpeechRecognition.available.mockResolvedValueOnce('downloadable');
    expect(await getSpeechAvailability('ru-RU')).toBe('downloadable');
    expect(FakeSpeechRecognition.available).toHaveBeenCalledWith({langs: ['ru-RU'], processLocally: true});

    FakeSpeechRecognition.available.mockRejectedValueOnce(new Error('bad tag'));
    expect(await getSpeechAvailability('??')).toBe('unknown');
  });

  test('a language whose question failed is offered neither on the device nor on Google\'s servers', async() => {
    FakeSpeechRecognition.available.mockImplementation(async({langs: [lang]}) => {
      if(lang === 'uk') throw new Error('probe failed');
      return lang === 'en' ? 'available' : 'unavailable';
    });
    const {onDevice, server} = await getSpeechLanguagesAvailability(['en', 'uk', 'fr']);
    expect(onDevice).toEqual(['en']);
    expect(server).toEqual(['fr']);
  });

  test('finds the languages recognised on the device, and the rest go to Google in Google Chrome only', async() => {
    const supported = new Set(['en', 'ru', 'he', 'zh', 'zh-CN', 'zh-TW']);
    FakeSpeechRecognition.available.mockImplementation(async({langs: [lang]}) => supported.has(lang) ? 'downloadable' : 'unavailable');
    const {onDevice, server} = await getSpeechLanguages();
    expect(onDevice.sort()).toEqual(['en', 'he', 'ru', 'zh-CN', 'zh-TW']);
    expect(server).toContain('uk');
    expect(server).not.toContain('ru');
    expect(server.length).toBeGreaterThan(80);
    const asked = FakeSpeechRecognition.available.mock.calls.map(([{langs: [lang]}]) => lang);
    expect(asked).not.toContain('iw');
    expect(asked.filter((lang) => lang === 'he')).toHaveLength(1);
    expect(FakeSpeechRecognition.available.mock.calls.every(([options]) => options.processLocally)).toBe(true);

    for(const brands of [[{brand: 'Microsoft Edge'}, {brand: 'Chromium'}], [{brand: 'Chromium'}], undefined]) {
      browser.brands = brands;
      expect(canRecognizeOnGoogleServers()).toBe(false);
      expect((await getSpeechLanguages()).server).toEqual([]);
    }
  });

  test('offers the interface language first, with the region the browser lists it with', () => {
    expect(getSpeechLanguageCandidates('ru', ['en-US', 'ru-RU', 'ru', 'en'])).toEqual(['ru-RU', 'en-US']);
    expect(getSpeechLanguageCandidates('en', ['en-us'])).toEqual(['en-US']);
    expect(getSpeechLanguageCandidates('pt', ['de'])).toEqual(['pt', 'de']);
    expect(getSpeechLanguageCandidates('de', ['de-AT', 'de-DE'])).toEqual(['de-AT', 'de-DE']);
    expect(getSpeechLanguageCandidates('en', ['not a tag', 'fr-FR'])).toEqual(['en', 'fr-FR']);
  });

  test('hands over each phrase once as it becomes final, and the rest as provisional', () => {
    const track = {kind: 'audio'} as MediaStreamTrack;
    const updates: [string, string][] = [];
    startSpeechRecognition({lang: 'en-US', track, onUpdate: (...args) => updates.push(args), onEnd: vi.fn()});
    const [recognition] = FakeSpeechRecognition.instances;
    expect(recognition).toMatchObject({lang: 'en-US', processLocally: true, continuous: true, interimResults: true});
    expect(recognition.startArgs).toEqual([track]);

    recognition.emit([['hello', false]]);
    recognition.emit([['hello there', false]]);
    recognition.emit([[' hello there', true], [' how', false]]);
    recognition.emit([[' how are', false], [' you', false]]);
    recognition.emit([[' how are you', true]]);

    expect(updates).toEqual([
      ['', 'hello'],
      ['', 'hello there'],
      ['hello there', 'how'],
      ['', 'how are you'],
      ['how are you', '']
    ]);
  });

  test('joins the pieces of what was heard with no space in a language written without them', () => {
    const updates: [string, string][] = [];
    startSpeechRecognition({lang: 'zh-CN', onUpdate: (...args) => updates.push(args), onEnd: vi.fn()});
    const [recognition] = FakeSpeechRecognition.instances;
    recognition.emit([['今天', true], ['天气', true], ['很', false], ['好', false]]);
    expect(updates).toEqual([['今天天气', '很好']]);
  });

  test('starts without a track as start(), not start(undefined)', () => {
    startSpeechRecognition({lang: 'en-US', onUpdate: vi.fn(), onEnd: vi.fn()});
    expect(FakeSpeechRecognition.instances[0].startArgs).toEqual([]);
  });

  test('leaves the device only when told to', () => {
    startSpeechRecognition({lang: 'uk', onGoogleServers: true, onUpdate: vi.fn(), onEnd: vi.fn()});
    expect(FakeSpeechRecognition.instances[0].processLocally).toBe(false);
  });

  test('ends once: on an error that Chrome does not follow with `end`, and never after abort', () => {
    const onEnd = vi.fn();
    startSpeechRecognition({lang: 'en-US', onUpdate: vi.fn(), onEnd});
    const [recognition] = FakeSpeechRecognition.instances;
    recognition.fail('language-not-supported');
    recognition.end();
    expect(onEnd.mock.calls).toEqual([['language-not-supported']]);

    const onAbortedEnd = vi.fn();
    const onUpdate = vi.fn();
    const session = startSpeechRecognition({lang: 'en-US', onUpdate, onEnd: onAbortedEnd});
    const aborted = FakeSpeechRecognition.instances[1];
    session.abort();
    expect(aborted.abort).toHaveBeenCalled();
    aborted.emit([['late', true]]);
    aborted.fail('aborted');
    aborted.end();
    expect(onAbortedEnd).not.toHaveBeenCalled();
    expect(onUpdate).not.toHaveBeenCalled();
  });
});
