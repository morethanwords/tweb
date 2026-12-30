// @vitest-environment ./src/tests/domEnv.ts
import {constructChatBubbles, loadChatBubbles, LOAD_CHAT_BUBBLES_TIMEOUT, makeChatLogMock, makeMessageBubble} from '@/tests/helpers/chatBubbles';
import '@helpers/peerIdPolyfill';
import {MESSAGE_ID_OFFSET} from '@appManagers/constants';
import {ChatType} from '@components/chat/chatType';
import updateChatThreadSeparators from '@components/chat/bubbleParts/updateChatThreadSeparators';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';

vi.mock('@environment/touchSupport', () => ({default: false}));

let ChatBubbles: typeof import('@components/chat/bubbles').default;
beforeAll(async() => {
  ChatBubbles = (await loadChatBubbles()).bubbles.default;
}, LOAD_CHAT_BUBBLES_TIMEOUT);

afterEach(() => {
  document.body.replaceChildren();
});

const peerId = (72 as ChatId).toPeerId(true);
const mid = MESSAGE_ID_OFFSET + 50;

function forum(message: Record<string, unknown>) {
  const appImManager = {getStackFromElement: vi.fn(), setInnerPeer: vi.fn()};
  registerHotReloadGuard({appImManager: appImManager as any, PeerTitleTsx: () => document.createElement('span')});
  const chat = {
    peerId, type: ChatType.Chat, isAllMessagesForum: true, isPreview: false, isForum: true,
    appImManager, getMessage: () => message, selection: {isSelecting: false}, log: makeChatLogMock(),
    chatPaddingTop: [() => 48], chatPaddingBottom: [() => 60], container: document.createElement('div')
  };
  const bubbles = constructChatBubbles(ChatBubbles, chat);
  const bubble = makeMessageBubble(peerId, mid);
  const item = {bubble, message};
  const container = bubbles.scrollable.container;
  container.append(bubble);
  document.body.append(bubbles.container);
  const update = (items: typeof item[]) => updateChatThreadSeparators(items as any, {...chat, bubbles} as any);
  update([item]);
  return {bubbles, container, item, update};
}

test.each([true, false])('keeps the text in place when prepending a page (same topic: %s)', (sameTopic) => {
  const {bubbles, container, item, update} = forum({_: 'message', peerId, mid, pFlags: {}});
  const older = {
    bubble: makeMessageBubble(peerId, mid - 1),
    message: {
      _: 'message', peerId, mid: mid - 1, pFlags: {},
      reply_to: sameTopic ? undefined : {_: 'messageReplyHeader', pFlags: {forum_topic: true}, reply_to_msg_id: mid - 2}
    }
  };

  // jsdom has no layout. The text spans both edges, the separator adds its height and the flex gap.
  const labelHeight = () => item.bubble.querySelector('chat-thread-separator') ? 29 + 8 : 0;
  const top = () => 80 + (older.bubble.isConnected ? 1000 : 0) - container.scrollTop;
  const textTop = () => top() + labelHeight();
  container.getBoundingClientRect = () => new DOMRect(0, 0, 360, 600);
  item.bubble.getBoundingClientRect = () => new DOMRect(0, top(), 360, 2200 + labelHeight());
  container.scrollTop = 780;
  const before = textTop();
  const {restoreScroll} = (bubbles as any).prepareToSaveScroll(true, false, false);
  container.prepend(older.bubble);
  update([item, older]);
  expect(labelHeight() === 0).toBe(sameTopic);
  restoreScroll();
  expect(textTop()).toBe(before);
});
