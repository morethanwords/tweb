import type {PageBlock, PageListItem, PageListOrderedItem, PageTableCell, RichText} from '@layer';
import {parsePastedMarkdown, pastedEdges, pastedMarkdownOffer} from '@components/chat/inputEditor/markdownPaste';
import findRichText from '@lib/richTextProcessor/findRichText';
import {richTextPlainText} from '@components/chat/inputEditor/richMessage';
import {shortRowsMarkdownTable} from '@/tests/fixtures/markdownTable';
import {DEFAULT_RICH_MESSAGE_LIMITS} from '@appManagers/utils/richMessage/richMessageLimits';
import growth from '@/tests/helpers/growth';

const blocks = (text: string) => parsePastedMarkdown(text)?.blocks;
const plainOf = (text: RichText) => richTextPlainText(text);
const kinds = (text: string) => blocks(text)?.map((block) => block._);
const paragraphText = (text: string) => (blocks(text)![0] as PageBlock.pageBlockParagraph).text;
const has = (text: RichText, type: RichText['_'], plain?: string) => !!findRichText(text, (piece) => (
  piece._ === type && (plain === undefined || plainOf(piece) === plain)
));
const offer = (text: string) => {
  const message = parsePastedMarkdown(text);
  return message && pastedMarkdownOffer(text, message);
};

describe('pasted Markdown, read as tdesktop reads it', () => {
  test('text longer than a rich message is not read, as tdesktop has it', () => {
    expect(parsePastedMarkdown('**a** ' + 'x'.repeat(40000))).toBeUndefined();
  });

  test('text with no Markdown is left as it is', () => {
    expect(parsePastedMarkdown('Hello, world\n\nsecond line | with a pipe')).toBeUndefined();
    expect(parsePastedMarkdown('a_b_c and 2 * 3 * 4')).toBeUndefined();
    expect(parsePastedMarkdown('<b>Ann</b>, [01.02.26 10:00]')).toBeUndefined();
    expect(parsePastedMarkdown('Remember this\n[reference]: https://example.com')).toBeUndefined();
    expect(parsePastedMarkdown('[a link](without/scheme)')).toBeUndefined();
  });

  test('headings by their level: # and a space, six at most, a line of = under one', () => {
    expect(kinds('# One\n## Two\n###### Six\n####### seven')).toEqual(['pageBlockHeading1', 'pageBlockHeading2', 'pageBlockHeading6', 'pageBlockParagraph']);
    expect(plainOf((blocks('# Learn C#')![0] as PageBlock.pageBlockHeading1).text)).toBe('Learn C#');
    expect(kinds('Title\n=====\ntext')).toEqual(['pageBlockHeading1', 'pageBlockParagraph']);
  });

  test('a line ends at a line feed, a carriage return or both', () => {
    expect(kinds('# Title\rtext\r\n# Two\ntext')).toEqual(['pageBlockHeading1', 'pageBlockParagraph', 'pageBlockHeading1', 'pageBlockParagraph']);
  });

  test('a fence is code with its language; ```code``` on one line is inline code', () => {
    expect(blocks('```js\ncode();\n  more\n```')).toEqual([
      {_: 'pageBlockPreformatted', text: {_: 'textPlain', text: 'code();\n  more'}, language: 'js'}
    ]);
    expect(has(paragraphText('```hello```'), 'textFixed', 'hello')).toBe(true);
  });

  test('a divider of three of - * _', () => {
    expect(kinds('a\n---\n***\n- - -')).toEqual(['pageBlockParagraph', 'pageBlockDivider', 'pageBlockDivider', 'pageBlockDivider']);
  });

  test('a quote: one line its text, more its blocks', () => {
    expect(blocks('> said')).toEqual([{_: 'pageBlockBlockquote', pFlags: {}, text: {_: 'textPlain', text: 'said'}, caption: {_: 'textEmpty'}}]);
    expect(((blocks('> a\n> b')![0]) as PageBlock.pageBlockBlockquoteBlocks).blocks.map((block) => block._)).toEqual(['pageBlockParagraph', 'pageBlockParagraph']);
  });

  test('a table: edge pipes may be left out, a column\'s separator a dash or more, rows as wide as the header', () => {
    const [table] = blocks('Task | Owner | Done\n-|:-:|-:\nTables | me\n- | - | -\nPipe \\| in | x | y | z') as PageBlock.pageBlockTable[];
    expect(table.rows.map((row) => row.cells.map((cell) => cell.text ? plainOf(cell.text) : ''))).toEqual([
      ['Task', 'Owner', 'Done'],
      ['Tables', 'me', ''],
      ['-', '-', '-'],
      ['Pipe | in', 'x', 'y']
    ]);
    const cells = table.rows[0].cells as PageTableCell.pageTableCell[];
    expect(cells.map((cell) => [cell.pFlags.header, cell.pFlags.align_center, cell.pFlags.align_right])).toEqual([
      [true, undefined, undefined],
      [true, true, undefined],
      [true, undefined, true]
    ]);
    expect(kinds('| a | b |\n|---|\n| 1 | 2 |')).toBeUndefined();
  });

  test('more than a message holds stays text: a table\'s rows and a list\'s items count as blocks', () => {
    // the table and its header and 498 rows: the 500 blocks a message holds
    const [largest] = blocks(shortRowsMarkdownTable(20, 498)) as PageBlock.pageBlockTable[];
    expect(largest.rows.length).toBe(499);
    expect(largest.rows.every((row) => row.cells.length === 20)).toBe(true);
    expect(parsePastedMarkdown(shortRowsMarkdownTable(2, 499))).toBeUndefined();
    expect(parsePastedMarkdown(shortRowsMarkdownTable(20, 200) + '\n\n' + shortRowsMarkdownTable(20, 300))).toBeUndefined();
    expect(parsePastedMarkdown('- *a*\n'.repeat(500))).toBeUndefined();
  });

  test('a table no wider than a message\'s, nor lists deeper than it holds', () => {
    expect(kinds(shortRowsMarkdownTable(21, 1))).toBeUndefined();
    expect(kinds(shortRowsMarkdownTable(20, 1))).toEqual(['pageBlockTable']);
    expect(parsePastedMarkdown(Array.from({length: 20}, (_, i) => ' '.repeat(i * 2) + '- *a*').join('\n'))).toBeUndefined();
  });

  test('the server\'s limits, where the field knows them', () => {
    expect(parsePastedMarkdown(shortRowsMarkdownTable(8, 1), {...DEFAULT_RICH_MESSAGE_LIMITS, maxTableColumns: 7})).toBeUndefined();
    expect(parsePastedMarkdown('*a* ' + 'x'.repeat(100), {...DEFAULT_RICH_MESSAGE_LIMITS, lengthLimit: 50})).toBeUndefined();
  });

  test('a fence of four backticks holds an example of three', () => {
    expect(blocks('````js\n```\n**not bold**\n```\n````')).toEqual([
      {_: 'pageBlockPreformatted', text: {_: 'textPlain', text: '```\n**not bold**\n```'}, language: 'js'}
    ]);
  });

  test('a badge\'s picture in its link leads where the link does', () => {
    const text = paragraphText('[![Build](https://img.test/badge.svg)](https://ci.test/build)');
    expect(findRichText(text, (piece) => piece._ === 'textUrl' && piece.url === 'https://ci.test/build' && plainOf(piece) === 'Build')).toBeTruthy();
    expect(findRichText(text, (piece) => piece._ === 'textUrl' && piece.url === 'https://img.test/badge.svg')).toBeUndefined();
  });

  test('an escaped backtick opens no code: a spoiler after it is closed', () => {
    const [, paragraph] = blocks('# H\n\\` ||hidden|| and `visible`') as PageBlock.pageBlockParagraph[];
    expect(has(paragraph.text, 'textSpoiler', 'hidden')).toBe(true);
  });

  test('a marker after an escaped backslash closes', () => {
    expect(has(paragraphText('||C:\\\\||'), 'textSpoiler', 'C:\\')).toBe(true);
  });

  test('a link\'s address in angle brackets, and a scheme only where it starts', () => {
    expect(findRichText(paragraphText('[Open](<https://example.com/docs>)'), (piece) => piece._ === 'textUrl' && piece.url === 'https://example.com/docs')).toBeTruthy();
    expect(parsePastedMarkdown('[Open](foo?go=https://example.com)')).toBeUndefined();
  });

  test('a bracket in code is no link\'s', () => {
    const text = paragraphText('[press `[`](https://example.com)');
    expect(findRichText(text, (piece) => piece._ === 'textUrl' && plainOf(piece) === 'press [')).toBeTruthy();
  });

  test('marks nested deeper than a message holds leave the paste text, never the stack run out', () => {
    expect(parsePastedMarkdown('['.repeat(2500) + 'x' + '](tg://a)'.repeat(2500))).toBeUndefined();
  });

  test('a marker in code closes nothing: the spoiler round it covers all of it', () => {
    const text = paragraphText('||Use `a||b` in the solution||');
    expect(has(text, 'textSpoiler', 'Use a||b in the solution')).toBe(true);
    expect(has(paragraphText('**a \\** b**'), 'textBold', 'a ** b')).toBe(true);
  });

  test('a link\'s text runs from the [ of its ]', () => {
    const text = paragraphText('[Update] See [docs](https://example.com)');
    expect(plainOf(text)).toBe('[Update] See docs');
    expect(findRichText(text, (piece) => piece._ === 'textUrl' && plainOf(piece) === 'docs')).toBeTruthy();
    expect(findRichText(paragraphText('[a [b] c](https://x.y)'), (piece) => piece._ === 'textUrl' && plainOf(piece) === 'a [b] c')).toBeTruthy();
  });

  test('a table ends where another block starts, as this reading has blocks', () => {
    expect(kinds('A | B\n- | -\n1 | 2\n## Input | Output | Example')).toEqual(['pageBlockTable', 'pageBlockHeading2']);
    expect(kinds('A|B\n-| -\n1|2\n  ## Title | A | B')).toEqual(['pageBlockTable', 'pageBlockHeading2']);
    expect(kinds('A|B\n-| -\n- | -\n> q | r')).toEqual(['pageBlockTable', 'pageBlockBlockquote']);
  });

  test('a table wider than a message\'s leaves the whole paste text', () => {
    expect(parsePastedMarkdown('*a*\n' + shortRowsMarkdownTable(21, 1).replace(/-\|/g, '- |'))).toBeUndefined();
  });

  test('an ordered list in another script\'s digits', () => {
    const [arabic] = blocks('٣. ثلاثة\n٤. أربعة') as PageBlock.pageBlockOrderedList[];
    expect([arabic._, arabic.start]).toEqual(['pageBlockOrderedList', 3]);
    const [persian] = blocks('۱۲. یک\n۱۳. دو') as PageBlock.pageBlockOrderedList[];
    expect(persian.start).toBe(12);
  });

  test('a link to a user stays text: a mention needs what a paste does not bring', () => {
    expect(parsePastedMarkdown('[Alice](tg://user?id=12345678)')).toBeUndefined();
    expect(has(paragraphText('[Join](tg://join?invite=abc)'), 'textUrl', 'Join')).toBe(true);
  });

  test('lists: nested by indent, an ordered one from its first number, checkboxes', () => {
    const [list] = blocks('- a\n  - b\n- c') as PageBlock.pageBlockList[];
    expect(list.items.map((item) => item._)).toEqual(['pageListItemBlocks', 'pageListItemText']);
    expect((list.items[0] as PageListItem.pageListItemBlocks).blocks.map((block) => block._)).toEqual(['pageBlockParagraph', 'pageBlockList']);

    const [ordered] = blocks('3. Three\n4. Four') as PageBlock.pageBlockOrderedList[];
    expect(ordered.start).toBe(3);
    expect(ordered.items.map((item) => plainOf((item as PageListOrderedItem.pageListOrderedItemText).text))).toEqual(['Three', 'Four']);

    const [tasks] = blocks('- [ ] to do\n- [x] done') as PageBlock.pageBlockList[];
    expect(tasks.items.map((item) => item.pFlags)).toEqual([{checkbox: true, checked: undefined}, {checkbox: true, checked: true}]);
  });

  test('a line to a paragraph, the blank lines between two of them kept', () => {
    expect(blocks('a\n\n\n**b**\nc')!.map((block) => plainOf((block as PageBlock.pageBlockParagraph).text))).toEqual(['a', '', '', 'b', 'c']);
  });

  test('inline marks, Telegram\'s: ** bold, __ and * and _ italic, ~~ strike, || spoiler, _-_ underline, ` code', () => {
    const text = paragraphText('**b** __i__ ~~s~~ ||sp|| `c` _-_u_-_ *j* _k_ ***bi***');
    expect(plainOf(text)).toBe('b i s sp c u j k bi');
    expect([
      has(text, 'textBold', 'b'), has(text, 'textItalic', 'i'), has(text, 'textStrike', 's'), has(text, 'textSpoiler', 'sp'),
      has(text, 'textFixed', 'c'), has(text, 'textUnderline', 'u'), has(text, 'textItalic', 'j'), has(text, 'textItalic', 'k'),
      has(text, 'textBold', 'bi') && has(text, 'textItalic', 'bi')
    ]).toEqual([true, true, true, true, true, true, true, true, true]);
  });

  test('** next to brackets, a marker with no closer giving way to the next', () => {
    expect(has(paragraphText('See (**important**)'), 'textBold', 'important')).toBe(true);
    expect(has(paragraphText('**a*'), 'textItalic', '*a')).toBe(true);
  });

  test('code in a spoiler or a link is its text: the spoiler stays hidden, the link leads where it did', () => {
    const spoiler = paragraphText('||`secret`||');
    expect(has(spoiler, 'textSpoiler', 'secret')).toBe(true);
    expect(has(spoiler, 'textFixed')).toBe(false);
    const link = paragraphText('[`run`](https://example.com)');
    expect(findRichText(link, (piece) => piece._ === 'textUrl' && piece.url === 'https://example.com' && plainOf(piece) === 'run')).toBeTruthy();
  });

  test('a code span is its text, and the only mark on it', () => {
    expect(has(paragraphText('`__init__` and `**x**`'), 'textFixed', '__init__')).toBe(true);
    const text = paragraphText('**run `cmd` now**');
    expect(plainOf(text)).toBe('run cmd now');
    expect(has(text, 'textFixed', 'cmd')).toBe(true);
    expect(findRichText(text, (piece) => piece._ === 'textBold' && has(piece, 'textFixed'))).toBeUndefined();
  });

  test('a link a message cannot carry stays text', () => {
    expect(parsePastedMarkdown('[Join](zoommtg://zoom.us/join) <javascript://x> [m](mailto:nobody)')).toBeUndefined();
    expect(has(paragraphText('[write](mailto:a@b.cd)'), 'textEmail', 'write')).toBe(true);
  });

  test('a mark nested in the same mark is one', () => {
    const text = paragraphText('__one *two* three__');
    expect(plainOf(text)).toBe('one two three');
    expect(has(text, 'textItalic', 'one two three')).toBe(true);
  });

  test('links with a scheme, www. or mailto:, and escapes', () => {
    const text = paragraphText('[site](https://example.com) <https://a.b> [w](www.c.d) \\*not\\*');
    expect(plainOf(text)).toBe('site https://a.b w *not*');
    expect([
      findRichText(text, (piece) => piece._ === 'textUrl' && piece.url === 'https://example.com'),
      findRichText(text, (piece) => piece._ === 'textUrl' && piece.url === 'https://www.c.d')
    ].every(Boolean)).toBe(true);
  });

  test.each([
    'https://example.com/__init__.py',
    'https://example.com/_next_/a and https://example.com/*x*/b',
    'https://github.com/a/b/blob/main/src/__tests__/x.ts',
    'example.com/_next_/static'
  ])('an address is no Markdown: %s', (text) => {
    expect(parsePastedMarkdown(text)).toBeUndefined();
  });

  test('marks around an address and next to it are read, and so are the escapes in it', () => {
    expect(plainOf(paragraphText('**see** https://a.co/__x__ and https://a.co/b\\_c'))).toBe('see https://a.co/__x__ and https://a.co/b_c');
    expect(has(paragraphText('**https://a.co/b**'), 'textBold', 'https://a.co/b')).toBe(true);
    expect(has(paragraphText('https://a.co/__x__ **bold**'), 'textBold', 'bold')).toBe(true);
  });

  test('a line of openers is read in linear time', () => {
    const lines: Record<string, (size: number) => string> = {
      '*a ': (size) => '*a '.repeat(size / 3),
      '[': (size) => '['.repeat(size - 2) + '](',
      '[a](': (size) => '[a]('.repeat(size / 4),
      '[…](x …)': (size) => '['.repeat(size / 2 - 3) + '](' + 'x '.repeat(size / 4) + ')',
      '[a](x …)': (size) => '[a](x '.repeat(size / 7) + ')'.repeat(size / 7),
      '<': (size) => '<'.repeat(size),
      '<…x …>': (size) => '<'.repeat(size / 2 - 1) + 'x '.repeat(size / 4) + '>',
      '**a ': (size) => '**a '.repeat(size / 4),
      '*x* ': (size) => '*x* '.repeat(size / 4),
      '||a `b|| ': (size) => '||a `b|| '.repeat(size / 9),
      '://a\\_': (size) => '://a\\_'.repeat(size / 6)
    };
    // * a longer text than a message holds is not read at all
    const size = 32000;
    for(const name in lines) {
      expect(lines[name](size).length, name).toBeLessThanOrEqual(size);
      expect(growth(parsePastedMarkdown, lines[name], size), name).toBeLessThan(8);
    }
  }, 60_000);
});

describe('what a plain field offers for pasted Markdown', () => {
  test('a table, a heading or a checklist takes a rich message: Premium is offered', () => {
    expect(offer('| a | b |\n|---|---|\n| 1 | 2 |')).toEqual({offer: 'premium'});
    expect(offer('# Title\ntext')).toEqual({offer: 'premium'});
    expect(offer('- [ ] to do\n- [x] done')).toEqual({offer: 'premium'});
  });

  test('a list reads the same as text: nothing is offered', () => {
    expect(offer('- one\n- two')).toBeUndefined();
  });

  test('what the field does itself when it sends the text is not offered', () => {
    expect(offer('**bold** and ~~gone~~')).toBeUndefined();
    expect(offer('[site](https://example.com)')).toBeUndefined();
  });

  test('a link the send path would read to another place is offered', () => {
    expect(offer('[example](https://example.com "Title")')).toMatchObject({
      offer: 'field',
      text: 'example',
      entities: [{_: 'messageEntityTextUrl', offset: 0, length: 7, url: 'https://example.com'}]
    });
  });

  test('an emoji the plain message marks is no formatting to offer, however it is drawn', () => {
    expect(offer('**hey** 😉')).toBeUndefined();
    expect(offer('**x** ❤')).toBeUndefined();
  });

  test('an offer is read in linear time, a long run of spaces inside included', () => {
    expect(growth(offer, (size) => '*a*' + ' '.repeat(size) + 'b', 30000)).toBeLessThan(8);
  }, 60_000);

  test('a quote applied keeps its whole lines, the paste\'s spaces round it left out', () => {
    expect(offer('  > hello\n> world  \n')).toMatchObject({offer: 'field', text: 'hello\nworld\n'});
  });

  test('a labelled address is offered as a link to it', () => {
    expect(offer('[contact](mailto:contact@example.com) *now*')).toEqual({
      offer: 'field',
      text: 'contact now',
      entities: [
        {_: 'messageEntityTextUrl', offset: 0, length: 7, url: 'mailto:contact@example.com'},
        {_: 'messageEntityItalic', offset: 8, length: 3}
      ]
    });
  });

  test('the edges are read in linear time, a long run of spaces inside included', () => {
    const spaced = (size: number) => ' *a*' + ' '.repeat(size) + 'b\t';
    expect(pastedEdges(spaced(10))).toEqual({start: {spaces: ' ', breaks: 0}, end: {spaces: '\t', breaks: 0}});
    expect(pastedEdges('\r\n\n*a*\n ')).toEqual({start: {spaces: '', breaks: 2}, end: {spaces: '', breaks: 1}});
    expect(growth(pastedEdges, spaced, 200000)).toBeLessThan(8);
  }, 60_000);

  test('formatting a plain message carries, beyond that, is offered as it would go in, the paste\'s edges kept', () => {
    expect(offer('*italic* text')).toEqual({
      offer: 'field',
      text: 'italic text',
      entities: [{_: 'messageEntityItalic', offset: 0, length: 6}]
    });
    expect(offer(' *it*\n')).toEqual({offer: 'field', text: ' it\n', entities: [{_: 'messageEntityItalic', offset: 1, length: 2}]});
    expect(offer('\r\n*it*\r')).toEqual({offer: 'field', text: '\nit\n', entities: [{_: 'messageEntityItalic', offset: 1, length: 2}]});
    const quote = offer('> quoted');
    expect(quote).toMatchObject({offer: 'field', text: 'quoted'});
    expect(quote && quote.offer === 'field' && quote.entities.map((entity) => entity._)).toEqual(['messageEntityBlockquote']);
  });
});
