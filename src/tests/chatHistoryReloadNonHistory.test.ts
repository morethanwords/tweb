import {loadChatBubbles, LOAD_CHAT_BUBBLES_TIMEOUT, makeChatLogMock} from '@/tests/helpers/chatBubbles';
import {getMiddleware} from '@helpers/middleware';
import pause from '@helpers/schedulers/pause';
import {ChatType} from '@components/chat/chatType';
import {makeFullMid} from '@appManagers/utils/messages/fullMid';
import '@helpers/peerIdPolyfill';

let ChatBubbles: typeof import('@components/chat/bubbles').default;

beforeAll(async() => {
  ChatBubbles = (await loadChatBubbles()).bubbles.default;
}, LOAD_CHAT_BUBBLES_TIMEOUT);

const PEER_ID = -100;

function makeHarness(type: ChatType) {
  const bubbles: {[fullMid: string]: HTMLElement} = {
    [makeFullMid(PEER_ID, 3)]: document.createElement('div'),
    [makeFullMid(PEER_ID, 4)]: document.createElement('div')
  };

  const historyMessage = {_: 'message', peerId: PEER_ID, mid: 3, pFlags: {}};
  const reloadMessages = vi.fn(async(_peerId: PeerId, _mids: number[]) => [historyMessage, undefined]);

  const harness: any = Object.assign(Object.create(ChatBubbles.prototype), {
    chat: {
      type,
      peerId: PEER_ID,
      isLikeGroup: true,
      _isLikeGroup: async() => true
    },
    managers: {appMessagesManager: {reloadMessages}},
    middlewareHelper: getMiddleware(),
    scrollable: {checkForTriggers: vi.fn()},
    bubbleGroups: {groups: []},
    getRenderedHistory: () => Object.keys(bubbles),
    getBubble: (peerId: PeerId, mid: number) => bubbles[makeFullMid(peerId, mid)],
    safeRenderMessage: vi.fn(),
    deleteMessagesByIds: vi.fn(),
    setLoaded: vi.fn(),
    log: makeChatLogMock()
  });

  return {harness, reloadMessages, bubbles, historyMessage};
}

test('a chat of the history puts the messages that come back into their bubbles and deletes the ones gone', async() => {
  const {harness, reloadMessages, bubbles, historyMessage} = makeHarness(ChatType.Chat);

  await harness.onHistoryReload();
  await pause(0);

  expect(reloadMessages).toHaveBeenCalledWith(PEER_ID, [3, 4]);
  expect(harness.safeRenderMessage).toHaveBeenCalledWith(expect.objectContaining({
    message: historyMessage,
    bubble: bubbles[makeFullMid(PEER_ID, 3)]
  }));
  expect(harness.deleteMessagesByIds).toHaveBeenCalledWith([makeFullMid(PEER_ID, 4)]);
  expect(harness.setLoaded).toHaveBeenCalledWith('top', false);
  expect(harness.setLoaded).toHaveBeenCalledWith('bottom', false);
  expect(harness.scrollable.checkForTriggers).toHaveBeenCalled();
});

test('a chat that is no longer like a group finishes that change as it reloads', async() => {
  const {harness} = makeHarness(ChatType.Chat);
  const finish = vi.fn();
  harness.chat._isLikeGroup = async() => false;
  harness.finishPeerChange = vi.fn(async() => finish);

  await harness.onHistoryReload();
  await pause(0);

  expect(harness.chat.isLikeGroup).toBe(false);
  expect(finish).toHaveBeenCalledTimes(1);
  expect(harness.deleteMessagesByIds).toHaveBeenCalledWith([makeFullMid(PEER_ID, 4)]);
});

test('a chat left while the reload waits is not reloaded: the next one\'s bubbles stay as they are', async() => {
  const {harness, reloadMessages} = makeHarness(ChatType.Chat);
  harness.chat._isLikeGroup = async() => {
    harness.middlewareHelper.clean();
    return false;
  };
  harness.finishPeerChange = vi.fn(async() => vi.fn());

  await harness.onHistoryReload();
  await pause(0);

  expect(harness.chat.isLikeGroup).toBe(true);
  expect(reloadMessages).not.toHaveBeenCalled();
  expect(harness.deleteMessagesByIds).not.toHaveBeenCalled();
});

test.each([
  ChatType.Scheduled,
  ChatType.Welcome,
  ChatType.Logs,
  ChatType.Static
])('a %s chat keeps its messages: nothing of the history is put into their bubbles, none is deleted', async(type) => {
  const {harness, reloadMessages} = makeHarness(type);

  await harness.onHistoryReload();
  await pause(0);

  expect(reloadMessages).not.toHaveBeenCalled();
  expect(harness.safeRenderMessage).not.toHaveBeenCalled();
  expect(harness.deleteMessagesByIds).not.toHaveBeenCalled();
});
