import {describe, expect, test} from 'vitest';
import matchInlineBotQuery from '@components/chat/matchInlineBotQuery';

// a username is letters, digits and underscores, so an inline query can go to any bot by its username
describe('matchInlineBotQuery', () => {
  test('a username with digits starts an inline query', () => {
    const match = matchInlineBotQuery('@music2bot query');
    expect(match?.[1]).toBe('music2bot');
    expect(match?.[0]).toBe('@music2bot ');
  });

  test('letters and underscores', () => {
    expect(matchInlineBotQuery('@gif cats')?.[1]).toBe('gif');
    expect(matchInlineBotQuery('@some_bot ')?.[1]).toBe('some_bot');
  });

  test('a backslash or a lone username is no query', () => {
    expect(matchInlineBotQuery('@g\\d query')).toBeNull();
    expect(matchInlineBotQuery('@gif')).toBeNull();
    expect(matchInlineBotQuery('text @gif cats')).toBeNull();
  });
});
