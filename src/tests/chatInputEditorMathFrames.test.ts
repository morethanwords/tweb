import {useChatInputEditorHarness, TiptapEditorInternals} from '@/tests/helpers/chatInputEditorHarness';
import {freshFrame, thousandNodes, useMathMLStyle} from '@/tests/helpers/temml';

// the composer typesets its formulas with real Temml here (helpers/temml)
vi.mock('@helpers/math/loadTemml', async() => ({default: (await import('@/tests/helpers/temml')).loadRealTemml}));

describe('Tiptap chat input editor: formulas take their turns', () => {
  const {mountEditor} = useChatInputEditorHarness();
  useMathMLStyle();
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const formulas = (editor: TiptapEditorInternals) => Array.from(
    editor.editor.view.dom.querySelectorAll<HTMLElement>('.chat-input-math-content')
  );
  const typeset = (editor: TiptapEditorInternals) => formulas(editor).filter((element) => element.querySelector('math'));
  /** An editor given six formulas of ~1k nodes at once, as a paste or a draft gives them, once the first had its turn. */
  const mountWithFormulas = async() => {
    // a clock that stands still leaves each formula's nodes to decide its turn
    vi.spyOn(performance, 'now').mockReturnValue(0);
    await freshFrame();
    const editor = mountEditor().editor as TiptapEditorInternals;
    expect(editor.setDocument({
      type: 'doc',
      content: Array.from({length: 6}, () => ({type: 'blockMath', attrs: {source: thousandNodes}}))
    })).toBe(true);
    await Promise.resolve();
    await Promise.resolve();
    return editor;
  };

  test('a set of formulas put in at once is typeset over frames, not in one task', async() => {
    const editor = await mountWithFormulas();
    // two of them fill a frame's allowance of 2k nodes
    expect(formulas(editor).length).toBe(6);
    expect(typeset(editor).length).toBe(2);

    await vi.waitFor(() => expect(typeset(editor).length).toBe(6));
  });

  test('formulas still waiting for their turn when they leave the field are not typeset', async() => {
    const editor = await mountWithFormulas();
    const waiting = formulas(editor).slice(2);
    expect(waiting.some((element) => element.querySelector('math'))).toBe(false);

    // the field is cleared before their turn
    editor.setDocument({type: 'doc', content: [{type: 'paragraph'}]});
    expect(formulas(editor).length).toBe(0);
    await freshFrame();
    await freshFrame();
    await freshFrame();
    expect(waiting.some((element) => element.querySelector('math'))).toBe(false);
  });
});
