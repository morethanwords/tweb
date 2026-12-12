import {vi, describe, test, expect} from 'vitest';
import {getTranscriptionErrorText, reduceTranscribed, TranscriptionState} from '@components/audioTranscription';
import lang from '@/lang';

vi.mock('@components/popups/premium', () => ({default: {show: () => {}}}));

const IDLE: TranscriptionState = {status: 'idle', text: '', pending: false, error: false, expanded: false};
const fold = (prev: TranscriptionState, update: Parameters<typeof reduceTranscribed>[1]) => ({...prev, ...reduceTranscribed(prev, update)});

describe('an on-device transcription in the row', () => {
  test('the download opens the transcription with its progress, the text replaces it', () => {
    let state = fold(IDLE, {text: '', pending: true, download: {loaded: 1, total: 2}});
    expect(state).toEqual(expect.objectContaining({status: 'transcribed', pending: true, error: false, expanded: true, download: {loaded: 1, total: 2}}));
    state = fold(state, {text: 'hello', pending: true});
    expect(state.download).toBeUndefined();
    expect(state.text).toBe('hello');
  });

  test('a failure carries its reason', () => {
    const state = fold(IDLE, {text: '', pending: false, failure: {reason: 'too-long'}});
    expect(state.error).toBe(true);
    expect(state.failure).toEqual({reason: 'too-long'});
  });

  test('called off: back to idle, closed', () => {
    const partial = fold(IDLE, {text: 'hel', pending: true});
    expect(fold(partial, {text: '', cancelled: true})).toEqual(expect.objectContaining({status: 'idle', text: '', pending: false, expanded: false}));
  });

  test.each([
    [undefined, 'Chat.Voice.Transribe.Error', 'No speech detected'],
    [{reason: 'no-speech'} as const, 'Chat.Voice.Transribe.Error', 'No speech detected'],
    [{reason: 'too-long'} as const, 'Transcription.ErrorTooLong', 'This voice message is too long to transcribe'],
    [{reason: 'failed'} as const, 'Transcription.ErrorOnDevice', 'Couldn\'t transcribe this on your device.'],
    [{reason: 'language'} as const, 'Transcription.ErrorLanguageUnknown', 'This language can\'t be transcribed on this device yet.'],
    [{reason: 'language', language: 'other'} as const, 'Transcription.ErrorLanguageUnknown', 'This language can\'t be transcribed on this device yet.']
  ])('the text for %o', (failure, key, text) => {
    expect(getTranscriptionErrorText(failure).textContent).toBe(key);
    expect(lang[key as keyof typeof lang]).toBe(text);
  });

  test('a language tinylid named is said by its name', () => {
    const element = getTranscriptionErrorText({reason: 'language', language: 'de', languageName: 'German'});
    expect(element.textContent).toBe('Transcription.ErrorLanguage');
    expect(lang['Transcription.ErrorLanguage']).toBe('%s can\'t be transcribed on this device yet.');
  });
});
