// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import {makeMessageBubble} from '@/tests/helpers/messageBubble';
import touch from '@/tests/helpers/dispatchTouch';
import {ChatType} from '@components/chat/chatType';
import {copyTextToClipboard} from '@helpers/clipboard';
import {TOUCH_HOLD_DURATION} from '@helpers/dom/touchHold';
import ListenerSetter from '@helpers/listenerSetter';

vi.mock('@helpers/clipboard', () => ({copyTextToClipboard: vi.fn()}));
vi.doMock('@environment/touchSupport', () => ({default: true}));
let apple = false;
vi.doMock('@environment/userAgent', async() => ({
  ...await vi.importActual<typeof import('@environment/userAgent')>('@environment/userAgent'),
  get IS_APPLE() {return apple;}
}));

let ChatContextMenu: typeof import('@components/chat/contextMenu').default;
let ChatSelection: typeof import('@components/chat/selection').default;
beforeAll(async() => {
  ({default: ChatContextMenu} = await import('@components/chat/contextMenu'));
  ({default: ChatSelection} = await import('@components/chat/selection'));
}, 120_000);

const url = 'https://example.org/news';
const init = {bubbles: true, cancelable: true};

function setup() {
  vi.useFakeTimers();
  const root = document.body.appendChild(document.createElement('div'));
  const peerId = (1).toPeerId(false);
  const bubble = root.appendChild(makeMessageBubble(peerId, 104));
  bubble.innerHTML = `<div class="message spoilers-container">See <a class="anchor-url" href="${url}"><b>details</b></a></div>`;
  const message = {_: 'message', peerId, mid: 104, message: 'See details', pFlags: {}};
  const chat = {
    type: ChatType.Chat, peerId, appConfig: {freeze_since_date: 1}, input: {},
    bubbles: {getTranslatedText: () => undefined}, getScreenMiddleware: () => () => true,
    getMidsByMid: () => [104], getMessageByPeer: () => message
  } as any;
  const managers = {appMessagesManager: {canForward: () => true}} as any;
  const selection = chat.selection = new ChatSelection(chat, chat.bubbles, chat.input, managers);
  const toggle = vi.spyOn(selection, 'toggleByElement').mockImplementation(() => {});
  const menu = chat.contextMenu = new ChatContextMenu(chat, managers);
  const open = vi.spyOn(menu, 'onContextMenu');
  const listeners = new ListenerSetter();
  menu['init'] = async() => {
    menu['setButtons']();
    return undefined;
  };
  menu.attachTo(root);
  selection.attachListeners(root, listeners);
  onTestFinished(() => {
    menu.destroy();
    listeners.removeAll();
    root.remove();
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  return {bubble, menu, open, toggle};
}

test('a mouse right-click on a touch screen opens the message menu without selecting the message', () => {
  apple = false;
  const {bubble, open, toggle} = setup();
  const target = bubble.querySelector('.message')!;
  target.dispatchEvent(new PointerEvent('pointerdown', {...init, pointerType: 'mouse', isPrimary: true, button: 2}));
  target.dispatchEvent(new MouseEvent('mousedown', {...init, button: 2}));
  const event = new MouseEvent('contextmenu', {...init, button: 2});
  target.dispatchEvent(event);
  expect(open).toHaveBeenCalledExactlyOnceWith(event);
  expect(toggle).not.toHaveBeenCalled();
  expect(event.defaultPrevented).toBe(true);
});

async function expectCopied(menu: ReturnType<typeof setup>['menu'], text: string, copied: string) {
  await vi.advanceTimersByTimeAsync(0);
  const copy = menu['buttons'].find((button) => button.text === text);
  expect(await copy?.verify()).toBe(true);
  copy!.onClick!(new MouseEvent('click'));
  expect(copyTextToClipboard).toHaveBeenCalledWith(copied);
}

test.each(['Android', 'iOS'])('%s: holding a link lets me copy its address without selecting the message or following the link', async(platform) => {
  apple = platform === 'iOS';
  const {bubble, menu, open, toggle} = setup();
  const target = bubble.querySelector(apple ? 'b' : 'a')!;
  touch(target, 'touchstart', 20);
  vi.advanceTimersByTime(TOUCH_HOLD_DURATION);
  if(!apple) expect(target.dispatchEvent(new MouseEvent('contextmenu', {...init, button: 2}))).toBe(false);
  expect(target.dispatchEvent(new Event('touchend', init))).toBe(false);
  expect(toggle).not.toHaveBeenCalled();
  expect(open).toHaveBeenCalledOnce();
  await expectCopied(menu, 'CopyLink', url);
});

test.each([
  ['a username', '<a class="mention" href="https://t.me/anna">@anna</a>', 'Text.Context.Copy.Username', '@anna'],
  ['a hashtag', '<a class="anchor-hashtag" href="https://t.me/search">#news</a>', 'Text.Context.Copy.Hashtag', '#news'],
  ['an email', '<a href="mailto:anna@example.org" target="_blank">anna@example.org</a>', 'Text.Context.Copy.Email', 'anna@example.org']
])('holding %s offers to copy it', async(_, html, text, copied) => {
  apple = true;
  const {bubble, menu, toggle} = setup();
  bubble.querySelector('.message')!.innerHTML = html;
  const target = bubble.querySelector('a')!;
  touch(target, 'touchstart', 20);
  vi.advanceTimersByTime(TOUCH_HOLD_DURATION);
  target.dispatchEvent(new Event('touchend', init));
  expect(toggle).not.toHaveBeenCalled();
  await expectCopied(menu, text, copied);
});

test.each(['tap', 'scroll'])('a %s on a link leaves both the menu and selection alone', (gesture) => {
  apple = true;
  const {bubble, open, toggle} = setup();
  const link = bubble.querySelector('a')!;
  touch(link, 'touchstart', 20);
  if(gesture === 'scroll') {
    touch(link, 'touchmove', 60);
    vi.advanceTimersByTime(TOUCH_HOLD_DURATION);
  }
  expect(link.dispatchEvent(new Event('touchend', init))).toBe(true);
  vi.advanceTimersByTime(TOUCH_HOLD_DURATION);
  expect(open).not.toHaveBeenCalled();
  expect(toggle).not.toHaveBeenCalled();
});

test.each(['text', 'spoiler', 'URL button'])('holding %s still selects the message', (target) => {
  apple = true;
  const {bubble, open, toggle} = setup();
  const link = bubble.querySelector('a')!;
  if(target === 'spoiler') link.parentElement!.classList.add('spoiler');
  if(target === 'URL button') link.classList.add('rich-button-link');
  const held = target === 'text' ? link.parentElement! : link;
  touch(held, 'touchstart', 20);
  vi.advanceTimersByTime(TOUCH_HOLD_DURATION);
  touch(held, 'touchend', 20);
  expect(open).not.toHaveBeenCalled();
  expect(toggle).toHaveBeenCalledWith(bubble);
});
