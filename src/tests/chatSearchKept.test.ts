// @vitest-environment ./src/tests/domEnv.ts
import {loadChatBubbles, LOAD_CHAT_BUBBLES_TIMEOUT} from '@/tests/helpers/chatBubbles';
import '@helpers/peerIdPolyfill';

const A = -100 as PeerId;
const B = -200 as PeerId;

let Chat: typeof import('@components/chat/chat').default;

beforeAll(async() => {
  await loadChatBubbles();
  Chat = (await import('@components/chat/chat')).default;
}, LOAD_CHAT_BUBBLES_TIMEOUT);

test.each([
  ['stays while the chat only changes its view', A, false],
  ['does not go on to the next chat', B, true]
])('the search by a hashtag %s', (_, peerId, closed) => {
  const searchSignal = vi.fn();
  const chat = Object.assign(Object.create(Chat.prototype), {searchSignal, searchKeptFor: {peerId: A}, peerId});
  chat.cleanup();
  expect(searchSignal.mock.calls.length > 0).toBe(closed);
});
