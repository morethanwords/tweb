import {openEditor, settleNativeSelection as settle} from './fixtures/chatInputEditorTest';
import {expect, type Page} from '@playwright/test';
import {test} from './workerContext';
import type {ChatInputEditorBrowserHarness} from './fixtures/chatInputEditor';
import {createChatInputEditorTestData} from '@components/chat/inputEditor/testData';
import type {MessageEntity} from '@layer';

declare global {
  interface Window {
    chatInputEditorHarness: ChatInputEditorBrowserHarness
  }
}

test.beforeEach(async({page}) => {
  await openEditor(page);
});

test('copies table title text alone and together with a cell', async({page}) => {
  expect(await page.evaluate(() => window.chatInputEditorHarness.insertStructuralBlock('table'))).toBe(true);
  expect(await page.evaluate(() => window.chatInputEditorHarness.setCaretInNode('chatTableTitle'))).toBe(true);
  await page.keyboard.insertText('Metrics');
  const title = (await page.evaluate(() => window.chatInputEditorHarness.nodePositions('chatTableTitle')))[0];
  expect(await page.evaluate((title) => window.chatInputEditorHarness.setTextSelection(title + 1, title + 8), title)).toBe(true);
  expect((await page.evaluate(() => window.chatInputEditorHarness.clipboard())).text).toBe('Metrics');

  expect(await page.evaluate(() => window.chatInputEditorHarness.setCaretInNode('paragraph', 0))).toBe(true);
  await page.keyboard.insertText('Cell');
  const cell = (await page.evaluate(() => window.chatInputEditorHarness.nodePositions('paragraph')))[0];
  expect(await page.evaluate(({title, cell}) => window.chatInputEditorHarness.setTextSelection(title + 2, cell + 2), {title, cell})).toBe(true);
  expect((await page.evaluate(() => window.chatInputEditorHarness.clipboard())).text).toBe('etrics\nC');
});

test('retains custom emoji in clipboard HTML outside tables', async({page}) => {
  await page.evaluate(() => window.chatInputEditorHarness.setDocument({type: 'doc', content: [{
    type: 'paragraph', content: [
      {type: 'text', text: 'A'},
      {type: 'customEmoji', attrs: {documentId: '42', emoji: '🔥'}},
      {type: 'text', text: 'B'}
    ]
  }]}));
  expect(await page.evaluate(() => window.chatInputEditorHarness.setTextSelection(1, 4))).toBe(true);
  const clipboard = await page.evaluate(() => window.chatInputEditorHarness.clipboard());
  expect(clipboard.text).toBe('A🔥B');
  expect(clipboard.html).toContain('data-doc-id="42"');
});

for(const reversed of [false, true]) test(`preserves copied list numbering with reversed=${reversed}`, async({page}) => {
  await page.evaluate((reversed) => window.chatInputEditorHarness.setDocument({type: 'doc', content: [{
    type: 'orderedList', attrs: {start: 7, startExplicit: true, reversed},
    content: ['First', 'Second', 'Third'].map((text) => ({
      type: 'listItem', content: [{type: 'paragraph', content: [{type: 'text', text}]}]
    }))
  }]}), reversed);
  const surfaces = await page.evaluate(() => window.chatInputEditorHarness.textblocks());
  await page.evaluate(({from, to}) => window.chatInputEditorHarness.setTextSelection(from, to), {
    from: surfaces.find(({text}) => text === 'Second')!.from,
    to: surfaces.find(({text}) => text === 'Third')!.to
  });
  const copied = await page.evaluate(() => {
    const fragment = window.chatInputEditorHarness.selectedRichMessage();
    const clipboard = window.chatInputEditorHarness.clipboard();
    const template = document.createElement('template');
    template.innerHTML = clipboard.html;
    const list = template.content.querySelector('ol')!;
    return {fragment, text: clipboard.text, start: list.start, reversed: list.reversed};
  });
  expect(copied.start).toBe(reversed ? 6 : 8);
  expect(copied.reversed).toBe(reversed);
  expect(copied.text).toBe(reversed ? '6. Second\n5. Third' : '8. Second\n9. Third');
  expect(copied.fragment!.output.blocks[0]).toMatchObject({start: reversed ? 6 : 8});
});

test('replaces selected rich fragments across adjacent visible surfaces without changing the message', async({page}) => {
  test.setTimeout(90_000);
  const document = createChatInputEditorTestData({includeLocalMediaPreview: false});
  await page.evaluate((document) => window.chatInputEditorHarness.setDocument(document), document);
  await settle(page);
  const surfaces = (await page.evaluate(() => window.chatInputEditorHarness.textblocks()))
  .filter((surface) => surface.visible && surface.to - surface.from > 2);
  for(let index = 0; index < surfaces.length - 1; ++index) {
    await test.step(`${surfaces[index].type} -> ${surfaces[index + 1].type}`, async() => {
      await page.evaluate((document) => window.chatInputEditorHarness.setDocument(document), document);
      await page.evaluate(({from, to}) => window.chatInputEditorHarness.setTextSelection(from, to), {
        from: surfaces[index].from + 1,
        to: surfaces[index + 1].to - 1
      });
      await settle(page);
      const before = await page.evaluate(() => window.chatInputEditorHarness.richMessage());
      const fragment = await page.evaluate(() => window.chatInputEditorHarness.selectedRichMessage());
      expect(fragment).toBeTruthy();
      expect(await page.evaluate((message) => window.chatInputEditorHarness.replaceSelectionWithRichMessage(message), fragment!.output)).toBe(true);
      await settle(page);
      expect(await page.evaluate(() => window.chatInputEditorHarness.richMessage())).toEqual(before);
    });
  }
});

for(const expanded of [false, true]) for(const author of ['', 'Author']) test(`copies quote content without a placeholder newline (expanded=${expanded}, author=${JSON.stringify(author)})`, async({page}) => {
  const original = {type: 'doc', content: [
    {type: 'paragraph', content: [{type: 'text', text: 'Before'}]},
    {type: 'blockquote', content: [
      {type: 'paragraph', content: [{type: 'text', text: 'Quote'}]},
      ...(author ? [{type: 'blockquoteCaption', content: [{type: 'text', text: author}]}] : [])
    ]},
    {type: 'paragraph', content: [{type: 'text', text: 'After'}]}
  ]};
  await page.evaluate(({original, expanded}) => {
    window.chatInputEditorHarness.setDocument(original);
    window.chatInputEditorHarness.setExpanded(expanded);
  }, {original, expanded});
  await page.locator('#editor').focus();
  await page.keyboard.press('ControlOrMeta+a');
  const copied = await page.evaluate(() => window.chatInputEditorHarness.clipboard());
  expect(copied.text).toBe(`Before\nQuote${author ? '\nAuthor' : ''}\nAfter`);
  expect(copied.html.includes('data-blockquote-caption-content')).toBe(!!author);
  await page.evaluate(() => window.chatInputEditorHarness.setDocument({type: 'doc', content: [{type: 'paragraph'}]}));
  expect(await page.evaluate(html => window.chatInputEditorHarness.pasteHTML(html), copied.html)).toBe(true);
  const quote = await page.locator('[data-chat-input-blockquote]').count();
  expect(quote).toBe(1);
  await page.locator('#editor').focus();
  await page.keyboard.press('ControlOrMeta+a');
  const copiedAgain = await page.evaluate(() => window.chatInputEditorHarness.clipboard());
  expect(copiedAgain.text).toBe(copied.text);
});

for(const kind of ['photo', 'video', 'audio', 'collage', 'slideshow', 'map']) test(`HTML clipboard preserves ${kind} caption and credit`, async({page}) => {
  await page.evaluate((kind) => {
    const caption = {_: 'pageCaption', text: {_: 'textPlain', text: 'Caption'}, credit: {_: 'textPlain', text: 'Credit'}};
    const photo = {_: 'pageBlockPhoto', pFlags: {}, photo_id: '123', caption};
    const block = kind === 'map' ? {_: 'pageBlockMap', geo: {_: 'geoPoint', access_hash: '0', lat: 20, long: 0}, w: 400, h: 200, zoom: 2, caption} :
      kind === 'photo' ? photo : kind === 'video' ?
      {_: 'pageBlockVideo', pFlags: {}, video_id: '124', caption} : kind === 'audio' ?
        {_: 'pageBlockAudio', audio_id: '125', caption} :
        {_: kind === 'collage' ? 'pageBlockCollage' : 'pageBlockSlideshow', items: [photo, photo], caption};
    window.chatInputEditorHarness.setDocument({type: 'doc', content: [{type: kind === 'map' ? 'richMap' : 'richMedia',
      attrs: {block, captionCredit: caption.credit, photos: [], documents: []},
      content: [{type: 'text', text: 'Caption', marks: [{type: 'bold'}]}, {type: 'hardBreak'}, {type: 'text', text: 'Tail'}]
    }]});
    window.chatInputEditorHarness.setExpanded(true);
  }, kind);
  await page.locator('#editor').focus();
  await page.keyboard.press('ControlOrMeta+a');
  const before = await page.evaluate(() => window.chatInputEditorHarness.richMessage());
  const copied = await page.evaluate(() => window.chatInputEditorHarness.clipboard());
  expect(await page.evaluate(html => window.chatInputEditorHarness.pasteHTML(html), copied.html)).toBe(true);
  expect(await page.evaluate(() => window.chatInputEditorHarness.richMessage())).toEqual(before);
});

for(const linebreak of ['\n', '\r\n']) test(`pasted plain text keeps every line, blank ones too (${JSON.stringify(linebreak)})`, async({page}) => {
  const lines = ['Order', '', '', '', 'Here:', '', 'Cash on delivery'];
  expect(await page.evaluate((text) => window.chatInputEditorHarness.pasteClipboard({text}), lines.join(linebreak))).toBe(true);
  expect((await page.evaluate(() => window.chatInputEditorHarness.value())).value).toBe(lines.join('\n'));
});

// the document's blocks and their text at a glance: paragraph("a") | bulletList(listItem(paragraph()))
const shape = (page: Page) => page.evaluate(() => {
  type Node = {type: string, text?: string, content?: Node[]};
  const walk = (node: Node): string => node.type === 'text' ?
    JSON.stringify(node.text) :
    `${node.type}(${(node.content || []).map(walk).join(', ')})`;
  return (window.chatInputEditorHarness.document().content as Node[]).map(walk).join(' | ');
});

/** Pastes into a field holding `line` (empty, or with the caret after its first character) */
async function pasteInto(page: Page, line: string, clipboard: {html?: string, text?: string}) {
  expect(await page.evaluate((line) => window.chatInputEditorHarness.setDocument({type: 'doc', content: [
    {type: 'paragraph', content: line ? [{type: 'text', text: line}] : undefined}
  ]}), line)).toBe(true);
  await page.evaluate((position) => window.chatInputEditorHarness.setCaret(position), line ? 2 : 1);
  expect(await page.evaluate((clipboard) => window.chatInputEditorHarness.pasteClipboard(clipboard), clipboard)).toBe(true);
  return shape(page);
}

for(const direction of ['ltr', 'rtl'] as const) test(`pastes the plain selection when full-document HTML leaks source content (${direction})`, async({page}) => {
  await page.evaluate((direction) => {
    document.documentElement.dir = direction;
    window.chatInputEditorHarness.setDirection(direction);
  }, direction);
  const text = 'Only the selected paragraph';
  const html = '<meta charset="utf-8"><html><body><details open>' +
    `<slot pseudo="details-content"><p>${text}</p></slot></details>` +
    '<details><summary>Outside the selection</summary></details><footer>Footer</footer></body></html>';
  expect(await pasteInto(page, '', {html, text})).toBe(`paragraph(${JSON.stringify(text)})`);
  expect(await pasteInto(page, 'XY', {html, text})).toBe(`paragraph("X${text}Y")`);

  await page.evaluate(() => window.chatInputEditorHarness.setDocument({type: 'doc', content: [{type: 'codeBlock'}]}));
  const code = '  first\n    second';
  expect(await page.evaluate((text) => window.chatInputEditorHarness.pasteClipboard({
    html: `<html><body><pre>${text}</pre><footer>Footer</footer></body></html>`, text
  }), code)).toBe(true);
  expect(await shape(page)).toBe(`codeBlock(${JSON.stringify(code)})`);

  await page.evaluate(() => window.chatInputEditorHarness.setDocument({type: 'doc', content: [{type: 'paragraph'}]}));
  expect(await page.evaluate(() => window.chatInputEditorHarness.insertStructuralBlock('table'))).toBe(true);
  expect(await page.evaluate(() => window.chatInputEditorHarness.setCaretInNode('paragraph', 0))).toBe(true);
  expect(await page.evaluate(({html, text}) => window.chatInputEditorHarness.pasteClipboard({html, text}), {html, text})).toBe(true);
  expect((await page.evaluate(() => window.chatInputEditorHarness.value())).value.trim()).toBe(text);
  expect(await page.evaluate(() => window.chatInputEditorHarness.document().content[0].type)).toBe('chatTableWrapper');

  await pasteInto(page, '', {
    html: `<html><body><p><strong>${text}</strong></p><noscript>fallback</noscript><object>fallback</object></body></html>`, text
  });
  expect((await page.evaluate(() => window.chatInputEditorHarness.value())).entities)
  .toContainEqual({_: 'messageEntityBold', offset: 0, length: text.length});

  for(const {text, value, entity} of [
    {text: '**bold**', value: 'bold', entity: 'messageEntityBold'},
    {text: '__italic__', value: 'italic', entity: 'messageEntityItalic'}
  ]) {
    await pasteInto(page, '', {html: '<p data-pm-slice="1 1 []">internal</p>', text: 'internal'});
    await pasteInto(page, '', {
      html: `<html><body><p>${text}</p><footer>Footer</footer></body></html>`, text
    });
    expect(await page.evaluate(() => window.chatInputEditorHarness.value())).toMatchObject({
      value, entities: [{_: entity, offset: 0, length: value.length}]
    });
  }
});

for(const direction of ['ltr', 'rtl'] as const) test(`pastes a selected HTML fragment without its source page (${direction})`, async({page}) => {
  await page.evaluate((direction) => {
    document.documentElement.dir = direction;
    window.chatInputEditorHarness.setDirection(direction);
  }, direction);
  const text = 'Only the selected paragraph';
  const html = '<html><head><title>Source page</title></head><body>' +
    '<h2>Before the selection</h2>' +
    `<!--StartFragment--><p><strong>${text}</strong></p><!--EndFragment-->` +
    '<h2>After the selection</h2><p>Other page content</p></body></html>';

  expect(await pasteInto(page, '', {html, text})).toBe(`paragraph(${JSON.stringify(text)})`);
  expect(await page.evaluate(() => window.chatInputEditorHarness.value())).toMatchObject({
    value: text,
    entities: [{_: 'messageEntityBold', offset: 0, length: text.length}]
  });
  expect(await pasteInto(page, 'XY', {html, text})).toBe(`paragraph("X", ${JSON.stringify(text)}, "Y")`);

  await pasteInto(page, '', {
    html: '<ol reversed><li>Outside the selection</li><!--StartFragment-->' +
      '<li>two</li><li>one</li><!--EndFragment--></ol>',
    text: '2. two\n1. one'
  });
  expect(await page.evaluate(() => window.chatInputEditorHarness.document().content[0])).toMatchObject({
    type: 'orderedList',
    attrs: {start: 2, reversed: true},
    content: [{type: 'listItem'}, {type: 'listItem'}]
  });

  await pasteInto(page, '', {
    html: '<ol start="4"><li>Skipped</li><li><p><!--StartFragment-->item</p></li></ol>' +
      '<p>tail<!--EndFragment--></p>',
    text: '5. item\ntail'
  });
  expect(await page.evaluate(() => window.chatInputEditorHarness.document().content[0])).toMatchObject({
    type: 'orderedList', attrs: {start: 5}, content: [{type: 'listItem'}]
  });

  await pasteInto(page, '', {
    html: '<pre><code>Before<!--StartFragment-->  first\n    second<!--EndFragment-->After</code></pre>',
    text: '  first\n    second'
  });
  expect(await page.evaluate(() => window.chatInputEditorHarness.document().content[0])).toMatchObject({
    type: 'codeBlock', content: [{type: 'text', text: '  first\n    second'}]
  });

  await pasteInto(page, '', {
    html: '<table><tr><td><p>Before<!--StartFragment-->cell<!--EndFragment-->After</p></td></tr></table>',
    text: 'cell'
  });
  expect(await page.evaluate(() => window.chatInputEditorHarness.document().content[0].type)).toBe('chatTableWrapper');
  expect((await page.evaluate(() => window.chatInputEditorHarness.value())).value).toBe('cell');

  await pasteInto(page, '', {
    html: '<style>h2 + .copied-fragment {font-weight: bold}</style><p>Before</p><h2>Context</h2>' +
      '<!--StartFragment--><p class="copied-fragment">styled</p><!--EndFragment--><p>After</p>' +
      '<style>.copied-fragment {font-style: italic}</style>',
    text: 'styled'
  });
  const styled = await page.evaluate(() => window.chatInputEditorHarness.value());
  expect(styled.value).toBe('styled');
  expect(styled.entities).toEqual(expect.arrayContaining([
    {_: 'messageEntityBold', offset: 0, length: 6},
    {_: 'messageEntityItalic', offset: 0, length: 6}
  ]));

  await pasteInto(page, '', {
    html: '<!--StartFragment--><ol><li>first</li><li>second</li></ol><!--EndFragment-->',
    text: '1. first\n2. second'
  });
  expect(await page.evaluate(() => window.chatInputEditorHarness.document().content[0].attrs.startExplicit)).toBe(false);
  expect(await page.evaluate(() => window.chatInputEditorHarness.setNodeAttributes('orderedList', 0, {reversed: true}))).toBe(true);
  expect((await page.evaluate(() => window.chatInputEditorHarness.value())).value).toBe('2. first\n1. second');

  await pasteInto(page, '', {
    html: '<!--StartFragment--><tr><td class="copied-cell">A</td><td>B</td></tr><!--EndFragment-->' +
      '<style>table .copied-cell {font-weight: bold}</style>',
    text: 'A\tB'
  });
  expect(await page.evaluate(() => window.chatInputEditorHarness.document().content[0].type)).toBe('chatTableWrapper');
  const cells = await page.evaluate(() => window.chatInputEditorHarness.value());
  expect(cells.value).toBe('A B');
  expect(cells.entities).toContainEqual({_: 'messageEntityBold', offset: 0, length: 1});

  expect(await page.evaluate(() => window.chatInputEditorHarness.setCaretInNode('paragraph', 0))).toBe(true);
  expect(await page.evaluate(() => window.chatInputEditorHarness.pasteClipboard({
    html: '<!--StartFragment--><tr><td>C</td><td>D</td></tr><!--EndFragment-->',
    text: 'C\tD'
  }))).toBe(true);
  expect((await page.evaluate(() => window.chatInputEditorHarness.value())).value).toBe('C D');

  for(const part of [
    '<tr><td style="font-weight: 400; text-decoration: underline">E</td><td>F</td></tr>',
    '<td style="font-weight: 400; text-decoration: underline">E</td><td>F</td>'
  ]) {
    expect(await page.evaluate(() => window.chatInputEditorHarness.setCaretInNode('paragraph', 0))).toBe(true);
    expect(await page.evaluate((part) => window.chatInputEditorHarness.pasteClipboard({
      html: `<!--StartFragment-->${part}<!--EndFragment-->` +
        '<style>table {font-weight: bold} tbody {font-style: italic}</style>',
      text: 'E\tF'
    }), part)).toBe(true);
    const styledCells = await page.evaluate(() => window.chatInputEditorHarness.value());
    expect(styledCells.value).toBe('E F');
    const hasMarkAt = (type: MessageEntity['_'], offset: number) => styledCells.entities.some(
      (entity) => entity._ === type && entity.offset <= offset && entity.offset + entity.length > offset
    );
    expect(hasMarkAt('messageEntityItalic', 0)).toBe(true);
    expect(hasMarkAt('messageEntityBold', 0)).toBe(false);
    expect(hasMarkAt('messageEntityUnderline', 0)).toBe(true);
    expect(hasMarkAt('messageEntityBold', 2)).toBe(true);
  }
});

test('pastes stylesheet-formatted HTML across document realms', async({page}) => {
  const value = await page.evaluate(async() => {
    const {default: createEditor} = await window.e2eImport('/src/components/chat/inputEditor/index.ts') as
      typeof import('@components/chat/inputEditor');
    const frame = document.createElement('iframe');
    document.body.append(frame);
    const input = frame.contentDocument.createElement('div');
    input.className = 'input-message-input';
    frame.contentDocument.body.append(input);
    const editor = createEditor(input, {enableBlockSelection: false});
    try {
      const event = new Event('paste', {bubbles: true, cancelable: true});
      Object.defineProperty(event, 'clipboardData', {value: {
        getData: (type: string) => type === 'text/html' ?
          '<style>.foreign-fragment {font-weight: bold}</style>' +
          '<!--StartFragment--><p class="foreign-fragment">styled</p><!--EndFragment-->' :
          type === 'text/plain' ? 'styled' : ''
      }});
      input.dispatchEvent(event);
      return editor.getRichValue();
    } finally {
      editor.destroy();
      frame.remove();
    }
  });
  expect(value.value).toBe('styled');
  expect(value.entities).toContainEqual({_: 'messageEntityBold', offset: 0, length: 6});
});

// what a browser copies of the block a selection ends at the start of: the element, empty
for(const [name, block] of [
  ['list', '<ol></ol>'],
  ['list item', '<ul class="List"><li class="ListItem"></li></ul>'],
  ['quote', '<blockquote></blockquote>'],
  ['table', '<table><tbody><tr><td></td></tr></tbody></table>']
]) test(`a copy that ends where a ${name} begins pastes without an empty one`, async({page}) => {
  const clipboard = {html: `<p>Some text</p>${block}<br class="Apple-interchange-newline">`, text: 'Some text\n\n'};
  expect(await pasteInto(page, '', clipboard)).toBe('paragraph("Some text")');
  // as a copy ending at the end of the text pastes
  expect(await pasteInto(page, 'XY', clipboard)).toBe('paragraph("XSome textY")');
});

const LIST_DOCUMENT = {type: 'doc', content: [
  {type: 'paragraph', content: [{type: 'text', text: 'Some text'}]},
  {type: 'bulletList', content: ['one', 'two'].map((text) => (
    {type: 'listItem', content: [{type: 'paragraph', content: [{type: 'text', text}]}]}
  ))},
  {type: 'paragraph', content: [{type: 'text', text: 'After'}]}
]};

// an empty line of the field, as its copy writes one
const hasEmptyLine = (html: string) => /<div[^>]*data-chat-input-paragraph=""[^>]*><\/div>/.test(html);

// positions: "Some text" 1-10, the first item's text 14-17, the second's 21-24, "After" 28-33
for(const {name, from, to, text, empty, inLine} of [
  {
    name: 'from a line to the start of a list', from: 1, to: 14, text: 'Some text',
    empty: 'paragraph("Some text")', inLine: 'paragraph("XSome textY")'
  },
  {
    name: 'from an item to the start of the next one', from: 14, to: 21, text: 'one',
    empty: 'bulletList(listItem(paragraph("one")))', inLine: 'paragraph("XoneY")'
  },
  {
    name: 'from the end of a list into the next line', from: 24, to: 33, text: 'After',
    empty: 'paragraph("After")', inLine: 'paragraph("XAfterY")'
  }
]) test(`a copy out of the field ${name} holds no empty item, and pastes without one`, async({page}) => {
  expect(await page.evaluate((document) => window.chatInputEditorHarness.setDocument(document), LIST_DOCUMENT)).toBe(true);
  await page.evaluate(({from, to}) => window.chatInputEditorHarness.setTextSelection(from, to), {from, to});
  const copied = await page.evaluate(() => window.chatInputEditorHarness.clipboard());
  // the lines it holds, without the break it only crossed at its edge
  expect(copied.text).toBe(text);
  expect(hasEmptyLine(copied.html)).toBe(false);
  expect(await pasteInto(page, '', copied)).toBe(empty);
  expect(await pasteInto(page, 'XY', copied)).toBe(inLine);
});

test('a copy out of the field that ends where a nested list begins holds its item alone', async({page}) => {
  expect(await page.evaluate(() => window.chatInputEditorHarness.setDocument({type: 'doc', content: [{type: 'bulletList', content: [
    {type: 'listItem', content: [
      {type: 'paragraph', content: [{type: 'text', text: 'one'}]},
      {type: 'bulletList', content: [{type: 'listItem', content: [{type: 'paragraph', content: [{type: 'text', text: 'nested'}]}]}]}
    ]}
  ]}]}))).toBe(true);
  // "one" is 3-6, the nested item's text starts at 10
  await page.evaluate(() => window.chatInputEditorHarness.setTextSelection(3, 10));
  const copied = await page.evaluate(() => window.chatInputEditorHarness.clipboard());
  expect(copied.text).toBe('one');
  expect(hasEmptyLine(copied.html)).toBe(false);
  expect(await pasteInto(page, '', copied)).toBe('bulletList(listItem(paragraph("one")))');
  expect(await pasteInto(page, 'XY', copied)).toBe('paragraph("XoneY")');
});

test('a copy out of the field keeps an empty item it took whole before the one it ends at', async({page}) => {
  expect(await page.evaluate(() => window.chatInputEditorHarness.setDocument({type: 'doc', content: [
    {type: 'bulletList', content: ['one', '', 'two'].map((text) => (
      {type: 'listItem', content: [{type: 'paragraph', content: text ? [{type: 'text', text}] : undefined}]}
    ))}
  ]}))).toBe(true);
  // "one" is 3-6, the empty item's line 10, "two" starts at 14
  await page.evaluate(() => window.chatInputEditorHarness.setTextSelection(3, 14));
  const copied = await page.evaluate(() => window.chatInputEditorHarness.clipboard());
  expect(await pasteInto(page, '', copied)).toBe('bulletList(listItem(paragraph("one")), listItem(paragraph()))');
});

test('a copy out of the field begun at the end of a numbered item keeps the next one\'s number', async({page}) => {
  expect(await page.evaluate(() => window.chatInputEditorHarness.setDocument({type: 'doc', content: [
    {type: 'orderedList', attrs: {start: 3}, content: ['a', 'b'].map((text) => (
      {type: 'listItem', content: [{type: 'paragraph', content: [{type: 'text', text}]}]}
    ))}
  ]}))).toBe(true);
  // "a" is 3-4, "b" 8-9
  await page.evaluate(() => window.chatInputEditorHarness.setTextSelection(4, 9));
  const copied = await page.evaluate(() => window.chatInputEditorHarness.clipboard());
  expect(copied.text).toBe('b');
  expect(hasEmptyLine(copied.html)).toBe(false);
  expect(await pasteInto(page, '', copied)).toBe('orderedList(listItem(paragraph("b")))');
  expect(await page.evaluate(() => window.chatInputEditorHarness.document().content[0].attrs.start)).toBe(4);
});

test('an empty block inside what is pasted stays, as the copy has it, and a checklist item\'s box anywhere', async({page}) => {
  expect(await pasteInto(page, '', {html: '<p>a</p><ul><li></li></ul><p>b</p>', text: 'a\n\nb'}))
  .toBe('paragraph("a") | bulletList(listItem(paragraph())) | paragraph("b")');
  for(const item of ['<li><input type="checkbox" checked></li>', '<li data-checkbox="true" data-checked="true"><p></p></li>']) {
    expect(await pasteInto(page, '', {html: `<p>a</p><ul>${item}</ul>`, text: 'a\n\n'}), item)
    .toMatch(/^paragraph\("a"\) \| \w+\(\w+\(paragraph\(\)\)\)$/);
  }
});

test('paragraphs pasted from a page keep the blank line between them that their plain text has', async({page}) => {
  // as a page built on Tailwind copies: no margins of their own, kept apart by their container
  const style = 'style="box-sizing: border-box; border: 0px solid; margin: 0px; white-space: normal;"';
  expect(await pasteInto(page, '', {
    html: `<meta charset="utf-8"><p ${style}>One paragraph.</p><p ${style}>Second <strong>bold</strong> one.</p>`,
    text: 'One paragraph.\n\nSecond bold one.'
  })).toBe('paragraph("One paragraph.") | paragraph() | paragraph("Second ", "bold", " one.")');
  const pasted = await page.evaluate(() => window.chatInputEditorHarness.value());
  expect(pasted.value).toBe('One paragraph.\n\nSecond bold one.');
  expect(pasted.entities).toEqual([{_: 'messageEntityBold', offset: 23, length: 4}]);

  // a document with no spacing: its plain text has them as lines
  const docs = (text: string) => `<p dir="ltr" style="line-height:1.38;margin-top:0pt;margin-bottom:0pt;"><span>${text}</span></p>`;
  expect(await pasteInto(page, '', {html: `<b style="font-weight:normal;">${docs('One')}${docs('Two')}</b>`, text: 'One\nTwo'}))
  .toBe('paragraph("One") | paragraph("Two")');
  // an empty one between is the blank line already
  expect(await pasteInto(page, '', {html: '<p>a</p><p><br></p><p>b</p>', text: 'a\n\n\n\nb'}))
  .toBe('paragraph("a") | paragraph() | paragraph("b")');
  // each pair as its own plain text has it: lines, then a blank line written as an empty paragraph
  expect(await pasteInto(page, '', {
    html: `<b style="font-weight:normal;">${docs('One')}${docs('Two')}<p><br></p>${docs('Three')}</b>`,
    text: 'One\nTwo\n\nThree'
  })).toBe('paragraph("One") | paragraph("Two") | paragraph() | paragraph("Three")');
  // a line break in a paragraph's HTML source is a space, as the page shows it
  await pasteInto(page, '', {html: '<p>First\n\npart</p><p>Second</p><p>Third</p>', text: 'First part\nSecond\n\nThird'});
  expect((await page.evaluate(() => window.chatInputEditorHarness.value())).value).toBe('First part\nSecond\n\nThird');
  // a heading's words before them are the heading's, not the first paragraph's
  expect(await pasteInto(page, '', {html: '<h2>One</h2><p>One</p><p>Two</p>', text: 'One\n\nOne\nTwo'}))
  .toBe('heading("One") | paragraph("One") | paragraph("Two")');
  // a list's marker in the plain text is no paragraph's word
  expect(await pasteInto(page, '', {html: '<ol><li><p>1</p><p>1</p><p>X</p></li></ol>', text: '1. 1\n\n1\nX'}))
  .toBe('orderedList(listItem(paragraph("1"), paragraph(), paragraph("1"), paragraph("X")))');
  // nor when it reads the same as the paragraph's word
  expect(await pasteInto(page, '', {html: '<ol><li><p>1.</p><p>1.</p><p>X</p></li></ol>', text: '1. 1.\n\n1.\nX'}))
  .toBe('orderedList(listItem(paragraph("1."), paragraph(), paragraph("1."), paragraph("X")))');
  // nor with an anchor written into the paragraph's word, which has no text of its own
  expect(await pasteInto(page, '', {html: '<ol><li><p>1<a name="target"></a></p><p>1</p><p>X</p></li></ol>', text: '1. 1\n\n1\nX'}))
  .toMatch(/^orderedList\(listItem\(paragraph\("1".*\), paragraph\(\), paragraph\("1"\), paragraph\("X"\)\)\)$/);
  // lines, then paragraphs apart, in one copy
  expect(await pasteInto(page, '', {html: '<p>One</p><p>Two</p><p>Three<br>more</p>', text: 'One\nTwo\n\nThree\nmore'}))
  .toBe('paragraph("One") | paragraph("Two") | paragraph() | paragraph("Three", hardBreak(), "more")');
  // a <br> at the start of the next one, or kept at the end of the one before, is the blank line
  // already (ProseMirror drops a block's last <br>)
  for(const html of [
    '<p>One</p><p><br>Two</p>',
    '<p>One<br><br></p><p>Two</p>',
    // kept alone too: in an inline parent, or before more of the paragraph
    '<p>One<span><br></span></p><p>Two</p>',
    '<p>One<br> </p><p>Two</p>',
    '<p>One<br><span></span></p><p>Two</p>'
  ]) {
    await pasteInto(page, '', {html, text: 'One\n\nTwo'});
    expect((await page.evaluate(() => window.chatInputEditorHarness.value())).value, html).toBe('One\n\nTwo');
  }
  // a custom emoji before such a <br> is the paragraph's content, not a blank before it
  const emoji = '<span data-sticker-emoji="🔥" data-doc-id="42"></span>';
  for(const [html, value] of [
    [`<p>One</p><p>${emoji}<br>Two</p>`, 'One\n\n🔥\nTwo'],
    [`<p>One</p><p>${emoji}</p>`, 'One\n\n🔥'],
    // while an empty wrapper of formatting is nothing
    ['<p>One</p><p><span></span><br>Two</p>', 'One\n\nTwo'],
    // a word an emoji is written into is the same word: lines, then a blank line
    [`<p>One${emoji}</p><p>Two</p><p>Three</p>`, 'One🔥\nTwo\n\nThree']
  ]) {
    await pasteInto(page, '', {html, text: value});
    expect((await page.evaluate(() => window.chatInputEditorHarness.value())).value, html).toBe(value);
  }
});

for(const marked of [true, false]) test(`a pasted stylesheet formats what it matches, and many rules of it are read at once (${marked ? 'with' : 'without'} the fragment's marks)`, async({page}) => {
  const wrap = (body: string) => marked ? `<!--StartFragment-->${body}<!--EndFragment-->` : body;
  const paste = (html: string, text: string) => page.evaluate(({html, text}) => {
    const startTime = performance.now();
    window.chatInputEditorHarness.pasteClipboard({html, text});
    return performance.now() - startTime;
  }, {html, text});

  await paste('<style>.loud {font-weight: bold}</style>' + wrap('<p>A <span class="loud">B</span> C</p>'), 'A B C');
  expect(await page.evaluate(() => window.chatInputEditorHarness.value())).toMatchObject({
    value: 'A B C',
    entities: [{_: 'messageEntityBold', offset: 2, length: 1}]
  });

  // a copied row's selectors read it in its table, as it was on the page
  await page.evaluate(() => window.chatInputEditorHarness.setDocument({type: 'doc', content: [{type: 'paragraph'}]}));
  await paste(wrap('<tr><td class="loud">A</td><td>B</td></tr>') + '<style>table .loud {font-weight: bold}</style>', 'A\tB');
  expect((await page.evaluate(() => window.chatInputEditorHarness.value())).entities)
  .toContainEqual(expect.objectContaining({_: 'messageEntityBold', length: 1}));

  // every rule of its own property: appended one by one to an element's style, each reparsed all before it, and a
  // few KB of them took seconds, a minute at 17 KB
  await page.evaluate(() => window.chatInputEditorHarness.setDocument({type: 'doc', content: [{type: 'paragraph'}]}));
  const rules = Array.from({length: 300}, (_, index) => `i{--a${index}:1}`).join('');
  const elapsed = await paste(`<style>${rules}</style>` + wrap('<p>promo code: 1234' + '<i></i>'.repeat(100) + '</p>'), 'promo code: 1234');
  expect((await page.evaluate(() => window.chatInputEditorHarness.value())).value).toBe('promo code: 1234');
  expect(elapsed).toBeLessThan(1000);
});

test('a paste with nothing the field can hold changes nothing', async({page}) => {
  expect(await pasteInto(page, 'XY', {html: '<span></span>', text: ''})).toBe('paragraph("XY")');
});

test('a pasted link is shown in the field, in its line, whatever classes the page gave it', async({page}) => {
  const editor = page.locator('#editor');
  for(const className of ['hide', 'btn-menu-overlay surface-color-background primary-text']) {
    const html = `<p>Code 25 at <a href="https://example.com/shop">our shop</a>` +
      `<a href="https://example.com/more" class="${className}">, and more</a></p>`;
    await pasteInto(page, '', {html, text: 'Code 25 at our shop, and more'});
    // what the field holds is what is sent: all of it is on screen
    expect(await editor.evaluate((element) => (element as HTMLElement).innerText.trim())).toBe('Code 25 at our shop, and more');
    const field = await editor.boundingBox();
    const link = await editor.locator('a[href="https://example.com/more"]').boundingBox();
    expect(link.x >= field.x && link.y >= field.y &&
      link.x + link.width <= field.x + field.width && link.y + link.height <= field.y + field.height).toBe(true);
  }
});

test('lines copied out of a rich message\'s bubble paste back as lines', async({page}) => {
  // a message draws its paragraphs as the field does, with the same classes
  const html = await page.evaluate(() => {
    const classes = document.querySelector('#editor [data-chat-input-paragraph]').className;
    return `<p class="${classes}">One</p><p class="${classes}">Two</p>`;
  });
  expect(await pasteInto(page, '', {html, text: 'One\n\nTwo'})).toBe('paragraph("One") | paragraph("Two")');
});

for(const [name, html, end, expected] of [
  ['up to a list', '<p id="from">Some text</p><ul><li id="to">item one</li><li>item two</li></ul>', 0, 'paragraph("Some text")'],
  // as the Claude app draws paragraphs: no margins, a gap between them
  [
    'of two paragraphs',
    '<style>.md{display:grid;gap:16px}.md p{margin:0}</style><div class="md"><p id="from">One <b>bold</b>.</p><p id="to">Two.</p></div>',
    4,
    'paragraph("One ", "bold", ".") | paragraph() | paragraph("Two.")'
  ]
] as const) test(`a page's text copied ${name} pastes as the page shows it`, async({page, browserName}) => {
  test.skip(browserName !== 'chromium', 'clipboard permissions are granted over CDP');
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.evaluate(({html, end}) => {
    const host = document.body.appendChild(document.createElement('div'));
    host.style.userSelect = 'text';
    host.innerHTML = html;
    const range = document.createRange();
    range.setStart(host.querySelector('#from').firstChild, 0);
    range.setEnd(host.querySelector('#to').firstChild, end);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  }, {html, end});
  await page.keyboard.press('ControlOrMeta+c');
  await page.locator('#editor').focus();
  await page.keyboard.press('ControlOrMeta+v');
  await expect.poll(() => shape(page)).toBe(expected);
});

test('a message copied from the chat pastes back with its lines and spaces', async({page}) => {
  const text = 'Order !!!\n\n\n\nHere:  two spaces  \n  indented\nCash on delivery';
  const copied = await page.evaluate((text) => window.chatInputEditorHarness.messageClipboard({text, entities: []}), text);
  expect(copied.text).toBe(text);
  expect(await page.evaluate((copied) => window.chatInputEditorHarness.pasteClipboard(copied), copied)).toBe(true);
  expect((await page.evaluate(() => window.chatInputEditorHarness.value())).value).toBe(text);
});

test('messages copied together paste back as their plain text says, a sender\'s name as text', async({page}) => {
  const copied = await page.evaluate(() => window.chatInputEditorHarness.messageClipboard([
    {text: 'One\nTwo', entities: []},
    {text: 'Three', entities: []}
  ], ['<b>Ann</b>, [01.02.26 10:00]', 'Bob, [01.02.26 10:01]']));
  expect(copied.text).toBe('<b>Ann</b>, [01.02.26 10:00]\nOne\nTwo\n\nBob, [01.02.26 10:01]\nThree');
  expect(await page.evaluate((copied) => window.chatInputEditorHarness.pasteClipboard(copied), copied)).toBe(true);
  const pasted = await page.evaluate(() => window.chatInputEditorHarness.value());
  expect(pasted.value).toBe(copied.text);
  expect(pasted.entities).toEqual([]);
});

// an entity of any type, placed by the part of the text it is given with
type UnplacedEntity = MessageEntity extends infer Entity ? Entity extends MessageEntity ? Omit<Entity, 'offset' | 'length'> : never : never;

/** A message as the server sends it: its text, and its entities in the order of their offsets */
function buildMessage(parts: (string | [string, ...UnplacedEntity[]])[]) {
  let text = '';
  const entities: MessageEntity[] = [];
  for(const part of parts) {
    const [str, ...partEntities] = typeof(part) === 'string' ? [part] : part;
    partEntities.forEach((entity) => entities.push({...entity, offset: text.length, length: str.length} as MessageEntity));
    text += str;
  }
  return {text, entities};
}

// what the field holds as a mention's user id is the text of its `data-follow`
const sortedEntities = (entities: MessageEntity[]) => entities
.map((entity) => entity._ === 'messageEntityMentionName' ? {...entity, user_id: String(entity.user_id)} : entity)
.sort((a, b) => a.offset - b.offset || a.length - b.length || a._.localeCompare(b._));

const FORMATTED_MESSAGE = buildMessage([
  ['Bold', {_: 'messageEntityBold'}], ' ',
  ['Italic', {_: 'messageEntityItalic'}], ' ',
  ['Under', {_: 'messageEntityUnderline'}], ' ',
  ['Strike', {_: 'messageEntityStrike'}], ' ',
  ['code', {_: 'messageEntityCode'}], ' ',
  ['Spoiler', {_: 'messageEntitySpoiler'}], ' ',
  ['Link', {_: 'messageEntityTextUrl', url: 'https://example.com/'}], ' ',
  ['Ann', {_: 'messageEntityMentionName', user_id: 42}], ' ',
  ['both', {_: 'messageEntityBold'}, {_: 'messageEntityItalic'}], ' ',
  ['🔥', {_: 'messageEntityCustomEmoji', document_id: '5'}], ' ',
  ['10:00', {_: 'messageEntityFormattedDate', date: 1767261600, pFlags: {short_time: true}}], '\n',
  ['Quoted\nlines', {_: 'messageEntityBlockquote', pFlags: {}}], '\n',
  ['const a = 1;', {_: 'messageEntityPre', language: 'js'}], '\n',
  ['plain pre', {_: 'messageEntityPre', language: ''}], '\n',
  ['Folded', {_: 'messageEntityBlockquote', pFlags: {collapsed: true}}], '\n',
  // found in the text by the client and the server alike, so not something a draft sends
  '@durov #tag https://t.me/x /start'
]);

for(const via of ['paste event', 'system clipboard']) test(`a message copied from the chat pastes back with its formatting (${via})`, async({page, browserName}) => {
  const copied = await page.evaluate((message) => window.chatInputEditorHarness.messageClipboard(message), FORMATTED_MESSAGE);
  expect(copied.text).toBe(FORMATTED_MESSAGE.text);
  if(via === 'paste event') {
    expect(await page.evaluate((copied) => window.chatInputEditorHarness.pasteClipboard(copied), copied)).toBe(true);
  } else {
    test.skip(browserName !== 'chromium', 'clipboard permissions are granted over CDP');
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.evaluate((copied) => window.chatInputEditorHarness.copyToClipboard(copied), copied);
    await page.locator('#editor').focus();
    await page.keyboard.press('ControlOrMeta+v');
  }

  const pasted = await page.evaluate(() => window.chatInputEditorHarness.value());
  expect(pasted.value).toBe(FORMATTED_MESSAGE.text);
  expect(sortedEntities(pasted.entities)).toEqual(sortedEntities(FORMATTED_MESSAGE.entities));
});

test('a copied message\'s HTML says its formatting in tags any app reads', async({page}) => {
  const copied = await page.evaluate((message) => window.chatInputEditorHarness.messageClipboard(message), FORMATTED_MESSAGE);
  for(const tag of ['<strong>Bold</strong>', '<em>Italic</em>', '<u>Under</u>', '<s>Strike</s>', '<code>code</code>', '<blockquote', '<code data-language="js">']) {
    expect(copied.html).toContain(tag);
  }
  // a draft's format is a font family no other app has
  expect(copied.html).not.toMatch(/markup-(bold|italic|underline|strikethrough|monospace|quote)/);
});

test('messages copied together keep their formatting after their senders\' names', async({page}) => {
  const first = buildMessage([['Bold', {_: 'messageEntityBold'}], ' one\n', ['quote', {_: 'messageEntityBlockquote', pFlags: {}}]]);
  const second = buildMessage([['x = 1', {_: 'messageEntityPre', language: 'py'}]]);
  const heads = ['Ann, [01.02.26 10:00]', 'Bob, [01.02.26 10:01]'];
  const copied = await page.evaluate(({messages, heads}) => window.chatInputEditorHarness.messageClipboard(messages, heads), {messages: [first, second], heads});
  const text = `${heads[0]}\n${first.text}\n\n${heads[1]}\n${second.text}`;
  expect(copied.text).toBe(text);
  expect(await page.evaluate((copied) => window.chatInputEditorHarness.pasteClipboard(copied), copied)).toBe(true);

  const pasted = await page.evaluate(() => window.chatInputEditorHarness.value());
  expect(pasted.value).toBe(text);
  const shift = (entities: MessageEntity[], by: number) => entities.map((entity) => ({...entity, offset: entity.offset + by}));
  expect(sortedEntities(pasted.entities)).toEqual(sortedEntities([
    ...shift(first.entities, text.indexOf(first.text)),
    ...shift(second.entities, text.lastIndexOf(second.text))
  ]));
});

test('a code block inside a line of a copied message pastes back inside it', async({page}) => {
  const message = buildMessage(['before ', ['x = 1', {_: 'messageEntityPre', language: 'py'}], ' after\nnext']);
  const copied = await page.evaluate((message) => window.chatInputEditorHarness.messageClipboard(message), message);
  expect(await page.evaluate((copied) => window.chatInputEditorHarness.pasteClipboard(copied), copied)).toBe(true);

  const pasted = await page.evaluate(() => window.chatInputEditorHarness.value());
  expect(pasted.value).toBe(message.text);
  expect(sortedEntities(pasted.entities)).toEqual(sortedEntities(message.entities));
});

test('a code block ending with its line break keeps the empty line after it', async({page}) => {
  const message = buildMessage([['x\n', PRE], '\ny']);
  const copied = await page.evaluate((message) => window.chatInputEditorHarness.messageClipboard(message), message);
  expect(await page.evaluate((copied) => window.chatInputEditorHarness.pasteClipboard(copied), copied)).toBe(true);

  const pasted = await page.evaluate(() => window.chatInputEditorHarness.value());
  expect(pasted.value).toBe(message.text);
  expect(pasted.entities).toEqual(message.entities);
});

test('a copied quote edited elsewhere pastes with its lines, not a blank one around it', async({page}) => {
  const message = buildMessage(['before\n', ['quote', QUOTE], '\nafter']);
  const copied = await page.evaluate((message) => window.chatInputEditorHarness.messageClipboard(message), message);
  expect(copied.html).toContain('after<');
  const edited = {html: copied.html.replace('after<', 'AFTER<'), text: 'before\nquote\nAFTER'};
  expect(await page.evaluate((edited) => window.chatInputEditorHarness.pasteClipboard(edited), edited)).toBe(true);

  const pasted = await page.evaluate(() => window.chatInputEditorHarness.value());
  expect(pasted.value).toBe('before\nquote\nAFTER');
  expect(pasted.entities).toEqual([{...QUOTE, offset: 7, length: 5}]);
});

test('a copied message given a line more elsewhere pastes as its HTML is now', async({page}) => {
  const copied = await page.evaluate((message) => window.chatInputEditorHarness.messageClipboard(message), buildMessage([['one', {_: 'messageEntityBold'}], '\ntwo']));
  expect(copied.html).toContain('<br>two');
  const edited = {html: copied.html.replace('<br>two', '<br><br>two'), text: 'one\n\ntwo'};
  expect(await page.evaluate((edited) => window.chatInputEditorHarness.pasteClipboard(edited), edited)).toBe(true);
  expect((await page.evaluate(() => window.chatInputEditorHarness.value())).value).toBe('one\n\ntwo');
});

// another app may keep the wrapper and its metadata while changing what the HTML says
for(const {name, edit, value, entities} of [
  {name: 'its bold taken off', edit: ['<strong>Bold</strong>', 'Bold'], value: 'Bold Link', entities: [
    {_: 'messageEntityTextUrl', offset: 5, length: 4, url: 'https://old.example/'}
  ]},
  {name: 'its link pointed to another address', edit: ['https://old.example/', 'https://new.example/'], value: 'Bold Link', entities: [
    {_: 'messageEntityBold', offset: 0, length: 4},
    {_: 'messageEntityTextUrl', offset: 5, length: 4, url: 'https://new.example/'}
  ]}
] as {name: string, edit: [string, string], value: string, entities: MessageEntity[]}[]) test(`a copied message with ${name} in another app pastes as its HTML is now`, async({page}) => {
  const message = buildMessage([['Bold', {_: 'messageEntityBold'}], ' ', ['Link', {_: 'messageEntityTextUrl', url: 'https://old.example/'}]]);
  const copied = await page.evaluate((message) => window.chatInputEditorHarness.messageClipboard(message), message);
  // the HTML after the wrapper's metadata, which holds the link's address too
  const [from, to] = edit;
  const at = copied.html.lastIndexOf(from);
  expect(at).toBeGreaterThan(copied.html.indexOf('">'));
  const edited = {html: copied.html.slice(0, at) + to + copied.html.slice(at + from.length), text: copied.text};
  expect(await page.evaluate((edited) => window.chatInputEditorHarness.pasteClipboard(edited), edited)).toBe(true);

  const pasted = await page.evaluate(() => window.chatInputEditorHarness.value());
  expect(pasted.value).toBe(value);
  expect(sortedEntities(pasted.entities)).toEqual(sortedEntities(entities));
});

test('a copied quote in a right-to-left language keeps reading its own way', async({page}) => {
  const copied = await page.evaluate((message) => window.chatInputEditorHarness.messageClipboard(message), buildMessage([['مرحبا!', QUOTE]]));
  expect(copied.html).toContain('<blockquote dir="auto"');
});

test('a copied message\'s entities that are not whole ranges of its text are not taken', async({page}) => {
  // what any page can put on the clipboard: a range that never ends a loop over it must not hang the paste
  const json = JSON.stringify({text: 'abc', entities: [{_: 'messageEntityPre', offset: 1, length: 1e-17, language: ''}]});
  const html = `<span data-text-with-entities="${json.replace(/"/g, '&quot;')}">abc</span>`;
  expect(await page.evaluate((html) => window.chatInputEditorHarness.pasteClipboard({html, text: 'abc'}), html)).toBe(true);

  const pasted = await page.evaluate(() => window.chatInputEditorHarness.value());
  expect(pasted.value).toBe('abc');
  expect(pasted.entities).toEqual([]);
});

// a form's controls stand in for its own properties by their names (`form.tagName` is then the control): what is in
// a pasted form is pasted as text, and nothing of the clipboard's HTML reaches the field past its schema
const COPIED_SPAN = `<span data-text-with-entities="${JSON.stringify({text: 'x', entities: [], shape: ''}).replace(/"/g, '&quot;')}">`;
for(const [name, html] of [
  ['a copied message\'s', `${COPIED_SPAN}<form><input name="tagName"></form></span>` +
    '<form><input name="pmViewDesc"><input name="parentNode"></form><b>abc</b><iframe src="about:blank"></iframe>'],
  ['the parser\'s', '<form><input name="nodeName"><b>abc</b></form><iframe src="about:blank"></iframe>']
] as const) test(`a page's form named to break ${name} reading pastes as its text`, async({page, browserName}) => {
  test.skip(browserName !== 'chromium', 'clipboard permissions are granted over CDP');
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  // the page's own copy: what it selected is `abc`, the HTML its copy handler puts beside it is its own
  await page.evaluate((html) => {
    const host = document.body.appendChild(document.createElement('div'));
    host.style.userSelect = 'text';
    host.textContent = 'abc';
    getSelection().selectAllChildren(host);
    document.addEventListener('copy', (event) => {
      event.clipboardData.setData('text/html', html);
      event.clipboardData.setData('text/plain', 'abc');
      event.preventDefault();
    }, {once: true});
  }, html);
  await page.keyboard.press('ControlOrMeta+c');
  await page.locator('#editor').focus();
  await page.keyboard.press('ControlOrMeta+v');

  await expect.poll(() => shape(page)).toBe('paragraph("abc")');
  expect(await page.locator('#editor iframe, #editor form, #editor input').count()).toBe(0);
});

// a paragraph's edge joins the line the copy is pasted into; a quote or a code block stays whole
const PRE: Omit<MessageEntity.messageEntityPre, 'offset' | 'length'> = {_: 'messageEntityPre', language: ''};
const QUOTE: Omit<MessageEntity.messageEntityBlockquote, 'offset' | 'length'> = {_: 'messageEntityBlockquote', pFlags: {}};
for(const {name, parts, at, value, entity} of [
  {name: 'a code block', parts: [['x = 1', PRE]], at: 'A|B', value: 'A\nx = 1\nB', entity: {...PRE, offset: 2, length: 5}},
  {name: 'a code block', parts: [['x = 1', PRE]], at: '|', value: 'x = 1', entity: {...PRE, offset: 0, length: 5}},
  {name: 'a quote', parts: [['Quoted', QUOTE]], at: 'A|B', value: 'A\nQuoted\nB', entity: {...QUOTE, offset: 2, length: 6}},
  {name: 'text and a code block', parts: ['text\n', ['x = 1', PRE]], at: 'A|B', value: 'Atext\nx = 1\nB', entity: {...PRE, offset: 6, length: 5}}
] as {name: string, parts: Parameters<typeof buildMessage>[0], at: string, value: string, entity: MessageEntity}[]) test(`${name} copied from the chat pastes into ${JSON.stringify(at)} as a block`, async({page}) => {
  const [before, after] = at.split('|');
  if(before || after) {
    await page.evaluate((text) => window.chatInputEditorHarness.setDocument({type: 'doc', content: [{
      type: 'paragraph', content: [{type: 'text', text}]
    }]}), before + after);
    expect(await page.evaluate((position) => window.chatInputEditorHarness.setTextSelection(position, position), 1 + before.length)).toBe(true);
  }

  const copied = await page.evaluate((message) => window.chatInputEditorHarness.messageClipboard(message), buildMessage(parts));
  expect(await page.evaluate((copied) => window.chatInputEditorHarness.pasteClipboard(copied), copied)).toBe(true);

  const pasted = await page.evaluate(() => window.chatInputEditorHarness.value());
  expect(pasted.value).toBe(value);
  expect(pasted.entities).toEqual([entity]);
});

// quotes do not nest: into a quote, a copied quote is its text, and the rest of the copy stays in that quote
for(const {name, parts, value} of [
  {name: 'a quote', parts: [['Quoted', QUOTE]], value: 'AQuotedB'},
  {name: 'a quote and text after it', parts: [['Quoted', QUOTE], '\ntail'], value: 'AQuoted\ntailB'},
  {name: 'text and a quote after it', parts: ['head\n', ['Quoted', QUOTE]], value: 'Ahead\nQuotedB'}
] as {name: string, parts: Parameters<typeof buildMessage>[0], value: string}[]) test(`${name} copied from the chat pastes into a quote as its text`, async({page}) => {
  await page.evaluate(() => window.chatInputEditorHarness.setDocument({type: 'doc', content: [{
    type: 'blockquote', content: [{type: 'paragraph', content: [{type: 'text', text: 'AB'}]}]
  }]}));
  const [{from}] = (await page.evaluate(() => window.chatInputEditorHarness.textblocks())).filter(({text}) => text === 'AB');
  expect(await page.evaluate((position) => window.chatInputEditorHarness.setTextSelection(position, position), from + 1)).toBe(true);

  const copied = await page.evaluate((message) => window.chatInputEditorHarness.messageClipboard(message), buildMessage(parts));
  expect(await page.evaluate((copied) => window.chatInputEditorHarness.pasteClipboard(copied), copied)).toBe(true);

  const pasted = await page.evaluate(() => window.chatInputEditorHarness.value());
  expect(pasted.value).toBe(value);
  expect(pasted.entities).toEqual([{...QUOTE, offset: 0, length: value.length}]);
});

test('a quote copied from the chat stays a quote pasted into a quote\'s author line', async({page}) => {
  await page.evaluate(() => {
    window.chatInputEditorHarness.setDocument({type: 'doc', content: [{type: 'blockquote', content: [
      {type: 'paragraph', content: [{type: 'text', text: 'Q'}]},
      {type: 'blockquoteCaption', content: [{type: 'text', text: 'AB'}]}
    ]}]});
    window.chatInputEditorHarness.setExpanded(true);
  });
  const [{from}] = (await page.evaluate(() => window.chatInputEditorHarness.textblocks())).filter(({text}) => text === 'AB');
  expect(await page.evaluate((position) => window.chatInputEditorHarness.setTextSelection(position, position), from + 1)).toBe(true);

  const copied = await page.evaluate((message) => window.chatInputEditorHarness.messageClipboard(message), buildMessage(['head\n', ['Quoted', QUOTE]]));
  expect(await page.evaluate((copied) => window.chatInputEditorHarness.pasteClipboard(copied), copied)).toBe(true);

  // the author line is a quote's last: what follows a line there goes after the quote
  const pasted = await page.evaluate(() => window.chatInputEditorHarness.value());
  expect(pasted.entities).toContainEqual({...QUOTE, offset: pasted.value.indexOf('Quoted'), length: 6});
});

test('a copied message pasted over a whole selected table is the message, not that table', async({page}) => {
  expect(await page.evaluate(() => window.chatInputEditorHarness.insertStructuralBlock('table'))).toBe(true);
  expect(await page.evaluate(() => window.chatInputEditorHarness.setCaretInNode('paragraph', 0))).toBe(true);
  await page.keyboard.insertText('Cell');
  // the first Select All takes the cell's text, the second the table's cells
  for(let i = 0; i < 2; ++i) {
    await page.keyboard.press('ControlOrMeta+a');
    await settle(page);
  }
  expect((await page.evaluate(() => window.chatInputEditorHarness.selection())).type).toBe('cell');

  const message = buildMessage([['Pasted', {_: 'messageEntityBold'}], ' text']);
  const copied = await page.evaluate((message) => window.chatInputEditorHarness.messageClipboard(message), message);
  expect(await page.evaluate((copied) => window.chatInputEditorHarness.pasteClipboard(copied), copied)).toBe(true);
  expect((await page.evaluate(() => window.chatInputEditorHarness.value())).value).toContain('Pasted text');
});

test('a copied message edited elsewhere pastes as its HTML is now, not as it was copied', async({page}) => {
  const message = buildMessage([['Bold', {_: 'messageEntityBold'}], ' ', ['code', {_: 'messageEntityCode'}], ' tail']);
  const copied = await page.evaluate((message) => window.chatInputEditorHarness.messageClipboard(message), message);
  expect(copied.html).toContain(' tail<');
  const edited = {html: copied.html.replace(' tail<', ' end<'), text: 'Bold code end'};
  expect(await page.evaluate((edited) => window.chatInputEditorHarness.pasteClipboard(edited), edited)).toBe(true);

  const pasted = await page.evaluate(() => window.chatInputEditorHarness.value());
  expect(pasted.value).toBe('Bold code end');
  // the HTML still says where the inline code is
  expect(pasted.entities).toContainEqual({_: 'messageEntityCode', offset: 5, length: 4});
});

test('a copied message pasted inside a line joins it', async({page}) => {
  await page.evaluate(() => window.chatInputEditorHarness.setDocument({type: 'doc', content: [{
    type: 'paragraph', content: [{type: 'text', text: 'AB'}]
  }]}));
  expect(await page.evaluate(() => window.chatInputEditorHarness.setTextSelection(2, 2))).toBe(true);
  const message = buildMessage([['bold', {_: 'messageEntityBold'}], ' ', ['code', {_: 'messageEntityCode'}]]);
  const copied = await page.evaluate((message) => window.chatInputEditorHarness.messageClipboard(message), message);
  expect(await page.evaluate((copied) => window.chatInputEditorHarness.pasteClipboard(copied), copied)).toBe(true);

  const pasted = await page.evaluate(() => window.chatInputEditorHarness.value());
  expect(pasted.value).toBe('Abold codeB');
  expect(sortedEntities(pasted.entities)).toEqual([
    {_: 'messageEntityBold', offset: 1, length: 4},
    {_: 'messageEntityCode', offset: 6, length: 4}
  ]);
});

test('a mention and a code block copied out of the field paste back as they were', async({page}) => {
  await page.evaluate(() => window.chatInputEditorHarness.setDocument({type: 'doc', content: [
    {type: 'paragraph', content: [
      {type: 'text', text: 'Ann', marks: [{type: 'mentionName', attrs: {userId: '42'}}]},
      {type: 'text', text: ' and '},
      {type: 'text', text: 'Link', marks: [{type: 'link', attrs: {href: 'https://example.com/'}}]}
    ]},
    {type: 'codeBlock', attrs: {language: 'js'}, content: [{type: 'text', text: 'const a = 1;'}]},
    {type: 'codeBlock', attrs: {language: ''}, content: [{type: 'text', text: 'plain'}]}
  ]}));
  const before = await page.evaluate(() => window.chatInputEditorHarness.value());
  await page.locator('#editor').focus();
  await page.keyboard.press('ControlOrMeta+a');
  const copied = await page.evaluate(() => window.chatInputEditorHarness.clipboard());
  await page.evaluate(() => window.chatInputEditorHarness.setDocument({type: 'doc', content: [{type: 'paragraph'}]}));
  expect(await page.evaluate((copied) => window.chatInputEditorHarness.pasteClipboard(copied), copied)).toBe(true);

  const pasted = await page.evaluate(() => window.chatInputEditorHarness.value());
  expect(pasted.value).toBe('Ann and Link\nconst a = 1;\nplain');
  expect(pasted.value).toBe(before.value);
  expect(sortedEntities(pasted.entities)).toEqual(sortedEntities([
    {_: 'messageEntityMentionName', offset: 0, length: 3, user_id: 42},
    {_: 'messageEntityTextUrl', offset: 8, length: 4, url: 'https://example.com/'},
    {_: 'messageEntityPre', offset: 13, length: 12, language: 'js'},
    {_: 'messageEntityPre', offset: 26, length: 5, language: ''}
  ]));
});

/**
 * Selects the drawn message's text from the character `from` of the first occurrence of `start`
 * (or of the text in the `startIn` element, its end with `fromEnd`) to the character `to` of the
 * first occurrence of `end` after it (or the start of the text in the `endIn` element); a missing
 * start or end stands for that edge of the bubble's message element, its time included (a triple
 * click)
 */
async function selectInMessage(page: Page, selection: {
  start?: string,
  startIn?: string,
  from?: number,
  fromEnd?: boolean,
  end?: string,
  endIn?: string,
  to?: number
}) {
  await page.evaluate(({start, startIn, from = 0, fromEnd, end, endIn, to = 0}) => {
    const root = document.getElementById('message-text');
    const message = root.closest('.message');
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    while(walker.nextNode()) nodes.push(walker.currentNode as Text);
    const find = (needle: string, after?: Text) => nodes.slice(after ? nodes.indexOf(after) : 0).find((node) => node.data.includes(needle));
    const range = document.createRange();
    const startNode = startIn ? root.querySelector(startIn).firstChild as Text : start && find(start);
    if(startNode) range.setStart(startNode, fromEnd ? startNode.data.length : (start ? startNode.data.indexOf(start) : 0) + from);
    else range.setStart(message, 0);
    const endNode = endIn ? root.querySelector(endIn).firstChild as Text : end && find(end, startNode);
    if(endNode) range.setEnd(endNode, (end ? endNode.data.indexOf(end) : 0) + to);
    else range.setEnd(message, message.childNodes.length);
    (document.activeElement as HTMLElement)?.blur();
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  }, selection);
}

/** What a copy put on the clipboard, read in the copy event once the app has handled it */
async function copySelection(page: Page, browserName: string) {
  // WebKit on Linux sends no copy for the shortcut when nothing has the focus: the event is the same
  if(browserName === 'webkit') return page.evaluate(() => {
    const clipboardData = new DataTransfer();
    document.body.dispatchEvent(new ClipboardEvent('copy', {clipboardData, bubbles: true, cancelable: true}));
    return {html: clipboardData.getData('text/html'), text: clipboardData.getData('text/plain')};
  });

  await page.evaluate(() => window.addEventListener('copy', (e) => {
    (window as any).copied = {html: e.clipboardData.getData('text/html'), text: e.clipboardData.getData('text/plain')};
  }, {once: true}));
  await page.keyboard.press('ControlOrMeta+c');
  return page.evaluate(() => (window as any).copied as {html: string, text: string});
}

/** The entities of `text` between `start` and `end`, each cut to its part there */
function cutEntities(entities: MessageEntity[], start: number, end: number) {
  return entities
  .filter((entity) => entity.offset < end && entity.offset + entity.length > start)
  .map((entity) => {
    const from = Math.max(entity.offset, start), to = Math.min(entity.offset + entity.length, end);
    return {...entity, offset: from - start, length: to - from};
  });
}

test('a selection that takes a reply\'s text with the message\'s is the browser\'s to copy', async({page, browserName}) => {
  await page.evaluate((message) => window.chatInputEditorHarness.drawMessage(message, {reply: 'Replied to'}), FORMATTED_MESSAGE);
  await page.evaluate(() => {
    const reply = document.querySelector('.reply').firstChild as Text;
    const bold = document.querySelector('#message-text strong').firstChild as Text;
    const range = document.createRange();
    range.setStart(reply, 0);
    range.setEnd(bold, 2);
    (document.activeElement as HTMLElement)?.blur();
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  });
  // the app puts nothing on the clipboard in the event: the browser copies the selection after it
  expect(await copySelection(page, browserName)).toEqual({html: '', text: ''});
});

test('a selection that takes a reply\'s emoji with the message\'s text is the browser\'s to copy', async({page, browserName}) => {
  const emoji = '<img class="emoji" alt="🔥" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==">';
  await page.evaluate(({message, emoji}) => window.chatInputEditorHarness.drawMessage(message, {reply: emoji}), {message: FORMATTED_MESSAGE, emoji});
  await page.evaluate(() => {
    const bold = document.querySelector('#message-text strong').firstChild as Text;
    const range = document.createRange();
    range.setStart(document.querySelector('.reply'), 0);
    range.setEnd(bold, 2);
    (document.activeElement as HTMLElement)?.blur();
    getSelection().removeAllRanges();
    getSelection().addRange(range);
  });
  expect(await copySelection(page, browserName)).toEqual({html: '', text: ''});
});

test('a selection in a message shown otherwise than its text (a translation) is the browser\'s to copy', async({page, browserName}) => {
  // the translation starts as the text does, and goes on
  const message = buildMessage([['Hello', {_: 'messageEntityBold'}]]);
  const shown = buildMessage([['Hello', {_: 'messageEntityBold'}], ' world']);
  await page.evaluate(({message, shown}) => window.chatInputEditorHarness.drawMessage(message, {shown}), {message, shown});
  await selectInMessage(page, {});
  expect(await copySelection(page, browserName)).toEqual({html: '', text: ''});
});

const DATE_OFFSET = FORMATTED_MESSAGE.text.indexOf('10:00');
for(const selection of [
  {name: 'all of it, by a triple click'},
  // highlighted, the code's first word is a text node of its own
  {name: 'from inside a word to inside a code block', start: 'Italic', from: 2, end: 'const', to: 5},
  // a date is drawn as the local time: a selection starting in it takes it whole, as its text in the message
  {name: 'from inside a date', startIn: '.formatted-date', from: 2, end: 'Quoted', to: 6, textStart: DATE_OFFSET},
  // at an edge of the date nothing of it is selected
  {name: 'from the end of a date', startIn: '.formatted-date', fromEnd: true, end: 'Quoted', to: 6, textStart: DATE_OFFSET + 5},
  {name: 'up to the start of a date', start: 'both', endIn: '.formatted-date', textEnd: DATE_OFFSET}
]) test(`a selection in a message copies its part with the formatting: ${selection.name}`, async({page, browserName}) => {
  const {text, entities} = FORMATTED_MESSAGE;
  await page.evaluate((message) => window.chatInputEditorHarness.drawMessage(message), FORMATTED_MESSAGE);
  // the code is highlighted after it is drawn, its text put anew: a selection set before loses its end there
  await page.waitForFunction(() => document.querySelector('#message-text code .prism-token'));
  const start = selection.textStart ?? (selection.start ? text.indexOf(selection.start) + (selection.from ?? 0) : 0);
  const end = selection.textEnd ?? (selection.end ? text.indexOf(selection.end) + (selection.to ?? 0) : text.length);

  await selectInMessage(page, selection);
  const copied = await copySelection(page, browserName);
  expect(copied.text).toBe(text.slice(start, end));
  expect(await page.evaluate((copied) => window.chatInputEditorHarness.pasteClipboard(copied), copied)).toBe(true);

  const pasted = await page.evaluate(() => window.chatInputEditorHarness.value());
  expect(pasted.value).toBe(text.slice(start, end));
  expect(sortedEntities(pasted.entities)).toEqual(sortedEntities(cutEntities(entities, start, end)));
});
