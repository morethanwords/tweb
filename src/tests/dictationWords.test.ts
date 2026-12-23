import {splitWords} from '@lib/dictation/dictationWords';

describe('dictation: the words of a text', () => {
  const words = (text: string, from?: number) => splitWords(text, from).map(({start, end}) => text.slice(start, end));

  test('what stands between spaces, with its marks; from an offset on', () => {
    expect(words('Hello, there world.')).toEqual(['Hello,', 'there', 'world.']);
    expect(words('one two three', 4)).toEqual(['two', 'three']);
    expect(splitWords('one two', 3)).toEqual([{start: 4, end: 7}]);
  });

  test('never inside an emoji or a letter of two units', () => {
    expect(words('x 👨‍👩‍👧 y')).toEqual(['x', '👨‍👩‍👧', 'y']);
    expect(words('hi 👍🏽 𝒜')).toEqual(['hi', '👍🏽', '𝒜']);
  });

  test('words with no space between them are words of their own', () => {
    expect(splitWords('你好世界').length).toBeGreaterThan(1);
    expect(words('今天天气很好').join('')).toBe('今天天气很好');
    expect(splitWords('今天天气很好').length).toBeGreaterThan(1);
  });

  test('without word boundaries from the browser, a letter of such a script is a word of its own', async() => {
    vi.resetModules();
    const intl = new Proxy(Intl, {has: (target, key) => key !== 'Segmenter' && key in target});
    vi.stubGlobal('Intl', intl);
    try {
      const {splitWords: split} = await import('@lib/dictation/dictationWords');
      const text = (source: string) => split(source).map(({start, end}) => source.slice(start, end));
      expect(text('今天天气')).toEqual(['今', '天', '天', '气']);
      expect(text('hello, world')).toEqual(['hello,', 'world']);
      expect(text('ok今天')).toEqual(['ok', '今', '天']);
    } finally {
      vi.unstubAllGlobals();
      vi.resetModules();
    }
  });
});
