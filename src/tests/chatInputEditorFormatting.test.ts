// @vitest-environment ./src/tests/domEnv.ts
import {
  useChatInputEditorHarness,
  type TiptapEditorInternals,
  findEntity,
  typeTextThroughEditorView
} from '@/tests/helpers/chatInputEditorHarness';
import {Editor, type JSONContent} from '@tiptap/core';
import {undoNoScroll} from '@tiptap/pm/history';
import type {Node as ProseMirrorNode} from '@tiptap/pm/model';
import {TextSelection} from '@tiptap/pm/state';
import createChatInputEditor from '@components/chat/inputEditor';
import {CHAT_INPUT_EXTENSIONS, TIPTAP_BASE_EXTENSIONS} from '@components/chat/inputEditor/extensions';
import type {ChatInputEditor, ChatInputFormatting} from '@components/chat/inputEditor/types';
import {getInstantViewHeadingPresentation, instantViewStyles} from '@components/instantViewFormatting';
import type {MarkdownType} from '@helpers/dom/getRichElementValue';
import type {MessageEntity} from '@layer';
import {entityParts, BOLD_DASHES, LITERAL_MARKDOWN, MASKS_BEFORE_BOLD} from '@/tests/helpers/markdown';

const SELECTED = 'selected';
const paragraph = (text: string): JSONContent => ({type: 'paragraph', content: [{type: 'text', text}]});
const text = (value: string): JSONContent[] => [{type: 'text', text: value}];

const CONTEXTS: Record<string, JSONContent> = {
  paragraph: paragraph(SELECTED),
  tableCell: {type: 'chatTableWrapper', content: [
    {type: 'chatTableTitle'},
    {type: 'table', content: [{type: 'tableRow', content: [
      {type: 'tableCell', content: [paragraph(SELECTED)]},
      {type: 'tableCell', content: [paragraph('next')]}
    ]}]}
  ]},
  tableHeader: {type: 'chatTableWrapper', content: [
    {type: 'chatTableTitle'},
    {type: 'table', content: [{type: 'tableRow', content: [
      {type: 'tableHeader', content: [paragraph(SELECTED)]},
      {type: 'tableHeader', content: [paragraph('next')]}
    ]}]}
  ]},
  tableTitle: {type: 'chatTableWrapper', content: [
    {type: 'chatTableTitle', content: text(SELECTED)},
    {type: 'table', content: [{type: 'tableRow', content: [{type: 'tableCell', content: [paragraph('cell')]}]}]}
  ]},
  detailsSummary: {type: 'details', attrs: {open: true}, content: [
    {type: 'detailsSummary', content: text(SELECTED)},
    {type: 'detailsBody', content: [paragraph('body')]}
  ]},
  pullquote: {type: 'pullquote', content: [{type: 'pullquoteText', content: text(SELECTED)}]},
  codeBlock: {type: 'codeBlock', content: text(SELECTED)},
  listItem: {type: 'orderedList', content: [{type: 'listItem', content: [paragraph(SELECTED)]}]},
  blockquote: {type: 'blockquote', content: [paragraph(SELECTED)]}
};
type Context = keyof typeof CONTEXTS;

const ALL: ChatInputFormatting[] = [
  'bulletList', 'buttonRow', 'codeBlock', 'details', 'divider', 'footer',
  'heading', 'inlineButton', 'math', 'orderedList', 'pullquote', 'taskList'
];
const TEXT_ONLY: ChatInputFormatting[] = ['inlineButton', 'math'];
const AVAILABLE: Record<Context, ChatInputFormatting[]> = {
  paragraph: ALL,
  tableCell: TEXT_ONLY,
  tableHeader: TEXT_ONLY,
  tableTitle: TEXT_ONLY,
  detailsSummary: TEXT_ONLY,
  pullquote: TEXT_ONLY,
  codeBlock: ALL.filter((type) => !TEXT_ONLY.includes(type) && type !== 'codeBlock'),
  listItem: ALL.filter((type) => !['details', 'footer', 'pullquote'].includes(type)),
  blockquote: ALL.filter((type) => !['details', 'footer', 'pullquote'].includes(type))
};

const CONVERSIONS: [ChatInputFormatting, (editor: ChatInputEditor) => boolean][] = [
  ['bulletList', (editor) => editor.toggleBulletList()],
  ['codeBlock', (editor) => editor.insertCodeBlock()],
  ['details', (editor) => editor.insertDetails()],
  ['footer', (editor) => editor.insertFooter()],
  ['heading', (editor) => editor.toggleHeading(2)],
  ['orderedList', (editor) => editor.toggleOrderedList()],
  ['pullquote', (editor) => editor.insertPullquote()],
  ['taskList', (editor) => editor.toggleTaskList()]
];

function mountSelected(
  mountEditor: ReturnType<typeof useChatInputEditorHarness>['mountEditor'],
  block: JSONContent
) {
  const {editor} = mountEditor();
  const tiptap = (editor as TiptapEditorInternals).editor;
  editor.setDocument({type: 'doc', content: [block, {type: 'paragraph'}]});
  let from = -1;
  tiptap.state.doc.descendants((node: ProseMirrorNode, position: number) => {
    if(from < 0 && node.isText && node.text === SELECTED) from = position;
  });
  tiptap.view.dispatch(tiptap.state.tr.setSelection(
    TextSelection.create(tiptap.state.doc, from, from + SELECTED.length)
  ));
  return {editor, tiptap};
}

describe('Tiptap chat input editor: Formatting', () => {
  const {editors, mountEditor, selectAllText, applyToText} = useChatInputEditorHarness();

  test.each([
    ['bold', 'messageEntityBold'],
    ['spoiler', 'messageEntitySpoiler'],
    ['highlight', 'messageEntityHighlight'],
    ['subscript', 'messageEntitySubscript'],
    ['superscript', 'messageEntitySuperscript'],
    ['monospace', 'messageEntityCode']
  ] as const)('applies %s markup', (type, entityType) => {
    const richValue = applyToText(type);

    expect(richValue.value).toBe('sample');
    expect(findEntity(richValue.entities, entityType)).toMatchObject({offset: 0, length: 6});
  });

  test('applies links and dates with their Telegram attributes', () => {
    const linked = applyToText('link', {href: 'https://example.com/path'});
    expect(findEntity(linked.entities, 'messageEntityTextUrl')).toEqual({
      _: 'messageEntityTextUrl',
      offset: 0,
      length: 6,
      url: 'https://example.com/path'
    });

    const tonsite = applyToText('link', {href: 'tonsite://foundation.ton'});
    expect(findEntity(tonsite.entities, 'messageEntityTextUrl')).toEqual({
      _: 'messageEntityTextUrl',
      offset: 0,
      length: 6,
      url: 'tonsite://foundation.ton'
    });

    const dated = applyToText('date', {dateSuffix: '1784635200'});
    expect(findEntity(dated.entities, 'messageEntityFormattedDate')).toEqual({
      _: 'messageEntityFormattedDate',
      offset: 0,
      length: 6,
      date: 1784635200,
      pFlags: {}
    });
  });

  test('updates only the link mark when its displayed rich text is unchanged', () => {
    const {editor} = mountEditor();
    editor.setTextWithEntities('Before example after', [{
      _: 'messageEntityBold',
      length: 7,
      offset: 7
    }, {
      _: 'messageEntityTextUrl',
      length: 7,
      offset: 7,
      url: 'https://example.com'
    }]);
    editor.restoreSelection({from: 10, to: 10}, false);
    const selected = editor.getSelectedLink();
    expect(selected).toBeDefined();

    expect(editor.updateLinkRange(
      selected!.from,
      selected!.to,
      'https://telegram.org'
    )).toBe(true);
    const value = editor.getRichValue();
    expect(value.value).toBe('Before example after');
    expect(value.entities).toEqual(expect.arrayContaining([{
      _: 'messageEntityBold',
      length: 7,
      offset: 7
    }, {
      _: 'messageEntityTextUrl',
      length: 7,
      offset: 7,
      url: 'https://telegram.org'
    }]));
  });

  test('keeps subscript and superscript mutually exclusive', () => {
    const {editor} = mountEditor();
    editor.setTextWithEntities('sample');
    selectAllText(editor, 6);

    expect(editor.applyMarkup({type: 'subscript'})).toBe(true);
    expect(editor.getMarkupState('subscript').fully).toBe(true);
    expect(editor.applyMarkup({type: 'superscript'})).toBe(true);

    expect(editor.getMarkupState('subscript').partly).toBe(false);
    expect(editor.getMarkupState('superscript').fully).toBe(true);
    expect(editor.getRichValue().entities).toEqual([{
      _: 'messageEntitySuperscript',
      offset: 0,
      length: 6
    }]);
  });

  test('uses the rich bubble CSS module class on the editor root and every heading level', () => {
    const {editor, input} = mountEditor();
    editor.setDocument({
      type: 'doc',
      content: ([1, 2, 3, 4, 5, 6] as const).map((level) => ({
        type: 'heading',
        attrs: {level},
        content: [{type: 'text', text: `Heading ${level}`}]
      }))
    });

    expect(input.classList.contains(instantViewStyles.RichMessage)).toBe(true);
    expect(input.classList.contains(instantViewStyles.RichText)).toBe(true);
    expect(input.classList.contains(instantViewStyles.Blocks)).toBe(true);
    const headings = Array.from(input.querySelectorAll<HTMLElement>('.chat-input-heading'));
    expect(headings).toHaveLength(6);
    headings.forEach((heading, index) => {
      const level = index + 1 as 1 | 2 | 3 | 4 | 5 | 6;
      const presentation = getInstantViewHeadingPresentation(level);
      expect(heading.tagName.toLowerCase()).toBe(presentation.tag);
      expect(Array.from(heading.classList)).toEqual(expect.arrayContaining(
        presentation.class.split(' ').filter(Boolean)
      ));
      expect(heading.classList.contains(instantViewStyles[`HeadingH${level}`])).toBe(true);
      expect(heading.classList.contains('text-bold')).toBe(true);
    });
  });

  test('toggles every heading level back to a paragraph through the public editor API', () => {
    const {editor} = mountEditor();
    editor.setTextWithEntities('Heading');
    editor.focusAtEnd(false);

    ([1, 2, 3, 4, 5, 6] as const).forEach((level) => {
      expect(editor.toggleHeading(level)).toBe(true);
      expect(editor.getDocument().content?.[0]).toMatchObject({
        type: 'heading',
        attrs: {level}
      });
      expect(editor.toggleHeading(level)).toBe(true);
      expect(editor.getDocument().content?.[0].type).toBe('paragraph');
    });
  });

  test.each([
    ['highlight', 'messageEntityHighlight', 'textMarked'],
    ['subscript', 'messageEntitySubscript', 'textSubscript'],
    ['superscript', 'messageEntitySuperscript', 'textSuperscript']
  ] as const)('routes authored %s through a native rich message', (type, entityType, richTextType) => {
    const {editor} = mountEditor();
    editor.setTextWithEntities('sample');
    selectAllText(editor, 6);

    expect(editor.applyMarkup({type})).toBe(true);
    expect(findEntity(editor.getRichValue().entities, entityType)).toBeDefined();
    expect(editor.getLegacyValueIfLossless()).toBeUndefined();
    expect(editor.getRichMessage()?.input).toMatchObject({
      _: 'inputRichMessage',
      blocks: [{
        _: 'pageBlockParagraph',
        text: {_: richTextType}
      }]
    });
  });

  test.each([
    [{
      _: 'messageEntityFormattedDate',
      offset: 0,
      length: 4,
      date: 1784635200,
      pFlags: {}
    }],
    [{
      _: 'messageEntityMentionName',
      offset: 0,
      length: 4,
      user_id: 1 as UserId
    }]
  ] as const)('does not extend a semantic mark when typing at its right boundary', (entity) => {
    const {editor} = mountEditor();
    editor.setTextWithEntities('mark', [entity]);
    editor.focusAtEnd(false);
    expect(editor.replaceSelection('x')).toBe(true);

    const richValue = editor.getRichValue(true, false);
    expect(richValue.value).toBe('markx');
    expect(richValue.entities).toEqual([entity]);
  });

  test.each([
    {
      label: 'pure task',
      document: {
        type: 'doc',
        content: [{
          type: 'taskList',
          content: [{
            type: 'taskItem',
            attrs: {checked: false},
            content: [{type: 'paragraph', content: [{type: 'text', text: 'task'}]}]
          }]
        }]
      }
    },
    {
      label: 'mixed bullet',
      document: {
        type: 'doc',
        content: [{
          type: 'bulletList',
          content: [
            {
              type: 'listItem',
              content: [{type: 'paragraph', content: [{type: 'text', text: 'plain'}]}]
            },
            {
              type: 'listItem',
              attrs: {checkbox: true, checked: false},
              content: [{type: 'paragraph', content: [{type: 'text', text: 'task'}]}]
            }
          ]
        }]
      }
    },
    {
      label: 'ordered checkbox',
      document: {
        type: 'doc',
        content: [{
          type: 'orderedList',
          attrs: {start: 3},
          content: [{
            type: 'listItem',
            attrs: {checkbox: true, checked: false},
            content: [{type: 'paragraph', content: [{type: 'text', text: 'task'}]}]
          }]
        }]
      }
    }
  ])('renders $label with StaticCheckbox and makes checking undoable', ({document}) => {
    const {editor, input} = mountEditor();
    expect(editor.setDocument(document)).toBe(true);
    const tiptap = (editor as TiptapEditorInternals).editor;
    const button = Array.from(input.querySelectorAll<HTMLButtonElement>('.chat-input-checklist-button'))
    .find((element) => !element.hidden);
    const checkbox = button?.firstElementChild as HTMLElement;
    const listItem = button?.closest('li');

    expect(button).toBeTruthy();
    expect(listItem).toBeTruthy();
    expect(button?.getAttribute('role')).toBe('checkbox');
    expect(button?.getAttribute('aria-checked')).toBe('false');
    expect(checkbox?.classList.contains(instantViewStyles.TaskCheckbox)).toBe(true);
    expect(checkbox?.querySelector('svg use')?.getAttribute('href')).toBe('#check');

    const initialClassName = listItem?.className;
    const focusEditor = vi.spyOn(tiptap.view, 'focus');
    button?.focus();
    button?.click();
    expect(focusEditor).not.toHaveBeenCalled();
    expect(listItem?.className).toBe(initialClassName);
    expect(button?.getAttribute('aria-checked')).toBe('true');
    let checked = false;
    tiptap.state.doc.descendants((node) => {
      if(node.type.name === 'taskItem' || node.attrs.checkbox === true) {
        checked = !!node.attrs.checked;
        return false;
      }
    });
    expect(checked).toBe(true);

    expect(undoNoScroll(tiptap.state, tiptap.view.dispatch)).toBe(true);
    checked = true;
    tiptap.state.doc.descendants((node) => {
      if(node.type.name === 'taskItem' || node.attrs.checkbox === true) {
        checked = !!node.attrs.checked;
        return false;
      }
    });
    expect(checked).toBe(false);
    expect(button?.getAttribute('aria-checked')).toBe('false');
    expect(listItem?.className).toBe(initialClassName);

    button?.dispatchEvent(new MouseEvent('click', {
      bubbles: true,
      cancelable: true,
      detail: 1
    }));
    expect(focusEditor).toHaveBeenCalledOnce();
    expect(listItem?.className).toBe(initialClassName);
  });

  test('types a visual checklist through real text-input rules and uses the configured newline', () => {
    const input = document.createElement('div');
    input.className = 'input-message-input';
    document.body.append(input);
    const send = vi.fn();
    const editor = createChatInputEditor(input, {
      isNewLineShortcutPressed: (event) => event.key === 'Enter' && event.shiftKey,
      onKeyDown: (event) => {
        if(event.key !== 'Enter' || event.shiftKey) return false;
        send();
        return true;
      }
    });
    editors.push(editor);
    const tiptap = (editor as TiptapEditorInternals).editor;
    editor.focusAtEnd(false);

    typeTextThroughEditorView(tiptap, '- [ ] first');
    expect(tiptap.getJSON().content?.[0]).toMatchObject({
      type: 'bulletList',
      content: [{type: 'listItem', attrs: {checkbox: true, checked: false}}]
    });
    let buttons = Array.from(input.querySelectorAll<HTMLButtonElement>('.chat-input-checklist-button'))
    .filter((element) => !element.hidden);
    expect(buttons).toHaveLength(1);
    expect(buttons[0].firstElementChild?.classList.contains(instantViewStyles.TaskCheckbox)).toBe(true);

    input.dispatchEvent(new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: 'Enter',
      shiftKey: true
    }));

    expect(send).not.toHaveBeenCalled();
    expect(tiptap.getJSON().content?.[0].content).toMatchObject([
      {type: 'listItem', attrs: {checkbox: true, checked: false}},
      {type: 'listItem', attrs: {checkbox: true, checked: false}}
    ]);
    buttons = Array.from(input.querySelectorAll<HTMLButtonElement>('.chat-input-checklist-button'))
    .filter((element) => !element.hidden);
    expect(buttons).toHaveLength(2);
  });
});

describe('Tiptap chat input editor: Markdown as it is typed', () => {
  const {mountEditor} = useChatInputEditorHarness();

  const typeInto = (editor: ChatInputEditor, typed: string) => {
    typeTextThroughEditorView((editor as TiptapEditorInternals).editor, typed);
    const {value, entities} = editor.getRichValue(true, false);
    return {value, parts: entityParts(value, entities)};
  };
  const type = (typed: string) => {
    const {editor} = mountEditor();
    editor.focusAtEnd(false);
    return typeInto(editor, typed);
  };

  test.each([
    ['(**374/374**)', '(374/374)', [['messageEntityBold', '374/374']]],
    ['«__word__»', '«word»', [['messageEntityItalic', 'word']]],
    ['"~~gone~~"', '"gone"', [['messageEntityStrike', 'gone']]],
    ['(||secret||)', '(secret)', [['messageEntitySpoiler', 'secret']]],
    ['run `npm test`.', 'run npm test.', [['messageEntityCode', 'npm test']]],
    ['see [the docs](example.com/a_(b))!', 'see the docs!', [['messageEntityTextUrl', 'the docs', 'https://example.com/a_(b)']]],
    ['**да**/**нет**', 'да/нет', [['messageEntityBold', 'да'], ['messageEntityBold', 'нет']]],
    ['`GET`/`POST`', 'GET/POST', [['messageEntityCode', 'GET'], ['messageEntityCode', 'POST']]],
    ['и/~~или~~', 'и/или', [['messageEntityStrike', 'или']]]
  ])('%s is formatted, the text around it kept', (typed, value, parts) => {
    expect(type(typed)).toEqual({value, parts});
  });

  test.each(MASKS_BEFORE_BOLD)('%s is a mask before bold text', (mask) => {
    expect(type(mask + '**home**')).toEqual({value: mask + 'home', parts: [['messageEntityBold', 'home']]});
  });

  test.each(BOLD_DASHES)('%s is bold', (typed, value, bold) => {
    expect(type(typed)).toEqual({value, parts: [['messageEntityBold', bold]]});
  });

  test('one character of a marker is text inside it', () => {
    expect(type('||Team A | Team B||')).toEqual({value: 'Team A | Team B', parts: [['messageEntitySpoiler', 'Team A | Team B']]});
    expect(type('||one||||two||')).toEqual({value: 'onetwo', parts: [['messageEntitySpoiler', 'onetwo']]});
    expect(type('||https://a.b||,||c||').parts).toEqual([['messageEntitySpoiler', 'https://a.b'], ['messageEntitySpoiler', 'c']]);
    expect(type('**https://a.b**,||c||').parts).toEqual([['messageEntityBold', 'https://a.b'], ['messageEntitySpoiler', 'c']]);
    expect(type('||see `**a**` b|| and **c**')).toEqual({
      value: 'see **a** b and c',
      parts: [['messageEntitySpoiler', 'see **a** b'], ['messageEntityBold', 'c']]
    });
    expect(type('**/*.ts, **/*.js; **«x»**').parts).toEqual([['messageEntityBold', '«x»']]);
    expect(type('||+12||/||+34||').parts).toEqual([['messageEntitySpoiler', '+12'], ['messageEntitySpoiler', '+34']]);
    expect(type('answers: || 42 ||, ||secret||')).toEqual({
      value: 'answers: || 42 ||, secret',
      parts: [['messageEntitySpoiler', 'secret']]
    });
    expect(type('||sad :(||, `[` and `]`').parts).toEqual([
      ['messageEntitySpoiler', 'sad :('],
      ['messageEntityCode', '['],
      ['messageEntityCode', ']']
    ]);
    expect(type('<https://a.b>**c** (https://a.b):||d||').parts).toEqual([['messageEntityBold', 'c'], ['messageEntitySpoiler', 'd']]);
    expect(type('a || b || c (||-x||)').parts).toEqual([['messageEntitySpoiler', '-x']]);
    expect(type('a || b || c ~~||x||~~').parts).toEqual([['messageEntityStrike', 'x'], ['messageEntitySpoiler', 'x']]);
    expect(type('a || b || c (||x||)')).toEqual({value: 'a || b || c (x)', parts: [['messageEntitySpoiler', 'x']]});
    expect(type('see ||word || and x || ||y||').parts).toEqual([['messageEntitySpoiler', 'word '], ['messageEntitySpoiler', 'y']]);
    expect(type('**5*3**')).toEqual({value: '5*3', parts: [['messageEntityBold', '5*3']]});
  });

  test('formatting goes round code, and code in a spoiler or a link is their text', () => {
    expect(type('**Run `npm test` now**')).toEqual({value: 'Run npm test now', parts: [
      ['messageEntityBold', 'Run '],
      ['messageEntityCode', 'npm test'],
      ['messageEntityBold', ' now']
    ]});
    expect(type('||Use `secret` here||')).toEqual({value: 'Use secret here', parts: [['messageEntitySpoiler', 'Use secret here']]});
    expect(type('[x](https://a.b)||y||').parts).toEqual([['messageEntityTextUrl', 'x', 'https://a.b'], ['messageEntitySpoiler', 'y']]);
    expect(type('[`x`](https://a.b)')).toEqual({value: 'x', parts: [['messageEntityTextUrl', 'x', 'https://a.b']]});
  });

  test('a marker in code or in a link\'s address closes nothing', () => {
    for(const [code, after] of [['a||b', ' and secret'], ['a || b', ' and secret'], ['||a^', ''], ['foo|', ''], ['A | B', ' ']]) {
      const value = `Answer: ${code}${after}`;
      expect(type(`||Answer: \`${code}\`${after}||`)).toEqual({value, parts: [['messageEntitySpoiler', value]]});
    }
    expect(type('**[foo](https://a.b/**/c)**')).toEqual({
      value: 'foo',
      parts: [['messageEntityTextUrl', 'foo', 'https://a.b/**/c'], ['messageEntityBold', 'foo']]
    });
    expect(type('**https://a.b/c**')).toEqual({value: 'https://a.b/c', parts: [['messageEntityBold', 'https://a.b/c']]});
  });

  test('a marker opens right behind another opening one', () => {
    expect(type('**||Alice|| and ||Bob||**').parts).toEqual([
      ['messageEntityBold', 'Alice and Bob'],
      ['messageEntitySpoiler', 'Alice'],
      ['messageEntitySpoiler', 'Bob']
    ]);
    expect(type('**`[docs](example.com)` now**')).toEqual({value: '[docs](example.com) now', parts: [
      ['messageEntityCode', '[docs](example.com)'],
      ['messageEntityBold', ' now']
    ]});
  });

  test('a marker inside finished code opens nothing', () => {
    expect(type('`a || b` and ||secret||')).toEqual({
      value: 'a || b and secret',
      parts: [['messageEntityCode', 'a || b'], ['messageEntitySpoiler', 'secret']]
    });
  });

  const date = {_: 'messageEntityFormattedDate', date: 1784635200, pFlags: {}} as const;
  test.each([
    ['||', '||', date],
    ['[', '](https://a.b)', date],
    ['[', '](https://a.b)', {_: 'messageEntityMentionName', user_id: 42}]
  ] as const)('%s…%s round a mark it cannot go on stays text', (open, close, entity) => {
    const {editor} = mountEditor();
    editor.setTextWithEntities(`${open}on Alice`, [{...entity, offset: open.length + 3, length: 5} as MessageEntity]);
    editor.focusAtEnd(false);
    expect(typeInto(editor, close)).toEqual({value: `${open}on Alice${close}`, parts: [[entity._, 'Alice']]});
  });

  test('what is typed next has only the formatting that was there before', () => {
    expect(type('[**docs**](https://a.b) now').parts).toEqual([['messageEntityTextUrl', 'docs', 'https://a.b'], ['messageEntityBold', 'docs']]);
    for(const address of ['https://example.com/docs', 'www.example.com', 'example.com']) {
      const url = address.replace(/^(?!https)/, 'https://');
      expect(type(`[docs](<${address}>)`).parts).toEqual([['messageEntityTextUrl', 'docs', url]]);
    }
    expect(type('**see**[more](a.com)[here](b.com)').parts).toEqual([['messageEntityBold', 'see'], ['messageEntityTextUrl', 'more', 'https://a.com'], ['messageEntityTextUrl', 'here', 'https://b.com']]);
    expect(type('**foo `bar`** next').parts).toEqual([['messageEntityBold', 'foo '], ['messageEntityCode', 'bar']]);
  });

  test.each([
    ['', 1, 1],
    ['||a', 4, 4],
    ['||ac', 4, 5],
    ['||Alice', 3, 8]
  ])('text put in at once with its closing marker stays whole (%j, %i-%i)', (before, from, to) => {
    const {editor} = mountEditor();
    const {editor: tiptap} = editor as TiptapEditorInternals;
    const text = before ? 'b||' : '||b||';
    editor.setTextWithEntities(before);
    editor.focusAtEnd(false);
    expect(tiptap.view.someProp('handleTextInput', (handle) => (
      handle(tiptap.view, from, to, text, () => tiptap.state.tr.insertText(text, from, to))
    ))).toBeFalsy();
    expect(editor.getRichValue().value).toBe(before);
  });

  test('a link keeps the formatting of its text in a field without code', () => {
    const {editor} = mountEditor(undefined, {plainOnly: true, formatting: new Set(['bold', 'italic', 'link'])});
    editor.focusAtEnd(false);
    expect(typeInto(editor, '[**docs**](https://a.b)').parts).toEqual([
      ['messageEntityTextUrl', 'docs', 'https://a.b'],
      ['messageEntityBold', 'docs']
    ]);
  });

  test.each(['a || b || c', '[key](https://a.b)', '(**x**)', ' **x** ', '/etc/'])('%j typed in code is the code', (code) => {
    expect(type('`' + code + '`')).toEqual({value: code, parts: [['messageEntityCode', code]]});
  });

  test('an address keeps its characters', () => {
    const inBrackets = 'https://example.com/path(__name__)/x';
    expect(type(inBrackets)).toEqual({value: inBrackets, parts: []});
    const address = 'https://example.com/pkg/__init__.py';
    expect(type(address)).toEqual({value: address, parts: []});
    expect(type(`[docs](${address})`)).toEqual({value: 'docs', parts: [['messageEntityTextUrl', 'docs', address]]});
  });

  test.each([
    ...LITERAL_MARKDOWN,
    'see ```if (a || b || c)```',
    '[x](javascript:alert(1))',
    '[docs](/help/start)',
    '[docs](../guide)',
    '[docs](docs/guide.md)',
    'users[id](user.name)',
    'users[id](www.example.com)',
    'users[id](<www.example.com>)',
    'handlers[event](payload)[idx](user.name)',
    '[file](https://example.com/My Report.pdf)',
    '[doc](<https://example.com>/notes)',
    // a rich message with one of these cannot be sent
    '[file](ftp://example.com)',
    '[mail](mailto:x)'
  ])('%s stays text', (typed) => {
    expect(type(typed)).toEqual({value: typed, parts: []});
  });

  test('formatting goes round a custom emoji, and starts a new line', () => {
    const {editor} = mountEditor();
    editor.setTextWithEntities('one\n**a 😎', [{_: 'messageEntityCustomEmoji', offset: 8, length: 2, document_id: '1'}]);
    editor.focusAtEnd(false);
    expect(typeInto(editor, ' b** ||c||')).toEqual({value: 'one\na 😎 b c', parts: expect.arrayContaining([
      ['messageEntityCustomEmoji', '😎'],
      ['messageEntityBold', 'a 😎 b'],
      ['messageEntitySpoiler', 'c']
    ])});

    const {editor: another} = mountEditor();
    const {editor: tiptap} = another as TiptapEditorInternals;
    another.focusAtEnd(false);
    typeTextThroughEditorView(tiptap, 'hello');
    typeTextThroughEditorView(tiptap, ' `');
    tiptap.commands.setHardBreak();
    expect(typeInto(another, '||secret|| `[x](a.bc)`')).toEqual({value: 'hello `\nsecret [x](a.bc)', parts: [
      ['messageEntitySpoiler', 'secret'],
      ['messageEntityCode', '[x](a.bc)']
    ]});
  });

  test('a link is not made of an address with code in it', () => {
    const {editor} = mountEditor();
    editor.setTextWithEntities('[open](example.com', [{_: 'messageEntityCode', offset: 7, length: 7}]);
    editor.focusAtEnd(false);
    expect(typeInto(editor, ')')).toEqual({value: '[open](example.com)', parts: [['messageEntityCode', 'example']]});
  });

  test('formatting goes on after a finished code block', () => {
    expect(type('See ```getName()``` then **go**')).toEqual({value: 'See ```getName()``` then go', parts: [['messageEntityBold', 'go']]});
  });

  test('code typed into a spoiler does not show through it', () => {
    const {editor} = mountEditor();
    editor.setTextWithEntities('ab cd', [{_: 'messageEntitySpoiler', offset: 0, length: 5}]);
    editor.restoreSelection({from: 4, to: 4}, false);
    expect(typeInto(editor, '`x` ')).toEqual({value: 'ab `x` cd', parts: [['messageEntitySpoiler', 'ab `x` cd']]});
    expect(typeInto(editor, '||y|| z ')).toEqual({value: 'ab `x` y z cd', parts: [['messageEntitySpoiler', 'ab `x` y z cd']]});
  });
});

describe('Tiptap chat input editor: formatting availability', () => {
  const {mountEditor} = useChatInputEditorHarness();
  const mountContext = (context: Context) => mountSelected(mountEditor, CONTEXTS[context]);
  const topLevel = (tiptap: TiptapEditorInternals['editor']) => Array.from(
    {length: tiptap.state.doc.childCount},
    (_value, index) => tiptap.state.doc.child(index).type.name
  );

  test.each(Object.keys(CONTEXTS) as Context[])('offers only what fits in a %s', (context) => {
    const {editor} = mountContext(context);
    expect(ALL.filter((type) => editor.canApplyFormatting(type))).toEqual(AVAILABLE[context]);
  });

  const parityCases = (Object.keys(CONTEXTS) as Context[]).flatMap((context) => (
    CONVERSIONS.map(([type, run]) => [context, type, run] as const)
  ));
  test.each(parityCases)('in a %s, %s is offered exactly where it changes the document', (context, type, run) => {
    const {editor, tiptap} = mountContext(context);
    const available = editor.canApplyFormatting(type);
    const before = tiptap.state.doc;
    run(editor);
    expect(!tiptap.state.doc.eq(before)).toBe(available);
  });

  test.each([
    ['tableCell', 'chatTableWrapper'],
    ['tableTitle', 'chatTableWrapper'],
    ['detailsSummary', 'details'],
    ['pullquote', 'pullquote']
  ] as const)('a block inserted from a %s goes after its container instead of splitting it', (context, container) => {
    for(const [node, insert] of [
      ['richDivider', (editor: ChatInputEditor) => editor.insertDivider()],
      ['buttonRow', (editor: ChatInputEditor) => editor.insertRichButton({
        action: 'copy',
        copyText: 'value',
        separateLine: true,
        text: 'Copy'
      })]
    ] as const) {
      const {editor, tiptap} = mountContext(context);
      expect(insert(editor)).toBe(true);
      expect(topLevel(tiptap).slice(0, 2)).toEqual([container, node]);
      expect(topLevel(tiptap).filter((name) => name === container)).toHaveLength(1);
    }
  });

  const MARKUP: MarkdownType[] = ['bold', 'italic', 'monospace', 'link', 'spoiler', 'quote'];
  test.each([
    ['paragraph', MARKUP],
    ['tableCell', MARKUP.filter((type) => type !== 'quote')],
    ['tableHeader', MARKUP.filter((type) => type !== 'quote' && type !== 'bold')],
    ['tableTitle', MARKUP.filter((type) => type !== 'quote' && type !== 'bold')],
    ['pullquote', MARKUP.filter((type) => type !== 'quote' && type !== 'italic')],
    ['detailsSummary', MARKUP.filter((type) => type !== 'quote' && type !== 'bold')],
    ['codeBlock', []],
    ['listItem', MARKUP]
  ] as const)('the selection tooltip offers in a %s only %j', (context, expected) => {
    const {editor} = mountContext(context);
    expect(MARKUP.filter((type) => editor.canApplyMarkup(type))).toEqual(expected);
  });
});

describe('Tiptap chat input editor: a mark a block draws already', () => {
  const {mountEditor} = useChatInputEditorHarness();
  const word = (marks?: JSONContent['marks']): JSONContent[] => [{type: 'text', text: SELECTED, marks}];
  const BLOCKS: [string, 'bold' | 'italic', (marks?: JSONContent['marks']) => JSONContent][] = [
    ['header cell', 'bold', (marks) => ({type: 'chatTableWrapper', content: [
      {type: 'chatTableTitle'},
      {type: 'table', content: [{type: 'tableRow', content: [
        {type: 'tableHeader', content: [{type: 'paragraph', content: word(marks)}]}
      ]}]}
    ]})],
    ['heading', 'bold', (marks) => ({type: 'heading', attrs: {level: 3}, content: word(marks)})],
    ['details summary', 'bold', (marks) => ({type: 'details', attrs: {open: true}, content: [
      {type: 'detailsSummary', content: word(marks)},
      {type: 'detailsBody', content: [paragraph('body')]}
    ]})],
    ['quote author', 'bold', (marks) => ({type: 'blockquote', content: [paragraph('quote'), {type: 'blockquoteCaption', content: word(marks)}]})],
    ['pullquote author', 'bold', (marks) => ({type: 'pullquote', content: [{type: 'pullquoteText', content: text('quote')}, {type: 'pullquoteCaption', content: word(marks)}]})],
    ['pullquote', 'italic', (marks) => ({type: 'pullquote', content: [{type: 'pullquoteText', content: word(marks)}]})]
  ];

  for(const [name, mark, block] of BLOCKS) for(const pasted of [false, true]) {
    test(`offers no ${mark} in a ${name}${pasted ? ', over pasted text that has it' : ''}`, () => {
      const {editor, tiptap} = mountSelected(mountEditor, block(pasted ? [{type: mark}] : undefined));
      const before = tiptap.state.doc;
      expect(editor.canApplyMarkup(mark)).toBe(false);
      expect(editor.applyMarkup({type: mark})).toBe(false);
      expect(tiptap.state.doc.eq(before)).toBe(true);
      expect(editor.applyMarkup({type: 'underline'})).toBe(true);
    });
  }
});

describe('Tiptap chat input editor: markup over marked text', () => {
  const {mountEditor} = useChatInputEditorHarness();
  const marked = (mark: {type: string, attrs?: Record<string, unknown>}): JSONContent => ({
    type: 'paragraph',
    content: [{type: 'text', text: SELECTED, marks: [mark]}]
  });

  test.each([
    ['inline code', {type: 'code'}, ['bold', 'italic', 'link']],
    ['a date', {type: 'formattedDate', attrs: {date: 1700000000, pFlags: {}}}, ['bold', 'italic', 'link']],
    ['superscript', {type: 'superscript'}, ['subscript']]
  ] as const)('offers what applies over %s, and applies it', (_name, mark, types) => {
    for(const type of types) {
      const {editor, tiptap} = mountSelected(mountEditor, marked({...mark}));
      expect(editor.canApplyMarkup(type), type).toBe(true);
      expect(editor.applyMarkup({type, href: type === 'link' ? 'https://example.com' : undefined}), type).toBe(true);
      expect(tiptap.isActive(type), type).toBe(true);
    }
  });
});

describe('chat input editor link mark', () => {
  const editors: Editor[] = [];

  const parse = (html: string) => {
    const element = document.createElement('div');
    document.body.append(element);
    const editor = new Editor({
      content: html,
      element,
      extensions: [...TIPTAP_BASE_EXTENSIONS, ...CHAT_INPUT_EXTENSIONS],
      injectCSS: false
    });
    editors.push(editor);
    return editor;
  };

  const linkedText = (editor: Editor) => {
    const parts: string[] = [];
    editor.state.doc.descendants((node) => {
      if(!node.isText) return;
      parts.push(`${node.text}:${node.marks.some((mark) => mark.type.name === 'link') ? 'linked' : 'plain'}`);
    });
    return parts;
  };

  afterEach(() => {
    editors.splice(0).forEach((editor) => editor.destroy());
    document.body.replaceChildren();
  });

  test('renders the anchor attributes the clipboard and Instant View expect', () => {
    const html = parse('<p><a href="https://telegram.org/">probe</a></p>').getHTML();
    expect(html).toContain('href="https://telegram.org/"');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer nofollow"');
  });

  test('a pasted link keeps its address and nothing else of the page\'s', () => {
    const editor = parse('<p>probe</p>');
    editor.view.pasteHTML(
      '<p><a href="https://telegram.org/" class="hide btn-menu-overlay" title="tip" target="_self" rel="opener">probe</a></p>',
      new Event('paste') as ClipboardEvent
    );

    const anchor = editor.view.dom.querySelector('a')!;
    expect(anchor.getAttributeNames().sort()).toEqual(['href', 'rel', 'target']);
    expect(anchor.getAttribute('href')).toBe('https://telegram.org/');
    expect(anchor.getAttribute('target')).toBe('_blank');
    expect(anchor.getAttribute('rel')).toBe('noopener noreferrer nofollow');

    const marks: Record<string, unknown>[] = [];
    editor.state.doc.descendants((node) => {
      node.marks.forEach((mark) => mark.type.name === 'link' && marks.push(mark.attrs));
    });
    expect(marks).toEqual([{href: 'https://telegram.org/', richAnchorName: null}]);
  });

  test.each(['file:///etc/passwd', 'blob:https://web.telegram.org/1234'])(
    'drops a pasted link with href %s',
    (href) => {
      const editor = parse(`<p><a href="${href}">probe</a></p>`);
      expect(linkedText(editor)).toEqual(['probe:plain']);
    }
  );
});
