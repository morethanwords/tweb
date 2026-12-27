// @vitest-environment ./src/tests/domEnv.ts
import {loadChatBubbles, LOAD_CHAT_BUBBLES_TIMEOUT} from '@/tests/helpers/chatBubbles';
import {ChatType} from '@components/chat/chatType';
import '@helpers/peerIdPolyfill';

const CHANNEL_PEER_ID = (5 as ChatId).toPeerId(true);
const ALICE_ID = (7 as UserId).toPeerId(false);

test('the pinned list of a thread of direct messages asks for that thread\'s pins', async() => {
  const ChatBubbles = (await loadChatBubbles()).bubbles.default;
  const getHistory = vi.fn();
  const bubbles = Object.assign(Object.create(ChatBubbles.prototype), {
    chat: {type: ChatType.Pinned, peerId: CHANNEL_PEER_ID, monoforumThreadId: ALICE_ID},
    managers: {acknowledged: {appMessagesManager: {getHistory}}}
  });

  bubbles.requestHistory(0, 20, 0);

  expect(getHistory).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    inputFilter: {_: 'inputMessagesFilterPinned'},
    monoforumThreadId: ALICE_ID
  }));
}, LOAD_CHAT_BUBBLES_TIMEOUT);
