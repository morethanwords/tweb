import {render} from 'solid-js/web';
import setExternalToAnchor from '@helpers/electronHelpers';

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

afterEach(() => {
  document.body.replaceChildren();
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

  // * the Electron app's opener takes a click on a link that nothing in the app took: in the PiP, as in the tab, after
  // * the handlers the app delegates there, though it was listening before the client moved; and once a click
  it('lets a delegated handler take a click on a link of the Electron app before its opener, in the PiP and back in the tab', () => {
    const openExternal = vi.fn();
    vi.stubGlobal('electronHelpers', {openExternal});
    const root = document.createElement('div');
    root.id = 'page-chats';
    document.body.append(root);
    let take = true;
    const onClick = vi.fn((e: MouseEvent) => take && e.preventDefault());
    const dispose = render(() => <div onClick={onClick}><a href="https://example.invalid/" ref={setExternalToAnchor}>link</a></div>, root);
    const anchor = root.querySelector('a');
    const frame = document.createElement('iframe');
    document.body.append(frame);
    const click = (taken: boolean) => {
      take = taken;
      anchor.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true}));
    };
    try {
      expect(pip.moveAppToWindow(frame.contentWindow)).toBe(true);
      click(true);
      expect(onClick).toHaveBeenCalledTimes(1);
      expect(openExternal).not.toHaveBeenCalled();
      click(false);
      expect(openExternal).toHaveBeenCalledTimes(1);

      pip.moveAppBack();
      click(true);
      expect(onClick).toHaveBeenCalledTimes(3);
      expect(openExternal).toHaveBeenCalledTimes(1);
      click(false);
      expect(openExternal).toHaveBeenCalledTimes(2);
    } finally {
      pip.moveAppBack();
      dispose();
      vi.unstubAllGlobals();
    }
  });
});
