import DictationTranscript from '@components/chat/dictation/transcript';
import formatDictation, {getUnfinishedCommand} from '@lib/dictation/spokenPunctuation';

// * as the live card makes it: no editor around it
function cardTranscript(lang: string) {
  return new DictationTranscript((text, before) => formatDictation(text, before, lang), (text) => getUnfinishedCommand(text, lang));
}

describe('the text kept', () => {
  test('heard anew (another language) with nothing enhanced: all of it replaced', () => {
    const transcript = cardTranscript('en');
    transcript.update('hello.', '');
    transcript.update('privet.', '', {reset: true});
    expect(transcript.text).toBe('Privet.');
  });

  test('heard anew after a style: the style\'s text and its Revert stay, what is heard anew applies only to the speech after it', () => {
    const word = (text: string, start: number, end: number) => ({text, start, end});
    const words = (final: ReturnType<typeof word>[], interim: ReturnType<typeof word>[] = []) => ({final, interim});
    const transcript = cardTranscript('en');
    transcript.update('hello there.', '', {words: words([word('hello', 0, 0.4), word('there.', 0.5, 0.9)])});
    expect(transcript.applyStyle(transcript.snapshot(), 'Hi there.')).toBe(true);
    transcript.update('see you.', '', {words: words([word('see', 2, 2.3), word('you.', 2.4, 2.7)])});
    expect(transcript.text).toBe('Hi there. See you.');

    transcript.update('privet tam.', 'do', {reset: true, words: words([word('privet', 0, 0.4), word('tam.', 0.5, 0.9)], [word('do', 2, 2.3)])});
    expect(transcript.text).toBe('Hi there. Do');
    transcript.update('do svidaniya.', '', {words: words([word('do', 2, 2.3), word('svidaniya.', 2.4, 2.7)])});
    expect(transcript.text).toBe('Hi there. Do svidaniya.');
    expect(transcript.isStyled).toBe(true);
    expect(transcript.revert()).toBe(true);
    expect(transcript.text).toBe('Hello there. Do svidaniya.');
    transcript.update('zdravstvuyte.', '', {reset: true});
    expect(transcript.text).toBe('Zdravstvuyte.');
  });

  test('every style is made of the text before the first: the next replaces it, what was said since stays after', () => {
    const transcript = cardTranscript('en');
    transcript.update('so um I will be late.', '');
    expect(transcript.applyStyle(transcript.snapshot(), 'I\'ll be late.')).toBe(true);
    transcript.update('bye.', '');
    expect(transcript.applyStyle(undefined, 'I will be late, sorry.')).toBe(true);
    expect(transcript.text).toBe('I will be late, sorry. Bye.');
    expect(transcript.revert()).toBe(true);
    expect(transcript.text).toBe('So um I will be late. Bye.');
    expect(transcript.revert()).toBe(false);
  });

  test('what a style was asked for before a reset is not put in', () => {
    const transcript = cardTranscript('en');
    transcript.update('hello.', '');
    const from = transcript.snapshot();
    transcript.update('privet.', '', {reset: true});
    expect(transcript.applyStyle(from, 'Hi.')).toBe(false);
    expect(transcript.text).toBe('Privet.');
  });

  test('a spoken command split between two final phrases is one command, as in the composer', () => {
    const transcript = cardTranscript('en');
    transcript.update('hello new', '');
    expect(transcript.text).toBe('Hello new');
    transcript.update('line world', '');
    expect(transcript.text).toBe('Hello\nWorld');
    transcript.update('and new', '');
    transcript.update('ideas', '');
    expect(transcript.text).toBe('Hello\nWorld and new ideas');
  });

  test('held words a style took in are its own: the next phrase goes after the style\'s text', () => {
    const transcript = cardTranscript('en');
    transcript.update('hello new', '');
    expect(transcript.applyStyle(transcript.snapshot(), 'Hi new')).toBe(true);
    transcript.update('line', '');
    expect(transcript.text).toBe('Hi new line');
  });

  test('a syllable joined to the word before it goes on with no space', () => {
    const transcript = cardTranscript('km');
    transcript.update('ក', '');
    transcript.update('ខ', 'គ', {joins: {final: true, interim: true}});
    expect(transcript.text).toBe('កខគ');
  });
});
