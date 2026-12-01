import {constructChatBubbles, loadChatBubbles, LOAD_CHAT_BUBBLES_TIMEOUT} from '@/tests/helpers/chatBubbles';
import {logger, LogTypes} from '@lib/logger';
import {ChatType} from '@components/chat/chatType';
import '@helpers/peerIdPolyfill';

/**
 * A link preview that asks before it opens ("Open Link") is a link the browser follows by itself, and the chat's
 * delegated listener, which asks, does not get every click: not one whose target is not where the press began (Enter
 * on the focused preview, a press let go beside its site name), nor, on a touch screen, the click after a press that
 * something in the preview took. Here the delegated listener gets no click at all, and what is checked is that such a
 * click asks all the same, and is not followed.
 */

// * the chat's delegated listener, which these clicks do not reach
vi.mock('@helpers/dom/clickEvent', async(importOriginal) => ({
  ...await importOriginal<typeof import('@helpers/dom/clickEvent')>(),
  attachClickEvent: vi.fn()
}));

let container: HTMLElement;

beforeAll(async() => {
  const ChatBubbles = (await loadChatBubbles()).bubbles.default;
  const chat: Record<string, any> = {
    type: ChatType.Chat,
    peerId: 100,
    container: document.createElement('div'),
    log: logger('test', LogTypes.None)
  };
  const bubbles = constructChatBubbles(ChatBubbles, chat);
  container = bubbles.scrollable.container;
  document.body.append(container);
}, LOAD_CHAT_BUBBLES_TIMEOUT);

describe('a click on a link preview that the chat\'s own listener did not get', () => {
  let showMaskedAlert: ReturnType<typeof vi.fn>;

  // * the preview as the chat draws it: the box is a link, and so is the site name inside it; a file's row is in its
  // * media part
  const makeWebPage = (masked: boolean) => {
    const box = document.createElement('a');
    box.classList.add('webpage');
    box.href = 'https://example.com/landing';
    box.target = '_blank';
    if(masked) box.dataset.callback = 'showMaskedAlert';

    const siteName = document.createElement('a');
    siteName.href = box.href;
    siteName.target = '_blank';
    siteName.textContent = 'A bank';

    const media = document.createElement('div');
    media.classList.add('webpage-preview-resizer');
    const file = document.createElement('div');
    media.append(file);

    box.append(siteName, media);
    container.replaceChildren(box);
    return {box, siteName, file};
  };

  const click = (element: Element) => {
    const event = new MouseEvent('click', {bubbles: true, cancelable: true});
    element.dispatchEvent(event);
    return event;
  };

  beforeEach(() => {
    // * the question cancels the click it answers, as the real one does
    showMaskedAlert = vi.fn((_element: HTMLAnchorElement, e: Event) => e.preventDefault());
    (window as any).showMaskedAlert = showMaskedAlert;
  });

  afterEach(() => {
    delete (window as any).showMaskedAlert;
    container.replaceChildren();
  });

  test('asks about the box and is not followed', () => {
    const {box} = makeWebPage(true);
    const event = click(box);
    expect(showMaskedAlert).toHaveBeenCalledTimes(1);
    expect(showMaskedAlert.mock.calls[0][0]).toBe(box);
    expect(event.defaultPrevented).toBe(true);
  });

  test('asks about its site name and is not followed', () => {
    const {siteName} = makeWebPage(true);
    const event = click(siteName);
    expect(showMaskedAlert).toHaveBeenCalledTimes(1);
    expect(event.defaultPrevented).toBe(true);
  });

  test('is not followed from its media, which is not the link', () => {
    const {file} = makeWebPage(true);
    const event = click(file);
    expect(event.defaultPrevented).toBe(true);
    expect(showMaskedAlert).not.toHaveBeenCalled();
  });

  test('is not asked about twice once the chat has answered it', () => {
    const {box} = makeWebPage(true);
    box.addEventListener('click', (e) => e.preventDefault(), {once: true});
    click(box);
    expect(showMaskedAlert).not.toHaveBeenCalled();
  });

  test('a preview that asks nothing is left to the browser', () => {
    const {box, siteName} = makeWebPage(false);
    expect(click(siteName).defaultPrevented).toBe(false);
    expect(click(box).defaultPrevented).toBe(false);
    expect(showMaskedAlert).not.toHaveBeenCalled();
  });
});
