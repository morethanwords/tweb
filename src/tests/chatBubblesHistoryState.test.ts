// @vitest-environment ./src/tests/domEnv.ts
import {constructListeningChatBubbles, loadChatBubbles, makeChatLogMock} from '@/tests/helpers/chatBubbles';
import {createSignal} from 'solid-js';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {getMiddleware} from '@helpers/middleware';
import idleController from '@helpers/idleController';
import overlayCounter from '@helpers/overlayCounter';
import deferred from '@/tests/helpers/deferred';
import flushTimers from '@/tests/helpers/flushTimers';
import deferredPromise from '@helpers/cancellablePromise';
import pause from '@helpers/schedulers/pause';
import {ChatType} from '@components/chat/chatType';
import {BOT_START_PARAM, MESSAGE_ID_OFFSET} from '@appManagers/constants';
import createHistoryStorage from '@appManagers/utils/messages/createHistoryStorage';
import {makeFullMid} from '@appManagers/utils/messages/fullMid';
import '@helpers/peerIdPolyfill';

vi.mock('@hooks/useAutoDownloadSettings', () => ({default: () => ({})}));
vi.mock('@hooks/usePeerTranslation', () => ({default: (): undefined => undefined}));

const bubblelessOverride = vi.hoisted(() => ({value: undefined as boolean | undefined}));
vi.mock('@components/chat/agent/agentChat', async(importOriginal) => {
  const actual = await importOriginal<typeof import('@components/chat/agent/agentChat')>();
  return {
    ...actual,
    isBubblelessChat: (options: Parameters<typeof actual.isBubblelessChat>[0]) =>
      bubblelessOverride.value ?? actual.isBubblelessChat(options)
  };
});

const toastError = vi.hoisted(() => vi.fn());
vi.mock('@components/toastError', () => ({default: toastError}));

let ChatBubbles: typeof import('@components/chat/bubbles').default;
let Chat: typeof import('@components/chat/chat').default;

beforeAll(async() => {
  ChatBubbles = (await loadChatBubbles()).bubbles.default;
  Chat = (await import('@components/chat/chat')).default;
}, 120_000);

describe('an empty chat with a bot', () => {
  const PEER_ID = 5 as PeerId;

  async function open({profile, cached = false, type = ChatType.Chat}: {profile: Promise<any>, cached?: boolean, type?: ChatType}) {
    const rendered: string[] = [];
    const harness = Object.assign(Object.create(ChatBubbles.prototype), {
      log: makeChatLogMock(),
      scrollable: {loadedAll: {top: false, bottom: false}, onScroll: () => {}},
      chat: {peerId: PEER_ID, type, isBot: true, getHistoryStorage: () => ({count: 0})},
      bubbles: {},
      renderingMessages: new Set(),
      bubbleGroups: {itemsArr: []},
      sponsoredMessagesAvailable: [],
      loadEphemeralHistory: async() => {},
      updateGoDownVisibility: () => {},
      shouldShowBotforumNewTopic: () => false,
      getRenderedLength: () => 0,
      getMiddleware: () => () => true,
      managers: {acknowledged: {appProfileManager: {getProfile: async() => ({cached, result: profile})}}},
      generateLocalFirstMessage: async(service: boolean, fill?: (message: any) => void) => {
        const message = {service, peerId: PEER_ID, mid: 0};
        fill?.(message);
        return message;
      },
      // * as `safeRenderMessage` does it: what is drawn already under the same id keeps the new one out
      processLocalMessageRender: async(message: any) => {
        const fullMid = makeFullMid(message);
        if(harness.getBubble(fullMid)) return;
        const bubble = harness.bubbles[fullMid] = document.createElement('div');
        bubble.classList.toggle('service', message.service);
        bubble.textContent = message.service ? 'stub' : message.message;
        rendered.push(bubble.textContent);
      },
      destroyBubble: (bubble: HTMLElement) => {
        for(const fullMid in harness.bubbles) {
          if(harness.bubbles[fullMid] === bubble) delete harness.bubbles[fullMid];
        }
      }
    });

    // * the ends of an opened history, as `performHistoryResult` handles them
    await Promise.all([harness.setLoaded('top', true), harness.setLoaded('bottom', true)]);
    await harness.checkIfEmptyPlaceholderNeeded();
    return {
      rendered,
      shown: () => Object.values<HTMLElement>(harness.bubbles).map((bubble) => bubble.textContent)
    };
  }

  test('shows the description at once when the profile is here', async() => {
    const {rendered} = await open({profile: Promise.resolve({bot_info: {description: 'What I do'}}), cached: true});

    await pause(0);
    expect(rendered).toEqual(['What I do']);
  });

  test('shows the stub while the profile is on its way, and the description in its place', async() => {
    const profile = deferred<any>();
    const {shown} = await open({profile: profile.promise});
    expect(shown()).toEqual(['stub']);

    profile.resolve({bot_info: {description: 'What I do'}});
    await pause(0);
    expect(shown()).toEqual(['What I do']);
  });

  test.each([ChatType.Scheduled, ChatType.Search])('keeps the stub of its own in a view that is not the chat itself (%s)', async(type) => {
    const {shown} = await open({profile: Promise.resolve({bot_info: {description: 'What I do'}}), cached: true, type});

    await pause(0);
    expect(shown()).toEqual(['stub']);
  });

  test('keeps the stub when the bot turns out to have no description', async() => {
    const {rendered} = await open({profile: Promise.resolve({bot_info: {}})});

    await pause(0);
    expect(rendered).toEqual(['stub']);
  });
});

test('a Mini App opened from the chat stops dictation before opening', async() => {
  const calls: string[] = [];
  const harness = Object.assign(Object.create(Chat.prototype), {
    peerId: 1,
    input: {stopDictationForHandOff: vi.fn(() => calls.push('stop'))},
    getMessageSendingParams: () => ({}),
    appImManager: {openWebApp: vi.fn(async() => calls.push('open'))}
  });
  await Chat.prototype.openWebApp.call(harness, {botId: 2});
  expect(calls).toEqual(['stop', 'open']);
});

describe('read observers in history vs non-history views', () => {
  test('a message behind the media viewer is read only if visible when the viewer closes', async() => {
    const {bubbles} = constructListeningChatBubbles(ChatBubbles, {
      type: ChatType.Chat, peerId: 7, isPreview: false, isCovered: false, isMainChat: false,
      threadId: undefined, monoforumThreadId: undefined,
      container: document.createElement('div'), log: makeChatLogMock()
    });
    const readHistory = vi.fn(async() => {});
    bubbles.managers = {appMessagesManager: {readHistory}};
    const target = document.createElement('div');
    const reobserve = vi.spyOn(bubbles.observer, 'reobserve');
    const wasIdle = idleController.isIdle;
    idleController.isIdle = false;
    onTestFinished(() => {
      idleController.isIdle = wasIdle;
      bubbles.destroy();
    });

    overlayCounter.isDarkOverlayActive = true;
    try {
      bubbles.setUnreadObserver('history', target, 10);
      bubbles.unreadedObserverCallback({target, isIntersecting: true});
      await pause(0);
      expect(readHistory).not.toHaveBeenCalled();
    } finally {
      overlayCounter.isDarkOverlayActive = false;
    }

    expect(reobserve).toHaveBeenCalledWith(target);
    bubbles.unreadedObserverCallback({target, isIntersecting: false});
    await pause(0);
    expect(readHistory).not.toHaveBeenCalled();
    bubbles.unreadedObserverCallback({target, isIntersecting: true});
    await pause(0);
    expect(readHistory).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({peerId: 7, maxId: 10}));
  });

  function renderUnread(type: ChatType) {
    const observe = vi.fn();
    const harness: any = Object.assign(Object.create(ChatBubbles.prototype), {
      chat: {type, peerId: -100, isPreview: false},
      observer: {observe},
      unreaded: new Map(),
      unreadedContent: new Map()
    });

    const bubble = document.createElement('div');
    harness.setUnreadObserver('history', bubble, 50);
    harness.setUnreadObserver('content', bubble, 50);
    return {harness, observe, bubble};
  }

  test.each([ChatType.Pinned, ChatType.Logs, ChatType.Search])('a list of %s messages is not watched to read them', (type) => {
    const {harness, observe} = renderUnread(type);
    expect(observe).not.toHaveBeenCalled();
    expect(harness.unreaded.size).toBe(0);
    expect(harness.unreadedContent.size).toBe(0);
  });

  test.each([ChatType.Chat, ChatType.Discussion])('the history (%s) is watched to read it', (type) => {
    const {harness, observe, bubble} = renderUnread(type);
    expect(observe).toHaveBeenCalledTimes(2);
    expect(harness.unreaded.get(bubble)).toBe(50);
    expect(harness.unreadedContent.get(bubble)).toBe(50);
  });
});

describe('chat close then open', () => {
  const toggleSidebar = vi.fn();

  beforeAll(() => {
    registerHotReloadGuard({appSidebarRight: {toggleSidebar} as any});
  });

  function makeHarness() {
    const background = deferred();
    const appImManager: any = {
      isSamePeer: (chat: {peerId: PeerId}, options: {peerId: PeerId}) => (chat.peerId || 0) === (options.peerId || 0),
      dispatchEvent: vi.fn()
    };
    const harness: any = Object.assign(Object.create(Chat.prototype), {
      peerId: 10,
      inited: true,
      init: null,
      appImManager,
      peerIdSignal: [() => harness.peerId, vi.fn()],
      middlewareHelper: getMiddleware(),
      excludeParts: {sharedMedia: true},
      managers: {appMessagesManager: {toggleHistoryKeySubscription: vi.fn()}},
      publishBackground: vi.fn(() => background.promise),
      cleanup: vi.fn(),
      bubbles: {setPeer: vi.fn(() => Promise.resolve({cached: true, promise: Promise.resolve()}))}
    });
    appImManager.chat = harness;

    return {harness, appImManager, background};
  }

  test('a chat closed takes its parts away once the default background is up', async() => {
    const {harness, appImManager, background} = makeHarness();
    harness.setPeer({peerId: 0});
    expect(harness.cleanup).not.toHaveBeenCalled();

    background.resolve();
    await pause(0);
    expect(harness.cleanup).toHaveBeenCalledWith(true);
    expect(harness.bubbles.setPeer).toHaveBeenCalledWith({peerId: 0, samePeer: false, sameSearch: false});
    expect(appImManager.dispatchEvent).toHaveBeenCalledWith('peer_changed', harness);
  });

  test('a chat opened before the default background is up is not closed by it', async() => {
    const {harness, appImManager, background} = makeHarness();
    harness.setPeer({peerId: 0});
    harness.setPeer({peerId: 20});
    expect(harness.bubbles.setPeer).toHaveBeenCalledTimes(1);
    expect(harness.bubbles.setPeer).toHaveBeenLastCalledWith(expect.objectContaining({peerId: 20}));

    background.resolve();
    await pause(0);
    expect(harness.peerId).toBe(20);
    expect(harness.bubbles.setPeer).toHaveBeenCalledTimes(1);
    expect(harness.cleanup).not.toHaveBeenCalled();
    expect(appImManager.dispatchEvent).not.toHaveBeenCalledWith('peer_changed', harness);
  });
});

describe('a chat whose opening did not finish, gone to again', () => {
  const B = {peerId: 20 as PeerId, type: ChatType.Chat};

  function makeHarness() {
    const openings: ReturnType<typeof deferred<{cached: boolean, promise: Promise<void>}>>[] = [];
    const harness: any = Object.assign(Object.create(Chat.prototype), {
      peerId: 10,
      type: ChatType.Chat,
      inited: true,
      peerChanged: true,
      log: Object.assign(makeChatLogMock(), {setPrefix: vi.fn()}),
      appImManager: {
        isSamePeer: (chat: {peerId: PeerId}, options: {peerId: PeerId}) => chat.peerId === options.peerId,
        dispatchEvent: vi.fn()
      },
      peerIdSignal: [() => harness.peerId, vi.fn()],
      middlewareHelper: getMiddleware(),
      excludeParts: {sharedMedia: true},
      managers: {appMessagesManager: {toggleHistoryKeySubscription: vi.fn()}},
      handleBackgrounds: vi.fn(),
      cleanup: vi.fn(),
      bubbles: {
        finishPeerChange: vi.fn(),
        setPeer: vi.fn(() => {
          const opening = deferred<{cached: boolean, promise: Promise<void>}>();
          openings.push(opening);
          return opening.promise;
        })
      }
    });

    const goToB = () => {
      const going: Promise<unknown> | undefined = harness.setPeer({...B});
      going?.catch(() => {});
    };
    const opensAnew = () => harness.bubbles.setPeer.mock.calls.map(([{samePeer}]: [{samePeer: boolean}]) => !samePeer);
    return {harness, openings, goToB, opensAnew};
  }

  afterEach(() => void vi.restoreAllMocks());

  test('failed: it is opened anew, and its parts are put up', async() => {
    const {harness, openings, goToB, opensAnew} = makeHarness();
    goToB();
    openings[0].reject(new Error('the first screen failed'));
    await pause(0);
    goToB();
    expect(opensAnew()).toEqual([true, true]);

    (await harness.prepareFinishPeerChange({peerId: B.peerId, middleware: () => true}))();
    expect(harness.cleanup).toHaveBeenCalledOnce();
  });

  test('failed with the parts made ready but not put up: it is opened anew', async() => {
    const {harness, openings, goToB, opensAnew} = makeHarness();
    goToB();
    await harness.prepareFinishPeerChange({peerId: B.peerId, middleware: () => true});
    openings[0].reject(new Error('the first screen failed'));
    await pause(0);
    goToB();
    expect(opensAnew()).toEqual([true, true]);
  });

  test('stuck making its parts ready, the last chat\'s taken away already: it is opened anew', async() => {
    const {harness, goToB, opensAnew, openings} = makeHarness();
    harness.input = {finishPeerChange: () => new Promise(() => {})};
    goToB();
    void harness.finishPeerChange({peerId: B.peerId, middleware: () => true});
    expect(harness.cleanup).toHaveBeenCalledOnce();
    openings[0].reject(new Error('the first screen failed'));
    await pause(0);
    goToB();
    expect(opensAnew()).toEqual([true, true]);
  });

  test('on its way: it goes on, and is opened anew only once it is stuck', () => {
    const {goToB, opensAnew} = makeHarness();
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    goToB();
    goToB();
    expect(opensAnew()).toEqual([true]);
    clock.mockReturnValue(now + 60_000);
    goToB();
    expect(opensAnew()).toEqual([true, true]);
  });

  test('opened after all: going to it again does not open it anew', async() => {
    const {harness, openings, goToB, opensAnew} = makeHarness();
    goToB();
    (await harness.prepareFinishPeerChange({peerId: B.peerId, middleware: () => true}))();
    openings[0].resolve({cached: true, promise: Promise.resolve()});
    await pause(0);
    goToB();
    expect(opensAnew()).toEqual([true, false]);
  });
});

describe('chat history load retry', () => {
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
});

describe('chat history reload in history vs non-history chats', () => {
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
      scrollable: {checkForTriggers: vi.fn(), loadedAll: {}},
      updateScrolledDown: vi.fn(),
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
});

describe('a message that comes while the open chat, scrolled to its end, is read anew', () => {
  const PEER_ID = -100;

  function openChat() {
    const {bubbles, listeners} = constructListeningChatBubbles(ChatBubbles, {
      type: ChatType.Chat,
      peerId: PEER_ID,
      container: document.createElement('div'),
      log: makeChatLogMock(),
      threadId: undefined,
      monoforumThreadId: undefined,
      savedReaction: undefined,
      setPeerPromise: undefined,
      _isLikeGroup: () => new Promise(() => {}) // the chat is still being read anew
    });
    Object.assign(bubbles, {
      scrolledDown: false,
      getBubble: (): undefined => undefined,
      renderGroupedItem: (): undefined => undefined,
      updateHasMessages: vi.fn(),
      performHistoryResult: vi.fn(async() => {})
    });
    bubbles.scrollable.loadedAll.bottom = true;

    const receive = () => listeners.history_multiappend({_: 'message', peerId: PEER_ID, mid: 900, pFlags: {}});
    const flush = (details: object) => listeners.peer_history_flush?.({peerId: PEER_ID, ...details});
    const clearState = () => listeners.state_cleared();
    return {bubbles, receive, flush, clearState};
  }

  test('is not put right under the last message known before the gap', () => {
    const {bubbles, receive, flush} = openChat();
    flush({isReloading: true});
    receive();
    expect(bubbles.performHistoryResult).not.toHaveBeenCalled();
  });

  test('is not put there either when all the chats are read anew', () => {
    const {bubbles, receive, clearState} = openChat();
    clearState();
    receive();
    expect(bubbles.performHistoryResult).not.toHaveBeenCalled();
  });

  test.each([
    ['nothing was flushed', undefined],
    ['the history was only cleared', {}],
    ['another chat is read anew', {isReloading: true, peerId: -200}]
  ])('is put at the end as ever when %s', (_, details) => {
    const {bubbles, receive, flush} = openChat();
    if(details) flush(details);
    receive();
    expect(bubbles.performHistoryResult).toHaveBeenCalledTimes(1);
  });
});

describe('a page of the history that goes in below the first unread message', () => {
  async function load(isHistoryPage: boolean) {
    let distanceToEnd = 0;
    const container = document.createElement('div'), chatContainer = document.createElement('div');
    const harness: any = Object.assign(Object.create(ChatBubbles.prototype), {
      log: makeChatLogMock(),
      chat: {type: ChatType.Chat, peerId: 10, container: chatContainer, getMessage: (mid: number) => ({_: 'message', pFlags: {}, peerId: 10, mid})},
      container,
      chatInner: document.createElement('div'),
      changedMids: new Map(),
      ephemeralHistoryLoaded: true,
      batchProcessor: {},
      scrolledDown: false,
      scrollable: {loadedAll: {top: true, bottom: false}, getDistanceToEnd: () => distanceToEnd},
      getMiddleware: () => () => true,
      getMessageAsItIsNow: (message: any) => message,
      setLoaded: async(side: 'top' | 'bottom', value: boolean) => {
        harness.scrollable.loadedAll[side] = value;
      },
      safeRenderMessage: async() => {
        // * a scroll that ends while the page is on its way into the list
        harness.updateScrolledDown();
        await pause(0);
        distanceToEnd = 600;
      },
      checkIfEmptyPlaceholderNeeded: (): void => undefined
    });
    await harness.performHistoryResult({history: [2], isEnd: {top: true, bottom: true}}, false, isHistoryPage);
    return {harness, isButtonShown: chatContainer.classList.contains('is-go-down-visible')};
  }

  test('leaves the chat above its end, whatever was measured while the page was on its way', async() => {
    const {harness, isButtonShown} = await load(true);
    expect(harness.scrolledDown).toBe(false);
    expect(isButtonShown).toBe(true);
  });

  test('is told from a new message, which the chat at its end goes on to follow', async() => {
    const {harness} = await load(false);
    expect(harness.scrolledDown).toBe(true);
  });
});

describe('chat unread delimiter', () => {
  const peerId = -10 as PeerId;
  const readMaxId = MESSAGE_ID_OFFSET + 4;
  const maxId = MESSAGE_ID_OFFSET + 8;
  const unreadMid = MESSAGE_ID_OFFSET + 5;

  function makeHarness() {
    let current = true;
    const bubble = document.createElement('div');
    const historyStorage: {type: string, readMaxId: number | undefined, maxId: number} = {type: 'history', readMaxId, maxId};
    const getReadMaxIdIfUnread = vi.fn(async() => readMaxId);
    const harness = Object.assign(Object.create(ChatBubbles.prototype), {
      chat: {
        peerId,
        type: ChatType.Chat,
        historyStorage,
        getHistoryMaxId: () => historyStorage.maxId,
        getMessageByPeer: vi.fn(() => ({pFlags: {out: false}}))
      },
      managers: {appMessagesManager: {getReadMaxIdIfUnread}},
      getMiddleware: () => () => current,
      findFirstUnreadFullMid: vi.fn(() => makeFullMid(peerId, unreadMid)),
      getBubble: vi.fn(() => bubble)
    });
    return {harness, bubble, historyStorage, getReadMaxIdIfUnread, cancel: () => {current = false;}};
  }

  test.each([
    {cursor: readMaxId, out: false, expected: true},
    {cursor: maxId, out: false, expected: false},
    {cursor: maxId + 1, out: false, expected: false},
    {cursor: readMaxId, out: undefined, expected: true}
  ])('uses the mirrored root cursor with the manager semantics: %s', async({cursor, out, expected}) => {
    const {harness, bubble, historyStorage, getReadMaxIdIfUnread} = makeHarness();
    historyStorage.readMaxId = cursor;
    harness.chat.getMessageByPeer.mockReturnValue(out === undefined ? undefined : {pFlags: {out}});
    await harness.setUnreadDelimiter();
    expect(getReadMaxIdIfUnread).not.toHaveBeenCalled();
    expect(bubble.classList.contains('is-first-unread')).toBe(expected);
    if(expected) expect(harness.findFirstUnreadFullMid).toHaveBeenCalledExactlyOnceWith(cursor);
  });

  test.each([0, MESSAGE_ID_OFFSET])('asks the manager about a chat never read, which may be unread from its first message: %s', async(cursor) => {
    const {harness, bubble, historyStorage, getReadMaxIdIfUnread} = makeHarness();
    historyStorage.readMaxId = cursor;
    getReadMaxIdIfUnread.mockResolvedValue(cursor + 1);
    await harness.setUnreadDelimiter();
    expect(harness.findFirstUnreadFullMid).toHaveBeenCalledExactlyOnceWith(cursor + 1);
    expect(bubble.classList.contains('is-first-unread')).toBe(true);
  });

  test('asks the manager when the top message is an own one: there may be unread ones above it', async() => {
    const {harness, bubble, getReadMaxIdIfUnread} = makeHarness();
    harness.chat.getMessageByPeer.mockReturnValue({pFlags: {out: true}});
    await harness.setUnreadDelimiter();
    expect(getReadMaxIdIfUnread).toHaveBeenCalledExactlyOnceWith(peerId, undefined);
    expect(bubble.classList.contains('is-first-unread')).toBe(true);
  });

  test('uses the root history mirror for a forum without borrowing a topic cursor', async() => {
    const {harness, getReadMaxIdIfUnread} = makeHarness();
    harness.chat.isForum = true;
    await harness.setUnreadDelimiter();
    expect(getReadMaxIdIfUnread).not.toHaveBeenCalled();
    expect(harness.findFirstUnreadFullMid).toHaveBeenCalledExactlyOnceWith(readMaxId);
  });

  test.each([
    {type: ChatType.Discussion},
    {threadId: 40, isForum: true},
    {threadId: 40, isBotforum: true},
    {isMonoforum: true},
    {isMonoforum: true, canManageDirectMessages: true, monoforumThreadId: 50}
  ])('keeps the manager cursor for scopes outside an ordinary root: %s', async(scope) => {
    const {harness, getReadMaxIdIfUnread} = makeHarness();
    Object.assign(harness.chat, scope);
    await harness.setUnreadDelimiter();
    expect(getReadMaxIdIfUnread).toHaveBeenCalledExactlyOnceWith(peerId, harness.chat.threadId || harness.chat.monoforumThreadId);
  });

  test.each([
    {readMaxId: undefined},
    {maxId: undefined},
    {readMaxId: NaN},
    {maxId: NaN},
    {type: 'search'},
    {searchHistory: {}}
  ])('falls back when the mirrored root history is incomplete or filtered: %s', async(state) => {
    const {harness, historyStorage, getReadMaxIdIfUnread} = makeHarness();
    Object.assign(historyStorage, state);
    await harness.setUnreadDelimiter();
    expect(getReadMaxIdIfUnread).toHaveBeenCalledExactlyOnceWith(peerId, undefined);
  });

  test('reads a cursor advanced during preparation instead of reusing an earlier unread snapshot', async() => {
    const {harness, historyStorage, getReadMaxIdIfUnread} = makeHarness();
    historyStorage.readMaxId = maxId;
    await harness.setUnreadDelimiter();
    expect(harness.findFirstUnreadFullMid).not.toHaveBeenCalled();
    expect(getReadMaxIdIfUnread).not.toHaveBeenCalled();
  });

  test('asks the manager when the page has not received a history mirror', async() => {
    const {harness, getReadMaxIdIfUnread} = makeHarness();
    harness.chat.historyStorage = undefined;
    await harness.setUnreadDelimiter();
    expect(getReadMaxIdIfUnread).toHaveBeenCalledExactlyOnceWith(peerId, undefined);
  });

  test('keeps an aggregated monoforum view free of a per-thread unread divider', async() => {
    const {harness, getReadMaxIdIfUnread} = makeHarness();
    Object.assign(harness.chat, {isMonoforum: true, canManageDirectMessages: true});
    await harness.setUnreadDelimiter();
    expect(harness.findFirstUnreadFullMid).not.toHaveBeenCalled();
    expect(getReadMaxIdIfUnread).not.toHaveBeenCalled();
  });

  test('does not attach a divider when a fallback reply arrives after the chat changed', async() => {
    const {harness, bubble, historyStorage, getReadMaxIdIfUnread, cancel} = makeHarness();
    historyStorage.readMaxId = undefined;
    const reply = deferredPromise<number>();
    getReadMaxIdIfUnread.mockReturnValue(reply);
    const pending = harness.setUnreadDelimiter();
    cancel();
    reply.resolve(readMaxId);
    await pending;
    expect(harness.findFirstUnreadFullMid).not.toHaveBeenCalled();
    expect(bubble.classList.contains('is-first-unread')).toBe(false);
  });

  test('does not decorate the top message when it is the only unread bubble', async() => {
    const {harness, bubble} = makeHarness();
    harness.findFirstUnreadFullMid.mockReturnValue(makeFullMid(peerId, maxId));
    await harness.setUnreadDelimiter();
    expect(harness.firstUnreadBubble).toBe(bubble);
    expect(harness.attachedUnreadBubble).toBe(true);
    expect(bubble.classList.contains('is-first-unread')).toBe(false);
  });
});

describe('chat padding agent room', () => {
  function makeHarness(roomTakes: () => number) {
    const writtenBefore: string[] = [];
    const paddingBottom = Object.assign(document.createElement('div'), {getAnimations: (): Animation[] => []});
    const scrollable = {container: document.createElement('div'), isScrolledToEnd: true, scrollPosition: 1000, setScrollPositionSilently: vi.fn()};
    const harness: any = Object.assign(Object.create(Chat.prototype), {
      chatPaddingTop: createSignal(0),
      chatPaddingBottom: createSignal(0),
      chatInputSurplusPx: 0,
      chatInputKeyboardPx: 0,
      chatInputUnderPx: {keyboard: 0, emoticons: 0},
      pinnedFloatingHeightPx: 0,
      topbarBarsPx: 0,
      bottomRoomFinish: {},
      bubbles: {
        paddingBottom,
        scrollable,
        chatInner: document.createElement('div'),
        hasAgentAnswerRoom: () => true,
        followChatPadding: vi.fn((_animate: boolean) => {
          writtenBefore.push(paddingBottom.style.height);
          return roomTakes();
        })
      }
    });
    document.body.append(harness.bubbles.chatInner);
    harness.recomputePaddings();
    harness.bubbles.followChatPadding.mockClear();
    writtenBefore.length = 0;
    paddingBottom.style.removeProperty('height');

    return {harness, scrollable, writtenBefore};
  }

  afterEach(() => {
    document.body.replaceChildren();
  });

  test('the composer growing gives the room what it takes, in the padding\'s time, before the padding is written', () => {
    const {harness, writtenBefore} = makeHarness(() => -40);
    harness.updateChatInputHeight(40);
    expect(harness.bubbles.followChatPadding).toHaveBeenCalledTimes(1);
    expect(harness.bubbles.followChatPadding).toHaveBeenCalledWith(true);
    expect(writtenBefore).toEqual(['']);
  });

  test('the list is held at its end for as long as the padding grows, however late that begins', async() => {
    const {harness, scrollable} = makeHarness(() => 0);
    const isHeld = async() => {
      await pause(50);
      scrollable.setScrollPositionSilently.mockClear();
      await pause(100);
      return scrollable.setScrollPositionSilently.mock.calls.length > 0;
    };
    let growing: object[] = [{}];
    harness.bubbles.paddingBottom.getAnimations = () => growing;
    harness.updateChatInputHeight(48);
    await pause(300);
    expect(await isHeld()).toBe(true);
    growing = [];
    expect(await isHeld()).toBe(false);
  });

  test('a padding that does not change asks nothing of the room', () => {
    const {harness} = makeHarness(() => 0);
    harness.recomputePaddings();
    expect(harness.bubbles.followChatPadding).not.toHaveBeenCalled();
  });

  test('a bot keyboard taken by the room leaves the list at its end where it is on the screen', () => {
    const {harness, scrollable} = makeHarness(() => -120);
    harness.setChatInputKeyboardHeight(120, 200);
    expect(harness.bubbles.followChatPadding).toHaveBeenCalledWith(false);
    expect(scrollable.setScrollPositionSilently).toHaveBeenCalledWith(1000);
  });

  test('a bot keyboard going gives the room back, and the list stays where it is', () => {
    const {harness, scrollable} = makeHarness(() => -120);
    harness.setChatInputKeyboardHeight(120);
    harness.bubbles.followChatPadding.mockImplementation(() => 120);
    scrollable.setScrollPositionSilently.mockClear();
    harness.setChatInputKeyboardHeight(0);
    expect(scrollable.setScrollPositionSilently).toHaveBeenCalledWith(1000);
  });
});

describe('chat bubble mode while opening', () => {
  const POSITION = {mids: [3, 2, 1], top: 120};

  afterEach(() => {
    bubblelessOverride.value = undefined;
  });

  function makeHarness() {
    bubblelessOverride.value = false;
    const harness: any = Object.assign(Object.create(Chat.prototype), {
      peerId: 10,
      type: 'chat',
      isBubbleless: false,
      destroyMiddlewareHelper: getMiddleware(),
      publishBackground: vi.fn(),
      bubbles: {
        getScrollPosition: vi.fn(() => POSITION),
        updateMessageAvatarsClass: vi.fn(),
        reload: vi.fn()
      }
    });

    const open = () => {
      const opening = deferred<void>();
      const promise = harness.setPeerPromise = opening.promise.finally(() => {
        if(harness.setPeerPromise === promise) harness.setPeerPromise = null;
      });
      harness.setPeerPromiseOpens = true;
      return opening;
    };

    return {harness, open};
  }

  test('a switch with no opening on its way renders the chat anew at once, where it is read', () => {
    const {harness} = makeHarness();
    bubblelessOverride.value = true;
    harness.updateBubbleless();
    expect(harness.bubbles.reload).toHaveBeenCalledTimes(1);
    expect(harness.bubbles.reload).toHaveBeenCalledWith(POSITION);
    expect(harness.isBubbleless).toBe(true);
  });

  test('a switch while the chat opens renders it anew once the opening is over, once', async() => {
    const {harness, open} = makeHarness();
    const opening = open();
    bubblelessOverride.value = true;
    harness.updateBubbleless();
    harness.updateBubbleless();
    expect(harness.bubbles.reload).not.toHaveBeenCalled();
    expect(harness.isBubbleless).toBe(false);

    opening.resolve();
    await Promise.resolve();
    await flushTimers(1);
    expect(harness.bubbles.reload).toHaveBeenCalledTimes(1);
    expect(harness.bubbles.reload).toHaveBeenCalledWith(POSITION);
    expect(harness.isBubbleless).toBe(true);
  });

  test('switched there and back while the chat opens, it is not rendered anew', async() => {
    const {harness, open} = makeHarness();
    const opening = open();
    bubblelessOverride.value = true;
    harness.updateBubbleless();
    bubblelessOverride.value = false;
    harness.updateBubbleless();

    opening.resolve();
    await flushTimers(1);
    expect(harness.bubbles.reload).not.toHaveBeenCalled();
  });

  test('destroyed while it opens, it is not rendered anew once the opening is over', async() => {
    const {harness, open} = makeHarness();
    const opening = open();
    bubblelessOverride.value = true;
    harness.updateBubbleless();
    harness.destroyMiddlewareHelper.destroy();
    harness.bubbles = undefined;

    opening.resolve();
    await Promise.resolve();
    await flushTimers(1);
    expect(harness.isBubbleless).toBe(false);
  });

  test('a jump within the open chat is waited for too: the chat is rendered anew where the jump landed', async() => {
    const {harness, open} = makeHarness();
    const jump = open();
    harness.setPeerPromiseOpens = false;
    bubblelessOverride.value = true;
    harness.updateBubbleless();
    expect(harness.bubbles.reload).not.toHaveBeenCalled();

    const landed = {mids: [9, 8], top: 40};
    harness.bubbles.getScrollPosition.mockReturnValue(landed);
    jump.resolve();
    await Promise.resolve();
    await flushTimers(1);
    expect(harness.bubbles.reload).toHaveBeenCalledTimes(1);
    expect(harness.bubbles.reload).toHaveBeenCalledWith(landed);
  });
});

describe('bot start param', () => {
  const botId = 100 as PeerId;

  beforeEach(() => {
    toastError.mockClear();
  });

  function isStartButtonNeeded(options: {count: number | null, mids?: number[], hasDialog?: boolean, isBlocked?: boolean}) {
    const historyStorage = createHistoryStorage(`history_${botId}`);
    historyStorage.count = options.count;
    options.mids?.forEach((mid) => historyStorage.history.push(mid));

    const harness = Object.assign(Object.create(Chat.prototype), {
      peerId: botId,
      managers: {
        appPeersManager: {
          isBot: () => Promise.resolve(true),
          isBotforum: () => Promise.resolve(false)
        },
        appMessagesManager: {
          getDialogOnly: () => Promise.resolve(options.hasDialog ? {} : undefined)
        },
        appProfileManager: {
          isCachedUserBlocked: () => Promise.resolve(!!options.isBlocked)
        }
      },
      getHistoryStorage: () => historyStorage
    });

    return (Chat.prototype.isStartButtonNeeded as () => Promise<boolean>).call(harness);
  }

  async function forceStartParam(
    startParam: string | undefined,
    isStartButtonNeeded: boolean,
    options: {startAtOnce?: boolean, isUserBlocked?: boolean, isBot?: boolean, blocked?: Promise<boolean>} = {}
  ) {
    const input = {
      startParam,
      startBot: vi.fn(),
      center: vi.fn(),
      setStartParam: vi.fn((value?: string) => {
        input.startParam = value;
      })
    };
    const isUserBlocked = vi.fn(() => options.blocked ?? Promise.resolve(!!options.isUserBlocked));
    const harness = Object.assign(Object.create(ChatBubbles.prototype), {
      chat: {
        peerId: botId,
        isBot: options.isBot ?? true,
        input,
        isUserBlocked: !!options.isUserBlocked,
        isStartButtonNeeded: () => Promise.resolve(isStartButtonNeeded)
      },
      managers: {appProfileManager: {isUserBlocked}}
    });

    (ChatBubbles.prototype as any).settleBotStart.call(harness, () => true, options.startAtOnce);
    await new Promise((resolve) => setTimeout(resolve));
    return Object.assign(input, {isUserBlocked});
  }

  describe('whether a bot chat needs the START button', () => {
    test('not while the history is still loading', async() => {
      expect(await isStartButtonNeeded({count: null})).toBe(false);
    });

    test('once the server has answered the history as empty', async() => {
      expect(await isStartButtonNeeded({count: 0})).toBe(true);
    });

    test('not when the chat has messages', async() => {
      expect(await isStartButtonNeeded({count: 1, mids: [1]})).toBe(false);
      expect(await isStartButtonNeeded({count: null, hasDialog: true})).toBe(false);
    });

    test('always for a blocked bot', async() => {
      expect(await isStartButtonNeeded({count: 1, mids: [1], hasDialog: true, isBlocked: true})).toBe(true);
    });
  });

  describe('settling the START button once the history has loaded', () => {
    test('shows it for a chat that turned out empty', async() => {
      const input = await forceStartParam(undefined, true);

      expect(input.startParam).toBe(BOT_START_PARAM);
      expect(input.startBot).not.toHaveBeenCalled();
    });

    test('leaves the input alone for a chat with messages', async() => {
      const input = await forceStartParam(undefined, false);

      expect(input.startParam).toBeUndefined();
      expect(input.startBot).not.toHaveBeenCalled();
    });

    test('drops START instead of sending /start once the chat has messages', async() => {
      const input = await forceStartParam(BOT_START_PARAM, false);

      expect(input.startParam).toBeUndefined();
      expect(input.startBot).not.toHaveBeenCalled();
    });

    test('keeps START for a chat that is still empty', async() => {
      const input = await forceStartParam(BOT_START_PARAM, true);

      expect(input.startParam).toBe(BOT_START_PARAM);
      expect(input.startBot).not.toHaveBeenCalled();
    });

    test('starts the bot at once with a start parameter from a link when the chat has messages', async() => {
      const input = await forceStartParam('xyz', false);

      expect(input.startBot).toHaveBeenCalledOnce();
      expect(input.startParam).toBe('xyz');
    });

    test('shows START with a start parameter from a link when the chat is empty, and waits for a tap', async() => {
      const input = await forceStartParam('xyz', true);

      expect(input.startBot).not.toHaveBeenCalled();
      expect(input.startParam).toBe('xyz');
      expect(input.center).toHaveBeenCalled();
    });

    test('starts the bot at once from a link to the empty chat that is already open', async() => {
      const input = await forceStartParam('xyz', true, {startAtOnce: true});

      expect(input.startBot).toHaveBeenCalledOnce();
    });

    test('leaves a blocked bot to the START tap even for a link to the open chat', async() => {
      const input = await forceStartParam('xyz', true, {startAtOnce: true, isUserBlocked: true});

      expect(input.startBot).not.toHaveBeenCalled();
      expect(input.startParam).toBe('xyz');
    });

    test('leaves a chat that is not a bot alone', async() => {
      const input = await forceStartParam('xyz', false, {startAtOnce: true, isBot: false});

      expect(input.startBot).not.toHaveBeenCalled();
      expect(input.setStartParam).not.toHaveBeenCalled();
    });

    test('leaves a bot its profile shows blocked to the START tap, though the chat did not know it as it opened', async() => {
      const input = await forceStartParam('xyz', false, {blocked: Promise.resolve(true)});

      expect(input.startBot).not.toHaveBeenCalled();
      expect(input.startParam).toBe('xyz');
      expect(input.center).toHaveBeenCalled();
      expect(input.isUserBlocked).toHaveBeenCalledWith(botId.toUserId());
    });

    test('sends nothing when the bot\'s profile does not come, and says the start failed', async() => {
      const error = {type: 'NETWORK_ERROR'};
      const input = await forceStartParam('xyz', false, {blocked: Promise.reject(error)});

      expect(input.startBot).not.toHaveBeenCalled();
      expect(input.startParam).toBeUndefined();
      expect(toastError).toHaveBeenCalledWith(error, expect.any(String));
    });

    test('leaves the parameter to the START an empty chat shows when the bot\'s profile does not come', async() => {
      const input = await forceStartParam('xyz', true, {startAtOnce: true, blocked: Promise.reject({type: 'NETWORK_ERROR'})});

      expect(input.startBot).not.toHaveBeenCalled();
      expect(input.startParam).toBe('xyz');
      expect(input.center).toHaveBeenCalled();
    });

    test('asks nothing of the profile without a parameter from a link', async() => {
      const input = await forceStartParam(BOT_START_PARAM, true);

      expect(input.isUserBlocked).not.toHaveBeenCalled();
    });

    test('never sends /start for the START marker, even in the open chat', async() => {
      const input = await forceStartParam(BOT_START_PARAM, true, {startAtOnce: true});

      expect(input.startBot).not.toHaveBeenCalled();
      expect(input.startParam).toBe(BOT_START_PARAM);
    });
  });
});
