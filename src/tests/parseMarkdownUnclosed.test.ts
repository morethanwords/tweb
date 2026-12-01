import '@helpers/peerIdPolyfill';
import parseMarkdown from '@lib/richTextProcessor/parseMarkdown';

const parsed = (text: string) => {
  const [newText, entities] = parseMarkdown(text, [], true);
  return {
    text: newText,
    parts: entities.map((entity) => [
      entity._,
      newText.slice(entity.offset, entity.offset + entity.length),
      ...('url' in entity ? [entity.url] : []),
      ...('language' in entity ? [entity.language] : [])
    ])
  };
};

// a text names nobody by writing a number: whoever sends it, it says what it says
describe('a number in parentheses after @', () => {
  test.each([
    'Party on Friday @00 (midnight)',
    'Friday @0(me)',
    'Invoice @12345 (paid)',
    'hi @123 (John (Jr) Doe)!'
  ])('%s stays text', (text) => {
    expect(parsed(text)).toEqual({text, parts: []});
  });

  test('the formatting around it stays', () => {
    expect(parsed('**Friday** @00 (midnight) [at](https://example.com)')).toEqual({
      text: 'Friday @00 (midnight) at',
      parts: [['messageEntityBold', 'Friday'], ['messageEntityTextUrl', 'at', 'https://example.com']]
    });
  });
});

describe('markdown links', () => {
  test('a link', () => {
    expect(parsed('see [the docs](https://example.com/a?b=c d) now')).toEqual({
      text: 'see the docs now',
      parts: [['messageEntityTextUrl', 'the docs', 'https://example.com/a?b=c d']]
    });
    expect(parsed('[a](b) [c](d)')).toEqual({
      text: 'a c',
      parts: [['messageEntityTextUrl', 'a', 'b'], ['messageEntityTextUrl', 'c', 'd']]
    });
  });

  test('a link\'s text keeps the brackets that come in pairs, its address the parentheses', () => {
    expect(parsed('[a [b] c](https://example.com)')).toEqual({
      text: 'a [b] c',
      parts: [['messageEntityTextUrl', 'a [b] c', 'https://example.com']]
    });
    expect(parsed('[x](https://example.com/a_(b)) y')).toEqual({
      text: 'x y',
      parts: [['messageEntityTextUrl', 'x', 'https://example.com/a_(b)']]
    });
  });

  test('a link starts at its own bracket, not at one closed before it', () => {
    expect(parsed('see [1] and [text](https://example.com)')).toEqual({
      text: 'see [1] and text',
      parts: [['messageEntityTextUrl', 'text', 'https://example.com']]
    });
  });
});

describe('markdown code and inline entities', () => {
  test('entities one after another, and right behind another', () => {
    expect(parsed('**a** and `b` and __c__ and ~~d~~ and ||e||')).toEqual({
      text: 'a and b and c and d and e',
      parts: [
        ['messageEntityBold', 'a'],
        ['messageEntityCode', 'b'],
        ['messageEntityItalic', 'c'],
        ['messageEntityStrike', 'd'],
        ['messageEntitySpoiler', 'e']
      ]
    });
    expect(parsed('**a**,__b__ [c](d)`e`')).toEqual({
      text: 'a,b ce',
      parts: [
        ['messageEntityBold', 'a'],
        ['messageEntityItalic', 'b'],
        ['messageEntityTextUrl', 'c', 'd'],
        ['messageEntityCode', 'e']
      ]
    });
  });

  test('an entity keeps its own symbol inside a word', () => {
    expect(parsed('__a__b__ and `c.` and ||d || e||')).toEqual({
      text: 'a__b and c. and d  e||',
      parts: [['messageEntityItalic', 'a__b'], ['messageEntityCode', 'c.'], ['messageEntitySpoiler', 'd ']]
    });
  });

  test('code blocks one after another', () => {
    expect(parsed('```js\nfirst\n```\n\n```\nsecond\nline\n```\nuse ```a``` and ```b```')).toEqual({
      text: 'first\n\nsecond\nline\nuse a and b',
      parts: [
        ['messageEntityPre', 'first', 'js'],
        ['messageEntityPre', 'second\nline', ''],
        ['messageEntityPre', 'a', ''],
        ['messageEntityPre', 'b', '']
      ]
    });
  });
});

// markup that opens again and again and never closes: a page's link text=, a paste, a received .md file. A message's
// worth of a link's brackets took seconds, twice that many eight times as long
describe('markdown that opens and never closes', () => {
  test.each([
    ['a link\'s brackets', '['.repeat(1500) + ']('.repeat(1500)],
    ['links without their end', '[a](b'.repeat(800)],
    ['links inside a link\'s text', '[a ' + '[b](c '.repeat(700)],
    ['inline code', ' `a'.repeat(30000)],
    ['bold', ' **a'.repeat(20000)],
    ['code blocks', ' ```a'.repeat(20000)],
    ['code blocks on lines', '\n```a'.repeat(20000)],
    // every match here (a run of backticks, left as it is) leaves a code block's opening at the start of the rest
    ['runs of backticks', '````\x01````'.repeat(6000) + 'x']
  ])('%s is read in well under a second', (_name, text) => {
    const startTime = performance.now();
    expect(parsed(text)).toEqual({text, parts: []});
    expect(performance.now() - startTime).toBeLessThan(500);
  });
});
