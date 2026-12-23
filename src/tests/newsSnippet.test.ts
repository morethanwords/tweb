import {getNewsSnippet} from '@components/news/postText';

const TEXT = 'The quick brown fox jumps over the lazy dog and then runs far away';

describe('a search\'s snippet of a post', () => {
  test('starts at the word more than 12 characters before a match far in, behind an "…", its entities moved', () => {
    const bold = {_: 'messageEntityBold', offset: 53, length: 4} as const;
    expect(getNewsSnippet({message: TEXT, entities: [bold]}, 'Runs')).toEqual({
      message: '…dog and then runs far away',
      entities: [{...bold, offset: 14}]
    });
  });

  test('is cut where the match is in the text itself, whatever its letters become in lower case', () => {
    // Lowercasing `İ` adds a combining dot. Offsets in the lowercased string would overshoot by 20 characters.
    const text = 'İ'.repeat(20) + ' one two three four five six target end';
    expect(getNewsSnippet({message: text, entities: []}, 'target').message).toBe('…four five six target end');
  });

  test('is the text as it is where the match is near its start, or there is none', () => {
    const source = {message: TEXT, entities: [] as any[]};
    expect(getNewsSnippet(source, 'brown')).toBe(source);
    expect(getNewsSnippet(source, 'nowhere')).toBe(source);
  });
});
