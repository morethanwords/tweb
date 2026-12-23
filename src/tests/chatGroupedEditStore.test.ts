import {constructChatBubbles, loadChatBubbles, LOAD_CHAT_BUBBLES_TIMEOUT} from '@/tests/helpers/chatBubbles';
import rootScope from '@lib/rootScope';
import apiManagerProxy from '@lib/apiManagerProxy';
import {logger, LogTypes} from '@lib/logger';
import {makeFullMid} from '@appManagers/utils/messages/fullMid';
import {ChatType} from '@components/chat/chatType';
import '@helpers/peerIdPolyfill';

const PEER_ID = -100;

const chat: Record<string, any> = {
  type: ChatType.Chat,
  peerId: PEER_ID,
  messagesStorageKey: 'storage',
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
  bubbles = constructChatBubbles(ChatBubbles, chat);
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

test('a sent album with no bubble of it in the chat is passed by, not read', () => {
  const message = {_: 'message', peerId: PEER_ID, mid: 7, id: 7, grouped_id: '1', pFlags: {out: true}};
  const tempMessage = {...message, mid: 1, id: 1, pending: true};
  vi.mocked(apiManagerProxy.getMessagesByGroupedId).mockReturnValue([message] as any);

  expect(() => listeners.message_sent({
    storageKey: chat.messagesStorageKey,
    tempId: tempMessage.mid,
    tempMessage,
    mid: message.mid,
    message
  })).not.toThrow();
});
