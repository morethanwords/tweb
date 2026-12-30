// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputEditorNodes';
import attachPlainMessageEditor from '@components/chat/inputEditor/plainField';
import {isSendShortcutLeft} from '@helpers/dom/isSendShortcutPressed';
import {setAppSettingsSilent} from '@stores/appSettings';
import getRichValueWithCaret from '@helpers/dom/getRichValueWithCaret';
import InputField from '@components/inputField';
import draftTextWithEntities from '@lib/richTextProcessor/draftTextWithEntities';
import wrapDraftText from '@lib/richTextProcessor/wrapDraftText';
import prepareTextWithEntitiesForCopying from '@helpers/prepareTextWithEntitiesForCopying';
import type {DraftMessage, MessageEntity} from '@layer';
import type {Editor} from '@tiptap/core';
import {Fragment, Slice} from '@tiptap/pm/model';
import {typeTextThroughEditorView, useChatInputEditorHarness, type TiptapEditorInternals} from '@/tests/helpers/chatInputEditorHarness';

vi.mock('@components/toast', () => ({toastNew: vi.fn()}));

function createPasteEvent(text = '', html = '') {
  const event = new Event('paste', {bubbles: true, cancelable: true}) as ClipboardEvent;
  Object.defineProperty(event, 'clipboardData', {
    value: {getData: (type: string) => type === 'text/plain' ? text : type === 'text/html' ? html : ''}
  });
  return event;
}

describe('plain message field', () => {
  const mounted: Array<{destroy(): void}> = [];
  const {mountEditor} = useChatInputEditorHarness();

  const mountField = (
    options: ConstructorParameters<typeof InputField>[0] = {},
    editorOptions?: Parameters<typeof attachPlainMessageEditor>[1],
    messageField?: boolean
  ) => {
    const inputField = new InputField({withLinebreaks: true, ...options});
    if(messageField) inputField.input.classList.replace('input-field-input', 'input-message-input');
    document.body.append(inputField.container);
    const editor = attachPlainMessageEditor(inputField.input, editorOptions);
    mounted.push({destroy: () => {
      editor.destroy();
      inputField.container.remove();
    }});
    return {editor, inputField};
  };

  const mountCaption = (
    options: ConstructorParameters<typeof InputField>[0] = {},
    editorOptions?: Parameters<typeof attachPlainMessageEditor>[1]
  ) => mountField(options, editorOptions, true);

  afterEach(() => {
    mounted.splice(0).forEach((item) => item.destroy());
  });

  test('reads back the text and entities the field was given', () => {
    const {editor, inputField} = mountCaption();
    const entities: MessageEntity[] = [
      {_: 'messageEntityBold', offset: 0, length: 4},
      {_: 'messageEntityTextUrl', offset: 5, length: 4, url: 'https://telegram.org/'}
    ];
    editor.setTextWithEntities('bold link', entities);

    const read = getRichValueWithCaret(inputField.input, true, false);
    expect(read.value).toBe('bold link');
    expect(read.entities).toEqual(expect.arrayContaining(entities));
  });

  test('answers that a list cannot be made, rather than throwing for the command it lacks', () => {
    const {editor} = mountCaption();
    editor.setTextWithEntities('caption');
    for(const type of ['bulletList', 'orderedList', 'taskList'] as const) {
      expect(editor.canApplyFormatting(type)).toBe(false);
    }
  });

  test('applies formatting through the same entry point as the chat input', () => {
    const {editor, inputField} = mountCaption();
    editor.setTextWithEntities('caption');
    editor.restoreSelection({from: 1, to: 8}, false);

    expect(editor.applyMarkup({type: 'bold'})).toBe(true);

    const read = getRichValueWithCaret(inputField.input, true, false);
    expect(read.value).toBe('caption');
    expect(read.entities).toEqual([{_: 'messageEntityBold', offset: 0, length: 7}]);
  });

  test('counts the length the manager will see, not the DOM', () => {
    const {editor, inputField} = mountField({maxLength: 10});
    editor.setTextWithEntities('caption');

    expect(inputField.value).toBe('caption');
    expect([...inputField.value].length).toBe(7);
  });

  const DRAFTS: Array<{name: string, text: string, entities: MessageEntity[]}> = [
    {
      name: 'inline marks',
      text: 'bold and italic',
      entities: [
        {_: 'messageEntityBold', offset: 0, length: 4},
        {_: 'messageEntityItalic', offset: 9, length: 6}
      ]
    },
    {
      name: 'a link',
      text: 'open the page',
      entities: [{_: 'messageEntityTextUrl', offset: 5, length: 8, url: 'https://telegram.org/'}]
    },
    {name: 'a bare url the text parser finds itself', text: 'see https://telegram.org/ now', entities: []},
    {name: 'line breaks', text: 'first\nsecond\n\nthird', entities: []},
    {
      name: 'a quote',
      text: 'said:\nquoted line\nafter',
      entities: [{_: 'messageEntityBlockquote', offset: 6, length: 11, pFlags: {}}]
    },
    {
      name: 'code and spoiler',
      text: 'x = 1 hidden',
      entities: [
        {_: 'messageEntityCode', offset: 0, length: 5},
        {_: 'messageEntitySpoiler', offset: 6, length: 6}
      ]
    }
  ];

  DRAFTS.forEach(({name, text, entities}) => {
    test(`fills from text and entities exactly as rendering them first did: ${name}`, () => {
      const draft = {
        _: 'draftMessage',
        message: text,
        entities,
        date: 0,
        pFlags: {}
      } as DraftMessage.draftMessage;
      const {inputField} = mountCaption();
      const value = draftTextWithEntities(draft);

      inputField.setValueSilently(wrapDraftText(value.text, {entities: value.entities}));
      const throughDom = getRichValueWithCaret(inputField.input, true, false);

      inputField.setValueSilently(value);
      const direct = getRichValueWithCaret(inputField.input, true, false);

      expect(direct.value).toBe(text);
      expect(direct).toEqual(throughDom);
    });
  });

  describe('a field that holds one line', () => {
    const mountSingleLine = () => {
      const {editor, inputField} = mountField({withLinebreaks: false});
      return {editor, inputField, tiptap: (editor as unknown as {editor: Editor}).editor};
    };

    test('carries no block structure to put a second line in', () => {
      const {tiptap} = mountSingleLine();
      const {nodes} = tiptap.schema;
      expect(Object.keys(nodes).sort()).toEqual(['customEmoji', 'doc', 'paragraph', 'text']);
    });

    test('holds no technical trailing paragraph', () => {
      const {editor, tiptap} = mountSingleLine();
      editor.setTextWithEntities('Option');
      expect(tiptap.getJSON().content).toHaveLength(1);
      expect(editor.getRichValue(false).value).toBe('Option');
    });

    test('stays on one line when Enter is pressed', () => {
      const {editor, inputField, tiptap} = mountSingleLine();
      editor.setTextWithEntities('Option');
      editor.focusAtEnd();

      inputField.input.dispatchEvent(new KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        key: 'Enter'
      }));

      expect(tiptap.getJSON().content).toHaveLength(1);
      expect(editor.getRichValue(false).value).toBe('Option');
    });

    test('takes a two-line clipboard as one line', () => {
      const {editor, inputField, tiptap} = mountSingleLine();
      const {schema} = tiptap;
      const slice = new Slice(Fragment.fromArray([
        schema.nodes.paragraph.create(null, schema.text('first')),
        schema.nodes.paragraph.create(null, schema.text('second'))
      ]), 0, 0);
      const event = createPasteEvent();

      expect(tiptap.view.someProp('handlePaste')?.(tiptap.view, event, slice)).toBe(true);

      expect(tiptap.getJSON().content).toHaveLength(1);
      expect(getRichValueWithCaret(inputField.input, true, false).value).toBe('firstsecond');
    });

    test('keeps the marks a pasted line brings, of the formatting the field declares', () => {
      const {editor, inputField} = mountField({withLinebreaks: false, canHaveFormatting: ['bold']});
      const {editor: tiptap} = editor as unknown as {editor: Editor};
      const {schema} = tiptap;
      const slice = new Slice(Fragment.fromArray([
        schema.nodes.paragraph.create(null, schema.text('bold', [schema.marks.bold.create()]))
      ]), 0, 0);
      const event = createPasteEvent();

      tiptap.view.someProp('handlePaste')?.(tiptap.view, event, slice);

      const read = getRichValueWithCaret(inputField.input, true, false);
      expect(read.value).toBe('bold');
      expect(read.entities).toEqual([{_: 'messageEntityBold', offset: 0, length: 4}]);
      expect(editor.getMode()).toBe('plain');
    });
  });

  test('hands over a field that was built read-only', () => {
    const {editor} = mountField({canBeEdited: false});
    const {editor: tiptap} = editor as unknown as {editor: Editor};
    expect(tiptap.isEditable).toBe(false);
  });

  test('never reports a rich document, whatever is put in it', () => {
    const {editor} = mountField();
    expect(editor.setDocument({
      type: 'doc',
      content: [{type: 'chatTableWrapper', content: []}]
    })).toBe(false);
    expect(editor.getMode()).toBe('plain');
    expect(editor.getLegacyValueIfLossless()).toBeTruthy();
  });

  test('keeps a typed list marker as text', async() => {
    const {editor, inputField} = mountField();
    const {editor: tiptap} = editor as unknown as {editor: Editor};
    expect(tiptap.schema.nodes.orderedList).toBeUndefined();
    editor.focusAtEnd();

    tiptap.commands.insertContent('1. ', {applyInputRules: true});
    await new Promise((resolve) => setTimeout(resolve));
    tiptap.commands.insertContent('one');

    expect(tiptap.getJSON().content?.[0].type).toBe('paragraph');
    expect(getRichValueWithCaret(inputField.input, true, false).value).toBe('1. one');
  });

  test('keeps the markers of a pasted list', () => {
    const {editor, inputField} = mountField();
    const {editor: tiptap} = editor as unknown as {editor: Editor};
    tiptap.view.pasteHTML(
      '<ol start="3" type="a"><li><p>three</p><ul><li>nested</li></ul></li>' +
      '<li><input type="checkbox" checked>done</li></ol><p>after</p>',
      new Event('paste', {cancelable: true}) as ClipboardEvent
    );

    expect(getRichValueWithCaret(inputField.input, true, false).value).toBe('c. three\n  - nested\nd. [x] done\nafter');
    expect(editor.getMode()).toBe('plain');
  });

  test('keeps the rows and columns of a table copied from a web page', () => {
    const {editor, input} = mountEditor(undefined, {plainOnly: true});
    const text = 'Item\tPrice\nTea\t350\nCoffee\t450';
    const html = '<table><thead><tr><th>Item</th><th>Price</th></tr></thead>' +
      '<tbody><tr><td>Tea</td><td>350</td></tr><tr><td>Coffee</td><td>450</td></tr></tbody></table>';
    input.dispatchEvent(createPasteEvent(text, html));

    expect(editor.getLegacyValueIfLossless()?.value).toBe(text);
  });

  test('separates pasted cells without losing links and formatting in a caption', () => {
    const {inputField} = mountCaption();
    const text = 'Results\n12\t34\nFinal';
    const html = '<p><a href="https://example.com/">Results</a></p>' +
      '<table><tr><td>12</td><td><strong>34</strong></td></tr></table><p>Final</p>';
    inputField.input.dispatchEvent(createPasteEvent(text, html));

    expect(getRichValueWithCaret(inputField.input, true, false)).toMatchObject({
      value: text,
      entities: [
        {_: 'messageEntityTextUrl', url: 'https://example.com/', offset: 0, length: 7},
        {_: 'messageEntityBold', offset: 11, length: 2}
      ]
    });
  });

  test('keeps one line break between rows even at a paragraph or table footer', () => {
    const {inputField} = mountCaption();
    const text = '10\n20\n30\n60';
    const html = '<table><tr><td><p>10</p></td></tr><tr><td>20</td></tr><tr><td>30</td></tr>' +
      '<tfoot><tr><td>60</td></tr></tfoot></table>';
    inputField.input.dispatchEvent(createPasteEvent(text, html));

    expect(getRichValueWithCaret(inputField.input, true, false).value).toBe(text);
  });

  // The browser can include an empty copy of a block when the selection ends at its start.
  test.each([
    '<ol></ol>',
    '<ul><li></li></ul>',
    '<blockquote></blockquote>'
  ])('leaves out an empty %s a copy only reached the start of', (block) => {
    const {inputField} = mountCaption();
    inputField.input.dispatchEvent(createPasteEvent('Some text\n\n', `<p>Some text</p>${block}<br class="Apple-interchange-newline">`));

    expect(getRichValueWithCaret(inputField.input, true, false).value).toBe('Some text');
  });

  test('keeps the markers of an empty list inside what is pasted, and a checklist item\'s box anywhere', () => {
    const {inputField} = mountCaption();
    inputField.input.dispatchEvent(createPasteEvent('a\n\nb', '<p>a</p><ul><li></li></ul><p>b</p>'));
    expect(getRichValueWithCaret(inputField.input, true, false).value).toMatch(/^a\n- ?\nb$/);

    const {inputField: checklist} = mountCaption();
    checklist.input.dispatchEvent(createPasteEvent('a\n\n', '<p>a</p><ul><li><input type="checkbox" checked></li></ul>'));
    expect(getRichValueWithCaret(checklist.input, true, false).value).toMatch(/^a\n- \[x\] ?$/);

    for(const [html, value] of [
      ['<ul><li></li></ul>', /^- ?$/],
      ['<p data-pm-slice="0 0 []">a</p><ul><li><p></p></li></ul>', /^a\n- ?$/]
    ] as const) {
      const {inputField: whole} = mountCaption();
      whole.input.dispatchEvent(createPasteEvent('', html));
      expect(getRichValueWithCaret(whole.input, true, false).value, html).toMatch(value);
    }
  });

  test('keeps pasted paragraphs apart as their plain text does', () => {
    const {inputField} = mountCaption();
    inputField.input.dispatchEvent(createPasteEvent('One\n\nTwo', '<p>One</p><p>Two</p>'));
    expect(getRichValueWithCaret(inputField.input, true, false).value).toBe('One\n\nTwo');

    const {inputField: lines} = mountCaption();
    lines.input.dispatchEvent(createPasteEvent('One\nTwo', '<p>One</p><p>Two</p>'));
    expect(getRichValueWithCaret(lines.input, true, false).value).toBe('One\nTwo');
  });

  test('keeps every line of pasted text, blank ones too', () => {
    const {inputField} = mountCaption();
    const event = createPasteEvent('one\r\n\r\n\r\ntwo');
    inputField.input.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
    expect(getRichValueWithCaret(inputField.input, true, false).value).toBe('one\n\n\ntwo');
  });

  test('keeps the formatting of a message copied out of a chat', () => {
    const text = 'bold\nquote\na = 1';
    const entities: MessageEntity[] = [
      {_: 'messageEntityBold', offset: 0, length: 4},
      {_: 'messageEntityBlockquote', offset: 5, length: 5, pFlags: {}},
      {_: 'messageEntityPre', offset: 11, length: 5, language: 'js'}
    ];
    const {html} = prepareTextWithEntitiesForCopying({text, entities});

    const {editor, inputField} = mountCaption();
    const {editor: caption} = editor as unknown as {editor: Editor};
    caption.view.pasteHTML(html, new Event('paste', {cancelable: true}) as ClipboardEvent);

    const value = getRichValueWithCaret(inputField.input, true, false);
    expect(value.value).toBe(text);
    expect(value.entities).toEqual(entities);
  });

  test('keeps the markers of a list copied out of the composer, as the list is sent', () => {
    const paragraph = (text: string, marks?: {type: string}[]) => ({type: 'paragraph', content: [{type: 'text', text, marks}]});
    const {editor: composer} = mountEditor();
    composer.setDocument({type: 'doc', content: [
      {type: 'taskList', content: [
        {type: 'taskItem', attrs: {checked: true}, content: [paragraph('done')]},
        {type: 'taskItem', attrs: {checked: false}, content: [paragraph('todo')]}
      ]},
      {type: 'orderedList', attrs: {start: 3, reversed: true}, content: [
        {type: 'listItem', content: [paragraph('three')]},
        {type: 'listItem', content: [paragraph('two')]}
      ]},
      {type: 'bulletList', content: [
        {type: 'listItem', attrs: {checkbox: true, checked: true}, content: [paragraph('boxed', [{type: 'bold'}])]},
        {type: 'listItem', content: [paragraph('first'), paragraph('second')]}
      ]}
    ]});
    const tiptap = (composer as TiptapEditorInternals).editor;
    tiptap.commands.selectAll();
    const {dom} = tiptap.view.serializeForClipboard(tiptap.state.selection.content());

    const {editor, inputField} = mountCaption();
    const {editor: caption} = editor as unknown as {editor: Editor};
    caption.view.pasteHTML(dom.innerHTML, new Event('paste', {cancelable: true}) as ClipboardEvent);

    const value = getRichValueWithCaret(inputField.input, true, false);
    expect(value.value).toBe('- [x] done\n- [ ] todo\n3. three\n2. two\n- [x] boxed\n- first\nsecond');
    expect(value.value).toBe(composer.getRichValue(true, false).value);
    expect(value.entities).toContainEqual(expect.objectContaining({_: 'messageEntityBold', offset: value.value.indexOf('boxed'), length: 5}));
  });

  describe('a caption whose popup sends on the send shortcut', () => {
    beforeEach(() => setAppSettingsSilent('sendShortcut', 'enter'));

    const pressEnter = (input: HTMLElement, init: KeyboardEventInit = {}) => {
      const event = new KeyboardEvent('keydown', {bubbles: true, cancelable: true, key: 'Enter', ...init});
      input.dispatchEvent(event);
      return event;
    };

    test('breaks no line on it and leaves it to the popup', () => {
      const {editor, inputField} = mountField({}, {leaveSendShortcut: true});
      editor.setTextWithEntities('caption');
      editor.focusAtEnd();

      const event = pressEnter(inputField.input);
      expect(isSendShortcutLeft(event)).toBe(true);
      expect(editor.getRichValue(false).value).toBe('caption');
    });

    // ProseMirror gives its handlers an Enter of its own for a line an Android keyboard has broken by an edit
    test('lets the popup hear an Enter that came through no DOM event, once', () => {
      const {editor, inputField} = mountField({}, {leaveSendShortcut: true});
      editor.setTextWithEntities('caption');
      const heard: boolean[] = [];
      inputField.container.addEventListener('keydown', (e) => heard.push(isSendShortcutLeft(e)));

      const {view} = (editor as TiptapEditorInternals).editor;
      const event = new KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true});
      expect(view.someProp('handleKeyDown', (handle) => handle(view, event))).toBe(true);
      expect(heard).toEqual([true]);
      expect(editor.getRichValue(false).value).toBe('caption');
    });

    test('still breaks the line on the new-line shortcut', () => {
      const {editor, inputField} = mountField({}, {leaveSendShortcut: true});
      editor.setTextWithEntities('caption');
      editor.focusAtEnd();

      const event = pressEnter(inputField.input, {shiftKey: true});
      expect(isSendShortcutLeft(event)).toBe(false);
      expect(editor.getRichValue(false).value).toBe('caption\n');
    });

    test('breaks no line in an empty field, on either shortcut', () => {
      for(const {editor, inputField} of [mountCaption({}, {leaveSendShortcut: true}), mountField()]) {
        editor.focusAtEnd();
        const event = pressEnter(inputField.input, {shiftKey: true});
        expect(event.defaultPrevented).toBe(true);
        expect(isSendShortcutLeft(event)).toBe(false);
        expect(editor.getRichValue(false).value).toBe('');
      }

      const {editor, inputField} = mountField();
      editor.focusAtEnd();
      expect(pressEnter(inputField.input).defaultPrevented).toBe(true);
      expect(editor.getRichValue(false).value).toBe('');
    });

    test('leaves a quote that ends the caption on a second new-line shortcut', () => {
      const {editor, inputField} = mountCaption({}, {leaveSendShortcut: true});
      const {editor: tiptap} = editor as unknown as {editor: Editor};
      editor.setTextWithEntities('quoted', [{_: 'messageEntityBlockquote', offset: 0, length: 6} as MessageEntity]);
      editor.focusAtEnd();
      pressEnter(inputField.input, {shiftKey: true});
      pressEnter(inputField.input, {shiftKey: true});
      typeTextThroughEditorView(tiptap, 'after');

      const {value, entities} = editor.getRichValue(true, false);
      expect(value).toBe('quoted\nafter');
      expect(entities).toEqual([expect.objectContaining({_: 'messageEntityBlockquote', offset: 0, length: 6})]);
    });

    test('keeps Enter for the text in a field whose popup does not send on it', () => {
      const {editor, inputField} = mountField();
      editor.setTextWithEntities('description');
      editor.focusAtEnd();

      const event = pressEnter(inputField.input);
      expect(isSendShortcutLeft(event)).toBe(false);
      expect(editor.getRichValue(false).value).toBe('description\n');
    });

    test('leaves Enter to the popup in a one-line field', () => {
      const {editor, inputField} = mountField({withLinebreaks: false});
      editor.setTextWithEntities('Folder');
      editor.focusAtEnd();

      const event = pressEnter(inputField.input);
      expect(isSendShortcutLeft(event)).toBe(true);
      expect(editor.getRichValue(false).value).toBe('Folder');
    });

    test('takes Backspace at the start of a one-line field', () => {
      const {editor, inputField} = mountField({withLinebreaks: false});
      editor.setTextWithEntities('Folder');
      editor.restoreSelection({from: 1, to: 1}, false);

      const errors: ErrorEvent[] = [];
      const onError = (event: ErrorEvent) => errors.push(event);
      window.addEventListener('error', onError);
      inputField.input.dispatchEvent(new KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        key: 'Backspace'
      }));
      window.removeEventListener('error', onError);

      expect(errors.map((event) => event.error?.message ?? event.message)).toEqual([]);
      expect(editor.getRichValue(false).value).toBe('Folder');
    });
  });

  describe('the composer\'s trailing paragraph', () => {
    const trailingPlaceholders = (input: HTMLElement) =>
      input.querySelectorAll('.chat-input-trailing-placeholder').length;

    test('is not in a plain field, empty or with text', () => {
      const {editor, inputField} = mountField();
      expect(editor.getDocument().content).toHaveLength(1);
      expect(trailingPlaceholders(inputField.input)).toBe(0);

      editor.setTextWithEntities('caption');
      expect(editor.getDocument().content).toHaveLength(1);
      expect(trailingPlaceholders(inputField.input)).toBe(0);
      expect(editor.getRichValue(false).value).toBe('caption');
    });

    test('keeps the last empty line of a value in a field that holds no block', () => {
      const {editor, inputField} = mountField();
      const {editor: tiptap} = editor as unknown as {editor: Editor};
      editor.setTextWithEntities('one\n');
      expect(editor.getRichValue(false).value).toBe('one\n');
      expect(trailingPlaceholders(inputField.input)).toBe(0);
      tiptap.commands.selectAll();
      const {slice} = tiptap.view.serializeForClipboard(tiptap.state.selection.content());
      expect(slice.content.childCount).toBe(2);
    });

    test('is kept in a field that can hold a quote, and a second break leaves one that ends it', () => {
      const {editor, inputField} = mountCaption();
      const {editor: tiptap} = editor as unknown as {editor: Editor};
      editor.setTextWithEntities('quoted', [{_: 'messageEntityBlockquote', offset: 0, length: 6} as MessageEntity]);
      editor.focusAtEnd(false);
      inputField.input.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true}));
      inputField.input.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true}));
      typeTextThroughEditorView(tiptap, 'after');

      const {value, entities} = editor.getRichValue(true, false);
      expect(value).toBe('quoted\nafter');
      expect(entities).toEqual([expect.objectContaining({_: 'messageEntityBlockquote', offset: 0, length: 6})]);
    });

    test('leaves the field as many lines high as the text is', () => {
      const {editor, inputField} = mountField();
      editor.setTextWithEntities('one\ntwo');

      expect(inputField.input.querySelectorAll('[data-chat-input-paragraph]')).toHaveLength(2);
      expect(trailingPlaceholders(inputField.input)).toBe(0);
      expect(editor.getRichValue(false).value).toBe('one\ntwo');
    });
  });

  describe('formatting', () => {
    const press = (input: HTMLElement, init: KeyboardEventInit) => {
      input.dispatchEvent(new KeyboardEvent('keydown', {bubbles: true, cancelable: true, ...init}));
    };
    const selectAll = (editor: ReturnType<typeof mountField>['editor']) => {
      editor.restoreSelection({from: 1, to: editor.getRichValue(false).value.length + 1}, false);
    };
    const entityTypes = (editor: ReturnType<typeof mountField>['editor']) =>
      editor.getRichValue(true, false).entities.map((entity) => entity._);

    test('is none in a field that declares none', () => {
      const {editor} = mountField({withLinebreaks: false});
      const {editor: tiptap} = editor as unknown as {editor: Editor};
      editor.setTextWithEntities('Folder');
      selectAll(editor);
      press(editor.input, {key: 'b', code: 'KeyB', ctrlKey: true});
      press(editor.input, {key: 'i', code: 'KeyI', ctrlKey: true});
      expect(entityTypes(editor)).toEqual([]);

      editor.focusAtEnd(false);
      typeTextThroughEditorView(tiptap, ' **bold** ');
      expect(editor.getRichValue(true, false)).toMatchObject({value: 'Folder **bold** ', entities: []});
    });

    test('keeps the text of a value that carries what the field does not', () => {
      const {editor} = mountField({withLinebreaks: false});
      editor.setTextWithEntities('quoted bold', [
        {_: 'messageEntityBlockquote', offset: 0, length: 6} as MessageEntity,
        {_: 'messageEntityBold', offset: 7, length: 4}
      ]);
      expect(editor.getRichValue(true, false)).toMatchObject({value: 'quoted bold', entities: []});
    });

    test('is only what a field declares', () => {
      const {editor} = mountField({canHaveFormatting: ['bold', 'italic', 'link']});
      editor.setTextWithEntities('fact');
      selectAll(editor);
      press(editor.input, {key: 'u', code: 'KeyU', ctrlKey: true});
      expect(entityTypes(editor)).toEqual([]);
      press(editor.input, {key: 'b', code: 'KeyB', ctrlKey: true});
      expect(entityTypes(editor)).toEqual(['messageEntityBold']);

      editor.setTextWithEntities('quoted', [{_: 'messageEntityBlockquote', offset: 0, length: 6} as MessageEntity]);
      expect(editor.getRichValue(true, false)).toMatchObject({value: 'quoted', entities: []});
      expect(editor.supportsMarkup('quote')).toBe(false);
      expect(editor.supportsMarkup('link')).toBe(true);
    });

    test('applies what a field declares when code and dates are not among it', () => {
      const {editor} = mountField({canHaveFormatting: ['bold', 'italic', 'link']});
      editor.setTextWithEntities('fact');
      selectAll(editor);
      expect(editor.applyMarkup({type: 'link', href: 'https://telegram.org/'})).toBe(true);
      expect(editor.applyMarkup({type: 'bold'})).toBe(true);
      expect(entityTypes(editor).sort()).toEqual(['messageEntityBold', 'messageEntityTextUrl']);
    });

    test('is all a plain message carries in a message field', () => {
      const {editor} = mountCaption();
      editor.setTextWithEntities('caption');
      selectAll(editor);
      press(editor.input, {key: 'u', code: 'KeyU', ctrlKey: true});
      expect(entityTypes(editor)).toEqual(['messageEntityUnderline']);
      expect(editor.supportsMarkup('quote')).toBe(true);
      expect(editor.supportsMarkup('monospace')).toBe(true);
    });

    test.each([
      ['heading level', {key: '1', code: 'Digit1', ctrlKey: true, altKey: true}]
    ] as const)('takes the %s shortcut without throwing', (_name, init) => {
      for(const {editor} of [mountCaption(), mountCaption({withLinebreaks: false})]) {
        editor.setTextWithEntities('line');
        selectAll(editor);
        const errors: ErrorEvent[] = [];
        const onError = (event: ErrorEvent) => errors.push(event);
        window.addEventListener('error', onError);
        press(editor.input, init);
        window.removeEventListener('error', onError);
        expect(errors.map((event) => event.error?.message ?? event.message)).toEqual([]);
        expect(editor.getRichValue(false).value).toBe('line');
      }
    });
  });

  describe('emoji', () => {
    const images = (input: HTMLElement) => [...input.querySelectorAll<HTMLElement>('.chat-input-emoji-image')];

    test('is drawn as the app\'s image over the text it stays', () => {
      const {editor, inputField} = mountField({withLinebreaks: false});
      editor.setTextWithEntities('a \u{1F603} b');

      const [image, ...rest] = images(inputField.input);
      expect(rest).toEqual([]);
      expect(image.textContent).toBe('\u{1F603}');
      expect(image.style.backgroundImage).toContain('assets/img/emoji/1f603.png');
      expect(editor.getRichValue(true, false)).toMatchObject({value: 'a \u{1F603} b', entities: []});
    });

    test('follows the text it is typed into', () => {
      const {editor, inputField} = mountCaption();
      const {editor: tiptap} = editor as unknown as {editor: Editor};
      editor.setTextWithEntities('one');
      editor.focusAtEnd(false);
      typeTextThroughEditorView(tiptap, ' \u{1F44D}\u{1F3FD} two');
      expect(images(inputField.input).map((image) => image.textContent)).toEqual(['\u{1F44D}\u{1F3FD}']);

      editor.setTextWithEntities('');
      expect(images(inputField.input)).toEqual([]);
    });

    test('goes when code is applied over it and comes back when code is taken off', () => {
      const {editor, inputField} = mountCaption();
      editor.setTextWithEntities('a \u{1F603} b');
      editor.restoreSelection({from: 1, to: editor.getRichValue(false).value.length + 1}, false);
      expect(images(inputField.input)).toHaveLength(1);

      expect(editor.applyMarkup({type: 'monospace'})).toBe(true);
      expect(images(inputField.input)).toHaveLength(0);
      expect(editor.applyMarkup({type: 'monospace'})).toBe(true);
      expect(images(inputField.input)).toHaveLength(1);
    });

    test('is one image when formatting splits it over text nodes', () => {
      const {editor, inputField} = mountCaption();
      const grapheme = '\u{1F469}\u{1F3FD}\u200D\u{1F4BB}';
      editor.setDocument({type: 'doc', content: [{type: 'paragraph', content: [
        {type: 'text', text: 'A'},
        ...Array.from(grapheme).map((text, index) => ({type: 'text', text, marks: [{type: index % 2 ? 'italic' : 'bold'}]})),
        {type: 'text', text: 'B'}
      ]}]});

      const [image, ...rest] = images(inputField.input);
      expect(rest).toEqual([]);
      expect(image.style.backgroundImage).toContain('1f469-1f3fd-200d-1f4bb.png');
      expect(inputField.input.querySelectorAll('.chat-input-emoji-image-rest')).toHaveLength(Array.from(grapheme).length - 1);
      expect(editor.getRichValue(false).value).toBe(`A${grapheme}B`);
    });

    test('is left as typed in code', () => {
      const {editor, inputField} = mountCaption();
      editor.setTextWithEntities('\u{1F603}', [{_: 'messageEntityCode', offset: 0, length: 2}]);
      expect(images(inputField.input)).toEqual([]);
    });
  });

  describe('what the emoji panel inserts', () => {
    test('goes after the text when the field was never focused', () => {
      const {editor} = mountField({withLinebreaks: false});
      editor.setTextWithEntities('Folder');

      editor.replaceSelection('\u{1F60A}');
      expect(editor.getRichValue(false).value).toBe('Folder\u{1F60A}');
    });

    test('goes to the caret the person left', () => {
      const {editor} = mountField({withLinebreaks: false});
      editor.setTextWithEntities('Folder');
      editor.restoreSelection({from: 4, to: 4}, false);

      editor.replaceSelection('\u{1F60A}');
      expect(editor.getRichValue(false).value).toBe('Fol\u{1F60A}der');
    });
  });
});
