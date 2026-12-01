import '@/tests/mocks/chatInputIntegrationUi';
import {mountChatInputEditor} from '@/tests/helpers/chatInputEditor';
import EditorToolbar from '@components/richMessageInput/toolbar';
import {renderLatexInto} from '@components/instantViewMath';
import type InputField from '@components/inputField';
import {freshFrame, thousandNodes, useMathMLStyle} from '@/tests/helpers/temml';

// the dialog's preview is typeset by real Temml (helpers/temml); the dialog stays open until the test closes it
vi.mock('@helpers/math/loadTemml', async() => ({default: (await import('@/tests/helpers/temml')).loadRealTemml}));
const dialog = vi.hoisted(() => ({open: undefined as {content: Node[], inputField: InputField}, close: undefined as () => void}));
vi.mock('@components/confirmationPopup', () => ({default: (options: typeof dialog.open) => new Promise<void>((_, reject) => {
  dialog.open = options;
  dialog.close = () => reject(new Error('closed'));
})}));
vi.mock('@lib/appImManager', () => ({AppImManager: class {}, APP_TABS: {}, default: {}}));

describe('the formula dialog\'s preview', () => {
  useMathMLStyle();
  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('a preview still waiting for its turn is not typeset once another replaced it or the dialog closed', async() => {
    vi.spyOn(performance, 'now').mockReturnValue(0);
    await freshFrame();
    const {editor} = mountChatInputEditor();
    // the composer's allowance of this frame spent: two formulas of ~1k nodes
    for(let i = 0; i < 2; i++) renderLatexInto(document.body.appendChild(document.createElement('div')), thousandNodes, true, undefined, true);
    await Promise.resolve();

    const toolbar = new EditorToolbar({getEditor: () => editor, captureContext: () => () => true});
    const inserted = toolbar.insertMath();
    await vi.waitFor(() => expect(dialog.open).toBeTruthy());
    const preview = (dialog.open.content[1] as HTMLElement).lastElementChild as HTMLElement;
    const shown = [preview.firstElementChild];
    // typed while the previews wait, then closed
    const input = dialog.open.inputField.input;
    for(const source of ['a^2', 'b^2']) {
      input.textContent = source;
      input.dispatchEvent(new Event('input'));
      shown.push(preview.firstElementChild);
    }
    dialog.close();
    await inserted;
    await freshFrame();
    await freshFrame();
    expect(shown.filter((element) => element.querySelector('math'))).toEqual([]);
  });
});
