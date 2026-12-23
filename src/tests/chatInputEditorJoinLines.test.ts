import {useChatInputEditorHarness, TiptapEditorInternals} from '@/tests/helpers/chatInputEditorHarness';

describe('Tiptap chat input editor: replacing a range with lines that join the text around it', () => {
  const {mountEditor} = useChatInputEditorHarness();

  function mountAt(value: string, position: number) {
    const {editor} = mountEditor();
    editor.setTextWithEntities(value);
    (editor as TiptapEditorInternals).editor.commands.setTextSelection(position);
    return editor;
  }

  test('splits the line at the caret: the first line continues it, the last one runs into the rest', () => {
    const editor = mountAt('AC', 2);
    const {from, to} = editor.captureSelection();
    expect(editor.replaceDocumentRange(from, to, ' x\nB', [], {joinLines: true})).toBe(true);
    const {value, caretPos} = editor.getRichValue(false, true);
    expect(value).toBe('A x\nBC');
    expect(caretPos).toBe('A x\nB'.length);
    editor.undo();
    expect(editor.getRichValue(false, false).value).toBe('AC');
  });

  test('a lone line break is a new line at the caret, an empty one between is an empty line', () => {
    const atEnd = mountAt('A', 2);
    let {from, to} = atEnd.captureSelection();
    atEnd.replaceDocumentRange(from, to, '\n', [], {joinLines: true});
    expect(atEnd.getRichValue(false, false).value).toBe('A\n');

    const paragraph = mountAt('A', 2);
    ({from, to} = paragraph.captureSelection());
    paragraph.replaceDocumentRange(from, to, '\n\nB', [], {joinLines: true});
    expect(paragraph.getRichValue(false, false).value).toBe('A\n\nB');
  });

  test('without it, lines still stand as paragraphs of their own', () => {
    const editor = mountAt('A', 2);
    const {from, to} = editor.captureSelection();
    editor.replaceDocumentRange(from, to, ' x\nB');
    expect(editor.getRichValue(false, false).value).toBe('A\n x\nB');
  });

  test('in a block of code a line break stays a line of that block, and so does the text after it', () => {
    const {editor} = mountEditor();
    editor.setTextWithEntities('oneEND', [{_: 'messageEntityPre', offset: 0, length: 6, language: ''}]);
    const tiptap = (editor as TiptapEditorInternals).editor;
    tiptap.commands.setTextSelection(4);
    expect(tiptap.state.selection.$from.parent.type.name).toBe('codeBlock');
    const {from, to} = editor.captureSelection();
    expect(editor.replaceDocumentRange(from, to, '\nTwo', [], {joinLines: true})).toBe(true);
    const blocks = editor.getDocument().content;
    expect(blocks).toHaveLength(1);
    expect(blocks[0].type).toBe('codeBlock');
    expect(tiptap.state.doc.firstChild.textContent).toBe('one\nTwoEND');
    expect(editor.captureSelection().from).toBe(from + '\nTwo'.length);
    editor.undo();
    expect(tiptap.state.doc.firstChild.textContent).toBe('oneEND');
  });

  test('in a field of inline content only a line break stays in the field, as a hard break', () => {
    const {editor} = mountEditor();
    const tiptap = (editor as TiptapEditorInternals).editor;
    tiptap.commands.setContent({type: 'doc', content: [{
      type: 'blockquote',
      attrs: {collapsed: false},
      content: [
        {type: 'paragraph', content: [{type: 'text', text: 'Body'}]},
        {type: 'blockquoteCaption', content: [{type: 'text', text: 'AB'}]}
      ]
    }]});
    const quote = () => tiptap.state.doc.firstChild;
    const caption = quote().lastChild;
    expect(caption.type.name).toBe('blockquoteCaption');
    const at = 1 + quote().firstChild.nodeSize + 1 + 1;
    tiptap.commands.setTextSelection(at);
    expect(tiptap.state.selection.$from.parent.type.name).toBe('blockquoteCaption');
    const blocksBefore = tiptap.state.doc.childCount;
    const {from, to} = editor.captureSelection();
    expect(editor.replaceDocumentRange(from, to, ' one\nTwo ', [], {joinLines: true})).toBe(true);
    expect(tiptap.state.doc.childCount).toBe(blocksBefore);
    expect(quote().childCount).toBe(2);
    expect(quote().firstChild.textContent).toBe('Body');
    expect(quote().lastChild.type.name).toBe('blockquoteCaption');
    expect(quote().lastChild.textBetween(0, quote().lastChild.content.size, '', '|')).toBe('A one|Two B');
  });
});
