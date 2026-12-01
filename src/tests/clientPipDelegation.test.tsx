import {render} from 'solid-js/web';

/**
 * Solid delegates an event (`onClick`, …) by one listener on the document; moved into a Document PiP window the app
 * needs the same listeners there. A module loaded after the move (a lazy popup) delegates its events on the tab's
 * document only, so the PiP document has to follow those too.
 */

vi.mock('@components/chat/bubbles/chatBackground', () => ({default: {reRender: vi.fn()}}));
vi.mock('@components/clientPipPlaceholder', () => ({default: (): null => null}));
vi.mock('@environment/documentPictureInPictureSupport', () => ({default: true}));

let pip: typeof import('@components/clientPip');

beforeAll(async() => {
  pip = await import('@components/clientPip');
});

describe('client Document PiP event delegation', () => {
  it('runs a handler of an event that a module loaded after the move delegates, in the PiP and back in the tab', async() => {
    const root = document.createElement('div');
    root.id = 'page-chats';
    document.body.append(root);
    const frame = document.createElement('iframe');
    document.body.append(frame);
    const pipWindow = frame.contentWindow;

    expect(pip.moveAppToWindow(pipWindow)).toBe(true);

    // `keyup` is delegated for the first time as this module is evaluated, after the move
    const LateKeyUpInput = (await import('@/tests/helpers/lateKeyUpInput')).default;
    const onKeyUp = vi.fn();
    const dispose = render(() => <LateKeyUpInput onKeyUp={onKeyUp} />, root);
    const input = root.querySelector('input');
    expect(input.ownerDocument).toBe(pipWindow.document);
    input.dispatchEvent(new KeyboardEvent('keyup', {bubbles: true}));
    expect(onKeyUp).toHaveBeenCalledTimes(1);

    pip.moveAppBack();
    expect(input.ownerDocument).toBe(document);
    input.dispatchEvent(new KeyboardEvent('keyup', {bubbles: true}));
    expect(onKeyUp).toHaveBeenCalledTimes(2);

    dispose();
  });
});
