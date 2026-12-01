import {loadChatBubbles, LOAD_CHAT_BUBBLES_TIMEOUT} from '@/tests/helpers/chatBubbles';
import pause from '@helpers/schedulers/pause';
import '@helpers/peerIdPolyfill';

/**
 * A message that comes while the list is at its end goes in in sight: the list goes to it, and a widget in it starts at
 * once. One that comes while the list is scrolled up from its end goes in out of sight: a widget in it keeps its place
 * and starts as it comes near the screen, holding nothing of the queue up and asking nothing before it is seen.
 *
 * A history too short to scroll gets room above it while the list scrolls to a new message at its end, so the message
 * slides in instead of the history jumping up by its height. A second message that comes before the first one's scroll
 * is over scrolls in the same room: it is taken back only once the last of the scrolls ends.
 */

let ChatBubbles: typeof import('@components/chat/bubbles').default;

beforeAll(async() => {
  ChatBubbles = (await loadChatBubbles()).bubbles.default;
}, LOAD_CHAT_BUBBLES_TIMEOUT);

function makeHarness(scrolledDown: boolean, own: object = {setTopPadding: () => ({})}) {
  const harness: any = Object.assign(Object.create(ChatBubbles.prototype), {
    scrollable: {loadedAll: {bottom: true, top: true}},
    chat: {type: 'chat', cancelPreservePaddingScroll: vi.fn()},
    scrolledDown,
    getBubble: (): undefined => undefined,
    renderGroupedItem: (): undefined => undefined,
    getMiddleware: () => () => true,
    scrollToEnd: vi.fn(() => Promise.resolve()),
    performHistoryResult: vi.fn(() => Promise.resolve())
  }, own);

  return harness;
}

const message = {_: 'message', peerId: 10, mid: 5, pFlags: {}, message: ''};

test('a message coming while the list is at its end goes in in sight', async() => {
  const harness = makeHarness(true);
  await harness._renderNewMessage(message);
  const [, , , sight] = harness.performHistoryResult.mock.calls[0];
  expect(sight).toBeUndefined();
  expect(harness.scrollToEnd).toHaveBeenCalled();
});

test('a message coming while the list is scrolled up from its end goes in out of sight', async() => {
  const harness = makeHarness(false);
  await harness._renderNewMessage(message);
  const [, , , sight] = harness.performHistoryResult.mock.calls[0];
  expect(sight.isOutOfSight(message.mid)).toBe(true);
  expect(harness.scrollToEnd).not.toHaveBeenCalled();
});

const SCREEN = 500;

// * a history too short to scroll, its room above it made by the list itself; each scroll to the end ends when told to
function makeShortHistoryHarness() {
  const scrolls: (() => void)[] = [];
  const chatInner = document.createElement('div');
  const harness = makeHarness(true, {
    scrollable: {
      loadedAll: {bottom: true, top: true},
      container: {clientHeight: SCREEN, scrollHeight: SCREEN},
      setScrollPositionSilently: vi.fn()
    },
    chatInner,
    topPaddingHolds: 0,
    getLastBubble: (): undefined => undefined,
    scrollToEnd: vi.fn(() => new Promise<void>((resolve) => scrolls.push(resolve)))
  });

  return {harness, chatInner, scrolls};
}

test('the room above a short history stays until the last scroll to a new message ends', async() => {
  const {harness, chatInner, scrolls} = makeShortHistoryHarness();

  await harness._renderNewMessage(message);
  await pause(0);
  expect(chatInner.style.paddingTop).toBe(`${SCREEN}px`);

  // * the next one comes while the list is still on its way to the first
  await harness._renderNewMessage({...message, mid: message.mid + 1});
  await pause(0);
  expect(scrolls).toHaveLength(2);

  scrolls[0]();
  await pause(0);
  expect(chatInner.style.paddingTop).toBe(`${SCREEN}px`);

  scrolls[1]();
  await pause(0);
  expect(chatInner.style.paddingTop).toBe('');
  expect(harness.topPaddingHolds).toBe(0);
});

test('a short history gets its room again for the next message after the last scroll ends', async() => {
  const {harness, chatInner, scrolls} = makeShortHistoryHarness();

  await harness._renderNewMessage(message);
  await pause(0);
  scrolls[0]();
  await pause(0);
  expect(chatInner.style.paddingTop).toBe('');

  await harness._renderNewMessage({...message, mid: message.mid + 1});
  await pause(0);
  expect(chatInner.style.paddingTop).toBe(`${SCREEN}px`);
  expect(harness.scrollable.setScrollPositionSilently).toHaveBeenCalledTimes(2);
});
