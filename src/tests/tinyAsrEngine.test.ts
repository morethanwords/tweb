import {foldEvents, TinyAsrEvent, TinyAsrWord} from '@lib/dictation/tinyasr/events';
import {
  decideFileLanguage,
  getFileLidSpeech,
  getLidAllowedLanguages,
  getLidMinConfidence,
  getLidVerdict,
  LanguageDecider,
  trimToSpeech
} from '@lib/dictation/tinyasr/languageId';
import type {TinyAsrModel} from '@lib/dictation/tinyasr/catalog';
import Resampler16k from '@lib/dictation/tinyasr/resampler';

const w = (text: string, join?: boolean): TinyAsrWord => ({text, start: 0, end: 0, ...(join ? {join} : {})});

describe('tinyasr events into final and interim text', () => {
  test('a partial is the provisional text: its open part, then its tail', () => {
    expect(foldEvents([{type: 'partial', open: [w('Hello')], tail: [w('wor')]}])).toMatchObject({
      changed: true,
      finalText: '',
      interimText: 'Hello wor',
      speech: true
    });
  });

  test('a leading joined syllable is told apart from the text, final and provisional alike', () => {
    expect(foldEvents([{type: 'commit', words: [w('ស្តី', true), w('ល')]}])).toMatchObject({
      finalText: 'ស្តី ល',
      joins: {final: true, interim: false}
    });
    expect(foldEvents([{type: 'partial', open: [], tail: [w('ស្តី', true)]}])).toMatchObject({
      interimText: 'ស្តី',
      joins: {interim: true}
    });
    expect(foldEvents([{type: 'commit', words: [w('សួ'), w('ស្តី', true)]}]).joins).toEqual({final: false, interim: false});
  });

  test('a commit is final and leaves nothing provisional', () => {
    expect(foldEvents([{type: 'commit', words: [w('Hello,'), w('world.')]}])).toMatchObject({
      changed: true,
      finalText: 'Hello, world.',
      interimText: ''
    });
  });

  test('a commit then a partial: the partial is what is provisional after it', () => {
    const folded = foldEvents([
      {type: 'partial', open: [w('One')], tail: []},
      {type: 'commit', words: [w('One.')]},
      {type: 'partial', open: [], tail: [w('Two')]}
    ]);
    expect(folded.finalText).toBe('One.');
    expect(folded.interimText).toBe('Two');
  });

  test('a later partial replaces the earlier one', () => {
    const folded = foldEvents([
      {type: 'partial', open: [w('I')], tail: [w('scream')]},
      {type: 'partial', open: [w('Ice')], tail: [w('cream')]}
    ]);
    expect(folded.interimText).toBe('Ice cream');
  });

  test('two commits in one batch are one final text', () => {
    expect(foldEvents([
      {type: 'commit', words: [w('One.')]},
      {type: 'commit', words: [w('Two.')]}
    ]).finalText).toBe('One. Two.');
  });

  test('joined (Khmer) syllables follow the word before without a space', () => {
    const folded = foldEvents([
      {type: 'commit', words: [w('សួ'), w('ស្តី', true), w('បង')]},
      {type: 'partial', open: [w('ខ្ញុំ')], tail: [w('ឈ្មោះ', true)]}
    ]);
    expect(folded.finalText).toBe('សួស្តី បង');
    expect(folded.interimText).toBe('ខ្ញុំឈ្មោះ');
  });

  test('an end of turn changes nothing; a language switch is told apart from the text', () => {
    const events: TinyAsrEvent[] = [{type: 'eou', at: 3.1, p: 0.93}, {type: 'language', lang: 'uk'}];
    expect(foldEvents(events)).toEqual({changed: false, finalText: '', interimText: '', joins: {final: false, interim: false}, languages: ['uk'], speech: false, reset: false, words: {final: [], interim: []}});
  });

  test('a reset drops what came before it: the text after it replaces all that was written', () => {
    expect(foldEvents([
      {type: 'commit', words: [w('Privet')]},
      {type: 'reset'},
      {type: 'commit', words: [w('Привет')]},
      {type: 'partial', open: [w('как')], tail: []}
    ])).toMatchObject({changed: true, reset: true, finalText: 'Привет', interimText: 'как'});
    expect(foldEvents([{type: 'reset'}])).toMatchObject({changed: true, reset: true, finalText: '', interimText: ''});
  });

  test('the words of the two texts come with where each is heard', () => {
    const word = (text: string, start: number, end: number): TinyAsrWord => ({text, start, end});
    expect(foldEvents([
      {type: 'commit', words: [word('one', 0, 0.3)]},
      {type: 'reset'},
      {type: 'commit', words: [word('raz', 0, 0.3)]},
      {type: 'partial', open: [word('dva', 0.5, 0.8)], tail: [word('tri', 1, 1.2)]}
    ]).words).toEqual({final: [word('raz', 0, 0.3)], interim: [word('dva', 0.5, 0.8), word('tri', 1, 1.2)]});
  });

  test('an empty partial clears the provisional text and hears nothing', () => {
    expect(foldEvents([{type: 'partial', open: [], tail: []}])).toMatchObject({changed: true, interimText: '', speech: false});
  });
});

describe('capture resampling', () => {
  test('48 kHz stereo becomes 16 kHz mono in 640-sample pieces', () => {
    const chunks: Float32Array[] = [];
    const resampler = new Resampler16k(48000, (chunk) => chunks.push(chunk));
    for(let i = 0; i < 48000 / 128; ++i) {
      resampler.process([new Float32Array(128).fill(0.5), new Float32Array(128).fill(0.25)]);
    }

    resampler.flush();
    const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
    expect(Math.abs(total - 16000)).toBeLessThanOrEqual(1);
    expect(chunks.slice(0, -1).every((chunk) => chunk.length === 640)).toBe(true);
    expect(chunks[1][100]).toBeCloseTo(0.375, 5);
  });

  test('a pure tone keeps its frequency', () => {
    const out: number[] = [];
    const resampler = new Resampler16k(44100, (chunk) => out.push(...chunk));
    const freq = 440;
    let n = 0;
    for(let q = 0; q < 44100 / 128; ++q) {
      const block = new Float32Array(128);
      for(let i = 0; i < 128; ++i, ++n) block[i] = Math.sin(2 * Math.PI * freq * n / 44100);
      resampler.process([block]);
    }

    let crossings = 0;
    for(let i = 1; i < out.length; ++i) if(out[i - 1] < 0 && out[i] >= 0) ++crossings;
    expect(Math.abs(crossings - freq * out.length / 16000)).toBeLessThanOrEqual(2);
  });
});

describe('language identification', () => {
  const speech = (seconds: number) => {
    const pcm = new Float32Array(seconds * 16000);
    for(let i = 0; i < pcm.length; ++i) pcm[i] = 0.3 * Math.sin(i / 5);
    return pcm;
  };
  const silence = (seconds: number) => new Float32Array(seconds * 16000);
  const chunks = (pcm: Float32Array) => {
    const out: Float32Array[] = [];
    for(let i = 0; i < pcm.length; i += 640) out.push(pcm.subarray(i, i + 640));
    return out;
  };

  function runDecider(language: string, answers: [string, number][]) {
    let asked = 0;
    const decider = new LanguageDecider(language, () => {
      const [lang, p] = answers[asked++];
      return new Map([[lang, p], ['en', 1 - p]]);
    });
    const verdicts: string[] = [];
    for(const piece of chunks(Float32Array.from([...silence(2), ...speech(12)]))) {
      const lang = decider.push(piece);
      if(lang) verdicts.push(lang);
    }

    return {decider, verdicts, asked: () => asked};
  }

  const LANGUAGES: Record<string, string[]> = {
    'en-ru-uk': ['en', 'ru', 'uk'],
    'en-es-it-pt': ['en', 'es', 'it', 'pt'],
    'en-fa': ['en', 'fa'],
    'uz': ['en', 'uz-Latn', 'uz-Latin-Russian', 'uz-Cyrl'],
    'id-ms': ['id', 'ms']
  };
  const model = (id: string) => ({id, languages: LANGUAGES[id]} as TinyAsrModel);

  test('tinylid picks among the candidates and the installed models\' languages, but a sibling only there because of a candidate', () => {
    expect(getLidAllowedLanguages(['en', 'ru'], [model('en-ru-uk'), model('uz'), model('en-es-it-pt')]))
    .toEqual(['en', 'ru', 'uz', 'es', 'it', 'pt']);
    expect(getLidAllowedLanguages(['ru', 'uk'], [model('en-ru-uk')])).toEqual(['ru', 'uk', 'en']);
    expect(getLidAllowedLanguages(['en'], [model('en-ru-uk'), model('en-fa')])).toEqual(['en', 'ru', 'uk', 'fa']);
    expect(getLidAllowedLanguages(['id-ID', 'en-US'], [model('id-ms'), model('en-ru-uk')])).toEqual(['id', 'en', 'ru', 'uk']);
    expect(getLidAllowedLanguages(['uz-Cyrl'], [model('uz')])).toEqual(['uz', 'en']);
  });

  test('the certainty needed by speech heard: never under 1 s, then .85, .75, .60, .50', () => {
    expect(getLidMinConfidence(0.9)).toBeGreaterThan(1);
    expect(getLidMinConfidence(1)).toBe(0.85);
    expect(getLidMinConfidence(2)).toBe(0.75);
    expect(getLidMinConfidence(5)).toBe(0.6);
    expect(getLidMinConfidence(9.9)).toBe(0.6);
    expect(getLidMinConfidence(10)).toBe(0.5);
  });

  test('"other" and "nospeech" are never sure, nor a language no model takes', () => {
    expect(getLidVerdict(new Map([['other', 0.9], ['en', 0.1]]), 0.5)).toEqual({lang: 'other', p: 0.9, sure: false});
    expect(getLidVerdict(new Map([['nospeech', 0.95]]), 0.5).sure).toBe(false);
    expect(getLidVerdict(new Map([['ru', 0.8]]), 0.75).sure).toBe(true);
    expect(getLidVerdict(new Map([['ru', 0.7]]), 0.75).sure).toBe(false);
    expect(getLidVerdict(new Map([['ar', 0.99]]), 0.5, (lang) => lang !== 'ar').sure).toBe(false);
  });

  test('pauses are trimmed from what tinylid hears', () => {
    const pcm = new Float32Array(16000 * 4);
    pcm.set(speech(1), 16000 * 2);
    const trimmed = trimToSpeech(pcm);
    expect(trimmed.length / 16000).toBeGreaterThan(1.2);
    expect(trimmed.length / 16000).toBeLessThan(1.5);
  });

  test('sure at 1 s of speech: decided then, not before', () => {
    const asked: number[] = [];
    const decider = new LanguageDecider('en', (pcm) => {
      asked.push(pcm.length);
      return new Map([['ru', 0.9], ['en', 0.1]]);
    });
    const pieces = chunks(Float32Array.from([...silence(2), ...speech(2)]));
    let verdict: string, at = -1;
    pieces.forEach((piece, i) => {
      if(verdict) return;
      verdict = decider.push(piece);
      if(verdict) at = i;
    });
    expect(verdict).toBe('ru');
    expect(asked.map((samples) => Math.floor(samples / 16000))).toEqual([1]);
    expect(at * 640 / 16000).toBeGreaterThan(2.5);
  });

  const seconds = (pcm: Float32Array) => Math.round(pcm.length / 1600) / 10;

  const tier = (heard: number) => heard < 2 ? 0.85 : heard < 5 ? 0.75 : heard < 10 ? 0.6 : 0.5;

  test('unsure: until a verdict is sure it asks every 0.7 s of new audio, at 1, 2, 5 and 10 s too, each at its tier', () => {
    const asked: number[] = [];
    const decider = new LanguageDecider('en', (pcm) => {
      const heard = pcm.length / 16000;
      asked.push(heard);
      const p = tier(heard) - 0.01;
      return new Map([['uk', p], ['en', (1 - p) / 2], ['ru', (1 - p) / 2]]);
    });
    const verdicts: string[] = [];
    for(const piece of chunks(Float32Array.from([...silence(2), ...speech(12)]))) {
      const lang = decider.push(piece);
      if(lang) verdicts.push(lang);
    }

    expect(verdicts).toEqual([]);
    expect(decider.confirmed).toBe(false);
    expect(decider.settled).toBe(true);
    for(const mark of [1, 2, 5, 10]) {
      const at = asked.find((heard) => heard >= mark);
      expect(at).toBeLessThan(mark + 0.1);
    }

    for(let i = 1; i < asked.length; ++i) {
      expect(asked[i] - asked[i - 1]).toBeGreaterThanOrEqual(0.1);
      expect(asked[i] - asked[i - 1]).toBeLessThanOrEqual(0.7 + 0.07);
    }

    expect(asked[0]).toBeGreaterThanOrEqual(1);
    expect(asked[asked.length - 1]).toBeGreaterThan(12.2 - 0.75);
  });

  test('sure on a look between the marks: that language from then on; after it only the marks ask (no pause in the speech)', () => {
    const asked: number[] = [];
    const decider = new LanguageDecider('en', (pcm) => {
      const heard = seconds(pcm);
      asked.push(heard);
      const p = heard > 2.5 ? tier(heard) : tier(heard) - 0.01;
      return new Map([['uk', p], ['en', 1 - p]]);
    });
    const verdicts: [string, number][] = [];
    chunks(Float32Array.from([...silence(2), ...speech(12)])).forEach((piece) => {
      const lang = decider.push(piece);
      if(lang) verdicts.push([lang, asked[asked.length - 1]]);
    });

    expect(verdicts).toHaveLength(1);
    const [lang, at] = verdicts[0];
    expect(lang).toBe('uk');
    expect(at).toBeGreaterThan(2.5);
    expect(at).toBeLessThanOrEqual(2.5 + 0.75);
    expect(asked.filter((heard) => heard > at).map(Math.floor)).toEqual([5, 10]);
    expect(decider.confirmed).toBe(true);
  });

  test('a pause between the marks is a check too, with the certainty the speech heard by then needs', () => {
    const answers = [0.5, 0.86];
    const asked: number[] = [];
    const decider = new LanguageDecider('en', (pcm) => {
      asked.push(seconds(pcm));
      const p = answers[asked.length - 1] ?? 0.5;
      return new Map([['ru', p], ['en', 1 - p]]);
    });
    let verdict: string, at = -1;
    chunks(Float32Array.from([...silence(2), ...speech(1.3), ...silence(3), ...speech(4)])).forEach((piece, i) => {
      if(verdict) return;
      verdict = decider.push(piece);
      if(verdict) at = i * 640 / 16000;
    });

    expect(verdict).toBe('ru');
    expect(asked).toHaveLength(2);
    expect(asked[1]).toBeGreaterThan(1);
    expect(asked[1]).toBeLessThan(2);
    expect(at).toBeGreaterThan(3.3);
    expect(at).toBeLessThan(6.3);
    expect(decider.settled).toBe(false);
  });

  test('no new speech since the last answer: a long pause is asked once', () => {
    const asked: number[] = [];
    const decider = new LanguageDecider('en', (pcm) => {
      asked.push(seconds(pcm));
      return new Map([['ru', 0.5], ['en', 0.5]]);
    });
    chunks(Float32Array.from([...silence(2), ...speech(1.3), ...silence(6)])).forEach((piece) => decider.push(piece));
    expect(asked).toHaveLength(2);
  });

  test('unsure by 10 s of speech: no verdict, the language it started in stays, unconfirmed', () => {
    const decider = new LanguageDecider('en', () => new Map([['uk', 0.45], ['other', 0.55]]));
    const verdicts: string[] = [];
    for(const piece of chunks(Float32Array.from([...silence(2), ...speech(11)]))) {
      const lang = decider.push(piece);
      if(lang) verdicts.push(lang);
    }

    expect(verdicts).toEqual([]);
    expect(decider.language).toBe('en');
    expect(decider.confirmed).toBe(false);
  });

  test('a sure verdict of the language it started in confirms it: said once, and another one then needs .80', () => {
    const answers: [string, number][] = [['ru', 0.9], ['ru', 0.8], ['uk', 0.79], ['uk', 0.6]];
    const {decider, verdicts, asked} = runDecider('ru', answers);

    expect(asked()).toBe(4);
    expect(verdicts).toEqual(['ru']);
    expect(decider.language).toBe('ru');
    expect(decider.confirmed).toBe(true);
    expect(decider.finish()).toBeUndefined();
    expect(asked()).toBe(4);
  });

  test('a decided language moves only at .80 or more, at a later check', () => {
    const answers: [string, number][] = [['ru', 0.9], ['uk', 0.79], ['uk', 0.81], ['ru', 0.9]];
    const {decider, verdicts, asked} = runDecider('en', answers);

    expect(asked()).toBe(4);
    expect(verdicts).toEqual(['ru', 'uk', 'ru']);
  });

  test('stopped before it was sure: half a second of speech and .60 decide; else no verdict, the language stays', () => {
    const sure = new LanguageDecider('en', () => new Map([['ru', 0.6], ['en', 0.4]]));
    chunks(Float32Array.from([...silence(1), ...speech(0.8)])).forEach((piece) => sure.push(piece));
    expect(sure.finish()).toBe('ru');
    expect(sure.language).toBe('ru');

    const unsure = new LanguageDecider('en', () => new Map([['ru', 0.59], ['en', 0.41]]));
    chunks(Float32Array.from([...silence(1), ...speech(0.8)])).forEach((piece) => unsure.push(piece));
    expect(unsure.finish()).toBeUndefined();
    expect(unsure.language).toBe('en');

    const other = new LanguageDecider('en', () => new Map([['other', 0.9], ['ru', 0.1]]));
    chunks(Float32Array.from([...silence(1), ...speech(0.8)])).forEach((piece) => other.push(piece));
    expect(other.finish()).toBeUndefined();

    let asked = 0;
    const short = new LanguageDecider('en', () => {
      ++asked;
      return new Map([['ru', 1]]);
    });
    chunks(Float32Array.from([...silence(1), ...speech(0.03)])).forEach((piece) => short.push(piece));
    expect(short.finish()).toBeUndefined();
    expect(asked).toBe(0);
  });

  test('stopped after a long unsure stretch: the end still needs .60', () => {
    const decider = new LanguageDecider('en', () => new Map([['ru', 0.55], ['en', 0.45]]));
    chunks(Float32Array.from([...silence(1), ...speech(8)])).forEach((piece) => decider.push(piece));
    expect(decider.confirmed).toBe(false);
    expect(decider.finish()).toBeUndefined();
    expect(decider.language).toBe('en');
  });

  test('past the 10 s mark it keeps checking at every pause for as long as it listens, moving only at .80', () => {
    const answers: [string, number][] = [['ru', 0.9], ['ru', 0.5], ['ru', 0.5], ['ru', 0.5], ['uk', 0.79], ['uk', 0.81]];
    const asked: number[] = [];
    const decider = new LanguageDecider('en', (pcm) => {
      asked.push(seconds(pcm));
      const [lang, p] = answers[asked.length - 1] ?? ['ru', 0.5];
      return new Map([[lang, p], ['en', 1 - p]]);
    });
    const verdicts: [string, number][] = [];
    const audio = Float32Array.from([...silence(2), ...speech(12), ...silence(3), ...speech(12), ...silence(3), ...speech(2)]);
    chunks(audio).forEach((piece, i) => {
      const lang = decider.push(piece);
      if(lang) verdicts.push([lang, i * 640 / 16000]);
    });

    expect(asked).toHaveLength(6);
    expect(decider.settled).toBe(true);
    expect(asked[4]).toBeGreaterThan(12);
    expect(asked[4]).toBeLessThan(13);
    expect(asked[5]).toBeGreaterThan(24);
    expect(asked[5]).toBeLessThan(25);
    expect(verdicts.map(([lang]) => lang)).toEqual(['ru', 'uk']);
    expect(verdicts[1][1]).toBeGreaterThan(29);
    expect(verdicts[1][1]).toBeLessThan(32);
  });

  test('past the 10 s mark, speech with no pause is asked once more, when the 30 s tinylid hears are full', () => {
    const heard: number[] = [];
    const decider = new LanguageDecider('en', (pcm) => {
      heard.push(seconds(pcm));
      return new Map([['ru', 0.9], ['en', 0.1]]);
    });
    chunks(Float32Array.from([...silence(2), ...speech(40)])).forEach((piece) => decider.push(piece));
    expect(heard.map(Math.floor)).toEqual([1, 2, 5, 10, 30]);
  });

  test('tinylid hears the first 30 s of speech, and the pauses after them ask nothing more', () => {
    const heard: Float32Array[] = [];
    const decider = new LanguageDecider('en', (pcm) => {
      heard.push(pcm.slice());
      return new Map([['ru', 0.9], ['en', 0.1]]);
    });
    const audio = Float32Array.from([...silence(2), ...speech(10.5), ...silence(3), ...speech(35), ...silence(3), ...speech(5), ...silence(3)]);
    chunks(audio).forEach((piece) => decider.push(piece));
    const last = heard[heard.length - 1];
    expect(seconds(last)).toBe(30);
    expect(last).toEqual(trimToSpeech(audio).subarray(0, 30 * 16000));
    const asked = heard.map(seconds);
    expect(asked.map(Math.floor).slice(0, 4)).toEqual([1, 2, 5, 10]);
    expect(asked[4]).toBeGreaterThan(10.5);
    expect(asked[4]).toBeLessThan(11.2);
    expect(asked.slice(5)).toEqual([30]);
  });

  test('a long session keeps no more audio than tinylid can hear, and counts its speech up to that', () => {
    const decider = new LanguageDecider('en', () => new Map([['ru', 0.9], ['en', 0.1]]));
    const phrase = Float32Array.from([...speech(8), ...silence(2)]);
    decider.push(Float32Array.from(silence(2)));
    for(let i = 0; i < 60; ++i) chunks(phrase).forEach((piece) => decider.push(piece));
    const track = (decider as any).audio;
    const {kept} = track.measure();
    const keptSamples = [...track.speechFrames, ...track.tail.map((frame: {pcm: Float32Array}) => frame.pcm)]
    .reduce((sum: number, pcm: Float32Array) => sum + pcm.length, 0);
    expect(keptSamples / 16000).toBeLessThanOrEqual(30.5);
    expect(kept * 480 / 16000).toBe(30);
  });

  test('the speech it hears as audio comes in is what trimming all of it gives', () => {
    let last: Float32Array;
    const decider = new LanguageDecider('en', (pcm) => {
      last = pcm.slice();
      return null;
    });
    const audio = Float32Array.from([...silence(1.5), ...speech(1.2), ...silence(2), ...speech(0.7)]);
    for(let i = 0; i < audio.length; i += 1000) decider.push(audio.subarray(i, i + 1000));
    decider.finish();
    expect(last).toEqual(trimToSpeech(audio));
  });
});

describe('the language of a recorded message', () => {
  const routes = (lang: string) => ['en', 'ru', 'uk'].includes(lang);
  const p = (entries: [string, number][]) => new Map(entries);

  test('sure at .60: its route; "other" or a language no model writes: none', () => {
    expect(decideFileLanguage(p([['ru', 0.6], ['en', 0.4]]), 5, routes)).toEqual({route: 'language', lang: 'ru'});
    expect(decideFileLanguage(p([['other', 0.7], ['ru', 0.3]]), 5, routes)).toEqual({route: 'none', lang: 'other'});
    expect(decideFileLanguage(p([['fr', 0.9], ['en', 0.1]]), 5, routes)).toEqual({route: 'none', lang: 'fr'});
  });

  test('unsure: the likeliest language with a route, else none', () => {
    expect(decideFileLanguage(p([['fr', 0.5], ['uk', 0.3], ['other', 0.2]]), 5, routes)).toEqual({route: 'language', lang: 'uk'});
    expect(decideFileLanguage(p([['other', 0.55], ['ru', 0.45]]), 5, routes)).toEqual({route: 'language', lang: 'ru'});
    expect(decideFileLanguage(p([['fr', 0.5], ['de', 0.5]]), 5, routes)).toEqual({route: 'none', lang: 'fr'});
  });

  test('under half a second of speech, no answer, or "nospeech" on top: the default route', () => {
    expect(decideFileLanguage(p([['ru', 0.99]]), 0.4, routes)).toEqual({route: 'default'});
    expect(decideFileLanguage(null, 5, routes)).toEqual({route: 'default'});
    expect(decideFileLanguage(p([['nospeech', 0.9], ['ru', 0.1]]), 5, routes)).toEqual({route: 'default'});
  });

  test('tinylid hears the speech of the first 90 s, 30 s of it at most', () => {
    const tone = (s: number) => Float32Array.from({length: s * 16000}, (_, i) => 0.3 * Math.sin(i / 5));
    const pcm = Float32Array.from([...new Float32Array(16000), ...tone(10), ...new Float32Array(16000 * 90), ...tone(20)]);
    const {seconds} = getFileLidSpeech(pcm);
    expect(seconds).toBeGreaterThan(10);
    expect(seconds).toBeLessThan(10.5);
    expect(getFileLidSpeech(Float32Array.from([...new Float32Array(16000 * 10), ...tone(80)])).seconds).toBe(30);
  });
});

describe('capture worklet', () => {
  type Processor = {
    port: {postMessage: ReturnType<typeof vi.fn>, onmessage?: (event: {data: unknown}) => void},
    process: (inputs: Float32Array[][]) => boolean
  };
  let Processor: new () => Processor;

  beforeAll(async() => {
    vi.stubGlobal('sampleRate', 16000);
    vi.stubGlobal('AudioWorkletProcessor', class {
      public port = {postMessage: vi.fn()};
    });
    vi.stubGlobal('registerProcessor', (_name: string, processor: typeof Processor) => Processor = processor);
    await import('@lib/dictation/tinyasr/pcmCapture.worklet');
  });

  afterAll(() => {
    vi.unstubAllGlobals();
  });

  test('an engine minutes behind loses nothing: every piece goes to it, and the page is told once to stop', () => {
    const processor = new Processor();
    const worker = {postMessage: vi.fn(), onmessage: undefined as (event: {data: unknown}) => void};
    processor.port.onmessage({data: {type: 'port', port: worker}});
    const pieces = 3500;
    for(let i = 0; i < pieces * 640 / 128; ++i) processor.process([[new Float32Array(128).fill(0.1)]]);

    expect(processor.port.postMessage.mock.calls).toEqual([[{type: 'backlog'}]]);

    processor.port.onmessage({data: {type: 'flush'}});
    expect(worker.postMessage).toHaveBeenLastCalledWith({type: 'end'}, []);
    const samples = worker.postMessage.mock.calls
    .filter(([message]) => message.type === 'audio')
    .reduce((sum, [message]) => sum + message.pcm.length, 0);
    expect(Math.abs(samples - pieces * 640)).toBeLessThanOrEqual(1);
  });

  test('audio waiting for a model on its way counts toward the backlog: past 2 minutes of it, the page hears', () => {
    const processor = new Processor();
    const worker = {postMessage: vi.fn(), onmessage: undefined as (event: {data: unknown}) => void};
    processor.port.onmessage({data: {type: 'port', port: worker}});
    const quanta = (pieces: number) => {
      for(let i = 0; i < pieces * 640 / 128; ++i) processor.process([[new Float32Array(128).fill(0.1)]]);
    };
    quanta(3000);
    expect(processor.port.postMessage).not.toHaveBeenCalled();
    quanta(10);
    expect(processor.port.postMessage.mock.calls).toEqual([[{type: 'backlog'}]]);
  });

  test('a pause sends what is left and says so, then nothing is heard until the resume', () => {
    const processor = new Processor();
    const worker = {postMessage: vi.fn(), onmessage: undefined as (event: {data: unknown}) => void};
    processor.port.onmessage({data: {type: 'port', port: worker}});
    for(let i = 0; i < 1600 / 128; ++i) processor.process([[new Float32Array(128).fill(0.1)]]);
    processor.port.onmessage({data: {type: 'pause'}});
    const kinds = () => worker.postMessage.mock.calls.map(([message]) => message.type === 'audio' ? message.pcm.length : message.type);
    const [first, second, rest, pause] = kinds();
    expect([first, second, pause]).toEqual([640, 640, 'pause']);
    expect(rest).toBeGreaterThan(0);
    expect(rest).toBeLessThan(640);

    for(let i = 0; i < 100; ++i) processor.process([[new Float32Array(128).fill(0.1)]]);
    expect(worker.postMessage).toHaveBeenCalledTimes(4);

    processor.port.onmessage({data: {type: 'resume'}});
    for(let i = 0; i < 5; ++i) processor.process([[new Float32Array(128).fill(0.1)]]);
    expect(kinds().slice(3)).toEqual(['pause', 640]);
  });

  test('paused as it is tapped (before anything was heard): nothing reaches the worker until the resume, not even a pause', () => {
    const processor = new Processor();
    const worker = {postMessage: vi.fn(), onmessage: undefined as (event: {data: unknown}) => void};
    processor.port.onmessage({data: {type: 'port', port: worker}});
    processor.port.onmessage({data: {type: 'pause'}});
    for(let i = 0; i < 100; ++i) processor.process([[new Float32Array(128).fill(0.1)]]);
    expect(worker.postMessage).not.toHaveBeenCalled();
    processor.port.onmessage({data: {type: 'resume'}});
    for(let i = 0; i < 20; ++i) processor.process([[new Float32Array(128).fill(0.1)]]);
    const kinds = worker.postMessage.mock.calls.map(([message]) => message.type);
    expect(kinds.length).toBeGreaterThan(0);
    expect(new Set(kinds)).toEqual(new Set(['audio']));
  });

  test('an engine that keeps up hears no backlog', () => {
    const processor = new Processor();
    const worker = {postMessage: vi.fn(), onmessage: undefined as (event: {data: unknown}) => void};
    processor.port.onmessage({data: {type: 'port', port: worker}});
    for(let i = 0; i < 3500 * 5; ++i) {
      processor.process([[new Float32Array(128)]]);
      worker.onmessage({data: {type: 'taken', count: worker.postMessage.mock.calls.length}});
    }

    expect(processor.port.postMessage).not.toHaveBeenCalled();
  });
});
