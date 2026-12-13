import {loadChatBubbles, LOAD_CHAT_BUBBLES_TIMEOUT} from '@/tests/helpers/chatBubbles';
import deferred from '@/tests/helpers/deferred';
import flushTimers from '@/tests/helpers/flushTimers';
import {getMiddleware} from '@helpers/middleware';
import '@helpers/peerIdPolyfill';

/**
 * Bubble Mode switched renders the open chat anew where it is read (`updateBubbleless` → `bubbles.reload`). Switched
 * while the chat is still opening, a re-render then would take the opening over and leave its topbar and input
 * unfinished, and one while it goes to a message would land where it was read before: the chat is rendered anew once
 * it is there, once, where it is read then — unless it is gone by then (an account switched destroys it).
 */

vi.mock('@hooks/useAutoDownloadSettings', () => ({default: () => ({})}));
vi.mock('@hooks/usePeerTranslation', () => ({default: (): undefined => undefined}));

const mode = vi.hoisted(() => ({bubbleless: false}));
vi.mock('@components/chat/agent/agentChat', async(importOriginal) => ({
  ...(await importOriginal<typeof import('@components/chat/agent/agentChat')>()),
  isBubblelessChat: () => mode.bubbleless
}));

let Chat: typeof import('@components/chat/chat').default;

beforeAll(async() => {
  await loadChatBubbles();
  Chat = (await import('@components/chat/chat')).default;
}, LOAD_CHAT_BUBBLES_TIMEOUT);

const POSITION = {mids: [3, 2, 1], top: 120};

function makeHarness() {
  mode.bubbleless = false;
  const harness: any = Object.assign(Object.create(Chat.prototype), {
    peerId: 10,
    type: 'chat',
    isBubbleless: false,
    destroyMiddlewareHelper: getMiddleware(),
    publishBackground: vi.fn(),
    bubbles: {
      getScrollPosition: vi.fn(() => POSITION),
      updateMessageAvatarsClass: vi.fn(),
      reload: vi.fn()
    }
  });

  // * as `setPeer` keeps it: no longer the chat's once settled
  const open = () => {
    const opening = deferred<void>();
    const promise = harness.setPeerPromise = opening.promise.finally(() => {
      if(harness.setPeerPromise === promise) harness.setPeerPromise = null;
    });
    harness.setPeerPromiseOpens = true;
    return opening;
  };

  return {harness, open};
}

test('a switch with no opening on its way renders the chat anew at once, where it is read', () => {
  const {harness} = makeHarness();
  mode.bubbleless = true;
  harness.updateBubbleless();
  expect(harness.bubbles.reload).toHaveBeenCalledTimes(1);
  expect(harness.bubbles.reload).toHaveBeenCalledWith(POSITION);
  expect(harness.isBubbleless).toBe(true);
});

test('a switch while the chat opens renders it anew once the opening is over, once', async() => {
  const {harness, open} = makeHarness();
  const opening = open();
  mode.bubbleless = true;
  harness.updateBubbleless();
  harness.updateBubbleless();
  expect(harness.bubbles.reload).not.toHaveBeenCalled();
  expect(harness.isBubbleless).toBe(false);

  opening.resolve();
  await Promise.resolve();
  await flushTimers(1);
  expect(harness.bubbles.reload).toHaveBeenCalledTimes(1);
  expect(harness.bubbles.reload).toHaveBeenCalledWith(POSITION);
  expect(harness.isBubbleless).toBe(true);
});

test('switched there and back while the chat opens, it is not rendered anew', async() => {
  const {harness, open} = makeHarness();
  const opening = open();
  mode.bubbleless = true;
  harness.updateBubbleless();
  mode.bubbleless = false;
  harness.updateBubbleless();

  opening.resolve();
  await flushTimers(1);
  expect(harness.bubbles.reload).not.toHaveBeenCalled();
});

test('destroyed while it opens, it is not rendered anew once the opening is over', async() => {
  const {harness, open} = makeHarness();
  const opening = open();
  mode.bubbleless = true;
  harness.updateBubbleless();
  // * as `destroy` leaves it
  harness.destroyMiddlewareHelper.destroy();
  harness.bubbles = undefined;

  opening.resolve();
  await Promise.resolve();
  await flushTimers(1);
  expect(harness.isBubbleless).toBe(false);
});

test('a jump within the open chat is waited for too: the chat is rendered anew where the jump landed', async() => {
  const {harness, open} = makeHarness();
  const jump = open();
  harness.setPeerPromiseOpens = false;
  mode.bubbleless = true;
  harness.updateBubbleless();
  expect(harness.bubbles.reload).not.toHaveBeenCalled();

  const landed = {mids: [9, 8], top: 40};
  harness.bubbles.getScrollPosition.mockReturnValue(landed);
  jump.resolve();
  await Promise.resolve();
  await flushTimers(1);
  expect(harness.bubbles.reload).toHaveBeenCalledTimes(1);
  expect(harness.bubbles.reload).toHaveBeenCalledWith(landed);
});
