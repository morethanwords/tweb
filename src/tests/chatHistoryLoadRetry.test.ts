import {loadChatBubbles, LOAD_CHAT_BUBBLES_TIMEOUT, makeChatLogMock} from '@/tests/helpers/chatBubbles';
import {getMiddleware} from '@helpers/middleware';
import pause from '@helpers/schedulers/pause';
import deferred from '@/tests/helpers/deferred';
import {ChatType} from '@components/chat/chatType';
import '@helpers/peerIdPolyfill';

let ChatBubbles: typeof import('@components/chat/bubbles').default;

beforeAll(async() => {
  ChatBubbles = (await loadChatBubbles()).bubbles.default;
}, LOAD_CHAT_BUBBLES_TIMEOUT);

function makeHarness() {
  const middlewareHelper = getMiddleware();
  const loads: {top: boolean, fail: (error: unknown) => void, succeed: () => void}[] = [];
  const harness: any = Object.assign(Object.create(ChatBubbles.prototype), {
    chat: {
      type: ChatType.Chat,
      peerId: 10
    },
    middlewareHelper,
    scrollable: {loadedAll: {top: false, bottom: false}, onScroll: vi.fn()},
    getRenderedHistory: (): string[] => ['10_7', '10_8'],
    getHistory: vi.fn((maxId: string, reverse: boolean) => {
      const {promise, resolve, reject} = deferred();
      loads.push({top: reverse, fail: reject, succeed: resolve});
      return Promise.resolve({cached: false, promise, waitPromise: promise});
    }),
    log: makeChatLogMock()
  });

  return {harness, loads};
}

test.each([true, false])('a failed load of an end (top: %s) lets the next scroll there load again', async(top) => {
  const {harness, loads} = makeHarness();

  harness.loadMoreHistory(top);
  expect(loads).toHaveLength(1);

  harness.loadMoreHistory(top);
  expect(loads).toHaveLength(1);

  loads[0].fail({type: 'FLOOD_WAIT_120', code: 420});
  await pause(0);

  harness.loadMoreHistory(top);
  expect(loads).toHaveLength(2);
  expect(loads[1].top).toBe(top);
});

test('a load taken over by the next one leaves that one in place when it fails', async() => {
  const {harness, loads} = makeHarness();

  harness.loadMoreHistory(true);
  const taken = loads[0];
  harness.getHistoryTopPromise = undefined;
  harness.loadMoreHistory(true);
  expect(loads).toHaveLength(2);

  taken.fail(new Error('PEER_CHANGED'));
  await pause(0);

  harness.loadMoreHistory(true);
  expect(loads).toHaveLength(2);
});

test('a load of a chat left meanwhile changes nothing when it fails', async() => {
  const {harness, loads} = makeHarness();

  harness.loadMoreHistory(true);
  const promise = harness.getHistoryTopPromise;
  harness.middlewareHelper.clean();
  loads[0].fail({type: 'CHANNEL_PRIVATE', code: 400});
  await pause(0);

  expect(harness.getHistoryTopPromise).toBe(promise);
});
