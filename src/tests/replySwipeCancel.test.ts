// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {loadChatBubbles, LOAD_CHAT_BUBBLES_TIMEOUT, makeMessageBubble} from '@/tests/helpers/chatBubbles';
import ListenerSetter from '@helpers/listenerSetter';
import {getMiddleware} from '@helpers/middleware';
import pause from '@helpers/schedulers/pause';
import touch from '@/tests/helpers/dispatchTouch';

vi.mock('@environment/touchSupport', () => ({default: true}));
vi.mock('@environment/userAgent', async(importOriginal) => ({
  ...await importOriginal<typeof import('@environment/userAgent')>(),
  IS_MOBILE: true
}));
vi.mock('@components/singleTransition', () => ({default: vi.fn()}));

const PEER_ID = 5 as PeerId;
const MID = 7;

let ChatBubbles: typeof import('@components/chat/bubbles').default;
beforeAll(async() => {
  ChatBubbles = (await loadChatBubbles()).bubbles.default;
}, LOAD_CHAT_BUBBLES_TIMEOUT);

async function swipe(end: 'touchend' | 'touchcancel') {
  const container = document.body.appendChild(document.createElement('div'));
  const bubble = container.appendChild(document.createElement('div')).appendChild(makeMessageBubble(PEER_ID, MID));
  const message = {_: 'message', pFlags: {}, mid: MID, id: MID, peerId: PEER_ID, fromId: PEER_ID, message: 'text'};
  const initMessageReply = vi.fn();
  const listenerSetter = new ListenerSetter();
  const host = Object.assign(Object.create(ChatBubbles.prototype), {
    container,
    listenerSetter,
    middlewareHelper: getMiddleware(),
    cancelHiddenLinksIn: vi.fn(),
    feedActions: {attach: vi.fn()},
    chat: {
      type: 'chat',
      peerId: PEER_ID,
      contextMenu: {attachTo: vi.fn()},
      selection: {attachListeners: vi.fn(), isSelecting: false},
      canReplyHere: async() => true,
      getMessage: () => message,
      input: {initMessageReply, getChatInputReplyToFromMessage: () => ({replyToMsgId: MID})}
    }
  });
  host.attachContainerListeners();

  touch(bubble, 'touchstart', 200);
  await pause(0); // * the check of the press is asynchronous
  touch(bubble, 'touchmove', 140);
  expect(bubble.style.transform).toBe('translateX(-60px)');
  touch(bubble, end, 140);
  await pause(50);

  host.replySwipeHandler.removeListeners();
  listenerSetter.removeAll();
  container.remove();
  return {transform: bubble.style.transform, initMessageReply};
}

test('a message swiped far enough and let go is replied to', async() => {
  const {transform, initMessageReply} = await swipe('touchend');
  expect(transform).toBe('');
  expect(initMessageReply).toHaveBeenCalledExactlyOnceWith({replyToMsgId: MID});
});

test('a swipe the system takes away puts the message back and replies to nothing', async() => {
  const {transform, initMessageReply} = await swipe('touchcancel');
  expect(transform).toBe('');
  expect(initMessageReply).not.toHaveBeenCalled();
});
