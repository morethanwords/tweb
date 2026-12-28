// @vitest-environment ./src/tests/domEnv.ts
import {afterEach, describe, expect, it} from 'vitest';
import type {JSONContent} from '@tiptap/core';
import {TextSelection} from '@tiptap/pm/state';
import type {Message, MessageEntity, PageBlock, RichMessage, RichText} from '@layer';
import {useChatInputEditorHarness, type TiptapEditorInternals} from '@/tests/helpers/chatInputEditorHarness';
import {cell, concat, plain, richMessage} from '@/tests/helpers/richText';
import {copySelection} from '@/tests/helpers/copyEvent';
import prepareTextWithEntitiesForCopying, {getCopiedTextWithEntities} from '@helpers/prepareTextWithEntitiesForCopying';
import {parseHtmlFragment} from '@helpers/dom/htmlToDocumentFragment';
import {setRichQuotePage, setRichQuoteSource} from '@components/chat/richQuoteSources';
import {listenRichMessageCopy, prepareMessagesForCopying} from '@components/chat/richMessageCopy';

const customEmoji: RichText = {_: 'textCustomEmoji', document_id: '5431456208487716895', alt: '🎨'};
const blocks: PageBlock[] = [
  {_: 'pageBlockHeading2', text: concat(customEmoji, plain(' A new look'))},
  {_: 'pageBlockParagraph', text: plain('Web K got a softer design')}
];

function drawPage() {
  const page = document.createElement('div');
  setRichQuotePage(page, () => blocks);
  const heading = document.createElement('h2');
  const emoji = document.createElement('span');
  emoji.dataset.stickerEmoji = '🎨';
  heading.append(emoji, ' A new look');
  setRichQuoteSource(heading, () => '0:text');
  const paragraph = document.createElement('p');
  paragraph.textContent = 'Web K got a softer design';
  setRichQuoteSource(paragraph, () => '1:text');
  page.append(heading, paragraph);
  document.body.append(page);
  return {page, heading, paragraph};
}

const content = (json: JSONContent) => (json.content ?? []).filter((node) => node.content || node.type !== 'paragraph');

describe('a selection of a rich message, copied and pasted', () => {
  const {mountEditor} = useChatInputEditorHarness();
  const mount = (plainOnly?: boolean) => {
    const {editor} = mountEditor(undefined, {plainOnly});
    return {editor, tiptap: (editor as TiptapEditorInternals).editor};
  };
  listenRichMessageCopy();
  afterEach(() => document.body.replaceChildren());

  it('pastes a heading as a heading, its custom emoji in it, with no weight of the drawn heading', () => {
    const {heading, paragraph} = drawPage();
    const range = document.createRange();
    range.setStart(heading, 0);
    range.setEnd(paragraph.firstChild!, 9);
    const {copied, text, html} = copySelection(range);
    expect(copied).toBe(true);
    expect(text).toBe('🎨 A new look\nWeb K got');

    const {tiptap} = mount();
    expect(tiptap.view.pasteHTML(html!, new Event('paste') as ClipboardEvent)).toBe(true);
    expect(content(tiptap.getJSON())).toEqual([{
      type: 'heading',
      attrs: expect.objectContaining({level: 2}),
      content: [
        {type: 'customEmoji', attrs: {documentId: '5431456208487716895', emoji: '🎨'}},
        {type: 'text', text: ' A new look'}
      ]
    }, {
      type: 'paragraph',
      content: [{type: 'text', text: 'Web K got'}]
    }]);
  });

  it('pastes the flat text into a field that carries no heading', () => {
    const {heading, paragraph} = drawPage();
    const range = document.createRange();
    range.setStart(heading, 0);
    range.setEnd(paragraph.firstChild!, 9);
    const {html} = copySelection(range);

    const {editor, tiptap} = mount(true);
    expect(tiptap.view.pasteHTML(html!, new Event('paste') as ClipboardEvent)).toBe(true);
    const value = editor.getRichValue();
    expect(value.value).toBe('🎨 A new look\nWeb K got');
    expect(value.entities).toEqual(expect.arrayContaining([
      expect.objectContaining({_: 'messageEntityCustomEmoji', offset: 0}),
      expect.objectContaining({_: 'messageEntityBold', offset: 0})
    ]));
  });

  it('leaves a selection that goes on past the message to the browser', () => {
    const {heading} = drawPage();
    const after = document.createElement('div');
    after.textContent = 'another message';
    document.body.append(after);
    const range = document.createRange();
    range.setStart(heading, 0);
    range.setEnd(after.firstChild!, 7);
    expect(copySelection(range).copied).toBe(false);
  });

  it('leaves to the browser a selection that starts in text that is none of the message\'s, a file\'s caption', () => {
    const {page, paragraph} = drawPage();
    const fileCaption = document.createElement('div');
    fileCaption.textContent = 'a file';
    page.insertBefore(fileCaption, paragraph);
    const range = document.createRange();
    range.setStart(fileCaption.firstChild!, 2);
    range.setEnd(paragraph.firstChild!, 9);
    expect(copySelection(range).copied).toBe(false);

    range.setStart(fileCaption.firstChild!, 6);
    expect(copySelection(range)).toMatchObject({copied: true, text: 'Web K got'});
  });

  it('leaves to the browser a selection whose last text is a file\'s caption, though it ends between elements', () => {
    const {page, heading} = drawPage();
    const range = document.createRange();
    range.setStart(heading, 0);
    range.setEnd(page, page.childNodes.length);
    expect(copySelection(range)).toMatchObject({copied: true, text: '🎨 A new look\nWeb K got a softer design'});

    const fileCaption = document.createElement('div');
    fileCaption.textContent = 'a file';
    page.append(fileCaption);
    range.setEnd(page, page.childNodes.length);
    expect(copySelection(range).copied).toBe(false);
  });

  it('pastes of what any page can write only texts, no pictures and no blocks it cannot read', () => {
    const written: PageBlock[] = [
      {_: 'pageBlockPhoto', pFlags: {}, photo_id: 1, caption: {_: 'pageCaption', text: plain('a caption'), credit: {_: 'textEmpty'}}},
      {_: 'pageBlockUnsupported'},
      {_: 'pageBlockParagraph', text: concat(plain('a '), {_: 'textImage', document_id: 1, w: 1, h: 1}, plain('picture'))}
    ];
    const {html} = prepareTextWithEntitiesForCopying({text: 'a caption\na picture', entities: []}, undefined, written);

    const {tiptap} = mount();
    expect(tiptap.view.pasteHTML(html, new Event('paste') as ClipboardEvent)).toBe(true);
    expect(content(tiptap.getJSON())).toEqual([
      {type: 'paragraph', content: [{type: 'text', text: 'a caption'}]},
      {type: 'paragraph', content: [{type: 'text', text: 'a picture'}]}
    ]);
  });

  it('pastes a whole message\'s file caption and its row of buttons as their texts', () => {
    const button = (text: string) => ({_: 'pageButton' as const, text: plain(text), type: {_: 'inlineButtonTypeUrl' as const, url: 'https://telegram.org'}});
    const written: PageBlock[] = [
      {_: 'pageBlockHeading2', text: plain('Files')},
      {_: 'pageBlockDocument', document_id: 1, caption: {_: 'pageCaption', text: plain('a file'), credit: {_: 'textEmpty'}}},
      {_: 'pageBlockButtonRow', pFlags: {}, buttons: [button('One'), button('Two')]}
    ];
    const {html} = prepareTextWithEntitiesForCopying({text: 'Files\na file\nOne Two', entities: []}, undefined, written);

    const {tiptap} = mount();
    expect(tiptap.view.pasteHTML(html, new Event('paste') as ClipboardEvent)).toBe(true);
    expect(content(tiptap.getJSON())).toEqual([
      {type: 'heading', attrs: expect.objectContaining({level: 2}), content: [{type: 'text', text: 'Files'}]},
      {type: 'paragraph', content: [{type: 'text', text: 'a file'}]},
      {type: 'paragraph', content: [{type: 'text', text: 'One Two'}]}
    ]);
  });

  it('pastes a bot\'s markdown list numbered as it was', () => {
    const item = (text: string, num: string) => ({_: 'pageListOrderedItemText' as const, pFlags: {}, num, text: plain(text)});
    const written: PageBlock[] = [{_: 'pageBlockOrderedList', pFlags: {}, items: [item('seven', '7'), item('eight', '8')]}];
    const {html} = prepareTextWithEntitiesForCopying({text: '7. seven\n8. eight', entities: []}, undefined, written);

    const {tiptap} = mount();
    expect(tiptap.view.pasteHTML(html, new Event('paste') as ClipboardEvent)).toBe(true);
    const [list] = content(tiptap.getJSON());
    expect(list.type).toBe('orderedList');
    expect(list.attrs?.start).toBe(7);
    expect(list.content?.map((node) => node.attrs?.value ?? null)).toEqual([null, null]);
  });

  it('pastes a list whose markers the field cannot keep as its flat text, the markers in it', () => {
    const item = (text: string, num: string) => ({_: 'pageListOrderedItemText' as const, pFlags: {}, num, text: plain(text)});
    const written: PageBlock[] = [{_: 'pageBlockOrderedList', pFlags: {}, items: [item('four', 'iv'), item('five', 'v')]}];
    const {html} = prepareTextWithEntitiesForCopying({text: 'iv. four\nv. five', entities: []}, undefined, written);

    const {tiptap} = mount();
    expect(tiptap.view.pasteHTML(html, new Event('paste') as ClipboardEvent)).toBe(true);
    expect(content(tiptap.getJSON()).map((node) => [node.type, node.content?.map((text) => text.text).join('')])).toEqual([
      ['paragraph', 'iv. four'],
      ['paragraph', 'v. five']
    ]);
  });

  it('pastes a table as one table, its title in it', () => {
    const written: PageBlock[] = [{_: 'pageBlockTable', pFlags: {}, title: plain('Title'), rows: [
      {_: 'pageTableRow', cells: [{_: 'pageTableCell', pFlags: {}, text: plain('a')}]}
    ]}];
    const {html} = prepareTextWithEntitiesForCopying({text: 'Title\na', entities: []}, undefined, written);

    const {tiptap} = mount();
    expect(tiptap.view.pasteHTML(html, new Event('paste') as ClipboardEvent)).toBe(true);
    const tables = content(tiptap.getJSON());
    expect(tables.map((node) => node.type)).toEqual(['chatTableWrapper']);
    expect(tables[0].content?.map((node) => node.type)).toEqual(['chatTableTitle', 'table']);
    expect(tables[0].content?.[0].content).toEqual([{type: 'text', text: 'Title'}]);
  });

  it('pastes a quote into a quote as its text, its author a line after it', () => {
    const written: PageBlock[] = [{_: 'pageBlockBlockquote', pFlags: {}, text: plain('said'), caption: plain('Author')}];
    const {html} = prepareTextWithEntitiesForCopying({text: 'said\nAuthor', entities: []}, undefined, written);

    const {editor, tiptap} = mount();
    editor.setDocument({type: 'doc', content: [{type: 'blockquote', content: [{type: 'paragraph'}]}]});
    tiptap.view.dispatch(tiptap.state.tr.setSelection(TextSelection.create(tiptap.state.doc, 2)));
    expect(tiptap.view.pasteHTML(html, new Event('paste') as ClipboardEvent)).toBe(true);
    const quote: JSONContent = tiptap.getJSON().content[0];
    expect(quote.type).toBe('blockquote');
    const lines = quote.content?.filter((node) => node.content).map((node) => [node.type, node.content!.map((text) => text.text).join('')]);
    expect(lines).toEqual([
      ['paragraph', 'said'],
      ['paragraph', '— Author']
    ]);
  });

  describe('of messages selected together', () => {
    const heads = ['Ann, [01.02.26 10:00]', 'Bob, [01.02.26 10:01]'];
    const table = richMessage([
      {_: 'pageBlockHeading2', text: plain('Speed')},
      {_: 'pageBlockTable', pFlags: {}, title: {_: 'textEmpty'}, rows: [
        {_: 'pageTableRow', cells: [cell('before'), cell('after')]}
      ]}
    ]);
    const entities: MessageEntity[] = [
      {_: 'messageEntityBold', offset: 0, length: 4},
      {_: 'messageEntityMentionName', offset: 5, length: 3, user_id: 42},
      {_: 'messageEntityCustomEmoji', offset: 9, length: 2, document_id: '5'},
      {_: 'messageEntityBlockquote', pFlags: {collapsed: true}, offset: 13, length: 5},
      {_: 'messageEntityPre', offset: 19, length: 5, language: 'py'}
    ];

    const plainMessage = (message: string, entities: MessageEntity[] = []) => ({_: 'message', message, entities}) as Message.message;
    const rich = (rich_message: RichMessage) => ({_: 'message', message: '', rich_message}) as Message.message;
    const formatted = plainMessage('Bold Ann 🔥\n\n\nsaid\nx = 1', entities);
    const paste = (messages: Message.message[], plainOnly?: boolean) => {
      const {html} = prepareMessagesForCopying(messages, heads);
      const {editor, tiptap} = mount(plainOnly);
      expect(tiptap.view.pasteHTML(html, new Event('paste') as ClipboardEvent)).toBe(true);
      return {editor, pasted: tiptap.getJSON().content as JSONContent[]};
    };
    const copiedBlocks = (messages: Message.message[]) => (
      getCopiedTextWithEntities(parseHtmlFragment(prepareMessagesForCopying(messages, heads).html))?.blocks
    );
    const nodeTexts = (nodes: JSONContent[]) => nodes.map((node) => node.content?.map((child) => child.text).join('') ?? '');

    it('keeps a table and a heading, and the formatting of the plain message beside them', () => {
      const {pasted} = paste([formatted, rich(table)]);
      expect(pasted.map((node) => node.type)).toEqual([
        'paragraph', 'paragraph', 'paragraph', 'blockquote', 'codeBlock',
        'paragraph', 'paragraph', 'heading', 'chatTableWrapper',
        'paragraph'
      ]);
      expect(nodeTexts([pasted[0], pasted[2], pasted[5], pasted[6]])).toEqual([heads[0], '', '', heads[1]]);

      // as it is pasted with no rich message beside it, its quote now a rich message's
      const alone = paste([formatted, plainMessage('x')]).pasted.slice(0, 5);
      alone[3].attrs!.rich = true;
      expect(pasted.slice(0, 5)).toEqual(alone);
    });

    it('has no blocks for plain messages alone, and takes a part of a rich message as its text', () => {
      const part = rich({...table, pFlags: {part: true}});
      expect(copiedBlocks([formatted, part])).toBeUndefined();
      const {pasted} = paste([part, rich(table)]);
      expect(nodeTexts(pasted.slice(0, 5))).toEqual([heads[0], 'Speed', 'before\tafter', '', heads[1]]);
      expect(pasted[5].type).toBe('heading');
    });

    it('puts only texts on the clipboard, a message left with none as its flat text', () => {
      const messages = [rich(richMessage([
        {_: 'pageBlockParagraph', text: {_: 'textEmpty'}},
        {_: 'pageBlockMap', geo: {_: 'geoPoint', lat: 1.25, long: 2.5, access_hash: '777'}, zoom: 1, w: 1, h: 1, caption: {_: 'pageCaption', text: {_: 'textEmpty'}, credit: {_: 'textEmpty'}}}
      ])), rich(richMessage([
        {_: 'pageBlockButtonRow', pFlags: {}, buttons: [{_: 'pageButton', text: plain('Copy it'), type: {_: 'inlineButtonTypeCopy', copy_text: 'hidden'}}]}
      ]))];
      expect(prepareMessagesForCopying(messages, heads).html).not.toMatch(/777|hidden/);
      expect(nodeTexts(paste(messages).pasted)).toEqual([heads[0], 'Location', '', heads[1], 'Copy it', '']);
    });

    it('keeps a message of a custom emoji alone, one with no text of its own', () => {
      const {pasted} = paste([plainMessage('One'), rich(richMessage([
        {_: 'pageBlockParagraph', text: {_: 'textCustomEmoji', document_id: '5', alt: ''}}
      ]))]);
      expect(pasted[4].content?.map((node) => node.type)).toEqual(['customEmoji']);
    });

    it('keeps a table\'s row with no text, which a cell spans', () => {
      const spanned = richMessage([{_: 'pageBlockTable', pFlags: {}, title: {_: 'textEmpty'}, rows: [
        {_: 'pageTableRow', cells: [{...cell('a'), rowspan: 2}, cell('b')]},
        {_: 'pageTableRow', cells: [{_: 'pageTableCell', pFlags: {}}]},
        {_: 'pageTableRow', cells: [cell('c'), cell('d')]}
      ]}]);
      const {pasted} = paste([plainMessage('One'), rich(spanned)]);
      const table = pasted.find((node) => node.type === 'chatTableWrapper')?.content?.find((node) => node.type === 'table');
      expect(table?.content?.map((row) => row.content?.length)).toEqual([2, 1, 2]);
    });

    it('pastes as the flat text into a field that carries no table', () => {
      const {pasted} = paste([plainMessage('One'), rich(table)], true);
      expect(nodeTexts(pasted)).toEqual([heads[0], 'One', '', heads[1], 'Speed', 'before\tafter', '']);
    });

    it('keeps a quote\'s author in the message of a field that sends none', () => {
      const quote = richMessage([{_: 'pageBlockBlockquote', pFlags: {}, text: plain('said'), caption: plain('Author')}]);
      const {editor} = paste([plainMessage('One'), rich(quote)], true);
      expect(editor.getRichValue().value).toBe(`${heads[0]}\nOne\n\n${heads[1]}\nsaid\nAuthor`);
    });
  });
});
