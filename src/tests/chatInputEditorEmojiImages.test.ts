// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputEditorTableUi';
import {closeHistory} from '@tiptap/pm/history';
import {EditorState} from '@tiptap/pm/state';
import {DecorationSet} from '@tiptap/pm/view';
import {useMountedChatInputEditors} from '@/tests/helpers/chatInputEditor';
import {chatEmojiImagesKey} from '@components/chat/inputEditor/extensions/emojiImages';

vi.mock('@environment/emojiSupport', () => ({default: false}));

const drawn = (state: EditorState) => chatEmojiImagesKey.getState(state)!.find()
.map(({from, to, spec}) => `${from}-${to} ${state.doc.textBetween(from, to)} ${spec.emojiImage}`).sort();
/** What a field that is given the same text at once draws */
const drawnAnew = ({doc, plugins}: EditorState) => drawn(EditorState.create({doc, plugins}));

describe('chat input editor: emoji drawn as pictures while the text is edited', () => {
  const mount = useMountedChatInputEditors();
  const mountWith = (text: string) => {
    const mounted = mount();
    mounted.tiptap.commands.insertContent(text);
    return mounted.tiptap;
  };

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('every edit leaves the pictures the text has', () => {
    const tiptap = mountWith('😀 a 😀 b 😎 c 😀');
    expect(drawn(tiptap.state)).toHaveLength(4);
    const edits: (() => void)[] = [
      () => tiptap.view.dispatch(tiptap.state.tr.insertText('x', 1)),
      () => tiptap.view.dispatch(tiptap.state.tr.insertText('😎', 5)),
      () => tiptap.view.dispatch(tiptap.state.tr.insertText('😀😀', 9)),
      () => tiptap.view.dispatch(tiptap.state.tr.delete(2, 4)),
      () => tiptap.view.dispatch(tiptap.state.tr.insertText('😀', 3, 5)),
      () => tiptap.view.dispatch(tiptap.state.tr.insertText('y', tiptap.state.doc.content.size - 1)),
      () => tiptap.view.dispatch(tiptap.state.tr.addMark(1, 9, tiptap.schema.marks.code.create())),
      () => tiptap.view.dispatch(tiptap.state.tr.removeMark(1, 9, tiptap.schema.marks.code)),
      () => tiptap.view.dispatch(tiptap.state.tr.split(7)),
      () => tiptap.view.dispatch(closeHistory(tiptap.state.tr.delete(1, 4))),
      () => tiptap.commands.undo(),
      () => tiptap.view.dispatch(tiptap.state.tr.delete(1, tiptap.state.doc.content.size - 1))
    ];
    edits.forEach((edit, index) => {
      edit();
      expect(drawn(tiptap.state), `edit ${index}`).toEqual(drawnAnew(tiptap.state));
    });
  });

  test('an emoji of several that becomes another in the same place gets its own picture', () => {
    const tiptap = mountWith('👨‍👩‍👦 a');
    const before = drawn(tiptap.state);
    tiptap.view.dispatch(tiptap.state.tr.insertText('👧', 4, 6));
    expect(drawn(tiptap.state)).toHaveLength(1);
    expect(drawn(tiptap.state)).not.toEqual(before);
    expect(drawn(tiptap.state)).toEqual(drawnAnew(tiptap.state));
  });

  test('a letter typed takes no picture out to put it back', () => {
    const tiptap = mountWith('😀 a '.repeat(50));
    const remove = vi.spyOn(DecorationSet.prototype, 'remove');
    const {size} = tiptap.state.doc.content;
    for(const position of [size - 1, 1, 100]) {
      tiptap.view.dispatch(tiptap.state.tr.insertText('x', position));
    }

    expect(drawn(tiptap.state)).toHaveLength(50);
    expect(remove.mock.calls.flatMap(([removed]) => removed)).toEqual([]);
  });
});
