import '@helpers/peerIdPolyfill';
import parseMarkdown from '@lib/richTextProcessor/parseMarkdown';
import type {MessageEntity} from '@layer';
import {entityParts, BOLD_DASHES, LITERAL_MARKDOWN, MASKS_BEFORE_BOLD} from '@/tests/helpers/markdown';

const pre = (entities: ReturnType<typeof parseMarkdown>[1]) =>
  entities.find((e) => e._ === 'messageEntityPre')!;

const bold = (offset: number, length: number): MessageEntity => ({_: 'messageEntityBold', offset, length});
const code = (offset: number, length: number): MessageEntity => ({_: 'messageEntityCode', offset, length});
const italic = (offset: number, length: number): MessageEntity => ({_: 'messageEntityItalic', offset, length});

const formatted = (text: string, entities: MessageEntity[]) => {
  const [newText, newEntities] = parseMarkdown(text, entities);
  return {
    text: newText,
    parts: newEntities.map((entity) => [entity._, newText.slice(entity.offset, entity.offset! + entity.length!), entity.length])
  };
};

const parsed = (text: string) => {
  const [newText, entities] = parseMarkdown(text, [], true);
  return {text: newText, parts: entityParts(newText, entities)};
};

describe('parseMarkdown ``` code block language detection', () => {
  test.each(['', '  ', '\n', '\t\n'])('keeps the only word before an empty code body %j', (body) => {
    expect(parseMarkdown('Item: ```A17-9\n' + body + '```')).toEqual([
      'Item: A17-9',
      [{_: 'messageEntityPre', offset: 6, length: 5, language: ''}]
    ]);
  });

  test('keeps a leading { when the fence sits on the same line (pretty JSON)', () => {
    const json = '{\n  "hand": "AhKd",\n  "open": 0.99\n}';
    const [text, entities] = parseMarkdown('```' + json + '\n```', [], true);
    const e = pre(entities);
    expect(e).toBeTruthy();
    expect(e.language).toBe('');
    expect(text.slice(e.offset, e.offset + e.length)).toBe(json);
  });

  test('keeps a leading { for a merged single-line JSON', () => {
    const json = '{ "hand": "AhKd" }';
    const [text, entities] = parseMarkdown('```' + json + '\n```', [], true);
    const e = pre(entities);
    expect(e).toBeTruthy();
    expect(e.language).toBe('');
    expect(text.slice(e.offset, e.offset + e.length)).toBe(json);
  });

  test('proper block with a newline after the fence is unchanged', () => {
    const json = '{\n  "hand": "AhKd"\n}';
    const [text, entities] = parseMarkdown('```\n' + json + '\n```', [], true);
    const e = pre(entities);
    expect(e.language).toBe('');
    expect(text.slice(e.offset, e.offset + e.length)).toBe(json);
  });

  test('still detects a real language tag on the fence line', () => {
    const [text, entities] = parseMarkdown('```json\n{"a":1}\n```', [], true);
    const e = pre(entities);
    expect(e.language).toBe('json');
    expect(text.slice(e.offset, e.offset + e.length)).toBe('{"a":1}');
  });

  test('detects language tags containing + # - .', () => {
    for(const lang of ['c++', 'c#', 'objective-c', 'f#']) {
      const [text, entities] = parseMarkdown('```' + lang + '\ncode\n```', [], true);
      const e = pre(entities);
      expect(e.language).toBe(lang);
      expect(text.slice(e.offset, e.offset + e.length)).toBe('code');
    }
  });

  test('a lone ``` run is emitted verbatim, not duplicated', () => {
    for(const input of ['a ``` b', 'x ``` y', '``` ', 'see ```` here']) {
      const [text] = parseMarkdown(input, [], true);
      expect(text).toBe(input);
    }
  });

  test('keeps entity offsets aligned when the text contains a literal ```', () => {
    const value = 'use ``` and then {x}';
    const entities = [
      {_: 'messageEntityCode', offset: value.indexOf('```'), length: 3},
      {_: 'messageEntityCode', offset: value.indexOf('{x}'), length: 3}
    ] as Parameters<typeof parseMarkdown>[1];
    const [text, out] = parseMarkdown(value, entities, true);
    expect(text).toBe(value);
    for(const e of out) {
      expect(text.slice(e.offset, e.offset! + e.length!)).toBe(e.offset === value.indexOf('```') ? '```' : '{x}');
    }
  });
});

describe('the whitespace a message goes without', () => {
  test('takes formatting over nothing but it along', () => {
    expect(formatted('hello  ', [bold(6, 1)])).toEqual({text: 'hello', parts: []});
    expect(formatted('hello ', [bold(5, 1)])).toEqual({text: 'hello', parts: []});
    expect(formatted('hello\n\n', [bold(5, 2)])).toEqual({text: 'hello', parts: []});
    expect(formatted('  hello', [italic(0, 1)])).toEqual({text: 'hello', parts: []});
  });

  test('takes its part off formatting that goes on into the text', () => {
    expect(formatted(' hello', [italic(0, 3)])).toEqual({text: 'hello', parts: [['messageEntityItalic', 'he', 2]]});
    expect(formatted('hello world ', [bold(6, 6)])).toEqual({text: 'hello world', parts: [['messageEntityBold', 'world', 5]]});
    expect(formatted('\n\nhello\n', [bold(0, 8)])).toEqual({text: 'hello', parts: [['messageEntityBold', 'hello', 5]]});
  });

  test('leaves the formatting inside as it is', () => {
    expect(formatted('  say hello  ', [bold(6, 5), italic(2, 3)])).toEqual({
      text: 'say hello',
      parts: [['messageEntityItalic', 'say', 3], ['messageEntityBold', 'hello', 5]]
    });
  });
});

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
  });

  test('a link to a TON transfer stays a link', () => {
    expect(parsed('[Pay](ton://transfer/UQA8?amount=1)')).toEqual({
      text: 'Pay',
      parts: [['messageEntityTextUrl', 'Pay', 'ton://transfer/UQA8?amount=1']]
    });
  });

  test('only a Markdown document can link to relative addresses', () => {
    const raw = '[a](b) [c](d)';
    expect(parsed(raw)).toEqual({text: raw, parts: []});
    const [text, entities] = parseMarkdown(raw, [], true, null);
    expect(text).toBe('a c');
    expect(entityParts(text, entities)).toEqual([['messageEntityTextUrl', 'a', 'b'], ['messageEntityTextUrl', 'c', 'd']]);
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
    expect(parsed('**a**,__b__ [c](c.me)`e`')).toEqual({
      text: 'a,b ce',
      parts: [
        ['messageEntityBold', 'a'],
        ['messageEntityItalic', 'b'],
        ['messageEntityTextUrl', 'c', 'c.me'],
        ['messageEntityCode', 'e']
      ]
    });
  });

  test('entities between punctuation, as tdesktop reads them', () => {
    expect(parsed('all tests (**374/374**) passed, «__a__», "~~b~~", [||c||], (`d`), -_-_e_-_-')).toEqual({
      text: 'all tests (374/374) passed, «a», "b", [c], (d), -e-',
      parts: [
        ['messageEntityBold', '374/374'],
        ['messageEntityItalic', 'a'],
        ['messageEntityStrike', 'b'],
        ['messageEntitySpoiler', 'c'],
        ['messageEntityCode', 'd'],
        ['messageEntityUnderline', 'e']
      ]
    });
  });

  test('an address keeps its characters, as in tdesktop', () => {
    const text = 'https://example.com/__a__/x[0]/__init__.py example.com/__b__/c example.com:8080/__d__ 192.168.0.1/__e__ example.com?f=__f__';
    expect(parsed(text)).toEqual({text, parts: []});
    expect(parsed(`**https://example.com/a** ${text}`)).toEqual({
      text: `https://example.com/a ${text}`,
      parts: [['messageEntityBold', 'https://example.com/a']]
    });
    expect(parsed('https://a.com,[b](https://c.d)')).toEqual({
      text: 'https://a.com,b',
      parts: [['messageEntityTextUrl', 'b', 'https://c.d']]
    });
    expect(parsed('__See https://a.com/b__-c__.d here__')).toEqual({
      text: 'See https://a.com/b__-c__.d here',
      parts: [['messageEntityItalic', 'See https://a.com/b__-c__.d here']]
    });
    expect(parsed('<https://a.b/__c__>**d** (https://a.b):||e|| https://a.b/(__c__)/__d__')).toEqual({
      text: '<https://a.b/__c__>d (https://a.b):e https://a.b/(__c__)/__d__',
      parts: [['messageEntityBold', 'd'], ['messageEntitySpoiler', 'e']]
    });
    expect(parsed('__see a.com/b__-c__').parts).toEqual([['messageEntityItalic', 'see a.com/b__-c']]);
    expect(parsed('__https://a.com/b__, __c__').parts).toEqual([['messageEntityItalic', 'https://a.com/b'], ['messageEntityItalic', 'c']]);
    expect(parsed('**https://a.com/x/**/y**')).toEqual({text: 'https://a.com/x/**/y', parts: [['messageEntityBold', 'https://a.com/x/**/y']]});
  });

  test('text may end with an opening bracket', () => {
    expect(parsed('||sad :(||, **sad (** and `[` ||a|| `]`').parts).toEqual([
      ['messageEntitySpoiler', 'sad :('],
      ['messageEntityBold', 'sad ('],
      ['messageEntityCode', '['],
      ['messageEntitySpoiler', 'a'],
      ['messageEntityCode', ']']
    ]);
  });

  test('spoilers with a slash between are two, whatever they start with', () => {
    expect(parsed('||+12||/||+34||').parts).toEqual([['messageEntitySpoiler', '+12'], ['messageEntitySpoiler', '+34']]);
  });

  test('a name after a formatted one and a slash keeps its characters', () => {
    expect(parsed('**dir**/__init__.py')).toEqual({text: 'dir/__init__.py', parts: [['messageEntityBold', 'dir']]});
  });

  test.each([...LITERAL_MARKDOWN, '__tests__/__mocks__/a.ts', '(__tests__/__mocks__)'])('%s keeps its characters', (text) => {
    expect(parsed(text)).toEqual({text, parts: []});
  });

  test.each(MASKS_BEFORE_BOLD)('%s is a mask before bold text', (mask) => {
    expect(parsed(mask + '**home**')).toEqual({text: mask + 'home', parts: [['messageEntityBold', 'home']]});
  });

  test.each(BOLD_DASHES)('%s is bold', (sent, text, bold) => {
    expect(parsed(sent)).toEqual({text, parts: [['messageEntityBold', bold]]});
  });

  test('a link right behind formatting stays a link', () => {
    expect(parsed('**see**[more](https://a.b)')).toEqual({
      text: 'seemore',
      parts: [['messageEntityBold', 'see'], ['messageEntityTextUrl', 'more', 'https://a.b']]
    });
    expect(parsed('**see**[more](a.com)[here](b.com)')).toEqual({
      text: 'seemorehere',
      parts: [['messageEntityBold', 'see'], ['messageEntityTextUrl', 'more', 'a.com'], ['messageEntityTextUrl', 'here', 'b.com']]
    });
  });

  test('formatted words with a slash between', () => {
    expect(parsed('**да**/**нет** `GET`/`POST` и/~~или~~ ||a||/b')).toEqual({
      text: 'да/нет GET/POST и/или a/b',
      parts: [
        ['messageEntityBold', 'да'],
        ['messageEntityBold', 'нет'],
        ['messageEntityCode', 'GET'],
        ['messageEntityCode', 'POST'],
        ['messageEntityStrike', 'или'],
        ['messageEntitySpoiler', 'a']
      ]
    });
  });

  test('a spoiler with spaces inside is one, unless they are on all sides of its markers', () => {
    expect(parsed('||a || || b ||').parts).toEqual([['messageEntitySpoiler', 'a '], ['messageEntitySpoiler', ' b ']]);
    for(const after of ['', ' ', '.', '\nnext', ' \nnext']) {
      expect(parsed('see: || 42 ||' + after).parts).toEqual([['messageEntitySpoiler', ' 42 ']]);
    }
    expect(parsed('a || b || c; **||d||** e')).toEqual({
      text: 'a || b || c; d e',
      parts: expect.arrayContaining([['messageEntityBold', 'd'], ['messageEntitySpoiler', 'd']])
    });
    expect(parsed('a || b || c ||-5|| d')).toEqual({text: 'a || b || c -5 d', parts: [['messageEntitySpoiler', '-5']]});
    expect(parsed('a || b || c (||-d||)')).toEqual({text: 'a || b || c (-d)', parts: [['messageEntitySpoiler', '-d']]});
    expect(parsed('||a ||/||b||').parts).toEqual([['messageEntitySpoiler', 'a '], ['messageEntitySpoiler', 'b']]);
    expect(parsed('a || b ||(c)')).toEqual({text: 'a || b ||(c)', parts: []});
    expect(parsed('a || b || c ||«d»||')).toEqual({text: 'a || b || c «d»', parts: [['messageEntitySpoiler', '«d»']]});
    expect(parsed('see:\n|| 42 || next').parts).toEqual([['messageEntitySpoiler', ' 42 ']]);
    expect(parsed('**x** || b || c ||d||').parts).toEqual([['messageEntityBold', 'x'], ['messageEntitySpoiler', 'd']]);
  });

  test('a spoiler goes round the entities in its text, not round a part of one', () => {
    const link = (offset: number, length: number): MessageEntity => ({_: 'messageEntityTextUrl', offset, length, url: 'https://a.b'});
    const emoji = (offset: number): MessageEntity => ({_: 'messageEntityCustomEmoji', offset, length: 2, document_id: '1'});
    expect(formatted('see: || a title 😎 || b', [link(10, 5), emoji(16)])).toEqual({
      text: 'see: || a title 😎 || b',
      parts: [['messageEntityTextUrl', 'title', 5], ['messageEntityCustomEmoji', '😎', 2]]
    });
    expect(formatted('see: ||a title 😎||, b', [link(9, 5), emoji(15), code(21, 1)])).toEqual({
      text: 'see: a title 😎, b',
      parts: [
        ['messageEntitySpoiler', 'a title 😎', 10],
        ['messageEntityTextUrl', 'title', 5],
        ['messageEntityCustomEmoji', '😎', 2],
        ['messageEntityCode', 'b', 1]
      ]
    });
    expect(formatted('||title||', [link(2, 5)])).toEqual({
      text: 'title',
      parts: expect.arrayContaining([['messageEntitySpoiler', 'title', 5], ['messageEntityTextUrl', 'title', 5]])
    });
    expect(formatted('||Dec 25||', [{_: 'messageEntityFormattedDate', offset: 2, length: 6, date: 1, pFlags: {}}])).toEqual({
      text: 'Dec 25',
      parts: [['messageEntitySpoiler', 'Dec 25', 6]]
    });
    expect(formatted('||secret||', [code(0, 10)])).toEqual({text: '||secret||', parts: [['messageEntityCode', '||secret||', 10]]});
  });

  test('a path with `__` in it takes other markers round it', () => {
    expect(parsed('`src/__tests__/__mocks__` ||__tests__/__mocks__/a.ts||')).toEqual({
      text: 'src/__tests__/__mocks__ __tests__/__mocks__/a.ts',
      parts: [['messageEntityCode', 'src/__tests__/__mocks__'], ['messageEntitySpoiler', '__tests__/__mocks__/a.ts']]
    });
  });

  test('a spoiler hides the code in it', () => {
    const text = 'Answer: || secret one ||.';
    expect(formatted(text, [code(11, 6), code(18, 3)])).toEqual({
      text: 'Answer:  secret one .',
      parts: [['messageEntitySpoiler', ' secret one ', 12]]
    });
    expect(formatted('||a|| b', [code(6, 1)])).toEqual({
      text: 'a b',
      parts: [['messageEntitySpoiler', 'a', 1], ['messageEntityCode', 'b', 1]]
    });
  });

  test('formatting is read inside formatting, and after a marker that marks nothing', () => {
    expect(parsed('(**Winner: ||Alice|| to__d__ay, __now__**)')).toEqual({
      text: '(Winner: Alice to__d__ay, now)',
      parts: [
        ['messageEntityBold', 'Winner: Alice to__d__ay, now'],
        ['messageEntitySpoiler', 'Alice'],
        ['messageEntityItalic', 'now']
      ]
    });
    expect(formatted('(**a @me ||b|| c**) d', [{_: 'messageEntityMention', offset: 5, length: 3}, code(20, 1)])).toEqual({
      text: '(**a @me b c**) d',
      parts: [['messageEntityMention', '@me', 3], ['messageEntitySpoiler', 'b', 1], ['messageEntityCode', 'd', 1]]
    });
  });

  test.each([
    ['asterisks', '*'.repeat(40000)],
    ['pipes in bold', '** ' + '|'.repeat(40000) + ' a**'],
    ['markers in each other', '**__'.repeat(5000) + 'a' + '__**'.repeat(5000)],
    ['asterisks in bold', '**a ' + '*'.repeat(40000) + ' b**']
  ])('%s without end are read in well under a second', (_name, text) => {
    const startTime = performance.now();
    expect(parsed(text).parts.length).toBeLessThan(8);
    expect(performance.now() - startTime).toBeLessThan(500);
  });

  test('formatting goes round code written in it', () => {
    expect(parsed('**Run `npm test` now**')).toEqual({text: 'Run npm test now', parts: [
      ['messageEntityBold', 'Run '],
      ['messageEntityCode', 'npm test'],
      ['messageEntityBold', ' now']
    ]});
    expect(parsed('||**`a [b](c)` d**) e|| `').parts[0]).toEqual(['messageEntitySpoiler', 'a [b](c) d) e']);
    expect(parsed('**Run ```npm install``` now**').parts).toEqual([
      ['messageEntityBold', 'Run '],
      ['messageEntityPre', 'npm install', ''],
      ['messageEntityBold', ' now']
    ]);
  });

  test('a link\'s address closes nothing round it', () => {
    const link = '[x](https://a.com/__b__/||)';
    expect(parsed(`__${link}__`)).toEqual({
      text: 'x',
      parts: expect.arrayContaining([['messageEntityItalic', 'x'], ['messageEntityTextUrl', 'x', 'https://a.com/__b__/||']])
    });
    expect(parsed(`||see ${link} secret||`)).toEqual({
      text: 'see x secret',
      parts: [['messageEntitySpoiler', 'see x secret'], ['messageEntityTextUrl', 'x', 'https://a.com/__b__/||']]
    });
  });

  test('a link\'s text is formatted, and code is its text', () => {
    expect(parsed('[**a** ||b||](c.me)')).toEqual({
      text: 'a b',
      parts: [['messageEntityTextUrl', 'a b', 'c.me'], ['messageEntityBold', 'a'], ['messageEntitySpoiler', 'b']]
    });
    expect(parsed('[`a`](c.me)')).toEqual({text: 'a', parts: [['messageEntityTextUrl', 'a', 'c.me']]});
    expect(parsed('[a [b](c.me)](d.me)')).toEqual({text: 'a b', parts: [['messageEntityTextUrl', 'a b', 'd.me']]});
  });

  test('spoilers with nothing between are two', () => {
    expect(parsed('||one||||two||')).toEqual({text: 'onetwo', parts: [['messageEntitySpoiler', 'onetwo']]});
  });

  test('a spoiler among globs is one', () => {
    expect(parsed('**/a ||b||, **/c').parts).toEqual([['messageEntitySpoiler', 'b']]);
  });

  test('a spoiler goes round code written in it, whatever that holds', () => {
    const text = 'Result: a||[] and secret';
    expect(parsed('||Result: `a||[]` and secret||')).toEqual({text, parts: [['messageEntitySpoiler', text]]});
    expect(parsed('||Result: ```a||[]``` and secret||')).toEqual({text, parts: [['messageEntitySpoiler', text]]});
  });

  test('what follows a code block put on a line of its own keeps its formatting', () => {
    const link = (offset: number, length: number): MessageEntity => ({_: 'messageEntityTextUrl', offset, length, url: 'https://a.b'});
    expect(formatted('[x](y.me)```X``` abc d', [code(17, 3), link(21, 1)])).toEqual({
      text: 'x\nX abc d',
      parts: [['messageEntityTextUrl', 'x', 1], ['messageEntityPre', 'X', 1], ['messageEntityCode', 'abc', 3], ['messageEntityTextUrl', 'd', 1]]
    });
    expect(formatted('```js\n```\ntest:ok!', [code(15, 2)])).toEqual({
      text: 'js\ntest:ok!',
      parts: [['messageEntityPre', 'js', 2], ['messageEntityCode', 'ok', 2]]
    });
    expect(parsed('(```X```)')).toEqual({text: '(```X```)', parts: []});
  });

  test('markers in code are its text', () => {
    expect(formatted('see: || a ||b|| c ||.', [code(10, 5)])).toEqual({text: 'see:  a ||b|| c .', parts: [['messageEntitySpoiler', ' a ||b|| c ', 11]]});
    expect(formatted('a || b and ||c||', [code(0, 6)])).toEqual({
      text: 'a || b and c',
      parts: [['messageEntityCode', 'a || b', 6], ['messageEntitySpoiler', 'c', 1]]
    });
  });

  test('an entity on what stands before a marker stays on it', () => {
    expect(formatted('1+**2** 3', [italic(1, 1), code(8, 1)])).toEqual({
      text: '1+2 3',
      parts: [['messageEntityItalic', '+', 1], ['messageEntityBold', '2', 1], ['messageEntityCode', '3', 1]]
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

describe('markdown that opens and never closes', () => {
  test.each([
    ['a link\'s brackets', '['.repeat(1500) + ']('.repeat(1500)],
    ['links without their end', '[a](b'.repeat(800)],
    ['links inside a link\'s text', '[a ' + '[b](c '.repeat(700)],
    ['inline code', ' `a'.repeat(30000)],
    ['bold', ' **a'.repeat(20000)],
    ['bold after punctuation', '(**a'.repeat(20000)],
    ['bold after slashes', '/**a'.repeat(20000)],
    ['bold in brackets', '[**a'.repeat(20000)],
    ['addresses', 'https://a[b.com/'.repeat(10000)],
    ['asterisks after a space', ' ' + '*'.repeat(40001) + 'a'],
    ['code blocks', ' ```a'.repeat(20000)],
    ['code blocks on lines', '\n```a'.repeat(20000)],
    ['runs of backticks', '````\x01````'.repeat(6000) + 'x']
  ])('%s is read in well under a second', (_name, text) => {
    const startTime = performance.now();
    expect(parsed(text)).toEqual({text, parts: []});
    expect(performance.now() - startTime).toBeLessThan(500);
  });
});
