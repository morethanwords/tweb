// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/helpers/a11yLayer';
import {LOAD_CHAT_BUBBLES_TIMEOUT, mountChatBubbles} from '@/tests/helpers/chatBubbles';
import Modes from '@config/modes';
import {copyTextToClipboard} from '@helpers/clipboard';
import '@helpers/peerIdPolyfill';

vi.mock('@helpers/clipboard', async(importOriginal) => ({
  ...await importOriginal<typeof import('@helpers/clipboard')>(),
  copyTextToClipboard: vi.fn()
}));
vi.mock('@components/toast', async() => (await import('@/tests/mocks/toast')).createToastMock());

describe('a code block\'s buttons in a message', () => {
  const selection = {isSelecting: false};
  let container: HTMLElement;

  beforeAll(async() => {
    container = await mountChatBubbles({selection});
  }, LOAD_CHAT_BUBBLES_TIMEOUT);

  beforeEach(() => {
    vi.mocked(copyTextToClipboard).mockClear();
    selection.isSelecting = false;
    container.innerHTML = '<div class="code"><div class="code-header"><button class="code-header-button code-header-toggle-wrap"></button>' +
      '<button class="code-header-button"></button></div><code class="code-code">let a = 1;</code></div>';
  });

  // Enter and Space on a button: a click with no press of a mouse before it
  const press = (index: number) => container.querySelectorAll('button')[index].click();

  test('copy and wrap from the keyboard, once a press', () => {
    press(1);
    expect(vi.mocked(copyTextToClipboard).mock.calls).toEqual([['let a = 1;']]);
    press(0);
    expect(container.querySelector('.code')!.classList.contains('is-scrollable')).toBe(true);
    press(0);
    expect(container.querySelector('.code')!.classList.contains('is-scrollable')).toBe(false);
    expect(copyTextToClipboard).toHaveBeenCalledTimes(1);
  });

  test('leave the press to the selection while messages are being selected', () => {
    selection.isSelecting = true;
    press(1);
    expect(copyTextToClipboard).not.toHaveBeenCalled();
  });

  test('do nothing without the layer: the key is the composer\'s there', () => {
    Modes.a11y = false;
    try {
      press(1);
    } finally {
      Modes.a11y = true;
    }
    expect(copyTextToClipboard).not.toHaveBeenCalled();
  });
});
