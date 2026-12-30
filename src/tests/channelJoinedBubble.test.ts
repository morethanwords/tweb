// @vitest-environment ./src/tests/domEnv.ts
import {loadChatBubbles, LOAD_CHAT_BUBBLES_TIMEOUT, makeRenderMessageHarness} from '@/tests/helpers/chatBubbles';
import '@helpers/peerIdPolyfill';
import {getMiddleware} from '@helpers/middleware';
import {ChatType} from '@components/chat/chatType';
import {makeFullMid} from '@appManagers/utils/messages/fullMid';

const PEER_ID = -10;
let ChatBubbles: typeof import('@components/chat/bubbles').default;

beforeAll(async() => {
  ChatBubbles = (await loadChatBubbles()).bubbles.default;
}, LOAD_CHAT_BUBBLES_TIMEOUT);

function renderJoined(renderedMids: number[], top: boolean) {
  const middleware = getMiddleware();
  const performHistoryResult = vi.fn(async() => {});
  const harness = makeRenderMessageHarness(ChatBubbles, {type: ChatType.Chat, peerId: PEER_ID}, {
    bubbles: {},
    getMiddleware: () => middleware.get(),
    getRenderedHistory: () => renderedMids.map((mid) => makeFullMid(PEER_ID, mid)),
    scrollable: {loadedAll: {bottom: true, top}},
    scrolledDown: false,
    renderGroupedItem: (): undefined => undefined,
    setTopPadding: () => ({isPaddingNeeded: false}),
    performHistoryResult
  });
  const message = {_: 'messageService', peerId: PEER_ID, mid: 50, date: 1, pFlags: {}, action: {_: 'messageActionChannelJoined'}};
  return harness._renderNewMessage(message, false).catch(() => {}).then(() => performHistoryResult);
}

test('"You joined this channel" waits for the page of posts it stands in', async() => {
  expect(await renderJoined([100], false)).not.toHaveBeenCalled();
});

test.each([
  ['below a post that is shown', [49], false],
  ['at the start of the history', [100], true]
])('"You joined this channel" is put up %s', async(_, renderedMids, top) => {
  expect(await renderJoined(renderedMids, top)).toHaveBeenCalledOnce();
});
