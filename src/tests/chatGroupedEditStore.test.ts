import {loadChatBubbles, LOAD_CHAT_BUBBLES_TIMEOUT} from '@/tests/helpers/chatBubbles';
import rootScope from '@lib/rootScope';
import {logger, LogTypes} from '@lib/logger';
import {makeFullMid} from '@appManagers/utils/messages/fullMid';
import {ChatType} from '@components/chat/chatType';
import '@helpers/peerIdPolyfill';

/**
 * An album changed (one of its messages edited or deleted) is drawn anew in its bubble, found by the album's first
 * message. The scheduled messages are a store of their own, with ids of their own that are the same numbers as the
 * history's (tdesktop gives them local ids for that): a scheduled album edited in the scheduled list was drawn into
 * the chat's own bubble of the history's message of that number - the chat stands open under the scheduled list - and
 * an album of the history edited, into the scheduled list's. An album is drawn anew only in a chat of its own store,
 * and so is a post's count of comments, which is of the history's messages.
 *
 * The chat's bubbles are made as a chat makes them, so what is checked is what the chat does on the events the worker
 * sends, not a part of it.
 */

const PEER_ID = -100;

/** Anything at all: every property, call and construction gives another one */
function anything(): any {
  return new Proxy(function() {}, {
    get: (target, key) => {
      if(key === 'then') return undefined;
      if(key === Symbol.toPrimitive) return () => 0;
      if(key === Symbol.iterator) return function*() {};
      return anything();
    },
    apply: () => anything(),
    construct: () => anything()
  });
}

const chat: Record<string, any> = {
  type: ChatType.Chat,
  peerId: PEER_ID,
  container: document.createElement('div'),
  log: logger('test', LogTypes.None)
};
const listeners: Record<string, (...args: any[]) => any> = {};
let bubbles: any;
const bubble = document.createElement('div');

beforeAll(async() => {
  const ChatBubbles = (await loadChatBubbles()).bubbles.default;
  const addEventListener = vi.mocked(rootScope.addEventListener);
  addEventListener.mockClear();
  // a manager's every method answers later
  const managers = new Proxy({}, {get: () => new Proxy({}, {get: () => () => new Promise(() => {})})});
  bubbles = new ChatBubbles(new Proxy(chat, {get: (target, key) => key in target ? target[key as string] : anything()}) as any, managers as any);
  for(const [name, callback] of addEventListener.mock.calls as [string, any][]) {
    listeners[name] = callback;
  }
}, LOAD_CHAT_BUBBLES_TIMEOUT);

beforeEach(() => {
  Object.assign(bubbles, {
    getBubble: (fullMid: string) => fullMid === makeFullMid(PEER_ID, 5) ? bubble : undefined,
    rerenderGroupedBubble: vi.fn(),
    modifyBubble: vi.fn()
  });
});

function album(scheduled: boolean) {
  const pFlags = scheduled ? {is_scheduled: true as const} : {};
  return [5, 6].map((mid) => ({_: 'message', peerId: PEER_ID, mid, grouped_id: '1', pFlags}));
}

test.each([
  [ChatType.Chat, false],
  [ChatType.Scheduled, true]
])('a %s chat draws anew its album (scheduled: %s)', (type, scheduled) => {
  chat.type = type;
  const messages = album(scheduled);
  listeners.grouped_edit({peerId: PEER_ID, groupedId: '1', deletedMids: [], messages});
  expect(bubbles.rerenderGroupedBubble).toHaveBeenCalledWith(bubble, makeFullMid(PEER_ID, 5), messages[0]);
});

test.each([
  [ChatType.Chat, true],
  [ChatType.Scheduled, false],
  [ChatType.Welcome, false]
])('a %s chat leaves its bubble of the same id as another store\'s album (scheduled: %s)', (type, scheduled) => {
  chat.type = type;
  listeners.grouped_edit({peerId: PEER_ID, groupedId: '1', deletedMids: [], messages: album(scheduled)});
  expect(bubbles.rerenderGroupedBubble).not.toHaveBeenCalled();
});

test.each([
  [ChatType.Chat, 1],
  [ChatType.Scheduled, 0],
  [ChatType.Welcome, 0]
])('a %s chat shows a post\'s new count of comments on its bubble of that id %s time(s)', (type, times) => {
  chat.type = type;
  listeners.replies_short_update({...album(false)[0], replies: {_: 'messageReplies', replies: 3, replies_pts: 1, pFlags: {}}});
  expect(bubbles.modifyBubble).toHaveBeenCalledTimes(times);
});
