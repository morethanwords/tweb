// @vitest-environment ./src/tests/domEnv.ts
import {loadChatBubbles, LOAD_CHAT_BUBBLES_TIMEOUT, makeChatLogMock, makeMessageBubble} from '@/tests/helpers/chatBubbles';
import '@helpers/peerIdPolyfill';
import {ChatType} from '@components/chat/chatType';
import createHistoryStorage from '@appManagers/utils/messages/createHistoryStorage';
import {makeFullMid} from '@appManagers/utils/messages/fullMid';
import {FocusDirection} from '@helpers/fastSmoothScroll';
import noop from '@helpers/noop';
import pause from '@helpers/schedulers/pause';

const PEER_ID = 2003;
const TOP_MESSAGE = 42;
const VIEWPORT_TOP = 56;

let ChatBubbles: typeof import('@components/chat/bubbles').default;

beforeAll(async() => {
  ChatBubbles = (await loadChatBubbles()).bubbles.default;
}, LOAD_CHAT_BUBBLES_TIMEOUT);

async function openWithSingleUnread(bubbleTop: number, readMaxId = TOP_MESSAGE - 1, out = false) {
  const historyStorage = createHistoryStorage({type: 'history', peerId: PEER_ID});
  historyStorage.history.unshift(TOP_MESSAGE);
  historyStorage.readMaxId = readMaxId;
  const fullMid = makeFullMid(PEER_ID, TOP_MESSAGE);
  const message = {pFlags: {out, unread: !out}};
  const dialog = {_: 'dialog', pFlags: {}, top_message: TOP_MESSAGE, unread_count: 1};
  const bubble = makeMessageBubble(PEER_ID, TOP_MESSAGE);
  if(out) bubble.classList.add('is-out');
  bubble.getBoundingClientRect = () => ({top: bubbleTop} as DOMRect);
  document.createElement('div').append(bubble);
  const bubblesViewport = document.createElement('div');
  bubblesViewport.getBoundingClientRect = () => ({top: VIEWPORT_TOP} as DOMRect);

  const scrollToBubble = vi.fn(async() => {});
  const setScrollPositionSilently = vi.fn();
  const harness: any = Object.assign(Object.create(ChatBubbles.prototype), {
    chat: {
      type: ChatType.Chat,
      peerId: PEER_ID,
      animationGroup: 'chat',
      bubblesViewport,
      appImManager: {getChatSavedPosition: noop, chats: []},
      historyStorage,
      getHistoryStorage: () => historyStorage,
      getHistoryMaxId: () => TOP_MESSAGE,
      getDialogOrTopic: async() => dialog,
      getMessage: () => message,
      getMessageByPeer: () => message,
      isPinnedMessagesNeeded: () => false,
      onChangePeer: async() => {},
      prepareFinishPeerChange: async() => noop,
      revealPreparedBackground: noop,
      dispatchEvent: noop
    },
    managers: {
      appMessagesManager: {
        getDialogOnly: async() => dialog,
        getReadMaxIdIfUnread: async() => readMaxId,
        markDialogUnread: noop,
        readHistory: noop
      },
      apiFileManager: {setQueueId: noop},
      acknowledged: {appProfileManager: {getPeerSettings: async() => ({cached: false, result: Promise.resolve()})}}
    },
    log: makeChatLogMock(),
    setPeerTempId: 0,
    followStack: [],
    unreaded: new Map(),
    dateMessages: {},
    chatInner: document.createElement('div'),
    container: document.createElement('div'),
    scrollable: {loadedAll: {bottom: true}, replaceChildren: noop, setScrollPositionSilently, updateThumb: noop, onScroll: noop},
    bubbles: {[fullMid]: bubble},
    getMiddleware: () => () => true,
    getRenderedHistory: () => [fullMid],
    getHistory1: async(...args: any[]) => {
      await harness.setUnreadDelimiter();
      args[6]?.();
      return {promise: Promise.resolve(), cached: true, waitPromise: Promise.resolve()};
    },
    getFirstScreen: noop,
    requestEphemeralHistory: noop,
    loadEphemeralHistory: async() => {},
    gradientUnion: {setInner: noop},
    loadingSkeleton: {show: noop, hide: noop, hideTopPagination: noop, updateLayout: noop, isVisible: false, hasTopPagination: false},
    lazyLoadQueue: {lock: noop, unlock: noop},
    cleanup: noop,
    createChatInner: () => document.createElement('div'),
    destroyResizeObserver: noop,
    startHeldLadder: noop,
    onRenderScrollSet: noop,
    onScroll: noop,
    rememberLayout: noop,
    saveReflowScrollDebounced: noop,
    setFetchReactionsInterval: async() => {},
    setFetchHistoryInterval: async() => {},
    requestMissingPeerSettings: noop,
    refreshTestPeerNonContactState: noop,
    settleBotStart: noop,
    scrollToBubble
  });
  harness.chat.bubbles = harness;

  await (await harness.setPeer({peerId: PEER_ID, samePeer: false, sameSearch: false})).promise;
  await pause(0);
  return {bubble, scrollToBubble, setScrollPositionSilently};
}

describe('a chat with a single unread message', () => {
  test('taller than the screen: opens at the start of the message', async() => {
    const {bubble, scrollToBubble} = await openWithSingleUnread(VIEWPORT_TOP - 300);
    expect(scrollToBubble).toHaveBeenCalledTimes(1);
    expect(scrollToBubble).toHaveBeenCalledWith(bubble, 'start', FocusDirection.Static);
  });

  test('only the last message is cached and its id does not follow the read cursor', async() => {
    const {bubble, scrollToBubble} = await openWithSingleUnread(VIEWPORT_TOP - 300, 30);
    expect(scrollToBubble).toHaveBeenCalledWith(bubble, 'start', FocusDirection.Static);
    expect(bubble.classList.contains('is-first-unread')).toBe(true);
  });

  test('an outgoing message after the unread one is not the start of the unread messages', async() => {
    const {bubble, scrollToBubble} = await openWithSingleUnread(VIEWPORT_TOP - 300, 30, true);
    expect(scrollToBubble).not.toHaveBeenCalled();
    expect(bubble.classList.contains('is-first-unread')).toBe(false);
  });

  test('that fits the screen: opens at its end', async() => {
    const {scrollToBubble, setScrollPositionSilently} = await openWithSingleUnread(VIEWPORT_TOP + 300);
    expect(setScrollPositionSilently).toHaveBeenCalledWith(99999);
    expect(scrollToBubble).not.toHaveBeenCalled();
  });
});
