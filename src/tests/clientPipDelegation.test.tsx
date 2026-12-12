import {render} from 'solid-js/web';
import setExternalToAnchor from '@helpers/electronHelpers';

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
