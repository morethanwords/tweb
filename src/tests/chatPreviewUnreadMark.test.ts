import {loadChatBubbles, LOAD_CHAT_BUBBLES_TIMEOUT, makeChatLogMock} from '@/tests/helpers/chatBubbles';
import noop from '@helpers/noop';
import {ChatType} from '@components/chat/chatType';
import pause from '@helpers/schedulers/pause';
import '@helpers/peerIdPolyfill';

/**
 * A chat marked as unread loses the mark once it is opened: `markDialogUnread({read: true})`, which reads what came
 * after the mark as well. A preview of it (the row menu of the chat list, Shift+click) reads nothing, and it cleared
 * the mark all the same: the chat was unmarked, its messages were read and their sender got the receipt.
 */

let ChatBubbles: typeof import('@components/chat/bubbles').default;

beforeAll(async() => {
  ChatBubbles = (await loadChatBubbles()).bubbles.default;
}, LOAD_CHAT_BUBBLES_TIMEOUT);

const PEER_ID = 2003;
const TOP_MESSAGE = 42;

// * a chat marked as unread, with a message come after the mark: its history is in the cache and fits the screen
async function openMarkedChat(isPreview: boolean) {
  const dialog = {_: 'dialog', pFlags: {unread_mark: true}, top_message: TOP_MESSAGE, unread_count: 1};

  const appMessagesManager: {[method: string]: any} = {
    getDialogOnly: vi.fn(async() => dialog),
    getReadMaxIdIfUnread: vi.fn(async() => 0),
    markDialogUnread: vi.fn(),
    readHistory: vi.fn()
  };
  const managers = {
    appMessagesManager,
    apiFileManager: {setQueueId: noop},
    acknowledged: {appProfileManager: {getPeerSettings: async() => ({cached: false, result: Promise.resolve()})}}
  };

  const harness: any = Object.assign(Object.create(ChatBubbles.prototype), {
    chat: {
      type: ChatType.Chat,
      peerId: PEER_ID,
      animationGroup: 'chat',
      appImManager: {getChatSavedPosition: noop, chats: []},
      getHistoryStorage: () => ({maxId: TOP_MESSAGE}),
      getHistoryMaxId: () => TOP_MESSAGE,
      getDialogOrTopic: async() => dialog,
      getMessage: () => ({}),
      isPinnedMessagesNeeded: () => false,
      onChangePeer: async() => {},
      prepareFinishPeerChange: async() => noop,
      revealPreparedBackground: noop,
      dispatchEvent: noop,
      isPreview
    },
    managers,
    log: makeChatLogMock(),
    setPeerTempId: 0,
    followStack: [],
    unreaded: new Map(),
    dateMessages: {},
    chatInner: document.createElement('div'),
    container: document.createElement('div'),
    scrollable: {loadedAll: {bottom: true}, replaceChildren: noop, setScrollPositionSilently: noop, updateThumb: noop, onScroll: noop},
    getHistory1: async(...args: any[]) => {
      args[6]?.();
      return {promise: Promise.resolve(), cached: true, waitPromise: Promise.resolve()};
    },
    getFirstScreen: noop,
    requestEphemeralHistory: noop,
    loadEphemeralHistory: async() => {},
    gradientUnion: {setInner: noop},
    preloader: {attach: noop, detach: noop},
    lazyLoadQueue: {lock: noop, unlock: noop},
    cleanup: noop,
    createChatInner: () => document.createElement('div'),
    destroyResizeObserver: noop,
    startHeldLadder: noop,
    onRenderScrollSet: noop,
    onScroll: noop,
    rememberLayout: noop,
    setFetchReactionsInterval: async() => {},
    setFetchHistoryInterval: async() => {},
    requestMissingPeerSettings: noop,
    refreshTestPeerNonContactState: noop,
    settleBotStart: noop
  });
  harness.chat.bubbles = harness;

  await (await harness.setPeer({peerId: PEER_ID, samePeer: false, sameSearch: false})).promise;
  // * the bottom reached is read next to the opening, not as a part of it
  await pause(0);
  return appMessagesManager;
}

test('a chat marked as unread is unmarked and read once it is opened', async() => {
  const appMessagesManager = await openMarkedChat(false);
  expect(appMessagesManager.markDialogUnread).toHaveBeenCalledWith({peerId: PEER_ID, monoforumThreadId: undefined, read: true});
  expect(appMessagesManager.readHistory).toHaveBeenCalledWith(expect.objectContaining({peerId: PEER_ID, maxId: TOP_MESSAGE}));
});

test('a preview of a chat marked as unread leaves the mark and reads nothing', async() => {
  const appMessagesManager = await openMarkedChat(true);
  expect(appMessagesManager.markDialogUnread).not.toHaveBeenCalled();
  expect(appMessagesManager.readHistory).not.toHaveBeenCalled();
});
