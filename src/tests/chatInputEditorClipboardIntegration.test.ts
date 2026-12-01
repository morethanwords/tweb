import {
  useChatInputEditorHarness,
  TiptapEditorInternals,
  tableDocument,
  currentTable
} from '@/tests/helpers/chatInputEditorHarness';
import {dispatchPaste} from '@/tests/helpers/chatInputEditor';
import type {JSONContent} from '@tiptap/core';
import {Slice} from '@tiptap/pm/model';
import {AllSelection, Plugin, TextSelection} from '@tiptap/pm/state';
import {CellSelection} from '@tiptap/pm/tables';
import {createChatInputEditorTestData} from '@components/chat/inputEditor/testData';
import {copiedRange} from '@components/chat/inputEditor/selectionSlice';
import getRichValueWithCaret from '@helpers/dom/getRichValueWithCaret';
import type {PageBlock, Photo, RichMessage} from '@layer';

describe('Tiptap chat input editor: Clipboard', () => {
  const {mountEditor, mountInputFieldEditor, logicalContent} = useChatInputEditorHarness();

  test('routes every paste through ProseMirror', () => {
    const {editor} = mountEditor();
    const tiptap = (editor as TiptapEditorInternals).editor;
    const handlePaste = tiptap.view.someProp('handlePaste');
    const pasteEvent = (html: string) => {
      const event = new Event('paste', {bubbles: true, cancelable: true}) as ClipboardEvent;
      Object.defineProperty(event, 'clipboardData', {
        value: {getData: (type: string) => type === 'text/html' ? html : ''}
      });
      return event;
    };

    expect(handlePaste?.(tiptap.view, pasteEvent('<p>text</p>'), Slice.empty)).toBe(false);
    expect(handlePaste?.(tiptap.view, pasteEvent('<table><tr><td>A</td></tr></table>'), Slice.empty)).toBe(false);

    tiptap.commands.setContent(tableDocument([['A', 'B'], ['C', 'D']]));
    tiptap.commands.setTextSelection(4);
    expect(handlePaste?.(tiptap.view, pasteEvent('<p>cell text</p>'), Slice.empty)).toBe(false);
  });

  test.each([
    ['HTML', 'transformPastedHTML'],
    ['plain text', 'transformPastedText']
  ] as const)('keeps from the browser a paste whose %s could not be read', (_name, hook) => {
    const {editor, input} = mountEditor();
    // ProseMirror prevents the default once it has read the clipboard: a reader that throws on the way would
    // leave the clipboard's HTML to the browser, which puts it into the field as it is
    (editor as TiptapEditorInternals).editor.registerPlugin(new Plugin({props: {
      [hook]: () => {
        throw new Error('unreadable');
      }
    }}));
    const errors: string[] = [];
    const onError = (event: ErrorEvent) => {
      errors.push(event.error?.message);
      event.preventDefault();
    };
    window.addEventListener('error', onError);
    const event = dispatchPaste(input, hook === 'transformPastedHTML' ? '<p>text</p>' : '', 'text');
    window.removeEventListener('error', onError);

    expect(errors).toEqual(['unreadable']);
    expect(event.defaultPrevented).toBe(true);
    expect(editor.getRichValue().value).toBe('');
  });

  // a field has no forms: a pasted one is the block it is read as, with what is in it and its formatting
  test.each([
    ['side by side', (tag: string) => `<${tag}>one</${tag}><${tag}>two</${tag}>`, 'one\ntwo'],
    ['formatted', (tag: string) => `<p>A</p><${tag} style="font-weight: bold">B</${tag}>`, 'A\nB']
  ])('pastes forms %s as the blocks they are', (_name, html, text) => {
    const pasted = (tag: string) => {
      const {editor, input} = mountEditor();
      dispatchPaste(input, html(tag), text);
      const value = editor.getRichValue();
      editor.destroy();
      return value;
    };
    expect(pasted('form')).toEqual(pasted('div'));
  });

  test.each([false, true])('pastes only the HTML clipboard fragment, plainOnly=%s', (plainOnly) => {
    const {editor, input} = mountEditor(undefined, {plainOnly});
    const tiptap = (editor as TiptapEditorInternals).editor;
    const text = 'Register as a Limited Liability Company without “FZ” in your name, unique to ' +
      'Shams Free Zone for a more mainland-like presence.';
    const html = '<html><head><title>Shams Free Zone</title></head><body>' +
      '<nav><p>Packages</p></nav><h2>Exclusive LLC Suffix</h2>' +
      `<!--StartFragment--><p><strong>${text}</strong></p><!--EndFragment-->` +
      '<h2>Cost-Effective Setup Packages</h2><p>Other page content</p></body></html>';
    const event = new Event('paste', {bubbles: true, cancelable: true}) as ClipboardEvent;
    Object.defineProperty(event, 'clipboardData', {value: {
      getData: (type: string) => type === 'text/html' ? html : type === 'text/plain' ? text : ''
    }});

    input.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
    expect(editor.getRichValue()).toMatchObject({
      value: text,
      entities: [{_: 'messageEntityBold', offset: 0, length: text.length}]
    });
    expect(logicalContent(tiptap)).toMatchObject([{type: 'paragraph'}]);
    expect(logicalContent(tiptap)).toHaveLength(1);
  });

  test.each([false, true])('uses the plain selection when a full HTML document includes unselected content, plainOnly=%s', (plainOnly) => {
    const {editor, input} = mountEditor(undefined, {plainOnly});
    const text = 'Diversify your offerings by combining up to five business activities, across multiple different industries.';
    // Reduced from a native Chromium copy inside a details element: no fragment comments,
    // a serialized shadow slot, and unrelated following content in the HTML representation.
    const html = '<meta charset="utf-8"><html><body><div><details open>' +
      `<slot id="details-content" pseudo="details-content"><div><p>${text}</p></div></slot></details>` +
      '<details><summary>Another activity</summary></details></div>' +
      '<footer><p>Other page content</p></footer></body></html><br class="Apple-interchange-newline">';
    const event = new Event('paste', {bubbles: true, cancelable: true});
    Object.defineProperty(event, 'clipboardData', {value: {
      getData: (type: string) => type === 'text/html' ? html : type === 'text/plain' ? text + '\n\n' : ''
    }});

    input.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
    expect(editor.getRichValue().value.trimEnd()).toBe(text);
    expect((editor as TiptapEditorInternals).editor.state.doc.textContent).toBe(text);
    expect(logicalContent((editor as TiptapEditorInternals).editor).every((node) => node.type === 'paragraph')).toBe(true);
  });

  test.each(['', '<noscript>fallback</noscript>', '<object>fallback</object>'])('keeps matching full-document HTML formatting beside ignored %s', (ignored) => {
    const {editor, input} = mountEditor();
    const event = new Event('paste', {bubbles: true, cancelable: true});
    Object.defineProperty(event, 'clipboardData', {value: {
      getData: (type: string) => type === 'text/html' ?
        '<html><head><title>Source</title><style>p {color: red}</style></head><body><p><strong>bold</strong></p><p>tail</p>' + ignored + '</body></html>' :
        type === 'text/plain' ? 'bold\ntail' : ''
    }});

    input.dispatchEvent(event);

    expect(editor.getRichValue()).toMatchObject({
      value: 'bold\ntail',
      entities: [{_: 'messageEntityBold', offset: 0, length: 4}]
    });
  });

  test.each([
    {text: '**bold**', value: 'bold', entity: 'messageEntityBold'},
    {text: '__italic__', value: 'italic', entity: 'messageEntityItalic'}
  ])('parses $entity Markdown in a fallback paste after an internal clipboard paste', ({text, value, entity}) => {
    const {editor, input} = mountEditor();
    const tiptap = (editor as TiptapEditorInternals).editor;
    dispatchPaste(input, '<p data-pm-slice="1 1 []">internal</p>', 'internal');
    tiptap.commands.setContent({type: 'doc', content: [{type: 'paragraph'}]});

    dispatchPaste(input, `<html><body><p>${text}</p><footer>Outside the selection</footer></body></html>`, text);

    expect(editor.getRichValue()).toMatchObject({
      value,
      entities: [{_: entity, offset: 0, length: value.length}]
    });
  });

  test('keeps the formatting and table or list context of a clipboard fragment', () => {
    const {editor} = mountEditor();
    const tiptap = (editor as TiptapEditorInternals).editor;
    const pasted = (html: string) => {
      tiptap.commands.setContent({type: 'doc', content: [{type: 'paragraph'}]});
      expect(tiptap.view.pasteHTML(html, new Event('paste') as ClipboardEvent)).toBe(true);
      return logicalContent(tiptap) as JSONContent[];
    };

    pasted('<p><strong>Before <!--StartFragment-->selected<!--EndFragment--> after</strong></p>');
    expect(editor.getRichValue()).toMatchObject({
      value: 'selected',
      entities: [{_: 'messageEntityBold', offset: 0, length: 8}]
    });
    expect(pasted('<ol start="7"><!--StartFragment--><li>one</li><li>two</li><!--EndFragment--></ol>'))
    .toMatchObject([{type: 'orderedList', attrs: {start: 7}, content: [{type: 'listItem'}, {type: 'listItem'}]}]);
    for(const {attributes, before, start} of [
      {attributes: 'start="7"', before: '<li>Before</li>', start: 8},
      {attributes: 'reversed', before: '<li>Before</li>', start: 2},
      {attributes: 'start="1" data-list-start-explicit="false"', before: '<li>Before</li>', start: 2},
      {attributes: '', before: '<li value="20">Before</li>', start: 21}
    ]) {
      expect(pasted(`<ol ${attributes}>${before}<!--StartFragment--><li>one</li><li>two</li><!--EndFragment--></ol>`))
      .toMatchObject([{type: 'orderedList', attrs: {start}, content: [{type: 'listItem'}, {type: 'listItem'}]}]);
    }

    const [wrapper] = pasted('<table><tbody><tr><td>Before</td></tr><!--StartFragment-->' +
      '<tr><td>A</td><td>B</td></tr><!--EndFragment--><tr><td>After</td></tr></tbody></table>');
    const table = wrapper.content.find((node) => node.type === 'table');
    expect(table.content).toHaveLength(1);
    expect(table.content[0].content).toHaveLength(2);
    expect(editor.getRichValue().value).toBe('A B');
  });

  test.each([
    {type: 'orderedList', html: '<ol start="7"><li><div><p>Before <!--StartFragment-->selected<!--EndFragment--> after</p></div></li></ol>', text: 'selected'},
    {type: 'chatTableWrapper', html: '<table><tr><td><p>Before <!--StartFragment-->selected<!--EndFragment--> after</p></td></tr></table>', text: 'selected'},
    {type: 'codeBlock', html: '<pre><code>Before\n<!--StartFragment-->  first\n    second<!--EndFragment-->\nafter</code></pre>', text: '  first\n    second'}
  ])('keeps the $type ancestry of markers inside its text', ({type, html, text}) => {
    const {editor} = mountEditor();
    const tiptap = (editor as TiptapEditorInternals).editor;
    expect(tiptap.view.pasteHTML(html, new Event('paste') as ClipboardEvent)).toBe(true);

    expect((logicalContent(tiptap) as JSONContent[])[0].type).toBe(type);
    expect(tiptap.state.doc.textContent).toBe(text);
  });

  test.each([
    {html: '<ol start="7"><li>Before</li><li><!--StartFragment-->one</li><li>two</li></ol><p>tail<!--EndFragment--></p>', start: 8},
    {html: '<ol><li value="20">Before</li><li><!--StartFragment-->one</li><li>two</li></ol><p>tail<!--EndFragment--></p>', start: 21},
    {html: '<p><!--StartFragment-->lead</p><ol reversed><li>three</li><li>two<!--EndFragment--></li><li>After</li></ol>', start: 3}
  ])('keeps a partially cloned list at $start when the selection extends outside it', ({html, start}) => {
    const {editor} = mountEditor();
    const tiptap = (editor as TiptapEditorInternals).editor;
    expect(tiptap.view.pasteHTML(html, new Event('paste') as ClipboardEvent)).toBe(true);

    const list = (logicalContent(tiptap) as JSONContent[]).find((node) => node.type === 'orderedList');
    expect(list.attrs.start).toBe(start);
    expect(list.content).toHaveLength(2);
  });

  test.each([false, true])('keeps a whole list\'s start implicit, reversed=%s', (reversed) => {
    const {editor} = mountEditor();
    const tiptap = (editor as TiptapEditorInternals).editor;
    expect(tiptap.view.pasteHTML(`<!--StartFragment--><ol${reversed ? ' reversed' : ''}>` +
      '<li>one</li><li>two</li></ol><!--EndFragment-->', new Event('paste') as ClipboardEvent)).toBe(true);

    const list = () => (logicalContent(tiptap) as JSONContent[])[0];
    expect(list().attrs.startExplicit).toBe(false);
    tiptap.commands.setTextSelection(3);
    tiptap.commands.updateAttributes('orderedList', {reversed: !reversed});
    expect(list().attrs).toMatchObject({startExplicit: false, reversed: !reversed});
    expect(editor.getRichValue().value).toBe(reversed ? '1. one\n2. two' : '2. one\n1. two');
  });

  test.each([
    '<tr><td>A</td><td>B</td></tr>',
    '<td>A</td><td>B</td>'
  ])('keeps the table structure of a bare fragment followed by CSS: %s', (part) => {
    const {editor} = mountEditor();
    const tiptap = (editor as TiptapEditorInternals).editor;
    expect(tiptap.view.pasteHTML(`<!--StartFragment-->${part}<!--EndFragment-->` +
      '<style>td {font-weight: bold}</style>', new Event('paste') as ClipboardEvent)).toBe(true);

    const [wrapper] = logicalContent(tiptap) as JSONContent[];
    expect(wrapper.type).toBe('chatTableWrapper');
    const table = wrapper.content.find((node) => node.type === 'table');
    expect(table.content).toHaveLength(1);
    expect(table.content[0].content).toHaveLength(2);
    expect(editor.getRichValue().value).toBe('A B');
  });

  test.each([
    {part: '<tr><td>A</td><td>B</td></tr>', cells: false},
    {part: '<tr><td>A</td><td>B</td></tr>', cells: true},
    {part: '<td>A</td><td>B</td>', cells: false},
    {part: '<td>A</td><td>B</td>', cells: true}
  ])('pastes a bare fragment into the existing cell grid, cells=$cells: $part', ({part, cells}) => {
    const {editor} = mountEditor();
    const tiptap = (editor as TiptapEditorInternals).editor;
    tiptap.commands.setContent(tableDocument([['X', 'Y']], false));
    const {map, start} = currentTable(tiptap);
    if(cells) tiptap.view.dispatch(tiptap.state.tr.setSelection(CellSelection.create(
      tiptap.state.doc, start + map.map[0], start + map.map[1]
    )));
    else tiptap.commands.setTextSelection(start + map.map[0] + 2);

    expect(tiptap.view.pasteHTML(`<!--StartFragment-->${part}<!--EndFragment-->`, new Event('paste') as ClipboardEvent)).toBe(true);

    const {table} = currentTable(tiptap);
    expect(table.childCount).toBe(1);
    expect([table.child(0).child(0).textContent, table.child(0).child(1).textContent]).toEqual(['A', 'B']);
    let count = 0;
    tiptap.state.doc.descendants((node) => {if(node.type.name === 'table') ++count;});
    expect(count).toBe(1);
  });

  test('copies a selection that ends where a list item\'s line begins without that line, nor the item', () => {
    const {editor} = mountEditor();
    const tiptap = (editor as TiptapEditorInternals).editor;
    tiptap.commands.setContent({type: 'doc', content: [
      {type: 'paragraph', content: [{type: 'text', text: 'A'}]},
      {type: 'paragraph'},
      {type: 'bulletList', content: [{type: 'listItem', content: [{type: 'paragraph', content: [{type: 'text', text: 'B'}]}]}]},
      {type: 'paragraph', content: [{type: 'text', text: 'C'}]}
    ]});
    const document = tiptap.state.doc;
    // "A" is 1-2, the empty line 4, "B" 8-9, "C" 13-14; what the copy holds, and what it pastes into an
    // empty field
    const copied = (from: number, to: number) => {
      tiptap.commands.setContent(document.toJSON());
      tiptap.commands.setTextSelection({from, to});
      const {text, dom} = tiptap.view.serializeForClipboard(tiptap.state.selection.content());
      tiptap.commands.setContent({type: 'doc', content: [{type: 'paragraph'}]});
      tiptap.view.pasteHTML(dom.innerHTML, new Event('paste') as ClipboardEvent);
      return {text, pasted: (logicalContent(tiptap) as JSONContent[]).map((node) => node.type)};
    };
    // up to the start of the item: the empty line it crossed stays, the item does not come along
    expect(copied(1, 8)).toEqual({text: 'A\n', pasted: ['paragraph']});
    // from the end of the item: the line after it alone
    expect(copied(9, 14)).toEqual({text: 'C', pasted: ['paragraph']});

    // a plain line's break, nothing but line breaks, a whole document: as selected
    expect(copiedRange(TextSelection.create(document, 1, 4))).toBeUndefined();
    expect(copiedRange(TextSelection.create(document, 2, 4))).toBeUndefined();
    expect(copiedRange(new AllSelection(document))).toBeUndefined();

    // begun in an empty item, ended in one: the item with it, its checkbox too
    const item = (text: string, attrs?: JSONContent['attrs']): JSONContent => (
      {type: 'listItem', attrs, content: [{type: 'paragraph', content: text ? [{type: 'text', text}] : undefined}]}
    );
    tiptap.commands.setContent({type: 'doc', content: [{type: 'bulletList', content: [item('', {checkbox: true, checked: true}), item('Next')]}]});
    // the empty line is 3, "Next" 7-11
    expect(copiedRange(TextSelection.create(tiptap.state.doc, 3, 11))).toBeUndefined();
    tiptap.commands.setContent({type: 'doc', content: [{type: 'bulletList', content: [item('Next'), item('')]}]});
    // "Next" is 3-7, the empty line 11
    expect(copiedRange(TextSelection.create(tiptap.state.doc, 3, 11))).toBeUndefined();
  });

  test('copies a block the selection covers whole, rather than opened or left out at an edge', () => {
    const {editor} = mountEditor();
    const tiptap = (editor as TiptapEditorInternals).editor;
    const paragraph = (text: string): JSONContent => ({type: 'paragraph', content: [{type: 'text', text}]});
    const list = (text: string): JSONContent => ({type: 'bulletList', content: [{type: 'listItem', content: [paragraph(text)]}]});
    const formula: JSONContent = {type: 'blockMath', attrs: {source: 'x^2'}};
    const photo: JSONContent = {type: 'richMedia', attrs: {photos: [{_: 'photo', id: '1'}]}};
    const table: JSONContent = {type: 'chatTableWrapper', content: [
      {type: 'chatTableTitle'},
      {type: 'table', content: [{type: 'tableRow', content: [{type: 'tableCell', content: [paragraph('x')]}]}]}
    ]};
    // where a text starts, or ends
    const at = (text: string, end?: boolean) => {
      let position: number;
      tiptap.state.doc.descendants((node, offset) => {
        if(position === undefined && node.text === text) position = offset + (end ? text.length : 0);
      });
      return position;
    };
    const copied = (content: JSONContent[], from: [string, boolean?], to: [string, boolean?]) => {
      tiptap.commands.setContent({type: 'doc', content});
      tiptap.commands.setTextSelection({from: at(...from), to: at(...to)});
      const selected = tiptap.state.selection.content();
      const slice: Slice = tiptap.view.someProp('transformCopied', (transform) => transform(selected, tiptap.view));
      const blocks: string[] = [];
      slice.content.forEach((node) => blocks.push(node.type.name));
      return {blocks, openStart: slice.openStart, openEnd: slice.openEnd, text: tiptap.view.serializeForClipboard(selected).text};
    };

    // up to the start of a list after a formula, a table: with them, closed, and without the list
    expect(copied([paragraph('A'), formula, list('B')], ['A'], ['B'])).toEqual({blocks: ['paragraph', 'blockMath'], openStart: 1, openEnd: 0, text: 'A\nx^2'});
    expect(copied([paragraph('A'), table, list('B')], ['A'], ['B'])).toMatchObject({blocks: ['paragraph', 'chatTableWrapper'], openEnd: 0, text: 'A\nx'});
    // from the end of an item before a formula, a photo: with them, closed
    expect(copied([list('A'), formula, paragraph('C')], ['A', true], ['C', true])).toEqual({blocks: ['blockMath', 'paragraph'], openStart: 0, openEnd: 1, text: 'x^2\nC'});
    expect(copied([list('A'), photo, paragraph('C')], ['A', true], ['C', true])).toMatchObject({blocks: ['richMedia', 'paragraph'], openStart: 0});
    // up to the start of a photo's caption in a quote: the photo, above it, with it
    const quotedPhoto: JSONContent = {type: 'blockquote', content: [{...photo, content: [{type: 'text', text: 'caption'}]}]};
    expect(copied([paragraph('A'), quotedPhoto], ['A'], ['caption']).blocks).toEqual(['paragraph', 'blockquote']);
    // from the end of a table's title into its cells, or up to them from before it: the table keeps its
    // title, the title its table
    const titled: JSONContent = {...table, content: [{type: 'chatTableTitle', content: [{type: 'text', text: 'T'}]}, table.content[1]]};
    expect(copied([titled, paragraph('C')], ['T', true], ['x', true]).blocks).toEqual(['chatTableWrapper']);
    expect(() => copied([paragraph('A'), titled], ['A'], ['x'])).not.toThrow();
  });

  test('cuts all it takes out, so that pasted back where it was it is as it was', () => {
    const {editor} = mountEditor();
    const tiptap = (editor as TiptapEditorInternals).editor;
    const paragraph = (text: string): JSONContent => ({type: 'paragraph', content: [{type: 'text', text}]});
    const item = (text: string, ...rest: JSONContent[]): JSONContent => ({type: 'listItem', content: [paragraph(text), ...rest]});
    // where a text starts, or ends
    const at = (text: string, end?: boolean) => {
      let position: number;
      tiptap.state.doc.descendants((node, offset) => {
        if(position === undefined && node.text === text) position = offset + (end ? text.length : 0);
      });
      return position;
    };
    const cutAndPasteBack = (content: JSONContent[], from: [string, boolean?], to: [string, boolean?]) => {
      tiptap.commands.setContent({type: 'doc', content});
      const before = tiptap.state.doc.toJSON();
      tiptap.commands.setTextSelection({from: at(...from), to: at(...to)});
      const data = new Map<string, string>();
      const event = new Event('cut', {bubbles: true, cancelable: true}) as ClipboardEvent;
      Object.defineProperty(event, 'clipboardData', {value: {
        clearData: () => data.clear(),
        setData: (type: string, value: string) => data.set(type, value),
        getData: (type: string) => data.get(type) || ''
      }});
      tiptap.view.dom.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
      expect(tiptap.view.pasteHTML(data.get('text/html'), new Event('paste') as ClipboardEvent)).toBe(true);
      expect(tiptap.state.doc.toJSON()).toEqual(before);
    };

    // from the end of a line to the start of a list's second item
    cutAndPasteBack([paragraph('p'), {type: 'bulletList', content: [item('one'), item('two')]}], ['p', true], ['two']);
    // an item with a nested list, up to the start of the next item
    cutAndPasteBack([{type: 'bulletList', content: [
      item('one'),
      item('two', {type: 'bulletList', content: [item('nested'), item('below')]}),
      item('three')
    ]}], ['two'], ['three']);
  });

  test('leaves out the empty block a page\'s copy ends with, unless it holds something', () => {
    const {editor} = mountEditor();
    const tiptap = (editor as TiptapEditorInternals).editor;
    const pasted = (html: string) => {
      tiptap.commands.setContent({type: 'doc', content: [{type: 'paragraph'}]});
      expect(tiptap.view.pasteHTML(html, new Event('paste') as ClipboardEvent)).toBe(true);
      return logicalContent(tiptap) as JSONContent[];
    };
    const types = (html: string) => pasted(html).map((node) => node.type);

    // as a browser copies a selection that ends where a list begins, in a wrapper of the page's too
    expect(types('<p>Some text</p><div class="wrap"><ol></ol></div>')).toEqual(['paragraph']);
    // or where an item begins: a reversed list keeps the numbers it counted down from two items
    const [list] = pasted('<ol reversed><li><p>C</p></li><li></li></ol>');
    expect(list).toMatchObject({type: 'orderedList', attrs: {start: 2, reversed: true}});
    expect(list.content).toHaveLength(1);
    // a line break is something to paste
    expect(types('<p>Some text</p><ul><li><br></li></ul>')).toEqual(['paragraph', 'bulletList']);
    // an empty cell is a cell of the grid
    const [table] = pasted('<table><tr><td>x</td><td></td></tr></table>');
    const row = table.content.find((node) => node.type === 'table').content[0];
    expect(row.content).toHaveLength(2);
  });

  test('imports semantic rich HTML through a real paste event', () => {
    const {editor, input} = mountEditor();
    const tiptap = (editor as TiptapEditorInternals).editor;
    const html = [
      '<h2>Heading</h2>',
      '<p><strong>Bold</strong> <tg-spoiler>hidden</tg-spoiler> H<sub>2</sub>O ',
      '<time datetime="2026-08-17T12:00:00Z">today</time> ',
      '<tg-emoji emoji-id="123456">🙂</tg-emoji> ',
      '<tg-math>x+y</tg-math><a name="inline-anchor"></a></p>',
      '<blockquote expandable><p>Collapsed</p><cite>Author</cite></blockquote>',
      '<aside>Pull quote<cite>Writer</cite></aside>',
      '<details open><summary>Summary</summary><p>Body</p></details>',
      '<ul><li><input type="checkbox" checked>Done</li>',
      '<li><input type="checkbox">Todo</li></ul>',
      '<ol><li><input type="checkbox" checked>Mixed check</li><li>Regular</li></ol>',
      '<footer>Footer</footer>',
      '<div class="math"><img data-tg-math="duplicate"><tg-math-block>x^2</tg-math-block></div>',
      '<figure class="table-wrap"><div class="table-title"><strong>Stats</strong></div>',
      '<table class="bordered striped"><tr><th>A</th><th>B</th></tr>',
      '<tr><td>1</td><td>2</td></tr></table></figure>',
      '<hr>'
    ].join('');
    const clipboardData = {
      getData: (type: string) => type === 'text/html' ? html :
        type === 'text/plain' || type === 'Text' ? 'Rich clipboard content' : ''
    };
    const event = new Event('paste', {bubbles: true, cancelable: true}) as ClipboardEvent;
    Object.defineProperty(event, 'clipboardData', {value: clipboardData});

    tiptap.commands.selectAll();
    input.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
    const content = logicalContent(tiptap) as JSONContent[];
    expect(content.map((node) => node.type)).toEqual([
      'heading',
      'paragraph',
      'blockquote',
      'pullquote',
      'details',
      'taskList',
      'orderedList',
      'richFooter',
      'blockMath',
      'chatTableWrapper',
      'richDivider'
    ]);
    expect(content[1].content?.find((node) => node.text === 'hidden')?.marks)
    .toContainEqual({type: 'spoiler'});
    expect(content[1].content?.find((node) => node.type === 'customEmoji')?.attrs)
    .toMatchObject({documentId: '123456', emoji: '🙂'});
    expect(content[1].content?.find((node) => node.type === 'inlineMath')?.attrs)
    .toMatchObject({source: 'x+y'});
    expect(content[1].content?.find((node) => node.type === 'inlineRichAnchor')?.attrs)
    .toMatchObject({name: 'inline-anchor'});
    // an expandable quote of paragraphs stays collapsed in a rich message (layer 229)
    expect(content[2].attrs).toMatchObject({collapsed: true, rich: true});
    expect(content[2].content?.[content[2].content.length - 1]).toMatchObject({
      type: 'blockquoteCaption',
      content: [{text: 'Author'}]
    });
    expect(content[3]).toMatchObject({
      type: 'pullquote',
      content: [
        {type: 'pullquoteText', content: [{text: 'Pull quote'}]},
        {type: 'pullquoteCaption', content: [{text: 'Writer'}]}
      ]
    });
    expect(content[4]).toMatchObject({
      attrs: {open: true},
      content: [{type: 'detailsSummary'}, {type: 'detailsBody'}]
    });
    expect(content[5].content?.map((node) => node.attrs?.checked)).toEqual([true, false]);
    expect(content[6].content?.map((node) => node.attrs)).toEqual([
      expect.objectContaining({checkbox: true, checked: true}),
      expect.objectContaining({checkbox: null, checked: null})
    ]);
    expect(content[8].attrs?.source).toBe('x^2');
    expect(content[9]).toMatchObject({
      content: [{content: [{text: 'Stats', marks: [{type: 'bold'}]}]}, {
        attrs: {bordered: true, striped: true}
      }]
    });

    const rich = editor.getRichMessage({draft: true}).input.blocks;
    expect(rich.map((block) => block._)).toEqual([
      'pageBlockHeading2',
      'pageBlockParagraph',
      'pageBlockBlockquote',
      'pageBlockPullquote',
      'pageBlockDetails',
      'pageBlockList',
      'pageBlockOrderedList',
      'pageBlockFooter',
      'pageBlockMath',
      'pageBlockTable',
      'pageBlockDivider'
    ]);
  });

  test('captures a file-drop caret from viewport coordinates without moving the live selection', () => {
    const {editor} = mountEditor();
    const tiptap = (editor as TiptapEditorInternals).editor;
    editor.setTextWithEntities('First line\nSecond line');
    tiptap.commands.setTextSelection(tiptap.state.doc.content.size);
    const liveSelection = editor.captureSelection();
    vi.spyOn(tiptap.view, 'posAtCoords').mockReturnValue({inside: 0, pos: 3});

    expect(editor.captureSelectionAtPoint(100, 200)).toEqual({from: 3, to: 3});
    expect(editor.captureSelection()).toEqual(liveSelection);
  });

  test('keeps custom emoji metadata when copying outside a table', () => {
    const {editor} = mountEditor();
    editor.setTextWithEntities('A🔥B', [{_: 'messageEntityCustomEmoji', offset: 1, length: 2, document_id: '42'}]);
    const tiptap = (editor as TiptapEditorInternals).editor;
    tiptap.view.dispatch(tiptap.state.tr.setSelection(new AllSelection(tiptap.state.doc)));
    const copied = tiptap.view.serializeForClipboard(tiptap.state.selection.content());
    expect(copied.text).toBe('A🔥B');
    expect(copied.dom.innerHTML).toContain('data-doc-id="42"');
  });

  test('copies selected table-title text through both plain and rich serializers', () => {
    const {editor} = mountEditor();
    editor.insertTable({columns: 1, rows: 1});
    editor.setTableTitle('Metrics');
    const tiptap = (editor as TiptapEditorInternals).editor;
    let titlePosition = -1;
    tiptap.state.doc.descendants((node, position) => {
      if(node.type.name === 'chatTableTitle') titlePosition = position;
    });
    tiptap.view.dispatch(tiptap.state.tr.setSelection(TextSelection.create(
      tiptap.state.doc, titlePosition + 1, titlePosition + 8
    )));
    const serialize = tiptap.view.someProp('clipboardTextSerializer');
    expect(serialize?.(tiptap.state.selection.content(), tiptap.view)).toBe('Metrics');
    expect(editor.getSelectedRichMessage()?.output.blocks).toEqual([{
      _: 'pageBlockParagraph', text: {_: 'textPlain', text: 'Metrics'}
    }]);
    const table = currentTable(tiptap);
    const cellStart = table.start + table.map.map[0] + 2;
    tiptap.view.dispatch(tiptap.state.tr.insertText('Cell', cellStart));
    tiptap.view.dispatch(tiptap.state.tr.setSelection(TextSelection.create(
      tiptap.state.doc, titlePosition + 2, cellStart + 1
    )));
    expect(serialize?.(tiptap.state.selection.content(), tiptap.view)).toBe('etrics\nC');
  });

  test('copies quote body and author text across their structural boundary', () => {
    const {editor} = mountEditor();
    editor.setDocument({type: 'doc', content: [{type: 'blockquote', content: [
      {type: 'paragraph', content: [{type: 'text', text: 'Body'}]},
      {type: 'blockquoteCaption', content: [{type: 'text', text: 'Author'}]}
    ]}]});
    const tiptap = (editor as TiptapEditorInternals).editor;
    tiptap.view.dispatch(tiptap.state.tr.setSelection(TextSelection.create(tiptap.state.doc, 3, 11)));
    const serialize = tiptap.view.someProp('clipboardTextSerializer');
    expect(serialize?.(tiptap.state.selection.content(), tiptap.view)).toBe('ody\nAut');
  });

  test('keeps rich-only inline marks and math in a text selection', () => {
    const {editor} = mountEditor();
    editor.setDocument({
      type: 'doc',
      content: [{type: 'paragraph', content: [
        {type: 'text', text: 'Marked', marks: [{type: 'highlight'}]},
        {type: 'text', text: '2', marks: [{type: 'superscript'}]},
        {type: 'inlineMath', attrs: {source: 'x^2'}}
      ]}]
    });
    const tiptap = (editor as TiptapEditorInternals).editor;
    tiptap.view.dispatch(tiptap.state.tr.setSelection(TextSelection.create(
      tiptap.state.doc, 1, tiptap.state.doc.firstChild!.nodeSize - 1
    )));
    expect(editor.getSelectedRichMessage()).toEqual(editor.getRichMessage());
  });

  test('replaces a selected code fragment without splitting its code block', () => {
    const {editor} = mountEditor();
    editor.setDocument({type: 'doc', content: [{
      type: 'codeBlock', attrs: {language: 'typescript'},
      content: [{type: 'text', text: 'const answer = 1;'}]
    }]});
    editor.restoreSelection({from: 7, to: 13}, false);
    const selected = editor.getSelectedRichMessage()!;
    expect(selected.output.blocks).toMatchObject([{
      _: 'pageBlockPreformatted', language: 'typescript', text: {_: 'textPlain', text: 'answer'}
    }]);
    const before = editor.getDocument();
    expect(editor.replaceDocumentRangeWithRichMessage(7, 13, selected.output)).toBe(true);
    expect(editor.getDocument()).toEqual(before);
  });

  test.each([false, true])('preserves media in an open rich fragment with nested quote=%s', (nested) => {
    const {editor} = mountEditor();
    editor.insertRichMedia([{
      type: 'photo',
      photo: {_: 'photo', id: '902', access_hash: '1', file_reference: new Uint8Array([1])} as Photo.photo,
      previewUrl: 'blob:selected-media'
    }]);
    const media = editor.getDocument().content![0];
    const content: JSONContent[] = [
      {type: 'paragraph', content: [{type: 'text', text: 'Before'}]},
      media,
      {type: 'paragraph', content: [{type: 'text', text: 'After'}]}
    ];
    editor.setDocument({type: 'doc', content: nested ? [{type: 'blockquote', content}] : content});
    const tiptap = (editor as TiptapEditorInternals).editor;
    let from = 0;
    let to = 0;
    tiptap.state.doc.descendants((node, position) => {
      if(node.isText && node.text === 'Before') from = position + 2;
      if(node.isText && node.text === 'After') to = position + 2;
    });
    editor.restoreSelection({from, to}, false);
    const before = editor.getRichMessage();
    const selected = editor.getSelectedRichMessage()!;
    const blocks = nested ? (selected.output.blocks[0] as PageBlock.pageBlockBlockquoteBlocks).blocks : selected.output.blocks;
    expect(blocks).toMatchObject([
      {_: 'pageBlockParagraph', text: {_: 'textPlain', text: 'fore'}},
      {_: 'pageBlockPhoto', photo_id: '902'},
      {_: 'pageBlockParagraph', text: {_: 'textPlain', text: 'Af'}}
    ]);
    expect(selected.output.photos.map((photo) => photo.id)).toEqual(['902']);
    expect(editor.replaceDocumentRangeWithRichMessage(from, to, selected.output)).toBe(true);
    expect(editor.getRichMessage()).toEqual(before);
  });

  test('round-trips open selections between adjacent rich text surfaces without changing the message', () => {
    const {editor} = mountEditor();
    const document = createChatInputEditorTestData({includeLocalMediaPreview: false});
    editor.setDocument(document);
    const tiptap = (editor as TiptapEditorInternals).editor;
    const surfaces: {name: string, from: number, to: number}[] = [];
    tiptap.state.doc.descendants((node, position) => {
      if(node.isTextblock && node.content.size > 2) surfaces.push({
        name: `${node.type.name}: ${node.textContent.slice(0, 24)}`,
        from: position + 2,
        to: position + node.nodeSize - 2
      });
    });
    for(let index = 0; index < surfaces.length - 1; ++index) {
      editor.setDocument(document);
      const from = surfaces[index].from;
      const to = surfaces[index + 1].to;
      const label = `${surfaces[index].name} -> ${surfaces[index + 1].name}`;
      editor.restoreSelection({from, to}, false);
      const before = editor.getRichMessage();
      const selected = editor.getSelectedRichMessage()!;
      expect(editor.replaceDocumentRangeWithRichMessage(from, to, selected.output), label).toBe(true);
      expect(editor.getRichMessage(), label).toEqual(before);
    }
  });

  test('serializes and replaces an inline rich selection for AI compose', () => {
    const {editor} = mountEditor();
    const tiptap = (editor as TiptapEditorInternals).editor;
    editor.setTextWithEntities('Alpha Beta', [{
      _: 'messageEntityBold',
      offset: 6,
      length: 4
    }]);
    tiptap.commands.setTextSelection({from: 7, to: 11});

    expect(editor.getSelectedRichMessage()?.output.blocks).toEqual([{
      _: 'pageBlockParagraph',
      text: {
        _: 'textBold',
        text: {_: 'textPlain', text: 'Beta'}
      }
    }]);

    const replacement: RichMessage.richMessage = {
      _: 'richMessage',
      pFlags: {},
      blocks: [{
        _: 'pageBlockParagraph',
        text: {
          _: 'textItalic',
          text: {_: 'textPlain', text: 'Gamma'}
        }
      }],
      photos: [],
      documents: []
    };
    expect(editor.replaceDocumentRangeWithRichMessage(7, 11, replacement)).toBe(true);
    expect(editor.getRichValue()).toMatchObject({
      value: 'Alpha Gamma',
      entities: [{
        _: 'messageEntityItalic',
        offset: 6,
        length: 5
      }]
    });
  });

  test('restores a deleted whole-document AI result through Undo', () => {
    const {editor} = mountEditor();
    const tiptap = (editor as TiptapEditorInternals).editor;
    const result: RichMessage.richMessage = {
      _: 'richMessage',
      pFlags: {},
      blocks: [{
        _: 'pageBlockHeader',
        text: {_: 'textPlain', text: 'Generated heading'}
      }, {
        _: 'pageBlockParagraph',
        text: {_: 'textPlain', text: 'Generated paragraph'}
      }, {
        _: 'pageBlockDivider'
      }],
      photos: [],
      documents: []
    };
    editor.separateHistory();
    expect(editor.setRichMessage(result)).toBe(true);
    editor.separateHistory();
    const generatedDocument = editor.getDocument();

    tiptap.commands.selectAll();
    expect(tiptap.commands.deleteSelection()).toBe(true);
    expect(editor.isEmpty()).toBe(true);
    expect(editor.undo()).toBe(true);
    expect(editor.getDocument()).toEqual(generatedDocument);
  });

  test('keeps a range AI result as a separate undoable history event', () => {
    const {editor} = mountEditor();
    const tiptap = (editor as TiptapEditorInternals).editor;
    editor.setTextWithEntities('Before');
    editor.focusAtEnd(false);
    const insertion = editor.captureSelection();
    const result: RichMessage.richMessage = {
      _: 'richMessage',
      pFlags: {},
      blocks: [{
        _: 'pageBlockParagraph',
        text: {_: 'textBold', text: {_: 'textPlain', text: 'AI result'}}
      }],
      photos: [],
      documents: []
    };
    editor.separateHistory();
    expect(editor.replaceDocumentRangeWithRichMessage(
      insertion.from,
      insertion.to,
      result
    )).toBe(true);
    editor.separateHistory();
    const generatedDocument = editor.getDocument();
    const generated = tiptap.state.doc.textBetween(0, tiptap.state.doc.content.size, '\n');
    expect(generated).toContain('AI result');

    let from = -1;
    tiptap.state.doc.descendants((node, position) => {
      const offset = node.isText ? node.text?.indexOf('AI result') ?? -1 : -1;
      if(offset < 0) return;
      from = position + offset;
      return false;
    });
    expect(from).toBeGreaterThanOrEqual(0);
    const to = from + 'AI result'.length;
    tiptap.view.dispatch(tiptap.state.tr.delete(from, to));
    expect(editor.getRichValue(false, false).value).not.toContain('AI result');
    expect(editor.undo()).toBe(true);
    expect(editor.getDocument()).toEqual(generatedDocument);
  });

  test('copies only the rectangular table cell selection', () => {
    const {editor} = mountEditor();
    const tiptap = (editor as TiptapEditorInternals).editor;
    tiptap.commands.setContent(tableDocument([
      ['A', 'B', 'C'],
      ['D', 'E', 'F']
    ]));

    const {map, start: tableStart} = currentTable(tiptap);
    tiptap.view.dispatch(tiptap.state.tr.setSelection(CellSelection.create(
      tiptap.state.doc,
      tableStart + map.map[1],
      tableStart + map.map[map.width + 1]
    )));
    const serializeClipboard = tiptap.view.someProp('clipboardTextSerializer');

    expect(serializeClipboard?.(tiptap.state.selection.content(), tiptap.view)).toBe('B\nE');
  });

  test('copies lists as their canonical Telegram text with markers', () => {
    const {editor} = mountEditor();
    editor.setTextWithEntities('- first\n- second');
    const tiptap = (editor as TiptapEditorInternals).editor;
    expect(tiptap.commands.selectAll()).toBe(true);
    const serializeClipboard = tiptap.view.someProp('clipboardTextSerializer');

    expect(serializeClipboard?.(tiptap.state.selection.content(), tiptap.view)).toBe('- first\n- second');
  });

  test('keeps mixed checklist attributes in copied rich HTML', () => {
    const {editor} = mountEditor();
    expect(editor.setDocument({
      type: 'doc',
      content: [{
        type: 'orderedList',
        content: [{
          type: 'listItem',
          attrs: {checkbox: true, checked: false},
          content: [{type: 'paragraph', content: [{type: 'text', text: 'Todo'}]}]
        }, {
          type: 'listItem',
          content: [{type: 'paragraph', content: [{type: 'text', text: 'Regular'}]}]
        }]
      }]
    })).toBe(true);
    const tiptap = (editor as TiptapEditorInternals).editor;
    tiptap.view.dispatch(tiptap.state.tr.setSelection(new AllSelection(tiptap.state.doc)));

    const copied = tiptap.view.serializeForClipboard(tiptap.state.selection.content());

    expect(copied.dom.querySelector('li[data-checkbox="true"][data-checked="false"]'))
    .not.toBeNull();
    expect(copied.dom.querySelectorAll('li[data-checkbox]')).toHaveLength(1);
  });

  test('pastes a copied sole paragraph inline when it has no trailing newline', () => {
    const {editor} = mountInputFieldEditor();
    editor.setTextWithEntities('copied', [{
      _: 'messageEntityBold',
      offset: 0,
      length: 6
    }]);
    const tiptap = (editor as TiptapEditorInternals).editor;
    tiptap.view.dispatch(
      tiptap.state.tr.setSelection(new AllSelection(tiptap.state.doc))
    );
    const clipboard = new Map<string, string>();
    const clipboardData = {
      clearData: () => clipboard.clear(),
      getData: (type: string) => clipboard.get(type) || '',
      setData: (type: string, value: string) => {
        clipboard.set(type, value);
        return true;
      }
    };
    const copyEvent = new Event('copy', {bubbles: true, cancelable: true}) as ClipboardEvent;
    Object.defineProperty(copyEvent, 'clipboardData', {value: clipboardData});
    tiptap.view.dispatchEvent(copyEvent);

    expect(copyEvent.defaultPrevented).toBe(true);
    expect(clipboard.get('text/plain')).toBe('copied');
    expect(clipboard.get('text/html')).toContain('data-pm-slice="1 1');

    tiptap.commands.setTextSelection(tiptap.state.doc.firstChild!.nodeSize - 1);
    const pasteEvent = new Event('paste', {bubbles: true, cancelable: true}) as ClipboardEvent;
    Object.defineProperty(pasteEvent, 'clipboardData', {value: clipboardData});
    tiptap.view.dispatchEvent(pasteEvent);

    expect(pasteEvent.defaultPrevented).toBe(true);
    expect(editor.getDocument()).toEqual({
      type: 'doc',
      content: [{
        type: 'paragraph',
        content: [{
          type: 'text',
          marks: [{type: 'bold'}],
          text: 'copiedcopied'
        }]
      }]
    });
  });

  test.each([
    ['multiple blocks', 'first\nsecond'],
    ['a trailing newline', 'copied\n']
  ])('keeps %s structural when copying the full document', (_name, value) => {
    const {editor} = mountEditor();
    editor.setTextWithEntities(value);
    const tiptap = (editor as TiptapEditorInternals).editor;
    tiptap.view.dispatch(
      tiptap.state.tr.setSelection(new AllSelection(tiptap.state.doc))
    );
    const copied = tiptap.view.serializeForClipboard(tiptap.state.selection.content());

    expect(copied.text).toBe(value);
    expect(copied.slice.openStart).toBe(0);
    expect(copied.slice.openEnd).toBe(0);
  });

  test('pastes a closed single-paragraph clipboard slice inline when its text has no newline', () => {
    const {editor} = mountInputFieldEditor();
    editor.setTextWithEntities('beforeafter');
    const tiptap = (editor as TiptapEditorInternals).editor;
    tiptap.commands.setTextSelection(7);
    const clipboard = new Map<string, string>([
      ['text/plain', 'copied'],
      ['text/html', '<p data-pm-slice="0 0 []"><strong>copied</strong></p>']
    ]);
    const pasteEvent = new Event('paste', {bubbles: true, cancelable: true}) as ClipboardEvent;
    Object.defineProperty(pasteEvent, 'clipboardData', {
      value: {
        getData: (type: string) => clipboard.get(type) || ''
      }
    });

    tiptap.view.dispatchEvent(pasteEvent);

    expect(pasteEvent.defaultPrevented).toBe(true);
    expect(editor.getDocument()).toEqual({
      type: 'doc',
      content: [{
        type: 'paragraph',
        content: [
          {type: 'text', text: 'before'},
          {type: 'text', marks: [{type: 'bold'}], text: 'copied'},
          {type: 'text', text: 'after'}
        ]
      }]
    });
  });

  test.each([
    {
      blocks: ['before', 'copied', 'after'],
      html: '<p data-pm-slice="0 0 []"><strong>copied</strong></p>',
      name: 'a trailing newline',
      text: 'copied\n'
    },
    {
      blocks: ['before', 'first', 'second', 'after'],
      html: '<p data-pm-slice="0 0 []">first</p><p>second</p>',
      name: 'multiple blocks',
      text: 'first\nsecond'
    }
  ])('does not flatten $name from a closed clipboard slice', ({blocks, html, text}) => {
    const {editor} = mountInputFieldEditor();
    editor.setTextWithEntities('beforeafter');
    const tiptap = (editor as TiptapEditorInternals).editor;
    tiptap.commands.setTextSelection(7);
    const pasteEvent = new Event('paste', {bubbles: true, cancelable: true}) as ClipboardEvent;
    Object.defineProperty(pasteEvent, 'clipboardData', {
      value: {
        getData: (type: string) => type === 'text/plain' ? text : type === 'text/html' ? html : ''
      }
    });

    tiptap.view.dispatchEvent(pasteEvent);

    const content = editor.getDocument().content || [];
    expect(content.map((node) => node.content?.[0]?.text || ''))
    .toEqual(blocks);
  });

  test('reads list markers and nested numbering from clipboard HTML', () => {
    const source = document.createElement('body');
    source.innerHTML = [
      '<ul>',
      '<li>first</li>',
      '<li><strong>bold</strong><ol start="9"><li>nested</li><li>next</li></ol></li>',
      '</ul>'
    ].join('');
    const value = getRichValueWithCaret(source, true, false);

    expect(value.value).toBe('- first\n- bold\n  9. nested\n  10. next');
    expect(value.entities).toContainEqual({
      _: 'messageEntityBold',
      offset: value.value.indexOf('bold'),
      length: 4
    });
  });

  test.each([false, true])('preserves the starting number of a copied list subset with reversed=%s', (reversed) => {
    const {editor} = mountEditor();
    const tiptap = (editor as TiptapEditorInternals).editor;
    editor.setDocument({type: 'doc', content: [{
      type: 'orderedList', attrs: {start: 7, startExplicit: true, reversed},
      content: ['First', 'Second', 'Third'].map((text) => ({
        type: 'listItem', content: [{type: 'paragraph', content: [{type: 'text', text}]}]
      }))
    }]});
    const before = editor.getRichMessage();
    const original = before.output.blocks[0] as PageBlock.pageBlockOrderedList;
    const positions: number[] = [];
    tiptap.state.doc.descendants((node, position) => {
      if(node.isTextblock && ['Second', 'Third'].includes(node.textContent)) positions.push(position + 1);
    });
    editor.restoreSelection({from: positions[0], to: positions[1] + 5}, false);
    const fragment = editor.getSelectedRichMessage()!;
    const selected = fragment.output.blocks[0] as PageBlock.pageBlockOrderedList;
    expect(selected.items).toEqual(original.items.slice(1));
    expect(selected.start).toBe(reversed ? 6 : 8);
    const clipboard = tiptap.view.serializeForClipboard(tiptap.state.selection.content());
    const list = clipboard.dom.querySelector('ol')!;
    expect(list.getAttribute('start')).toBe(String(reversed ? 6 : 8));
    expect(list.hasAttribute('reversed')).toBe(reversed);
    expect(editor.replaceDocumentRangeWithRichMessage(positions[0], positions[1] + 5, fragment.output)).toBe(true);
    expect(editor.getRichMessage()).toEqual(before);
  });

  test('keeps formatted-date flags in clipboard HTML', () => {
    const span = document.createElement('span');
    span.className = 'formatted-date';
    span.dataset.date = '1784635200';
    span.dataset.dateFlags = 'relative,long_time,day_of_week';
    span.textContent = 'next week';
    const fragment = document.createDocumentFragment();
    fragment.append(span);

    expect(getRichValueWithCaret(fragment, true, false)).toEqual({
      value: 'next week',
      entities: [{
        _: 'messageEntityFormattedDate',
        offset: 0,
        length: 9,
        date: 1784635200,
        pFlags: {relative: true, long_time: true, day_of_week: true}
      }],
      caretPos: -1
    });
  });
});
