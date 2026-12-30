import {readFileSync} from 'fs';
import {resolve} from 'path';
import {PageBlock, PageListItem, PageListOrderedItem, PageTableCell, RichText} from '@layer';
import inlineMarkdownToRichText from '@lib/richTextProcessor/inlineMarkdownToRichText';
import parseMarkdownToPage from '@lib/richTextProcessor/parseMarkdownToPage';
import findRichText from '@lib/richTextProcessor/findRichText';
import {MATH_MARKER_RE, decodeInlineMath} from '@helpers/math/mathMarker';
import lastItem from '@helpers/array/lastItem';
import growth from '@/tests/helpers/growth';
import {MASKS_BEFORE_BOLD} from '@/tests/helpers/markdown';
import {bold, concat, plain} from '@/tests/helpers/richText';

const tablesOf = (blocks: PageBlock[]) => blocks.filter((b): b is PageBlock.pageBlockTable => b._ === 'pageBlockTable');

describe('parseMarkdownToPage: marks that are not markup', () => {
  test.each([
    ['# Learn C#', 'Learn C#'],
    ['## F# and C# ##', 'F# and C#'],
    ['## Plain ##', 'Plain'],
    ['# a # b', 'a # b'],
    ['# ###', '###']
  ])('the heading of `%s`', (source, expected) => {
    const {blocks} = parseMarkdownToPage(source);
    expect(JSON.stringify(lastItem(blocks))).toContain(`"text":"${expected}"`);
  });

  test('a footnote inside a code sample stays the code\'s alone', () => {
    const {blocks} = parseMarkdownToPage('```\n[^1]: in code\n```');
    expect(blocks.map(({_}) => _)).toEqual(['pageBlockPreformatted']);
  });

  test.each([
    ['an indented code block', '  ~~~js\ncode\n~~~'],
    ['a code block in a list', '- ~~~js\n  code\n  ~~~'],
    ['a code block under a list item', '1. item\n\n   ~~~js\n   code\n   ~~~']
  ])('the address of a link is found after %s', (_, code) => {
    const page = JSON.stringify(parseMarkdownToPage(code + '\n\n[site][s]\n\n[s]: https://example.com/'));
    expect(page).toContain('"url":"https://example.com/"');
    expect(page).not.toContain('[s]:');
  });
});

describe('inlineMarkdownToRichText: emphasis', () => {
  test('**bold**', () => {
    expect(inlineMarkdownToRichText('**bold**')).toEqual({
      _: 'textBold',
      text: {_: 'textPlain', text: 'bold'}
    });
  });

  test('__bold with underscores__ (CommonMark bold)', () => {
    expect(inlineMarkdownToRichText('__bold__')).toEqual({
      _: 'textBold',
      text: {_: 'textPlain', text: 'bold'}
    });
  });

  test('*italic*', () => {
    expect(inlineMarkdownToRichText('*italic*')).toEqual({
      _: 'textItalic',
      text: {_: 'textPlain', text: 'italic'}
    });
  });

  test('_italic with underscores_', () => {
    expect(inlineMarkdownToRichText('_italic_')).toEqual({
      _: 'textItalic',
      text: {_: 'textPlain', text: 'italic'}
    });
  });

  test('***bold + italic*** → bold containing italic', () => {
    expect(inlineMarkdownToRichText('***bi***')).toEqual({
      _: 'textBold',
      text: {_: 'textItalic', text: {_: 'textPlain', text: 'bi'}}
    });
  });

  test('italic at either edge of bold', () => {
    const end = bold(concat(plain('a '), {_: 'textItalic', text: plain('b')}));
    const start = bold(concat({_: 'textItalic', text: plain('a')}, plain(' b')));
    expect(inlineMarkdownToRichText('**a *b***')).toEqual(end);
    expect(inlineMarkdownToRichText('***a* b**')).toEqual(start);
    expect(inlineMarkdownToRichText('**a *b*** and ***a* b**')).toEqual(concat(end, plain(' and '), start));
  });

  test.each(MASKS_BEFORE_BOLD)('keeps the mask %s before bold text', (mask) => {
    expect(inlineMarkdownToRichText(mask + '**a**')).toEqual(concat(plain(mask), bold(plain('a'))));
  });

  test('___bold + italic___ → bold containing italic', () => {
    expect(inlineMarkdownToRichText('___bi___')).toEqual({
      _: 'textBold',
      text: {_: 'textItalic', text: {_: 'textPlain', text: 'bi'}}
    });
  });

  test('~~strike~~', () => {
    expect(inlineMarkdownToRichText('~~strike~~')).toEqual({
      _: 'textStrike',
      text: {_: 'textPlain', text: 'strike'}
    });
  });

  test('`code`', () => {
    expect(inlineMarkdownToRichText('`code`')).toEqual({
      _: 'textFixed',
      text: {_: 'textPlain', text: 'code'}
    });
  });

  test('combination paragraph: bold/italic/strike/code', () => {
    const result = inlineMarkdownToRichText('**a**, *b*, ~~c~~, and `d`');
    expect(result._).toEqual('textConcat');
    const texts = (result as any).texts as RichText[];
    expect(texts.find((t) => t._ === 'textBold')).toBeTruthy();
    expect(texts.find((t) => t._ === 'textItalic')).toBeTruthy();
    expect(texts.find((t) => t._ === 'textStrike')).toBeTruthy();
    expect(texts.find((t) => t._ === 'textFixed')).toBeTruthy();
  });

  test('bold and code between punctuation', () => {
    expect(inlineMarkdownToRichText('(**374/374**)')).toEqual({_: 'textConcat', texts: [
      {_: 'textPlain', text: '('},
      {_: 'textBold', text: {_: 'textPlain', text: '374/374'}},
      {_: 'textPlain', text: ')'}
    ]});
    expect(inlineMarkdownToRichText('"`x`"')).toEqual({_: 'textConcat', texts: [
      {_: 'textPlain', text: '"'},
      {_: 'textFixed', text: {_: 'textPlain', text: 'x'}},
      {_: 'textPlain', text: '"'}
    ]});
  });

  test.each(['(**a**)', 'a **b** c', '__init__', '[k](https://a.b)', '<https://a.b>', '<div>', '\\*'])('code shows %s as written', (code) => {
    expect(inlineMarkdownToRichText('`' + code + '`')).toEqual({_: 'textFixed', text: {_: 'textPlain', text: code}});
  });

  test('bold holds code', () => {
    expect(inlineMarkdownToRichText('**a `b`**')).toEqual({_: 'textBold', text: {_: 'textConcat', texts: [
      {_: 'textPlain', text: 'a '},
      {_: 'textFixed', text: {_: 'textPlain', text: 'b'}}
    ]}});
  });

  test('a bold path', () => {
    expect(inlineMarkdownToRichText('__/usr/lib/__')).toEqual({_: 'textBold', text: {_: 'textPlain', text: '/usr/lib/'}});
  });

  test('bold that is all of a link\'s text', () => {
    expect(inlineMarkdownToRichText('[**docs**](https://example.com)')).toEqual({
      _: 'textUrl',
      text: {_: 'textBold', text: {_: 'textPlain', text: 'docs'}},
      url: 'https://example.com',
      webpage_id: 0
    });
  });

  test('snake_case is not italic', () => {
    expect(inlineMarkdownToRichText('a_b_c')).toEqual({_: 'textPlain', text: 'a_b_c'});
  });

  test('multiplication "2 * 3 * 4" is not italic', () => {
    expect(inlineMarkdownToRichText('2 * 3 * 4')).toEqual({_: 'textPlain', text: '2 * 3 * 4'});
  });
});

describe('inlineMarkdownToRichText: escapes', () => {
  test('backslash escape \\* keeps literal asterisk', () => {
    expect(inlineMarkdownToRichText('\\*not italic\\*')).toEqual({_: 'textPlain', text: '*not italic*'});
  });

  test('backslash escape \\_ keeps literal underscore', () => {
    expect(inlineMarkdownToRichText('\\_not italic\\_')).toEqual({_: 'textPlain', text: '_not italic_'});
  });

  test('backslash escape \\` keeps literal backtick', () => {
    expect(inlineMarkdownToRichText('\\`not code\\`')).toEqual({_: 'textPlain', text: '`not code`'});
  });

  test('backslash escape \\[ keeps literal bracket', () => {
    expect(inlineMarkdownToRichText('\\[not a link\\]')).toEqual({_: 'textPlain', text: '[not a link]'});
  });

  test('backslash escape \\# keeps literal hash', () => {
    expect(inlineMarkdownToRichText('\\# not a heading')).toEqual({_: 'textPlain', text: '# not a heading'});
  });
});

describe('inlineMarkdownToRichText: links and autolinks', () => {
  test('inline link [text](url)', () => {
    expect(inlineMarkdownToRichText('[Google](https://google.com)')).toEqual({
      _: 'textUrl',
      text: {_: 'textPlain', text: 'Google'},
      url: 'https://google.com',
      webpage_id: 0
    });
  });

  test('angle-bracket URL autolink', () => {
    const r = inlineMarkdownToRichText('<https://example.com/p?q=1>');
    expect(r._).toEqual('textUrl');
    expect((r as RichText.textUrl).url).toEqual('https://example.com/p?q=1');
  });

  test('angle-bracket email autolink', () => {
    const r = inlineMarkdownToRichText('<test@example.com>');
    expect(r._).toEqual('textUrl');
    expect((r as RichText.textUrl).url).toEqual('mailto:test@example.com');
  });
});

describe('inlineMarkdownToRichText: HTML', () => {
  test('HTML comment is removed', () => {
    expect(inlineMarkdownToRichText('a <!-- hidden --> b')).toEqual({_: 'textPlain', text: 'a  b'});
  });

  test('<br> becomes newline', () => {
    const r = inlineMarkdownToRichText('line1<br>line2');
    expect(r).toEqual({_: 'textPlain', text: 'line1\nline2'});
  });

  test('<sub>, <sup>, <mark> become textSubscript / textSuperscript / textMarked', () => {
    expect(inlineMarkdownToRichText('H<sub>2</sub>O')).toEqual({
      _: 'textConcat',
      texts: [
        {_: 'textPlain', text: 'H'},
        {_: 'textSubscript', text: {_: 'textPlain', text: '2'}},
        {_: 'textPlain', text: 'O'}
      ]
    });
    expect(inlineMarkdownToRichText('mc<sup>2</sup>')).toEqual({
      _: 'textConcat',
      texts: [
        {_: 'textPlain', text: 'mc'},
        {_: 'textSuperscript', text: {_: 'textPlain', text: '2'}}
      ]
    });
    expect(inlineMarkdownToRichText('<mark>hi</mark>')).toEqual({
      _: 'textMarked',
      text: {_: 'textPlain', text: 'hi'}
    });
  });

  test('other inline HTML tags are stripped', () => {
    expect(inlineMarkdownToRichText('a<span>b</span>c')).toEqual({_: 'textPlain', text: 'abc'});
  });

  test('<b>/<strong> → bold', () => {
    expect(inlineMarkdownToRichText('<strong>hi</strong>')).toEqual({_: 'textBold', text: {_: 'textPlain', text: 'hi'}});
    expect(inlineMarkdownToRichText('<b>hi</b>')).toEqual({_: 'textBold', text: {_: 'textPlain', text: 'hi'}});
  });

  test('<i>/<em> → italic', () => {
    expect(inlineMarkdownToRichText('<em>hi</em>')).toEqual({_: 'textItalic', text: {_: 'textPlain', text: 'hi'}});
    expect(inlineMarkdownToRichText('<i>hi</i>')).toEqual({_: 'textItalic', text: {_: 'textPlain', text: 'hi'}});
  });

  test('<u> → underline', () => {
    expect(inlineMarkdownToRichText('<u>hi</u>')).toEqual({_: 'textUnderline', text: {_: 'textPlain', text: 'hi'}});
  });

  test('<s>/<del>/<strike> → strike', () => {
    expect(inlineMarkdownToRichText('<s>hi</s>')).toEqual({_: 'textStrike', text: {_: 'textPlain', text: 'hi'}});
    expect(inlineMarkdownToRichText('<del>hi</del>')).toEqual({_: 'textStrike', text: {_: 'textPlain', text: 'hi'}});
  });

  test('formatting tag with inner content around plain text', () => {
    const r = inlineMarkdownToRichText('a <strong>bold</strong> b');
    expect(r._).toEqual('textConcat');
    const texts = (r as RichText.textConcat).texts;
    expect(texts.some((t) => t._ === 'textBold')).toBe(true);
  });

  test('container tags <div>/<p> are still stripped to their text', () => {
    expect(inlineMarkdownToRichText('<div><p>x</p></div>')).toEqual({_: 'textPlain', text: 'x'});
  });
});

describe('parseMarkdownToPage: <details> blocks', () => {
  test('<details><summary> → pageBlockDetails with title and recursively-parsed blocks', () => {
    const page = parseMarkdownToPage('<details>\n  <summary>More info</summary>\n\n  Hidden **content** here.\n</details>');
    const details = page.blocks.find((b): b is PageBlock.pageBlockDetails => b._ === 'pageBlockDetails');
    expect(details).toBeTruthy();
    expect(details!.pFlags.open).toBeFalsy();
    expect(JSON.stringify(details!.title)).toContain('More info');
    expect(details!.blocks.some((b) => b._ === 'pageBlockParagraph')).toBe(true);
    expect(JSON.stringify(details!.blocks)).toContain('textBold');
  });

  test('raw <details>/<summary> tags never leak as literal text', () => {
    const page = parseMarkdownToPage('Before.\n\n<details>\n<summary>S</summary>\nBody.\n</details>\n\nAfter.');
    const flat = JSON.stringify(page.blocks);
    expect(flat).not.toContain('<details');
    expect(flat).not.toContain('<summary');
    expect(page.blocks.some((b) => b._ === 'pageBlockDetails')).toBe(true);
  });

  test('single-line <details>…</details> does not swallow following content', () => {
    const page = parseMarkdownToPage('<details><summary>S</summary>Body text</details>\n\nAfter paragraph.');
    expect(page.blocks.some((b) => b._ === 'pageBlockDetails')).toBe(true);
    expect(page.blocks.some((b) => b._ === 'pageBlockParagraph' &&
      JSON.stringify((b as PageBlock.pageBlockParagraph).text).includes('After paragraph'))).toBe(true);
    expect(JSON.stringify(page.blocks)).not.toContain('</details');
  });
});

function expectBlockType(block: PageBlock, type: string) {
  expect(block._).toEqual(type);
}

describe('parseMarkdownToPage: blocks', () => {
  test('empty input → page with no blocks', () => {
    const page = parseMarkdownToPage('');
    expect(page._).toEqual('page');
    expect(page.blocks).toEqual([]);
    expect(page.photos).toEqual([]);
    expect(page.documents).toEqual([]);
  });

  test('single paragraph', () => {
    const page = parseMarkdownToPage('hello world');
    expect(page.blocks.length).toEqual(1);
    expectBlockType(page.blocks[0], 'pageBlockParagraph');
  });

  test('ATX h1 → Title (first), h2 → Header, h3+ → Subheader (with anchors before non-title headings)', () => {
    const page = parseMarkdownToPage('# T\n\n## H\n\n### S\n\n#### S2\n\n##### S3\n\n###### S4');
    const types = page.blocks.map((b) => b._);
    expect(types).toEqual([
      'pageBlockTitle',
      'pageBlockAnchor', 'pageBlockHeader',
      'pageBlockAnchor', 'pageBlockSubheader',
      'pageBlockAnchor', 'pageBlockSubheader',
      'pageBlockAnchor', 'pageBlockSubheader',
      'pageBlockAnchor', 'pageBlockSubheader'
    ]);
  });

  test('headings carry headingLevel 2-6 (Title has none)', () => {
    const page = parseMarkdownToPage('# T\n\n## H2\n\n### H3\n\n#### H4\n\n##### H5\n\n###### H6');
    const headings = page.blocks.filter((b) => b._ !== 'pageBlockAnchor');
    expect((headings[0] as any).headingLevel).toBeUndefined();
    expect((headings[1] as any).headingLevel).toEqual(2);
    expect((headings[2] as any).headingLevel).toEqual(3);
    expect((headings[3] as any).headingLevel).toEqual(4);
    expect((headings[4] as any).headingLevel).toEqual(5);
    expect((headings[5] as any).headingLevel).toEqual(6);
  });

  test('subsequent h1 carries headingLevel 1', () => {
    const page = parseMarkdownToPage('# T1\n\n# T2');
    const headings = page.blocks.filter((b) => b._ !== 'pageBlockAnchor');
    expect((headings[0] as any).headingLevel).toBeUndefined();
    expect((headings[1] as any).headingLevel).toEqual(1);
  });

  test('second h1 becomes Header (with preceding Anchor)', () => {
    const page = parseMarkdownToPage('# T1\n\n# T2');
    expectBlockType(page.blocks[0], 'pageBlockTitle');
    expectBlockType(page.blocks[1], 'pageBlockAnchor');
    expectBlockType(page.blocks[2], 'pageBlockHeader');
    expect((page.blocks[1] as PageBlock.pageBlockAnchor).name).toEqual('t2');
  });

  test('heading anchors use slugified heading text', () => {
    const page = parseMarkdownToPage('## Definition Lists (renderer-dependent)');
    expectBlockType(page.blocks[0], 'pageBlockAnchor');
    expect((page.blocks[0] as PageBlock.pageBlockAnchor).name).toEqual('definition-lists-renderer-dependent');
  });

  test('blockquote across multiple lines', () => {
    const page = parseMarkdownToPage('> a\n> b');
    expect(page.blocks.length).toEqual(1);
    const block = page.blocks[0] as PageBlock.pageBlockBlockquote;
    expect(block._).toEqual('pageBlockBlockquote');
    expect(block.caption).toEqual({_: 'textEmpty'});
    expect(block.text).toEqual({_: 'textPlain', text: 'a\nb'});
  });

  test('blockquote with inline formatting', () => {
    const page = parseMarkdownToPage('> Quote with **bold** and *italic*.');
    const block = page.blocks[0] as PageBlock.pageBlockBlockquote;
    expect(block._).toEqual('pageBlockBlockquote');
    expect(block.text._).toEqual('textConcat');
  });

  test('blockquote with block-level content → pageBlockBlockquoteBlocks with child blocks', () => {
    const page = parseMarkdownToPage('> Intro paragraph.\n>\n> - one\n> - two');
    expect(page.blocks.length).toEqual(1);
    const block = page.blocks[0] as PageBlock.pageBlockBlockquoteBlocks;
    expect(block._).toEqual('pageBlockBlockquoteBlocks');
    expect(block.blocks.map((b) => b._)).toEqual(['pageBlockParagraph', 'pageBlockList']);
  });

  test('nested blockquote (> >) becomes a pageBlockBlockquote inside the outer blocks', () => {
    const page = parseMarkdownToPage('> outer\n>\n> > inner');
    const block = page.blocks[0] as PageBlock.pageBlockBlockquoteBlocks;
    expect(block._).toEqual('pageBlockBlockquoteBlocks');
    expect(block.blocks[0]._).toEqual('pageBlockParagraph');
    const inner = block.blocks[1] as PageBlock.pageBlockBlockquote;
    expect(inner._).toEqual('pageBlockBlockquote');
    expect(inner.text).toEqual({_: 'textPlain', text: 'inner'});
  });

  test('nested blockquote without a space (>>) also nests', () => {
    const page = parseMarkdownToPage('> outer\n>\n>> inner');
    const block = page.blocks[0] as PageBlock.pageBlockBlockquoteBlocks;
    expect(block._).toEqual('pageBlockBlockquoteBlocks');
    expect(block.blocks[1]._).toEqual('pageBlockBlockquote');
  });

  test('blockquote internal blank line splits into multiple paragraphs (blocks variant)', () => {
    const page = parseMarkdownToPage('> first\n>\n> second');
    const block = page.blocks[0] as PageBlock.pageBlockBlockquoteBlocks;
    expect(block._).toEqual('pageBlockBlockquoteBlocks');
    expect(block.blocks.map((b) => b._)).toEqual(['pageBlockParagraph', 'pageBlockParagraph']);
  });

  test('blockquote with a fenced code block keeps it as a preformatted child', () => {
    const page = parseMarkdownToPage('> text\n>\n> ```js\n> console.log(1);\n> ```');
    const block = page.blocks[0] as PageBlock.pageBlockBlockquoteBlocks;
    expect(block._).toEqual('pageBlockBlockquoteBlocks');
    const pre = block.blocks.find((b): b is PageBlock.pageBlockPreformatted => b._ === 'pageBlockPreformatted');
    expect(pre).toBeTruthy();
    expect(pre!.language).toEqual('js');
    expect(pre!.text).toEqual({_: 'textPlain', text: 'console.log(1);'});
  });

  test('trailing “— Author” attribution becomes the blockquote caption', () => {
    const page = parseMarkdownToPage('> Some wise words.\n>\n> — Author Name');
    const block = page.blocks[0] as PageBlock.pageBlockBlockquote;
    expect(block._).toEqual('pageBlockBlockquote');
    expect(block.text).toEqual({_: 'textPlain', text: 'Some wise words.'});
    expect(block.caption).toEqual({_: 'textPlain', text: 'Author Name'});
  });

  test('attribution on the blocks variant sets caption and keeps the body blocks', () => {
    const page = parseMarkdownToPage('> Quote:\n>\n> - a\n> - b\n>\n> — Author Name');
    const block = page.blocks[0] as PageBlock.pageBlockBlockquoteBlocks;
    expect(block._).toEqual('pageBlockBlockquoteBlocks');
    expect(block.blocks.map((b) => b._)).toEqual(['pageBlockParagraph', 'pageBlockList']);
    expect(block.caption).toEqual({_: 'textPlain', text: 'Author Name'});
  });

  test('a lone dash line is NOT treated as an attribution (kept as body text)', () => {
    const page = parseMarkdownToPage('> — just a dash quote');
    const block = page.blocks[0] as PageBlock.pageBlockBlockquote;
    expect(block._).toEqual('pageBlockBlockquote');
    expect(block.caption).toEqual({_: 'textEmpty'});
    expect(block.text).toEqual({_: 'textPlain', text: '— just a dash quote'});
  });

  test('unordered list with - * + • markers (separated by blank lines)', () => {
    const page = parseMarkdownToPage('- a\n- b\n\n* c\n* d\n\n+ e\n+ f\n\n• g\n• h');
    expect(page.blocks.length).toEqual(4);
    page.blocks.forEach((b) => expectBlockType(b, 'pageBlockList'));
  });

  test('ordered list with literal numbers (no trailing dot — renderer adds it)', () => {
    const page = parseMarkdownToPage('1. a\n2. b\n3. c');
    const block = page.blocks[0] as PageBlock.pageBlockOrderedList;
    expect(block._).toEqual('pageBlockOrderedList');
    expect(block.items.length).toEqual(3);
    expect((block.items[0] as any).num).toEqual('1');
    expect((block.items[2] as any).num).toEqual('3');
  });

  test('nested unordered list under unordered item', () => {
    const page = parseMarkdownToPage('- A\n  - sub a1\n  - sub a2\n- B');
    const block = page.blocks[0] as PageBlock.pageBlockList;
    expect(block._).toEqual('pageBlockList');
    expect(block.items.length).toEqual(2);
    const first = block.items[0];
    expect(first._).toEqual('pageListItemBlocks');
    const blocks = (first as PageListItem.pageListItemBlocks).blocks;
    expect(blocks.length).toEqual(2);
    expectBlockType(blocks[0], 'pageBlockParagraph');
    expectBlockType(blocks[1], 'pageBlockList');
    expect((blocks[1] as PageBlock.pageBlockList).items.length).toEqual(2);
    expect(block.items[1]._).toEqual('pageListItemText');
  });

  test('nested ordered list under unordered item', () => {
    const page = parseMarkdownToPage('- A\n  1. sub1\n  2. sub2\n- B');
    const block = page.blocks[0] as PageBlock.pageBlockList;
    const first = block.items[0] as PageListItem.pageListItemBlocks;
    expect(first._).toEqual('pageListItemBlocks');
    expectBlockType(first.blocks[1], 'pageBlockOrderedList');
  });

  test('fenced code block with language', () => {
    const page = parseMarkdownToPage('```js\nlet a = 1;\nlet b = 2;\n```');
    const block = page.blocks[0] as PageBlock.pageBlockPreformatted;
    expect(block._).toEqual('pageBlockPreformatted');
    expect(block.language).toEqual('js');
    expect(block.text).toEqual({_: 'textPlain', text: 'let a = 1;\nlet b = 2;'});
  });

  test('fenced code block without language', () => {
    const page = parseMarkdownToPage('```\nplain code\n```');
    const block = page.blocks[0] as PageBlock.pageBlockPreformatted;
    expect(block._).toEqual('pageBlockPreformatted');
    expect(block.language).toEqual('');
    expect(block.text).toEqual({_: 'textPlain', text: 'plain code'});
  });

  test('indented code block (4-space prefix)', () => {
    const page = parseMarkdownToPage('para\n\n    indented line 1\n    indented line 2\n\nafter');
    expect(page.blocks.length).toEqual(3);
    expectBlockType(page.blocks[0], 'pageBlockParagraph');
    const code = page.blocks[1] as PageBlock.pageBlockPreformatted;
    expect(code._).toEqual('pageBlockPreformatted');
    expect(code.text).toEqual({_: 'textPlain', text: 'indented line 1\nindented line 2'});
    expectBlockType(page.blocks[2], 'pageBlockParagraph');
  });

  test('dividers --- *** ___', () => {
    const page = parseMarkdownToPage('a\n\n---\n\nb\n\n***\n\nc\n\n___\n\nd');
    const types = page.blocks.map((b) => b._);
    expect(types).toEqual([
      'pageBlockParagraph',
      'pageBlockDivider',
      'pageBlockParagraph',
      'pageBlockDivider',
      'pageBlockParagraph',
      'pageBlockDivider',
      'pageBlockParagraph'
    ]);
  });

  test('reference-style link definition is skipped (not rendered)', () => {
    const page = parseMarkdownToPage('Para.\n\n[search]: https://duckduckgo.com "DuckDuckGo"\n\nMore.');
    const types = page.blocks.map((b) => b._);
    expect(types).toEqual(['pageBlockParagraph', 'pageBlockParagraph']);
  });

  test('reference-style link [text][id] resolves to URL', () => {
    const page = parseMarkdownToPage('Click [here][s].\n\n[s]: https://example.com');
    const block = page.blocks[0] as PageBlock.pageBlockParagraph;
    const stringified = JSON.stringify(block.text);
    expect(stringified).toMatch(/textUrl/);
    expect(stringified).toMatch(/example\.com/);
  });

  test('GFM table → pageBlockTable with header cells', () => {
    const md = '| A | B | C |\n| --- | :---: | ---: |\n| 1 | 2 | 3 |\n| **a** | b | c |';
    const page = parseMarkdownToPage(md);
    expect(page.blocks.length).toEqual(1);
    const t = page.blocks[0] as PageBlock.pageBlockTable;
    expect(t._).toEqual('pageBlockTable');
    expect(t.rows.length).toEqual(3);
    expect(t.rows[0].cells.length).toEqual(3);
    expect((t.rows[0].cells[0] as PageTableCell.pageTableCell).pFlags.header).toBe(true);
    expect((t.rows[0].cells[1] as PageTableCell.pageTableCell).pFlags.align_center).toBe(true);
    expect((t.rows[0].cells[2] as PageTableCell.pageTableCell).pFlags.align_right).toBe(true);
    expect((t.rows[2].cells[0] as PageTableCell.pageTableCell).pFlags.header).toBeUndefined();
  });

  test('table cells parse inline markdown (bold, code, link)', () => {
    const md = '| A | B |\n| --- | --- |\n| **bold** | `code` |\n| [link](https://x) | ~~s~~ |';
    const page = parseMarkdownToPage(md);
    const t = page.blocks[0] as PageBlock.pageBlockTable;
    const flat = JSON.stringify(t);
    expect(flat).toMatch(/textBold/);
    expect(flat).toMatch(/textFixed/);
    expect(flat).toMatch(/textUrl/);
    expect(flat).toMatch(/textStrike/);
  });

  test('task list items carry native checkbox/checked pFlags and keep clean text (no ☑/☐ glyph)', () => {
    const page = parseMarkdownToPage('- [x] done\n- [ ] todo');
    const list = page.blocks[0] as PageBlock.pageBlockList;
    const [done, todo] = list.items as PageListItem.pageListItemText[];
    expect(done.pFlags.checkbox).toBe(true);
    expect(done.pFlags.checked).toBe(true);
    expect(todo.pFlags.checkbox).toBe(true);
    expect(todo.pFlags.checked).toBeUndefined();
    expect(done.text).toEqual({_: 'textPlain', text: 'done'});
    expect(todo.text).toEqual({_: 'textPlain', text: 'todo'});
    expect(JSON.stringify(list)).not.toMatch(/☑|☐/);
  });

  test('footnote reference [^id] becomes textSuperscript and definitions render at end', () => {
    const md = 'See note.[^a]\n\nMore text.[^b]\n\n[^a]: First note.\n[^b]: Second note with **bold**.';
    const page = parseMarkdownToPage(md);
    const flat = JSON.stringify(page.blocks);
    const p0 = JSON.stringify((page.blocks[0] as PageBlock.pageBlockParagraph).text);
    const p1 = JSON.stringify((page.blocks[1] as PageBlock.pageBlockParagraph).text);
    expect(p0).toMatch(/textSuperscript[^}]*"text":"1"/);
    expect(p1).toMatch(/textSuperscript[^}]*"text":"2"/);
    expect(flat).not.toContain('"text":"a"');
    const headers = page.blocks.filter((b) => b._ === 'pageBlockHeader' &&
      JSON.stringify((b as PageBlock.pageBlockHeader).text).includes('Footnotes'));
    expect(headers.length).toEqual(1);
    expect(flat).toMatch(/First note/);
    expect(flat).toMatch(/Second note/);
    expect(flat).toMatch(/textBold.*"text":"bold"/);
  });

  test('block math $$...$$ → pageBlockPreformatted with language "math"', () => {
    const page = parseMarkdownToPage('$$\nx^2 + y^2 = z^2\n$$');
    const block = page.blocks[0] as PageBlock.pageBlockPreformatted;
    expect(block._).toEqual('pageBlockPreformatted');
    expect(block.language).toEqual('math');
    expect(block.text).toEqual({_: 'textPlain', text: 'x^2 + y^2 = z^2'});
  });

  test('inline math $X$ → base64 math marker carrying the raw LaTeX source', () => {
    const page = parseMarkdownToPage('Pythagoras: $a^2 + b^2 = c^2$.');
    const text = (page.blocks[0] as PageBlock.pageBlockParagraph).text;
    expect(richTextToPlain(text)).not.toMatch(/a\^2/);
    expect(decodeFirstInlineMath(text)).toEqual('a^2 + b^2 = c^2');
  });

  test('inline math source survives markdown special chars (underscores, backslashes)', () => {
    const page = parseMarkdownToPage('Sum: $\\sum_{i=1}^{n} a_i$ end.');
    const text = (page.blocks[0] as PageBlock.pageBlockParagraph).text;
    expect(decodeFirstInlineMath(text)).toEqual('\\sum_{i=1}^{n} a_i');
  });

  test('definition list: term + : definition lines', () => {
    const page = parseMarkdownToPage('Term\n: First definition\n: Second definition');
    expect(page.blocks.length).toEqual(3);
    expect(page.blocks[0]._).toEqual('pageBlockParagraph');
    const para = page.blocks[0] as PageBlock.pageBlockParagraph;
    expect(para.text._).toEqual('textBold');
    expect(page.blocks[1]._).toEqual('pageBlockBlockquote');
    expect(page.blocks[2]._).toEqual('pageBlockBlockquote');
  });

  test('multi-line HTML comment is stripped before parsing', () => {
    const page = parseMarkdownToPage('Before.\n\n<!--\nthis is\nhidden\n-->\n\nAfter.');
    const types = page.blocks.map((b) => b._);
    expect(types).toEqual(['pageBlockParagraph', 'pageBlockParagraph']);
  });

  test('standalone bold line is a paragraph (not a header)', () => {
    const page = parseMarkdownToPage('intro\n\n**Section**\n\ncontent');
    expect(page.blocks.length).toEqual(3);
    page.blocks.forEach((b) => expectBlockType(b, 'pageBlockParagraph'));
  });

  test('page meta: pFlags empty, photos/documents empty, url passed', () => {
    const page = parseMarkdownToPage('text', 'https://example.com/x');
    expect(page.url).toEqual('https://example.com/x');
    expect(page.pFlags).toEqual({});
    expect(page.photos).toEqual([]);
    expect(page.documents).toEqual([]);
    expect(page.views).toBeUndefined();
  });
});

describe('parseMarkdownToPage: markdown-example.md fixture', () => {
  const raw = readFileSync(resolve(__dirname, 'markdown-example.md'), 'utf-8');
  const page = parseMarkdownToPage(raw, 'https://example.com/markdown-example');

  test('first block is Title with the document heading', () => {
    expectBlockType(page.blocks[0], 'pageBlockTitle');
    const title = page.blocks[0] as PageBlock.pageBlockTitle;
    expect(title.text).toEqual({_: 'textPlain', text: 'Markdown Display Test File'});
  });

  test('contains expected block types', () => {
    const types = new Set(page.blocks.map((b) => b._));
    expect(types.has('pageBlockTitle')).toBe(true);
    expect(types.has('pageBlockHeader')).toBe(true);
    expect(types.has('pageBlockSubheader')).toBe(true);
    expect(types.has('pageBlockParagraph')).toBe(true);
    expect(types.has('pageBlockBlockquote')).toBe(true);
    expect(types.has('pageBlockList')).toBe(true);
    expect(types.has('pageBlockOrderedList')).toBe(true);
    expect(types.has('pageBlockPreformatted')).toBe(true);
    expect(types.has('pageBlockDivider')).toBe(true);
    expect(types.has('pageBlockTable')).toBe(true);
  });

  test('reference-style link [Search Engine][search] resolves to duckduckgo URL', () => {
    const flat = JSON.stringify(page.blocks);
    expect(flat).toMatch(/"url":"https:\/\/duckduckgo\.com"/);
    expect(flat).toMatch(/"text":"Search Engine"/);
  });

  test('contains GFM tables (header + alignment + data)', () => {
    const tables = tablesOf(page.blocks);
    expect(tables.length).toBeGreaterThanOrEqual(2);
    const alignment = tables[1];
    expect((alignment.rows[0].cells[1] as PageTableCell.pageTableCell).pFlags.align_center).toBe(true);
    expect((alignment.rows[0].cells[2] as PageTableCell.pageTableCell).pFlags.align_right).toBe(true);
  });

  test('task list items carry native checkbox/checked pFlags with clean text (no ☑/☐ glyph)', () => {
    const flat = JSON.stringify(page.blocks);
    expect(flat).not.toMatch(/☑|☐/);
    expect(flat).toMatch(/"checkbox":true/);
    expect(flat).toMatch(/"checked":true/);
    expect(flat).toMatch(/Completed task/);
    expect(flat).toMatch(/Incomplete task/);
  });

  test('footnote definitions are appended at end, separated by a divider', () => {
    const lastFew = page.blocks.slice(-6);
    expect(lastFew.some((b) => b._ === 'pageBlockDivider')).toBe(true);
    expect(page.blocks.some((b) => b._ === 'pageBlockAnchor' && (b as PageBlock.pageBlockAnchor).name === 'fn-1')).toBe(true);
    expect(lastFew.some((b) => b._ === 'pageBlockHeader' &&
      JSON.stringify((b as PageBlock.pageBlockHeader).text).includes('Footnotes'))).toBe(false);
    const flat = JSON.stringify(page.blocks);
    expect(flat).toMatch(/footnote number one/);
    expect(flat).toMatch(/longer footnote/);
  });

  test('inline footnote references rendered as sequential numbers, not raw ids', () => {
    const flat = JSON.stringify(page.blocks);
    expect(flat).toMatch(/textSuperscript[^}]*"text":"1"/);
    expect(flat).toMatch(/textSuperscript[^}]*"text":"2"/);
    expect(flat).not.toContain('"text":"long-note"');
  });

  test('inline math $X$ → decoded math marker in paragraph', () => {
    const mathParagraphs = page.blocks.filter((b): b is PageBlock.pageBlockParagraph =>
      b._ === 'pageBlockParagraph' && decodeFirstInlineMath((b as PageBlock.pageBlockParagraph).text) !== undefined);
    expect(mathParagraphs.length).toBeGreaterThan(0);
    expect(mathParagraphs.some((p) => decodeFirstInlineMath(p.text) === 'a^2 + b^2 = c^2')).toBe(true);
  });

  test('block math $$...$$ → pageBlockPreformatted with language "math"', () => {
    const mathBlocks = page.blocks.filter((b): b is PageBlock.pageBlockPreformatted =>
      b._ === 'pageBlockPreformatted' && (b as PageBlock.pageBlockPreformatted).language === 'math');
    expect(mathBlocks.length).toEqual(1);
    expect(JSON.stringify(mathBlocks[0].text)).toMatch(/int_0\^1/);
  });

  test('definition list term renders as bold paragraph + blockquoted definitions', () => {
    const blockTexts = page.blocks.map((b) => JSON.stringify(b));
    const term1 = blockTexts.findIndex((s) => s.includes('"text":"Term 1"'));
    expect(term1).toBeGreaterThan(0);
    expect(blockTexts[term1]).toMatch(/textBold/);
    expect(page.blocks[term1 + 1]._).toEqual('pageBlockBlockquote');
  });

  test('reference-style link definition is not rendered as a paragraph', () => {
    const stringified = JSON.stringify(page.blocks);
    expect(stringified).not.toMatch(/duckduckgo\.com.*DuckDuckGo/);
  });

  test('contains a fenced javascript code block with greet function', () => {
    const jsBlocks = page.blocks.filter((b): b is PageBlock.pageBlockPreformatted =>
      b._ === 'pageBlockPreformatted' && (b as PageBlock.pageBlockPreformatted).language === 'javascript');
    expect(jsBlocks.length).toEqual(1);
    expect(JSON.stringify(jsBlocks[0].text)).toMatch(/greet/);
  });

  test('contains a fenced python code block with fib function', () => {
    const pyBlocks = page.blocks.filter((b): b is PageBlock.pageBlockPreformatted =>
      b._ === 'pageBlockPreformatted' && (b as PageBlock.pageBlockPreformatted).language === 'python');
    expect(pyBlocks.length).toEqual(1);
    expect(JSON.stringify(pyBlocks[0].text)).toMatch(/fib/);
  });

  test('contains an indented code block', () => {
    const indented = page.blocks.filter((b): b is PageBlock.pageBlockPreformatted =>
      b._ === 'pageBlockPreformatted' && (b as PageBlock.pageBlockPreformatted).language === '' &&
      JSON.stringify((b as PageBlock.pageBlockPreformatted).text).includes('indented code block'));
    expect(indented.length).toBeGreaterThanOrEqual(1);
  });

  test('all top-level dividers are rendered (--- *** ___)', () => {
    const dividers = page.blocks.filter((b) => b._ === 'pageBlockDivider');
    expect(dividers.length).toBeGreaterThanOrEqual(4);
  });

  test('escape characters render literally (no markdown applied)', () => {
    const stringified = JSON.stringify(page.blocks);
    expect(stringified).toMatch(/\\\*not italic\\\*|\*not italic\*/);
  });

  test('autolink <URL> becomes a textUrl', () => {
    const stringified = JSON.stringify(page.blocks);
    expect(stringified).toMatch(/textUrl[^}]*example\.com\/path\?query=1&lang=en/);
  });

  test('blockquote with inline formatting parses', () => {
    const quotes = page.blocks.filter((b) => b._ === 'pageBlockBlockquote');
    expect(quotes.length).toBeGreaterThanOrEqual(3);
    const formatted = quotes.find((q) => JSON.stringify(q).includes('textBold'));
    expect(formatted).toBeTruthy();
  });

  test('h1 inside body becomes Header (first H1 already used as Title)', () => {
    const h1Inside = page.blocks.find((b, idx) =>
      idx > 0 && b._ === 'pageBlockHeader' &&
      JSON.stringify((b as PageBlock.pageBlockHeader).text).includes('H1 Heading'));
    expect(h1Inside).toBeTruthy();
  });

  test('every list block has at least one item', () => {
    const lists = page.blocks.filter((b) => b._ === 'pageBlockList' || b._ === 'pageBlockOrderedList');
    expect(lists.length).toBeGreaterThan(0);
    lists.forEach((l) => {
      const items = (l as PageBlock.pageBlockList | PageBlock.pageBlockOrderedList).items;
      expect(items.length).toBeGreaterThan(0);
    });
  });

  test('total block count is reasonable for the example file', () => {
    expect(page.blocks.length).toBeGreaterThan(20);
  });
});

function richTextToPlain(rt: RichText): string {
  if(!rt) return '';
  switch(rt._) {
    case 'textEmpty': return '';
    case 'textPlain': return rt.text;
    case 'textConcat': return rt.texts.map(richTextToPlain).join('');
    default: return richTextToPlain((rt as any).text);
  }
}

function decodeFirstInlineMath(rt: RichText): string | undefined {
  const s = richTextToPlain(rt);
  MATH_MARKER_RE.lastIndex = 0;
  const m = MATH_MARKER_RE.exec(s);
  return m ? decodeInlineMath(m[1]) : undefined;
}

function hasLeakedChars(s: string): boolean {
  return /[\x00-\x08\x0B\x0C\x0E-\x1F-]/.test(s);
}

const findNode = (rt: RichText, type: string) => findRichText(rt, (text) => text._ === type);

describe('regression: parseMarkdownToPage never hangs on unconsumed block-start lines', () => {
  test('a pipe-wrapped line that is not a GFM table renders as a paragraph (no infinite loop)', () => {
    const page = parseMarkdownToPage('| a | b |');
    expect(page.blocks.length).toBeGreaterThan(0);
    expect(page.blocks.some((b) => b._ === 'pageBlockParagraph')).toBe(true);
  });

  test('pipe line surrounded by real content', () => {
    const page = parseMarkdownToPage('intro\n\n| x | y |\n\nmore');
    const paras = page.blocks.filter((b) => b._ === 'pageBlockParagraph');
    expect(paras.length).toBe(3);
  });

  test('a second separator row inside a table body does not hang', () => {
    const page = parseMarkdownToPage('| h |\n| --- |\n| d |\n| --- |\n| e |');
    expect(page.blocks.length).toBeGreaterThan(0);
    expect(page.blocks.some((b) => b._ === 'pageBlockTable')).toBe(true);
  });

  test('a stray pipe line before a definition list does not hang', () => {
    const page = parseMarkdownToPage('| x |\n: def');
    expect(page.blocks.length).toBeGreaterThan(0);
  });
});

describe('regression: inlineMarkdownToRichText escapes inside emphasis', () => {
  test('escaped parens inside *italic* keep the italic and drop the backslashes', () => {
    expect(inlineMarkdownToRichText('*see \\(note\\)*')).toEqual({
      _: 'textItalic',
      text: {_: 'textPlain', text: 'see (note)'}
    });
  });

  test('escaped asterisk inside *italic* renders a literal asterisk', () => {
    expect(inlineMarkdownToRichText('*a\\*b*')).toEqual({
      _: 'textItalic',
      text: {_: 'textPlain', text: 'a*b'}
    });
  });

  test('escaped char inside **bold**', () => {
    expect(inlineMarkdownToRichText('**a\\_b**')).toEqual({
      _: 'textBold',
      text: {_: 'textPlain', text: 'a_b'}
    });
  });
});

describe('regression: inlineMarkdownToRichText link URL never leaks control chars', () => {
  test('escaped underscore in a link URL is restored, not left as a placeholder', () => {
    const r = inlineMarkdownToRichText('[t](http://ex.com/a\\_b)') as RichText.textUrl;
    expect(r._).toEqual('textUrl');
    expect(r.url).toEqual('http://ex.com/a_b');
    expect(hasLeakedChars(r.url)).toBe(false);
  });
});

describe('regression: inline formatting inside <sub>/<sup>/<mark>', () => {
  test('<mark>**hot**</mark> renders bold inside the mark', () => {
    expect(inlineMarkdownToRichText('<mark>**hot**</mark>')).toEqual({
      _: 'textMarked',
      text: {_: 'textBold', text: {_: 'textPlain', text: 'hot'}}
    });
  });

  test('formatting that severs a sentinel pair never leaks a raw control char', () => {
    const r = inlineMarkdownToRichText('x<sup>a*b*c</sup>');
    expect(hasLeakedChars(richTextToPlain(r))).toBe(false);
    expect(findNode(r, 'textItalic')).toBeTruthy();
  });
});

describe('regression: parseMarkdownToPage footnotes and references', () => {
  test('an indented footnote definition after another is not swallowed', () => {
    const page = parseMarkdownToPage('Body[^1] and[^2].\n\n[^1]: first\n  [^2]: second');
    const headerIdx = page.blocks.findIndex((b) => b._ === 'pageBlockHeader');
    expect(headerIdx).toBeGreaterThanOrEqual(0);
    const footnoteParas = page.blocks.slice(headerIdx + 1).filter((b) => b._ === 'pageBlockParagraph');
    expect(footnoteParas.length).toBe(2);
  });

  const countFootnoteHeaders = (page: {blocks: PageBlock[]}) => page.blocks.filter((b) =>
    b._ === 'pageBlockHeader' && JSON.stringify((b as PageBlock.pageBlockHeader).text).includes('Footnotes')).length;

  test('auto "Footnotes" header is suppressed when the document already has one', () => {
    const withHeading = parseMarkdownToPage('Ref[^x].\n\n## Footnotes\n\n[^x]: def');
    expect(countFootnoteHeaders(withHeading)).toBe(1);
    expect(withHeading.blocks.some((b) => b._ === 'pageBlockDivider')).toBe(true);

    const withoutHeading = parseMarkdownToPage('Ref[^x].\n\n[^x]: def');
    expect(countFootnoteHeaders(withoutHeading)).toBe(1);
  });

  test('footnote references are clickable (link to definition + anchored for back-links)', () => {
    const page = parseMarkdownToPage('See[^a] here.\n\n[^a]: The note.');
    const flat = JSON.stringify(page.blocks);
    expect(flat).toContain('"url":"#fn-1"');
    expect(flat).toContain('"name":"fnref-1"');
    expect(flat).toMatch(/textAnchor[\s\S]*?textSuperscript[\s\S]*?textUrl/);
    expect(page.blocks.some((b) => b._ === 'pageBlockAnchor' &&
      (b as PageBlock.pageBlockAnchor).name === 'fn-1')).toBe(true);
    expect(flat).toContain('"url":"#fnref-1"');
    const defBlock = page.blocks.find((b) => b._ === 'pageBlockParagraph' &&
      JSON.stringify((b as PageBlock.pageBlockParagraph).text).includes('The note')) as PageBlock.pageBlockParagraph;
    expect(JSON.stringify(defBlock.text)).toMatch(/textSuperscript[\s\S]*?textUrl[\s\S]*?#fnref-1/);
  });

  test('duplicate footnote definitions keep the first and stay consistently numbered', () => {
    const page = parseMarkdownToPage('Ref[^a].\n\n[^a]: first\n[^a]: second');
    const fnAnchors = page.blocks.filter((b) => b._ === 'pageBlockAnchor' &&
      (b as PageBlock.pageBlockAnchor).name.startsWith('fn-'));
    expect(fnAnchors.length).toBe(1);
    expect((fnAnchors[0] as PageBlock.pageBlockAnchor).name).toBe('fn-1');
    const flat = JSON.stringify(page.blocks);
    expect(flat).toContain('first');
    expect(flat).not.toContain('second');
  });

  test('a 3-space-indented link reference still resolves', () => {
    const page = parseMarkdownToPage('Use [x][s].\n\n   [s]: https://example.com');
    const para = page.blocks.find((b) => b._ === 'pageBlockParagraph') as PageBlock.pageBlockParagraph;
    expect(findNode(para.text, 'textUrl')).toBeTruthy();
    expect(page.blocks.some((b) => richTextToPlain((b as any).text || {_: 'textEmpty'}).includes('https://example.com') &&
      b._ === 'pageBlockParagraph' && richTextToPlain((b as any).text).startsWith('[s]'))).toBe(false);
  });
});

describe('regression: parseMarkdownToPage fenced code with an info string', () => {
  test('fence whose info string has a space is recognised as code', () => {
    const page = parseMarkdownToPage('```js extra\ncode();\n```');
    const pre = page.blocks.find((b) => b._ === 'pageBlockPreformatted') as PageBlock.pageBlockPreformatted;
    expect(pre).toBeTruthy();
    expect(pre.language).toEqual('js');
    expect(richTextToPlain(pre.text)).toEqual('code();');
  });

  test('0-3 space indented fenced code blocks strip up to the fence indent while 4-space stays indented code', () => {
    const page = parseMarkdownToPage('   ```bash\n   echo hi\n     nested\n   ```');
    expect(page.blocks).toEqual([{
      _: 'pageBlockPreformatted',
      language: 'bash',
      text: {_: 'textPlain', text: 'echo hi\n  nested'}
    }]);

    const fourSpaces = parseMarkdownToPage('    ```js\n    x\n    ```');
    expect(fourSpaces.blocks).toEqual([{
      _: 'pageBlockPreformatted',
      language: '',
      text: {_: 'textPlain', text: '```js\nx\n```'}
    }]);

    const inlineBackticks = parseMarkdownToPage('```x```');
    expect(inlineBackticks.blocks).toEqual([{
      _: 'pageBlockParagraph',
      text: {_: 'textFixed', text: {_: 'textPlain', text: 'x'}}
    }]);
  });

  test('indented fenced code blocks nest inside ordered and unordered list items', () => {
    const md = [
      '1. Open app.',
      '2. Quit app.',
      '3. Clear caches:',
      '',
      '   ```bash',
      '   D="$(getconf DARWIN_USER_CACHE_DIR)"',
      '   for p in DawnGraphiteCache; do rm -rf "$HOME/Library/Application Support/Web K Prod/$p"; done',
      '   for b in org.telegram.webk.prod; do rm -rf "$D/$b/$m"; done',
      '   ```',
      '',
      '4. Reopen app.'
    ].join('\n');
    const page = parseMarkdownToPage(md);
    expect(page.blocks.length).toBe(1);
    const list = page.blocks[0] as PageBlock.pageBlockOrderedList;
    expect(list._).toBe('pageBlockOrderedList');
    expect(list.items.length).toBe(4);
    const item3 = list.items[2] as PageListOrderedItem.pageListOrderedItemBlocks;
    expect(item3._).toBe('pageListOrderedItemBlocks');
    expect(item3.num).toBe('3');
    expect(item3.blocks.map((b) => b._)).toEqual(['pageBlockParagraph', 'pageBlockPreformatted']);
    const pre = item3.blocks[1] as PageBlock.pageBlockPreformatted;
    expect(pre.language).toBe('bash');
    expect(richTextToPlain(pre.text)).toBe([
      'D="$(getconf DARWIN_USER_CACHE_DIR)"',
      'for p in DawnGraphiteCache; do rm -rf "$HOME/Library/Application Support/Web K Prod/$p"; done',
      'for b in org.telegram.webk.prod; do rm -rf "$D/$b/$m"; done'
    ].join('\n'));
    expect(JSON.stringify(page.blocks)).not.toMatch(MATH_MARKER_RE);

    const fourSpaceItem = parseMarkdownToPage('10. Run:\n\n    ```sh\n    echo "$HOME/$p"\n    ```');
    const list10 = fourSpaceItem.blocks[0] as PageBlock.pageBlockOrderedList;
    const item10 = list10.items[0] as PageListOrderedItem.pageListOrderedItemBlocks;
    expect(item10._).toBe('pageListOrderedItemBlocks');
    expect(item10.blocks[1]).toEqual({
      _: 'pageBlockPreformatted',
      language: 'sh',
      text: {_: 'textPlain', text: 'echo "$HOME/$p"'}
    });
  });

  test('code fences immediately after list markers, indented closing fences, and unclosed nested fences respect list boundaries', () => {
    const inlineFence = parseMarkdownToPage('- ~~~js\n  log(1);\n  ~~~\n- second\n\nDone');
    expect(inlineFence.blocks).toHaveLength(2);
    const bulletList = inlineFence.blocks[0] as PageBlock.pageBlockList;
    expect(bulletList._).toBe('pageBlockList');
    expect(bulletList.items).toEqual([
      {
        _: 'pageListItemBlocks',
        pFlags: {},
        blocks: [{_: 'pageBlockPreformatted', language: 'js', text: {_: 'textPlain', text: 'log(1);'}}]
      },
      {_: 'pageListItemText', pFlags: {}, text: {_: 'textPlain', text: 'second'}}
    ]);
    expect(inlineFence.blocks[1]).toEqual({_: 'pageBlockParagraph', text: {_: 'textPlain', text: 'Done'}});

    const fourSpaceClose = parseMarkdownToPage('1. Run\n   ~~~sh\n   echo hi\n    ~~~\n2. Done');
    const ordList = fourSpaceClose.blocks[0] as PageBlock.pageBlockOrderedList;
    expect(ordList._).toBe('pageBlockOrderedList');
    expect(ordList.items).toHaveLength(2);
    expect((ordList.items[0] as PageListOrderedItem.pageListOrderedItemBlocks).blocks[1]).toEqual({
      _: 'pageBlockPreformatted',
      language: 'sh',
      text: {_: 'textPlain', text: 'echo hi'}
    });
    expect(ordList.items[1]).toEqual({_: 'pageListOrderedItemText', pFlags: {}, num: '2', text: {_: 'textPlain', text: 'Done'}});

    const unclosedNested = parseMarkdownToPage('1. Run\n   ```sh\n   echo hi\n2. Done');
    const unclosedList = unclosedNested.blocks[0] as PageBlock.pageBlockOrderedList;
    expect(unclosedList.items).toHaveLength(2);
    expect((unclosedList.items[0] as PageListOrderedItem.pageListOrderedItemBlocks).blocks[1]).toEqual({
      _: 'pageBlockPreformatted',
      language: 'sh',
      text: {_: 'textPlain', text: 'echo hi'}
    });
    expect(unclosedList.items[1]).toEqual({_: 'pageListOrderedItemText', pFlags: {}, num: '2', text: {_: 'textPlain', text: 'Done'}});

    // Fence indented less than the list item's content column ends the list as a top-level fence.
    const shallowFence = parseMarkdownToPage('1. item\n\n  ~~~js\nhello\n  ~~~\n\n## Next');
    expect(shallowFence.blocks.map((b) => b._)).toEqual([
      'pageBlockOrderedList',
      'pageBlockPreformatted',
      'pageBlockAnchor',
      'pageBlockHeader'
    ]);
    expect(shallowFence.blocks[1]).toEqual({
      _: 'pageBlockPreformatted',
      language: 'js',
      text: {_: 'textPlain', text: 'hello'}
    });

    // Tab-separated list marker uses four-column tab stops (column 4), matching `\tx` / `\t~~~`.
    const tabFence = parseMarkdownToPage('-\t~~~js\n\tx\n\t~~~\n- y');
    expect(tabFence.blocks).toHaveLength(1);
    expect((tabFence.blocks[0] as PageBlock.pageBlockList).items).toEqual([
      {
        _: 'pageListItemBlocks',
        pFlags: {},
        blocks: [{_: 'pageBlockPreformatted', language: 'js', text: {_: 'textPlain', text: 'x'}}]
      },
      {_: 'pageListItemText', pFlags: {}, text: {_: 'textPlain', text: 'y'}}
    ]);

    // After a blank line, a list marker shallower than the parent's content column stays at the outer level.
    const shallowAfterBlank = parseMarkdownToPage('1. One\n\n  2. Two\n\n3. Three');
    expect(shallowAfterBlank.blocks).toHaveLength(3);
    expect(shallowAfterBlank.blocks.every((b) => b._ === 'pageBlockOrderedList')).toBe(true);

    // At or past the parent's content column after a blank line, it still nests inside the item.
    const nestedAfterBlank = parseMarkdownToPage('1. One\n\n   - sub\n\n2. Two');
    expect(nestedAfterBlank.blocks).toHaveLength(1);
    const nestedList = nestedAfterBlank.blocks[0] as PageBlock.pageBlockOrderedList;
    expect(nestedList.items).toHaveLength(2);
    expect((nestedList.items[0] as PageListOrderedItem.pageListOrderedItemBlocks).blocks.map((b) => b._)).toEqual([
      'pageBlockParagraph',
      'pageBlockList'
    ]);

    // Different ordered-list delimiters (`.` vs `)`) stay separate lists across tight lines and blank lines.
    const mixedDelimiters = parseMarkdownToPage('1. A\n   - child\n\n1) B');
    expect(mixedDelimiters.blocks.map((b) => b._)).toEqual(['pageBlockOrderedList', 'pageBlockOrderedList']);
    const mixedAcrossTightAndBlank = parseMarkdownToPage('1. A\n2) B\n   - child\n\n3. C');
    expect(mixedAcrossTightAndBlank.blocks.map((b) => b._)).toEqual([
      'pageBlockOrderedList',
      'pageBlockOrderedList',
      'pageBlockOrderedList'
    ]);

    // After a nested fence (closed or unclosed), a marker shallower than contentIndent stays outside the item.
    const afterClosedFence = parseMarkdownToPage('1. Run\n   ~~~sh\n   echo hi\n   ~~~\n  2. Next');
    expect(afterClosedFence.blocks.map((b) => b._)).toEqual(['pageBlockOrderedList', 'pageBlockOrderedList']);
    const afterUnclosedFence = parseMarkdownToPage('1. Run\n   ~~~sh\n   echo hi\n\n  2. Next');
    expect(afterUnclosedFence.blocks.map((b) => b._)).toEqual(['pageBlockOrderedList', 'pageBlockOrderedList']);

    // Adjacent sublists of different marker types at the same indent stay nested inside the parent item.
    const adjacentSublists = parseMarkdownToPage('1. A\n  - x\n  1. y\n2. B');
    expect(adjacentSublists.blocks).toHaveLength(1);
    const outerAdjacent = adjacentSublists.blocks[0] as PageBlock.pageBlockOrderedList;
    expect(outerAdjacent.items).toHaveLength(2);
    expect((outerAdjacent.items[0] as PageListOrderedItem.pageListOrderedItemBlocks).blocks.map((b) => b._)).toEqual([
      'pageBlockParagraph',
      'pageBlockList',
      'pageBlockOrderedList'
    ]);

    // Five or more spaces after a list marker introduce an indented code block inside the item.
    const fiveSpaceFence = parseMarkdownToPage('-     ~~~js\n      echo\n      ~~~');
    expect(fiveSpaceFence.blocks).toEqual([{
      _: 'pageBlockList',
      items: [{
        _: 'pageListItemBlocks',
        pFlags: {},
        blocks: [{_: 'pageBlockPreformatted', language: '', text: {_: 'textPlain', text: '~~~js\necho\n~~~'}}]
      }]
    }]);
    const fiveSpaceEchoThenFence = parseMarkdownToPage('-     echo\n      ~~~js\n      x\n      ~~~');
    expect(fiveSpaceEchoThenFence.blocks).toEqual([{
      _: 'pageBlockList',
      items: [{
        _: 'pageListItemBlocks',
        pFlags: {},
        blocks: [{_: 'pageBlockPreformatted', language: '', text: {_: 'textPlain', text: 'echo\n~~~js\nx\n~~~'}}]
      }]
    }]);

    // A fence inside a nested list enforces the outer boundary on dedent while keeping same-indent sibling sublists nested.
    const nestedListWithClosedFence = parseMarkdownToPage('1. A\n   - ~~~js\n     x\n     ~~~\n  2. B');
    expect(nestedListWithClosedFence.blocks.map((b) => b._)).toEqual(['pageBlockOrderedList', 'pageBlockOrderedList']);
    const nestedListWithUnclosedFence = parseMarkdownToPage('1. A\n   - ~~~js\n     x\n  2. B');
    expect(nestedListWithUnclosedFence.blocks.map((b) => b._)).toEqual(['pageBlockOrderedList', 'pageBlockOrderedList']);
    const adjacentSublistAfterNestedFence = parseMarkdownToPage('1. A\n  - ~~~js\n    x\n    ~~~\n  1. y\n2. B');
    expect(adjacentSublistAfterNestedFence.blocks).toHaveLength(1);
    const outerAfterFence = adjacentSublistAfterNestedFence.blocks[0] as PageBlock.pageBlockOrderedList;
    expect(outerAfterFence.items).toHaveLength(2);
    expect((outerAfterFence.items[0] as PageListOrderedItem.pageListOrderedItemBlocks).blocks.map((b) => b._)).toEqual([
      'pageBlockParagraph',
      'pageBlockList',
      'pageBlockOrderedList'
    ]);
  });
});

describe('regression: inlineMarkdownToRichText inline LaTeX and code spans', () => {
  test('backtick code spans are never parsed as LaTeX', () => {
    const samples = [
      'Run `rm -rf "$HOME/Library/Application Support/Web K Prod/$p"` here.',
      'Run `echo "$a$"` and ``$b$`` here.'
    ];
    for(const sample of samples) {
      const rt = inlineMarkdownToRichText(sample);
      expect(decodeFirstInlineMath(rt)).toBeUndefined();
      expect(richTextToPlain(rt)).not.toMatch(MATH_MARKER_RE);
    }
    expect(inlineMarkdownToRichText('`$a$`')).toEqual({
      _: 'textFixed',
      text: {_: 'textPlain', text: '$a$'}
    });
    expect(inlineMarkdownToRichText('<mark>`code`</mark>')).toEqual({
      _: 'textMarked',
      text: {_: 'textFixed', text: {_: 'textPlain', text: 'code'}}
    });
    expect(inlineMarkdownToRichText('<sub>`x`</sub> and <sup>`y`</sup>')).toEqual({
      _: 'textConcat',
      texts: [
        {_: 'textSubscript', text: {_: 'textFixed', text: {_: 'textPlain', text: 'x'}}},
        {_: 'textPlain', text: ' and '},
        {_: 'textSuperscript', text: {_: 'textFixed', text: {_: 'textPlain', text: 'y'}}}
      ]
    });
    expect(inlineMarkdownToRichText('[one](https://example.com/`one`)')).toEqual({
      _: 'textUrl',
      url: 'https://example.com/`one`',
      webpage_id: 0,
      text: {_: 'textPlain', text: 'one'}
    });
    expect(inlineMarkdownToRichText('[a](https://one.test/a`) and [b](https://two.test/b`)')).toEqual({
      _: 'textConcat',
      texts: [
        {_: 'textUrl', url: 'https://one.test/a`', webpage_id: 0, text: {_: 'textPlain', text: 'a'}},
        {_: 'textPlain', text: ' and '},
        {_: 'textUrl', url: 'https://two.test/b`', webpage_id: 0, text: {_: 'textPlain', text: 'b'}}
      ]
    });
    const backtickDestBeforeCode = inlineMarkdownToRichText('[Func](Func`1.md). For $x>0$ run `echo $a$`.') as RichText.textConcat;
    expect(findNode(backtickDestBeforeCode, 'textUrl')).toEqual({
      _: 'textUrl',
      url: 'Func`1.md',
      webpage_id: 0,
      text: {_: 'textPlain', text: 'Func'}
    });
    expect(decodeFirstInlineMath(backtickDestBeforeCode)).toBe('x>0');
    expect(findNode(backtickDestBeforeCode, 'textFixed')).toEqual({
      _: 'textFixed',
      text: {_: 'textPlain', text: 'echo $a$'}
    });
    const twoLinksWithMath = inlineMarkdownToRichText('[a](https://one.test/a`) and $x$ and [b](https://two.test/b`)') as RichText.textConcat;
    expect(twoLinksWithMath.texts.filter((t) => t._ === 'textUrl')).toHaveLength(2);
    expect(decodeFirstInlineMath(twoLinksWithMath)).toBe('x');

    const labelBacktickBeforeUrlBacktick = inlineMarkdownToRichText('[List`1](List.md) for $x$ and [T](T`1.md)') as RichText.textConcat;
    expect(labelBacktickBeforeUrlBacktick.texts.filter((t) => t._ === 'textUrl')).toHaveLength(2);
    expect(decodeFirstInlineMath(labelBacktickBeforeUrlBacktick)).toBe('x');

    const labelBacktickBeforeCode = inlineMarkdownToRichText('[List`1](List.md) for $x$ run `echo $a$`.') as RichText.textConcat;
    expect(findNode(labelBacktickBeforeCode, 'textUrl')).toEqual({
      _: 'textUrl',
      url: 'List.md',
      webpage_id: 0,
      text: {_: 'textPlain', text: 'List`1'}
    });
    expect(decodeFirstInlineMath(labelBacktickBeforeCode)).toBe('x');
    expect(findNode(labelBacktickBeforeCode, 'textFixed')).toEqual({
      _: 'textFixed',
      text: {_: 'textPlain', text: 'echo $a$'}
    });

    const codeInsideLinkLabel = inlineMarkdownToRichText('[`echo $a$`](List.md) for $x$') as RichText.textConcat;
    expect(findNode(codeInsideLinkLabel, 'textFixed')).toEqual({
      _: 'textFixed',
      text: {_: 'textPlain', text: 'echo $a$'}
    });
    expect(decodeFirstInlineMath(codeInsideLinkLabel)).toBe('x');
    expect(decodeFirstInlineMath(inlineMarkdownToRichText('`a\\` and $x$ [l](u)'))).toBe('x');
    expect(inlineMarkdownToRichText('$`E=mc^2`$')).toEqual({
      _: 'textPlain',
      text: '$`E=mc^2`$'
    });

    // Reference links and footnotes whose identifiers contain backticks keep resolving.
    const backtickRefPage = parseMarkdownToPage('Call [function][`get()`].[^`k`]\n\n[`get()`]: https://example.com\n[^`k`]: First note.');
    const refPara = backtickRefPage.blocks[0] as PageBlock.pageBlockParagraph;
    expect(findNode(refPara.text, 'textUrl')).toEqual({
      _: 'textUrl',
      url: 'https://example.com',
      webpage_id: 0,
      text: {_: 'textPlain', text: 'function'}
    });
    expect(JSON.stringify(refPara.text)).toMatch(/textAnchor[\s\S]*?"url":"#fn-1"/);
  });

  test('valid inline LaTeX still encodes outside code spans', () => {
    expect(decodeFirstInlineMath(inlineMarkdownToRichText('($x$) and `$y$`'))).toBe('x');
    expect(decodeFirstInlineMath(inlineMarkdownToRichText('$x$-axis'))).toBe('x');
    expect(decodeFirstInlineMath(inlineMarkdownToRichText('the $n$th term'))).toBe('n');
    expect(decodeFirstInlineMath(inlineMarkdownToRichText('$\\sqrt{2}$cm'))).toBe('\\sqrt{2}');
    expect(decodeFirstInlineMath(inlineMarkdownToRichText('H$_2$O'))).toBe('_2');
    expect(decodeFirstInlineMath(inlineMarkdownToRichText('20 m$^2$'))).toBe('^2');
    expect(decodeFirstInlineMath(inlineMarkdownToRichText('90$^\\circ$C'))).toBe('^\\circ');
    expect(decodeFirstInlineMath(inlineMarkdownToRichText('50$\\mu$m'))).toBe('\\mu');
    expect(decodeFirstInlineMath(inlineMarkdownToRichText('5$\\pm$0.1'))).toBe('\\pm');
    expect(decodeFirstInlineMath(inlineMarkdownToRichText('$\\approx$42'))).toBe('\\approx');
    expect(decodeFirstInlineMath(inlineMarkdownToRichText('A $2\\times$2 matrix'))).toBe('2\\times');
    const sci = richTextToPlain(inlineMarkdownToRichText('3$\\times$10$^{-3}$'));
    MATH_MARKER_RE.lastIndex = 0;
    expect([...sci.matchAll(MATH_MARKER_RE)].map((m) => decodeInlineMath(m[1]))).toEqual(['\\times', '^{-3}']);
    expect(decodeFirstInlineMath(inlineMarkdownToRichText('$\\mathcal{F}[f](\\omega)$'))).toBe('\\mathcal{F}[f](\\omega)');
    expect(decodeFirstInlineMath(inlineMarkdownToRichText('$[x^n](1+x)^m$'))).toBe('[x^n](1+x)^m');
    expect(findNode(inlineMarkdownToRichText('$\\mathcal{F}[f](\\omega)$'), 'textUrl')).toBeUndefined();
    expect(decodeFirstInlineMath(inlineMarkdownToRichText('\\`not code\\` $a+b$'))).toBe('a+b');

    const tickets = inlineMarkdownToRichText('Tickets $5-$10 [info](https://example.org) ($\\approx 9$)') as RichText.textConcat;
    expect(findNode(tickets, 'textUrl')).toEqual({
      _: 'textUrl',
      url: 'https://example.org',
      webpage_id: 0,
      text: {_: 'textPlain', text: 'info'}
    });

    const emphasized = inlineMarkdownToRichText('_See $x_1$_') as RichText.textItalic;
    expect(emphasized._).toBe('textItalic');
    expect(decodeFirstInlineMath(emphasized)).toBe('x_1');
    const italicFormula = inlineMarkdownToRichText('_$x_1$_') as RichText.textItalic;
    expect(italicFormula._).toBe('textItalic');
    expect(decodeFirstInlineMath(italicFormula)).toBe('x_1');
    const boldFormula = inlineMarkdownToRichText('__See $x_1$__') as RichText.textBold;
    expect(boldFormula._).toBe('textBold');
    expect(decodeFirstInlineMath(boldFormula)).toBe('x_1');

    const two = richTextToPlain(inlineMarkdownToRichText('$a$+$b$'));
    MATH_MARKER_RE.lastIndex = 0;
    expect([...two.matchAll(MATH_MARKER_RE)].map((m) => decodeInlineMath(m[1]))).toEqual(['a', 'b']);

    // Distinct unmatched backtick run lengths stay linear when `$` is present.
    const distinctRuns = Array.from({length: 600}, (_, n) => '`'.repeat(n + 1)).join(' ') + ' $x$';
    const started = performance.now();
    const linearRt = inlineMarkdownToRichText(distinctRuns);
    expect(performance.now() - started).toBeLessThan(500);
    expect(decodeFirstInlineMath(linearRt)).toBe('x');
  });
});

describe('parseMarkdownToPage: tables as tdesktop reads them', () => {
  const tables = (md: string) => tablesOf(parseMarkdownToPage(md).blocks);
  const cellTexts = (table: PageBlock.pageBlockTable) => table.rows.map((row) => row.cells.map((cell) => cell.text ? richTextToPlain(cell.text) : ''));

  test('the pipes at the edges of the rows may be left out', () => {
    const [table] = tables('A | B\n--- | ---\n1 | 2');
    expect(cellTexts(table)).toEqual([['A', 'B'], ['1', '2']]);
  });

  test('a column separator of one dash', () => {
    const [table] = tables('| a | b |\n|-|:-:|\n| 1 | 2 |');
    expect(cellTexts(table)).toEqual([['a', 'b'], ['1', '2']]);
    expect((table.rows[0].cells[1] as PageTableCell.pageTableCell).pFlags.align_center).toBe(true);
  });

  test('a header of dashes is a header', () => {
    expect(cellTexts(tables('| - | - |\n|---|---|\n| 1 | 2 |')[0])).toEqual([['-', '-'], ['1', '2']]);
  });

  test('an indented example of a table is code', () => {
    expect(parseMarkdownToPage('    A | B\n    --- | ---\n    1 | 2').blocks.map((block) => block._)).toEqual(['pageBlockPreformatted']);
  });

  test('a row of dashes under a table without edge pipes is a row, not a list', () => {
    expect(cellTexts(tables('A | B\n- | -\n- | -\n1 | 2')[0])).toEqual([['A', 'B'], ['-', '-'], ['1', '2']]);
  });

  test('a collapsible section after a table is not a row of it', () => {
    const page = parseMarkdownToPage('| a | b |\n|---|---|\n| 1 | 2 |\n<details><summary>Input | Output</summary>\n\nbody\n\n</details>');
    expect(cellTexts(tablesOf(page.blocks)[0])).toEqual([['a', 'b'], ['1', '2']]);
    expect(page.blocks.some((block) => block._ === 'pageBlockDetails')).toBe(true);
  });

  test('a reference definition after a table is not a row of it', () => {
    const page = parseMarkdownToPage('| a | b |\n|---|---|\n| 1 | 2 |\n[ref]: https://example.com "Title | Subtitle"');
    expect(cellTexts(tablesOf(page.blocks)[0])).toEqual([['a', 'b'], ['1', '2']]);
  });

  test('another block ends the table, a pipe in it or not', () => {
    const page = parseMarkdownToPage('| a | b |\n|---|---|\n| 1 | 2 |\n## Input | Output | Example');
    expect(cellTexts(tablesOf(page.blocks)[0])).toEqual([['a', 'b'], ['1', '2']]);
    expect(page.blocks[page.blocks.length - 1]._).toBe('pageBlockHeader');
  });

  test('a long row of dashes that is no separator is read in linear time', () => {
    const started = performance.now();
    expect(tables('| a |\n|' + '-'.repeat(40000) + 'x')).toEqual([]);
    expect(performance.now() - started).toBeLessThan(500);
  });

  test('a row of dashes below the separator is a row', () => {
    const [table] = tables('| a | b |\n|---|---|\n| - | - |\n| 1 | 2 |');
    expect(cellTexts(table)).toEqual([['a', 'b'], ['-', '-'], ['1', '2']]);
  });

  test('no row is wider than the header', () => {
    const [table] = tables('| a | b |\n|---|---|\n| 1 |\n| 1 | 2 | 3 |');
    expect(cellTexts(table)).toEqual([['a', 'b'], ['1'], ['1', '2']]);
  });

  test('a separator row of another width makes no table', () => {
    expect(tables('| a | b |\n|---|\n| 1 | 2 |')).toEqual([]);
  });

  test('a table right under a line of text', () => {
    const page = parseMarkdownToPage('Intro\nA | B\n--- | ---\n1 | 2');
    expect(page.blocks.map((b) => b._)).toEqual(['pageBlockParagraph', 'pageBlockTable']);
  });

  test('a line with a pipe over a divider is no table', () => {
    expect(tables('a | b\n---')).toEqual([]);
  });
});

describe('a received Markdown file made to be slow', () => {
  test.each<[string, (raw: string) => unknown, (size: number) => string, number]>([
    ['comments', parseMarkdownToPage, (size) => '<!--'.repeat(size), 12000],
    ['tags', inlineMarkdownToRichText, (size) => '<sub>'.repeat(size), 6000],
    ['tags after a closing one', inlineMarkdownToRichText, (size) => '</b>' + '<b>'.repeat(size), 10000],
    ['brackets', inlineMarkdownToRichText, (size) => '['.repeat(size), 24000],
    ['footnote brackets', inlineMarkdownToRichText, (size) => '[^'.repeat(size), 12000],
    ['links', inlineMarkdownToRichText, (size) => '[a]('.repeat(size), 6000],
    ['links with escaped brackets', inlineMarkdownToRichText, (size) => '[a\\['.repeat(size) + '](' + '\\(a\\)'.repeat(size), 4000],
    ['links with an escaped closing bracket', inlineMarkdownToRichText, (size) => '[a](\\)'.repeat(size), 12000],
    ['summaries', parseMarkdownToPage, (size) => '<details>\n' + '<summary>'.repeat(size), 18000],
    ['summary tags', parseMarkdownToPage, (size) => '<details>\n' + '<summary '.repeat(size) + '</summary>', 9000],
    ['spaces in a heading', parseMarkdownToPage, (size) => `# a${' '.repeat(size)}b`, 1000]
  ])('unclosed %s are read without going over the rest for each', (_, parse, make, size) => {
    expect(growth(parse, make, size)).toBeLessThan(8);
  });

  test.each([
    ['quotes', '>'.repeat(20000) + ' deep'],
    ['details', '<details>\n'.repeat(5000) + 'deep'],
    ['lists', Array.from({length: 1000}, (_, i) => ' '.repeat(i) + '- item').join('\n') + '\n' + ' '.repeat(1000) + '- deep']
  ])('%s without end are read, their text kept', (_, raw) => {
    const {blocks} = parseMarkdownToPage(raw);
    expect(JSON.stringify(blocks)).toContain('deep');
    expect(depthOf(blocks)).toBeLessThanOrEqual(64);
  });

  test('escaped brackets are a part of a link', () => {
    const page = JSON.stringify(parseMarkdownToPage('[Find](https://example.com/?q=\\( "Search") and [Press \\[][key]\n\n[key]: https://example.com/key').blocks);
    expect(page).not.toContain('Search');
    expect(page).toContain('https://example.com/key');
  });

  function depthOf(blocks: PageBlock[]): number {
    return Math.max(0, ...blocks.map((block) => {
      const inner = 'items' in block ? block.items.flatMap((item) => 'blocks' in item ? item.blocks as PageBlock[] : []) : 'blocks' in block ? block.blocks as PageBlock[] : undefined;
      return inner ? 1 + depthOf(inner) : 0;
    }));
  }
});
