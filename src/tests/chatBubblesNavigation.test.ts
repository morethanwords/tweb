// @vitest-environment ./src/tests/domEnv.ts
import {constructChatBubbles, loadChatBubbles, LOAD_CHAT_BUBBLES_TIMEOUT, makeChatLogMock, makeMessageBubble, useMockAppMediaViewer} from '@/tests/helpers/chatBubbles';
import '@helpers/peerIdPolyfill';
import {appendPeerName} from '@/tests/helpers/messageBubble';
import outputPeer from '@/tests/helpers/outputPeer';
import deferred from '@/tests/helpers/deferred';
import deferredPromise from '@helpers/cancellablePromise';
import liteMode from '@helpers/liteMode';
import {getMiddleware} from '@helpers/middleware';
import {SliceEnd} from '@helpers/slicedArray';
import noop from '@helpers/noop';
import pause from '@helpers/schedulers/pause';
import windowSize from '@helpers/windowSize';
import {FullMid, makeFullMid, splitFullMid} from '@appManagers/utils/messages/fullMid';
import createHistoryStorage from '@appManagers/utils/messages/createHistoryStorage';
import {EPHEMERAL_MESSAGE_ID_OFFSET, NULL_PEER_ID} from '@appManagers/constants';
import {ChatType} from '@components/chat/chatType';
import type {TextHighlightMatch} from '@helpers/dom/textHighlight';
import rootScope from '@lib/rootScope';
import apiManagerProxy from '@lib/apiManagerProxy';
import type {Message, MessageMedia, MessagesSponsoredMessages, PeerSettings, Photo} from '@layer';

let ChatBubbles: typeof import('@components/chat/bubbles').default;
let idleController: typeof import('@helpers/idleController').default;
let AppProfileManager: typeof import('@appManagers/appProfileManager').AppProfileManager;
let AppMessagesManager: typeof import('@appManagers/appMessagesManager').AppMessagesManager;

beforeAll(async() => {
  const loaded = await loadChatBubbles();
  ChatBubbles = loaded.bubbles.default;
  idleController = (await import('@helpers/idleController')).default;
  AppProfileManager = (await import('@appManagers/appProfileManager')).AppProfileManager;
  AppMessagesManager = (await import('@appManagers/appMessagesManager')).AppMessagesManager;
}, LOAD_CHAT_BUBBLES_TIMEOUT);

const offerDiceStake = vi.hoisted(() => vi.fn(async() => true));
vi.mock('@components/chat/diceStake', () => ({default: offerDiceStake}));

describe('chat go-down', () => {
  describe('chat go-down follow stack', () => {
    const PEER_ID = (100 as ChatId).toPeerId(true);

    function makeBubble(mid: number, top?: number) {
      const bubble = makeMessageBubble(PEER_ID, mid);
      bubble.getBoundingClientRect = () => ({top} as DOMRect);
      return bubble;
    }

    function makeHarness({followed, rendered, onScreen}: {
      followed: number[],
      rendered: {[mid: number]: number},
      onScreen: (number | {mid: number, position?: number})[]
    }) {
      const setMessageId = vi.fn();
      const bubbles: {[fullMid: string]: HTMLElement} = {};
      for(const mid in rendered) {
        bubbles[makeFullMid(PEER_ID, +mid)] = makeBubble(+mid, rendered[mid]);
      }

      const items = new Map<typeof onScreen[0], {element: HTMLElement}>();
      const elements = new Map<HTMLElement, {timelineKey: {position: number}}>();
      for(const bubble of onScreen) {
        const {mid, position} = typeof(bubble) === 'number' ? {mid: bubble, position: bubble} : bubble;
        const element = makeBubble(mid);
        items.set(bubble, {element});
        if(position !== undefined) elements.set(element, {timelineKey: {position}});
      }

      const harness: any = Object.assign(Object.create(ChatBubbles.prototype), {
        chat: {
          peerId: PEER_ID,
          getMessage: (fullMid: FullMid) => ({_: 'message', ...splitFullMid(fullMid)}),
          setMessageId
        },
        middlewareHelper: getMiddleware(),
        followStack: followed.map((mid) => makeFullMid(PEER_ID, mid)),
        bubbles,
        getViewportSlice: () => ({visible: onScreen.map((bubble) => ({element: items.get(bubble)?.element ?? makeBubble(-1)}))}),
        bubbleGroups: {getItemByBubble: (element: HTMLElement) => elements.get(element)}
      });

      return {harness, setMessageId};
    }

    const below = () => windowSize.height - 10;
    const above = () => -100;

    test('goes back to a reply from before the group became a supergroup', async() => {
      const peerId = (50 as ChatId).toPeerId(true);
      const {harness, setMessageId} = makeHarness({followed: [], rendered: {}, onScreen: [19, 20]});
      harness.followStack.push(makeFullMid(peerId, 50));
      await harness.onGoDownClick();
      expect(setMessageId).toHaveBeenCalledWith({lastMsgId: 50, lastMsgPeerId: peerId});
    });

    test('a reply still below is gone back to', async() => {
      const {harness, setMessageId} = makeHarness({followed: [50], rendered: {50: below()}, onScreen: [48, 49]});
      await harness.onGoDownClick();
      expect(setMessageId).toHaveBeenCalledWith(expect.objectContaining({lastMsgId: 50}));
    });

    test('a reply scrolled past: the press goes down to the end', async() => {
      const {harness, setMessageId} = makeHarness({followed: [50], rendered: {50: above()}, onScreen: [59, 60]});
      await harness.onGoDownClick();
      expect(setMessageId).toHaveBeenCalledTimes(1);
      expect(setMessageId).toHaveBeenCalledWith();
      expect(harness.followStack).toEqual([]);
    });

    test('of two replies the one still below is gone back to', async() => {
      const {harness, setMessageId} = makeHarness({followed: [50, 70], rendered: {50: above(), 70: below()}, onScreen: [68, 69]});
      await harness.onGoDownClick();
      expect(setMessageId).toHaveBeenCalledWith(expect.objectContaining({lastMsgId: 70}));
    });

    test('a reply not rendered, newer than the screen (the list jumped to stands above it), is gone back to', async() => {
      const {harness, setMessageId} = makeHarness({followed: [50], rendered: {}, onScreen: [19, 20]});
      await harness.onGoDownClick();
      expect(setMessageId).toHaveBeenCalledWith(expect.objectContaining({lastMsgId: 50}));
    });

    test('a reply not rendered, older than the screen (sliced away above), is not gone back up to', async() => {
      const {harness, setMessageId} = makeHarness({followed: [50], rendered: {}, onScreen: [89, 90]});
      await harness.onGoDownClick();
      expect(setMessageId).toHaveBeenCalledWith();
    });

    test('an ephemeral message or an ad at the bottom of the screen is told by where it stands, not by its id', async() => {
      const {harness, setMessageId} = makeHarness({
        followed: [50],
        rendered: {},
        onScreen: [20, {mid: EPHEMERAL_MESSAGE_ID_OFFSET + 1, position: 20}, {mid: -1}]
      });
      await harness.onGoDownClick();
      expect(setMessageId).toHaveBeenCalledWith(expect.objectContaining({lastMsgId: 50}));
    });

    test('a screen of ephemeral messages only, past a reply sliced away above: down is the end', async() => {
      const {harness, setMessageId} = makeHarness({
        followed: [50],
        rendered: {},
        onScreen: [{mid: EPHEMERAL_MESSAGE_ID_OFFSET + 1, position: 90}, {mid: EPHEMERAL_MESSAGE_ID_OFFSET + 2, position: 90}]
      });
      await harness.onGoDownClick();
      expect(setMessageId).toHaveBeenCalledWith();
    });

    test('nothing followed back to: down is the end', async() => {
      const {harness, setMessageId} = makeHarness({followed: [], rendered: {}, onScreen: [20]});
      await harness.onGoDownClick();
      expect(setMessageId).toHaveBeenCalledWith();
    });
  });

  describe('chat go-down unread', () => {
    const PEER_ID = 10;
    const VIEWPORT_BOTTOM = 800;
    const BUBBLE_HEIGHT = 100;

    function makeHarness({rendered, firstOnScreen, anchor}: {
      rendered: number[],
      firstOnScreen: number,
      anchor?: number
    }) {
      let scrolledTo = rendered.indexOf(firstOnScreen);
      const bubbles: {[fullMid: string]: HTMLElement} = {};
      const elements = new Map<HTMLElement, {timelineKey: {position: number}}>();
      rendered.forEach((mid, idx) => {
        const bubble = makeMessageBubble(PEER_ID, mid);
        bubble.getBoundingClientRect = () => ({top: (idx - scrolledTo) * BUBBLE_HEIGHT + BUBBLE_HEIGHT / 2} as DOMRect);
        bubbles[makeFullMid(PEER_ID, mid)] = bubble;
        elements.set(bubble, {timelineKey: {position: mid}});
      });

      const getBubbleByMid = (mid: number) => bubbles[makeFullMid(PEER_ID, mid)];
      const onScreen = () => rendered.filter((mid) => {
        const {top} = getBubbleByMid(mid).getBoundingClientRect();
        return top >= 0 && top < VIEWPORT_BOTTOM;
      });

      const harness: any = Object.assign(Object.create(ChatBubbles.prototype), {
        chat: {
          bubblesViewport: {getBoundingClientRect: () => ({bottom: VIEWPORT_BOTTOM} as DOMRect)}
        },
        bubbles,
        firstUnreadBubble: null as HTMLElement | null,
        attachedUnreadBubble: anchor !== undefined,
        firstUnreadFullMid: anchor !== undefined ? makeFullMid(PEER_ID, anchor) : undefined,
        getRenderedHistory: () => rendered.map((mid) => makeFullMid(PEER_ID, mid)),
        getViewportSlice: () => ({visible: onScreen().map((mid) => ({element: getBubbleByMid(mid)}))}),
        bubbleGroups: {getItemByBubble: (element: HTMLElement) => elements.get(element)},
        scrollToBubble: vi.fn((bubble: HTMLElement) => {
          scrolledTo = rendered.indexOf(+bubble.dataset.mid!);
          return Promise.resolve();
        })
      });

      const readMaxId = () => onScreen().pop();
      return {harness, readMaxId, getBubbleByMid};
    }

    test('the delimiter sliced away above the screen: down is the end, not the next screen', () => {
      const {harness, readMaxId} = makeHarness({rendered: [52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62], firstOnScreen: 52, anchor: 20});
      expect(readMaxId()).toBe(59);
      expect(harness.shouldJumpToEndInsteadOfUnread(readMaxId())).toBe(true);
    });

    test('the delimiter sliced away below the screen (scrolled up past it): the press goes back down to it first', () => {
      const {harness, readMaxId} = makeHarness({rendered: [30, 31, 32, 33, 34, 35, 36, 37, 38, 39], firstOnScreen: 30, anchor: 100});
      expect(harness.shouldJumpToEndInsteadOfUnread(readMaxId())).toBe(false);
    });

    test('the delimiter rendered again below the screen: it is the one gone to', () => {
      const {harness, readMaxId, getBubbleByMid} = makeHarness({rendered: [30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41], firstOnScreen: 30, anchor: 40});
      expect(harness.shouldJumpToEndInsteadOfUnread(readMaxId())).toBe(false);
      expect(harness.getFirstUnreadBubble(readMaxId())).toBe(getBubbleByMid(40));
    });

    test('no delimiter drawn: the first press goes to the first unread, the second to the end', () => {
      const rendered = Array.from({length: 40}, (_, idx) => 50 + idx);
      const {harness, readMaxId, getBubbleByMid} = makeHarness({rendered, firstOnScreen: 50});
      expect(readMaxId()).toBe(57);

      expect(harness.shouldJumpToEndInsteadOfUnread(readMaxId())).toBe(false);
      const first = harness.getFirstUnreadBubble(readMaxId());
      expect(first).toBe(getBubbleByMid(58));
      harness.scrollToFirstUnread(first);
      expect(readMaxId()).toBe(65);

      expect(harness.shouldJumpToEndInsteadOfUnread(readMaxId())).toBe(true);
    });

    test('nothing unread rendered and no delimiter: the press that lands on the read cursor is the last one short of the end', () => {
      const {harness, readMaxId, getBubbleByMid} = makeHarness({rendered: [50, 51, 52, 53, 54, 55, 56, 57], firstOnScreen: 50});
      expect(harness.shouldJumpToEndInsteadOfUnread(readMaxId())).toBe(false);
      harness.scrollToFirstUnread(getBubbleByMid(readMaxId()!));
      expect(harness.shouldJumpToEndInsteadOfUnread(readMaxId())).toBe(true);
    });
  });

  describe('the chat go-down button', () => {
    function createHarness(scrolledDown: boolean, bottomLoaded: boolean, searching = false) {
      const container = document.createElement('div');
      container.classList.toggle('search-results-active', searching);
      return Object.assign(Object.create(ChatBubbles.prototype), {
        container,
        chat: {container: document.createElement('div')},
        scrolledDown,
        scrollable: {
          loadedAll: {top: false, bottom: bottomLoaded},
          onScroll: vi.fn()
        },
        log: {bindPrefix: () => vi.fn()},
        loadEphemeralHistory: vi.fn()
      });
    }

    function isVisible(harness: ReturnType<typeof createHarness>) {
      return harness.chat.container.classList.contains('is-go-down-visible');
    }

    it('stays visible at the bottom of a loaded history slice that has newer messages', () => {
      const harness = createHarness(true, false);

      harness.updateGoDownVisibility();

      expect(isVisible(harness)).toBe(true);
    });

    it('hides at the actual end of the chat', () => {
      const harness = createHarness(true, true);

      harness.updateGoDownVisibility();

      expect(isVisible(harness)).toBe(false);
    });

    it('stays visible above the end even when the newest messages are loaded', () => {
      const harness = createHarness(false, true);

      harness.updateGoDownVisibility();

      expect(isVisible(harness)).toBe(true);
    });

    it('stays hidden while displaying search results', () => {
      const harness = createHarness(true, false, true);

      harness.updateGoDownVisibility();

      expect(isVisible(harness)).toBe(false);
    });

    it('updates when the history bottom is sliced out or loaded during an animation', async() => {
      const harness = createHarness(true, true);
      harness.updateGoDownVisibility();
      expect(isVisible(harness)).toBe(false);

      await harness.setLoaded('bottom', false, false);
      expect(isVisible(harness)).toBe(true);

      await harness.setLoaded('bottom', true, false);
      expect(isVisible(harness)).toBe(false);
    });
  });
});

/** The bubbles of an open chat with what they do on the app's events, their own layout left out */
function makeListeningHarness(chat: Record<string, any>, fields: Record<string, any>) {
  const listeners = new Map<string, (...args: any[]) => any>();
  const harness: any = Object.assign(Object.create(ChatBubbles.prototype), {
    chat: Object.assign(chat, {chatPaddingTop: [() => 72], chatPaddingBottom: [() => 64]}),
    chatInner: document.createElement('div'),
    container: document.createElement('div'),
    remover: document.createElement('div'),
    scrollable: {container: document.createElement('div')},
    listenerSetter: {add: () => (event: string, callback: (...args: any[]) => any) => listeners.set(event, callback)},
    getMiddleware: () => () => true,
    setupReadMetrics: noop,
    createResizeObserver: noop,
    ...fields
  });
  harness.constructPeerHelpers();
  return {harness, listeners};
}

describe('chat join refreshes input', () => {
  const CHAT_ID = 100 as ChatId;

  function openChannel(pFlags: {broadcast?: true, left?: true}) {
    const channel = {_: 'channel', id: CHAT_ID, pFlags};
    const input = {
      canSendPlain: () => false,
      willSendWebPage: false,
      layOut: vi.fn(),
      finishPeerChange: vi.fn(async(_options: {middleware: () => boolean}): Promise<VoidFunction> => input.layOut)
    };
    // * the bubbles' own layout put up: their resize observer is made then
    const createResizeObserver = vi.fn();
    const peerMiddleware = getMiddleware();
    let listAlive = true, canSend = false;
    const {harness, listeners} = makeListeningHarness({
      peerId: CHAT_ID.toPeerId(true),
      threadId: 3,
      peer: channel,
      type: ChatType.Chat,
      isForum: false,
      isBroadcast: !!pFlags.broadcast,
      appConfig: {},
      input,
      middlewareHelper: peerMiddleware,
      canSend: async(action?: string) => action !== 'send_plain' && canSend,
      hasMessages: () => true
    }, {getMiddleware: () => () => listAlive, createResizeObserver});
    return {
      channel,
      input,
      createResizeObserver,
      layOut: async() => (await harness.finishPeerChange())(),
      chatUpdate: () => listeners.get('chat_update')!(CHAT_ID),
      topicClosed: (closed: boolean, threadId = 3) => {
        if(threadId === 3) canSend = !closed;
        listeners.get('topic_closed')?.({peerId: CHAT_ID.toPeerId(true), threadId});
      },
      hasRights: () => harness.chatInner.classList.contains('has-rights'),
      leave: () => {
        peerMiddleware.clean();
        listAlive = false;
      },
      jump: () => listAlive = false
    };
  }

  test('joining a channel lays its input out again, though nothing more may be sent there', async() => {
    const {channel, input, layOut, chatUpdate} = openChannel({broadcast: true, left: true});
    await layOut();

    delete channel.pFlags.left;
    await chatUpdate();
    expect(input.finishPeerChange).toHaveBeenCalledOnce();
    expect(input.layOut).toHaveBeenCalledOnce();
  });

  test('the open topic closed takes the composer away, opened again gives it back; another topic changes nothing', async() => {
    const {input, layOut, topicClosed, hasRights} = openChannel({});
    await layOut();
    expect(hasRights()).toBe(false);

    topicClosed(false);
    await vi.waitFor(() => expect(hasRights()).toBe(true));
    expect(input.layOut).toHaveBeenCalledTimes(1);

    topicClosed(true, 4);
    await pause(0);
    expect(input.finishPeerChange).toHaveBeenCalledTimes(1);

    topicClosed(true);
    await vi.waitFor(() => expect(hasRights()).toBe(false));
    expect(input.layOut).toHaveBeenCalledTimes(2);
  });

  test('leaving one does too', async() => {
    const {channel, input, layOut, chatUpdate} = openChannel({broadcast: true});
    await layOut();

    channel.pFlags.left = true;
    await chatUpdate();
    expect(input.finishPeerChange).toHaveBeenCalledOnce();
  });

  test('an update that changes neither leaves the input as it is', async() => {
    const {input, layOut, chatUpdate} = openChannel({broadcast: true, left: true});
    await layOut();

    await chatUpdate();
    expect(input.finishPeerChange).not.toHaveBeenCalled();
  });

  async function laidOutWhile(action: 'leave' | 'jump') {
    const opened = openChannel({broadcast: true, left: true});
    await opened.layOut();

    const laidOut = deferred<VoidFunction>();
    opened.input.finishPeerChange.mockReturnValueOnce(laidOut.promise);
    delete opened.channel.pFlags.left;
    const updated = opened.chatUpdate();
    await vi.waitFor(() => expect(opened.input.finishPeerChange).toHaveBeenCalledOnce());

    opened[action]();
    laidOut.resolve(opened.input.layOut);
    await updated;
    const [{middleware}] = opened.input.finishPeerChange.mock.calls[0];
    return {
      inputLaidOutForThePeer: middleware(),
      bubblesLaidOut: opened.createResizeObserver.mock.calls.length === 2
    };
  }

  test('a chat gone to another peer while its input is laid out again puts none of the old one\'s layout up', async() => {
    expect(await laidOutWhile('leave')).toEqual({inputLaidOutForThePeer: false, bubblesLaidOut: false});
  });

  test('a jump to a message within the chat meanwhile keeps the layout', async() => {
    expect(await laidOutWhile('jump')).toEqual({inputLaidOutForThePeer: true, bubblesLaidOut: true});
  });

  test('a join and a leave before the first layout goes up: the chat is laid out for the leave, not for the join', async() => {
    const {channel, input, createResizeObserver, layOut, chatUpdate} = openChannel({broadcast: true, left: true});
    await layOut();

    const forJoin = deferred<VoidFunction>(), forLeave = deferred<VoidFunction>();
    input.finishPeerChange.mockReturnValueOnce(forJoin.promise).mockReturnValueOnce(forLeave.promise);
    delete channel.pFlags.left;
    const joined = chatUpdate();
    await vi.waitFor(() => expect(input.finishPeerChange).toHaveBeenCalledOnce());

    channel.pFlags.left = true;
    const left = chatUpdate();
    await vi.waitFor(() => expect(input.finishPeerChange).toHaveBeenCalledTimes(2));

    forLeave.resolve(input.layOut);
    await left;
    forJoin.resolve(input.layOut);
    await joined;

    const [[{middleware: forJoinMiddleware}], [{middleware: forLeaveMiddleware}]] = input.finishPeerChange.mock.calls;
    expect({forJoin: forJoinMiddleware(), forLeave: forLeaveMiddleware()}).toEqual({forJoin: false, forLeave: true});
    expect(createResizeObserver).toHaveBeenCalledTimes(2);
  });
});

describe('own Premium changing in an open chat', () => {
  function openChat(peerId: PeerId, premiumRequired: boolean) {
    const input = {finishPeerChange: vi.fn(async(): Promise<VoidFunction> => noop)};
    const isPremiumRequiredToContact = vi.fn(async() => premiumRequired);
    const chat = {
      peerId,
      peer: {_: 'user', id: peerId, pFlags: {}},
      type: ChatType.Chat,
      appConfig: {},
      input,
      isUserBlocked: false,
      isPremiumRequired: premiumRequired,
      starsAmount: undefined as number | undefined,
      middlewareHelper: getMiddleware(),
      canSend: async() => true,
      hasMessages: () => true,
      isPremiumRequiredToContact
    };
    const {listeners} = makeListeningHarness(chat, {
      managers: {
        appProfileManager: {isCachedUserBlocked: async() => false},
        appUsersManager: {getStarsAmount: async(): Promise<number | undefined> => undefined}
      },
      cleanupPlaceholders: noop,
      checkIfEmptyPlaceholderNeeded: noop
    });
    return {
      chat,
      input,
      isPremiumRequiredToContact,
      togglePremium: async(premium: boolean, requiredNow: boolean) => {
        isPremiumRequiredToContact.mockResolvedValue(requiredNow);
        listeners.get('premium_toggle')?.(premium);
        await pause(0);
      }
    };
  }

  const USER = (10 as UserId).toPeerId(false);

  test.each([
    ['bought: the field of a Premium-only chat comes', true],
    ['ended: the field gives way to the offer', false]
  ])('%s', async(_, premium) => {
    const {chat, input, togglePremium} = openChat(USER, premium);
    await togglePremium(premium, !premium);
    expect(chat.isPremiumRequired).toBe(!premium);
    expect(input.finishPeerChange).toHaveBeenCalledOnce();
  });

  test('a chat that asks for no Premium keeps its input as it is', async() => {
    const {input, togglePremium} = openChat(USER, false);
    await togglePremium(true, false);
    expect(input.finishPeerChange).not.toHaveBeenCalled();
  });

  test.each([
    ['a group', (10 as ChatId).toPeerId(true)],
    ['no chat', NULL_PEER_ID]
  ])('%s is not asked about', async(_, peerId) => {
    const {isPremiumRequiredToContact, togglePremium} = openChat(peerId, false);
    await togglePremium(true, false);
    expect(isPremiumRequiredToContact).not.toHaveBeenCalled();
  });
});

describe('chat other chats search bubbles', () => {
  const {openMedia, setSearchContext} = useMockAppMediaViewer();
  const OPEN_CHANNEL_ID = (10 as ChatId).toPeerId(true);
  const OTHER_CHANNEL_ID = (20 as ChatId).toPeerId(true);

  afterEach(() => {
    document.body.replaceChildren();
    openMedia.mockClear();
    setSearchContext.mockClear();
  });

  function photoPost(peerId: PeerId, mid: number) {
    return {
      _: 'message',
      mid,
      peerId,
      date: 0,
      message: '#sale',
      pFlags: {},
      media: {_: 'messageMediaPhoto', pFlags: {}, photo: {_: 'photo', id: '' + mid, sizes: []}}
    } as any as Message.message;
  }

  function createHarness(isOtherChatsSearch: boolean) {
    const messages = [photoPost(OPEN_CHANNEL_ID, 310), photoPost(OTHER_CHANNEL_ID, 7)];
    const bubbles = new Map(messages.map((message) => {
      const bubble = makeMessageBubble(message.peerId!, message.mid!);
      const attachment = document.createElement('div');
      attachment.className = 'attachment';
      attachment.append(document.createElement('img'));
      bubble.append(attachment);
      document.body.append(bubble);
      return [makeFullMid(message), bubble];
    }));

    const getMessage = (fullMid: string) => messages.find((message) => makeFullMid(message) === fullMid);
    const harness = Object.assign(Object.create(ChatBubbles.prototype), {
      chat: {
        type: isOtherChatsSearch ? ChatType.Search : ChatType.Chat,
        peerId: OPEN_CHANNEL_ID,
        isOtherChatsSearch,
        getMessage
      },
      skippedMids: new Set(),
      getRenderedHistory: () => [...bubbles.keys()],
      getBubble: (fullMid: FullMid) => bubbles.get(fullMid),
      log: makeChatLogMock()
    });

    return {harness, bubbleOf: (message: Message.message) => bubbles.get(makeFullMid(message))!, messages};
  }

  test('the media viewer pages from a found post to the next one in that one\'s own chat, not around it in the open chat', () => {
    const {harness, bubbleOf, messages: [ownPost, otherPost]} = createHarness(true);
    const img = bubbleOf(ownPost).querySelector('img');
    expect(harness.checkTargetForMediaViewer(img, new MouseEvent('click', {cancelable: true}))).toBe(true);

    const [{nextTargets}] = openMedia.mock.lastCall!;
    expect(nextTargets.map(({peerId, mid}: {peerId: PeerId, mid: number}) => ({peerId, mid}))).toEqual([
      {peerId: OTHER_CHANNEL_ID, mid: otherPost.mid}
    ]);
    expect(setSearchContext).toHaveBeenCalledWith(expect.objectContaining({useSearch: false, peerId: NULL_PEER_ID}));
  });

  test('the media viewer of a chat still pages through the chat\'s own media', () => {
    const {harness, bubbleOf, messages: [ownPost]} = createHarness(false);
    harness.checkTargetForMediaViewer(bubbleOf(ownPost).querySelector('img'), new MouseEvent('click', {cancelable: true}));
    expect(setSearchContext).toHaveBeenCalledWith(expect.objectContaining({useSearch: true, peerId: OPEN_CHANNEL_ID}));
  });

  test('the second click of a double one opens no viewer over the one still being prepared, a click of its own does', () => {
    const {harness, bubbleOf, messages: [ownPost]} = createHarness(false);
    const click = (detail: number) => {
      return harness.checkTargetForMediaViewer(bubbleOf(ownPost).querySelector('img'), new MouseEvent('click', {cancelable: true, detail}));
    };
    openMedia.mockImplementationOnce(() => {
      (window as any).appMediaViewer = {};
    });

    try {
      expect([click(1), click(2)]).toEqual([true, true]);
      expect(openMedia).toHaveBeenCalledOnce();

      // * the one at hand may be out of sight, in picture-in-picture
      click(1);
      expect(openMedia).toHaveBeenCalledTimes(2);
    } finally {
      delete (window as any).appMediaViewer;
    }
  });

  test('a found post of another chat is not replied to by a gesture, a post of the open chat is', () => {
    const {harness, bubbleOf, messages: [ownPost, otherPost]} = createHarness(true);
    expect(harness.canReplyToBubble(bubbleOf(ownPost))).toBe(true);
    expect(harness.canReplyToBubble(bubbleOf(otherPost))).toBe(false);
  });
});

test.each([3, 80])('reopening a bot chat with %i cached messages shows the answer still being written', async(count) => {
  const peerId = 10 as PeerId;
  const storage = createHistoryStorage({type: 'history', peerId});
  storage._maxId = 100;
  storage.count = count === 3 ? count : 100;
  storage.history.unshift(...Array.from({length: count}, (_, i) => 100 - i));
  if(count === storage.count) storage.history.first.setEnd(SliceEnd.Top);
  const draft = {_: 'message', peerId, mid: 100.0001, pFlags: {currentlyTyping: true}, message: 'First lines'};
  storage.history.unshift(draft.mid);

  const manager = new AppMessagesManager();
  Object.assign(manager, {appPeersManager: {isPeerRestricted: () => false}, historiesStorage: {[peerId]: storage}});
  const rendered: number[] = [];
  const harness = Object.assign(Object.create(ChatBubbles.prototype), {
    chat: {
      type: ChatType.Chat, peerId, isBot: true,
      getHistoryStorage: () => storage,
      requestHistoryOptionsPart: {peerId},
      getMessage: (id: number | FullMid) => (typeof id === 'number' ? id : splitFullMid(id).mid) === draft.mid ? draft : undefined
    },
    log: makeChatLogMock(),
    middlewareHelper: getMiddleware(),
    getRenderedHistory: () => [],
    managers: {acknowledged: {appMessagesManager: {
      getHistory: async(options: Parameters<typeof manager.getHistory>[0]) => ({
        cached: true,
        result: Promise.resolve(manager.getHistory(options))
      })
    }}},
    performHistoryResult: async({history}: {history: number[]}) => rendered.push(...history)
  });

  const question = makeFullMid(peerId, storage.maxId);
  const page = await harness.getHistory(question, true, false, question);
  await Promise.all([page.promise, page.waitPromise]);
  expect(rendered.slice(0, 3)).toEqual([draft.mid, 100, 99]);
  expect(new Set(rendered).size).toBe(rendered.length);
  expect(storage.maxId).toBe(100);
});

describe('chat preview unread mark', () => {
  const PEER_ID = 2003;
  const TOP_MESSAGE = 42;

  async function openMarkedChat(options: {isPreview?: boolean, isCovered?: boolean} = {}) {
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
        ...options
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
      loadingSkeleton: {show: noop, hide: noop, hideTopPagination: noop, updateLayout: noop, isVisible: false, hasTopPagination: false},
      lazyLoadQueue: {lock: noop, unlock: noop},
      cleanup: noop,
      createChatInner: () => document.createElement('div'),
      destroyResizeObserver: noop,
      startHeldLadder: noop,
      onRenderScrollSet: noop,
      saveReflowScrollDebounced: noop,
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
    await pause(0);
    return appMessagesManager;
  }

  test('a chat marked as unread is unmarked and read once it is opened', async() => {
    const appMessagesManager = await openMarkedChat();
    expect(appMessagesManager.markDialogUnread).toHaveBeenCalledWith({peerId: PEER_ID, monoforumThreadId: undefined, read: true, markOnly: true});
    expect(appMessagesManager.readHistory).toHaveBeenCalledWith(expect.objectContaining({peerId: PEER_ID, maxId: TOP_MESSAGE}));
  });

  test.each([
    ['a preview of a chat', {isPreview: true}],
    ['a chat reopened after a lock under another one', {isCovered: true}]
  ])('%s marked as unread leaves the mark and reads nothing', async(_, options) => {
    const appMessagesManager = await openMarkedChat(options);
    expect(appMessagesManager.markDialogUnread).not.toHaveBeenCalled();
    expect(appMessagesManager.readHistory).not.toHaveBeenCalled();
  });
});

describe('chat sponsored messages', () => {
  function makeSponsoredHarness(
    peerId: PeerId,
    ads: MessagesSponsoredMessages,
    overrides: Record<string, any> = {}
  ) {
    return Object.assign(Object.create(ChatBubbles.prototype), {
      chat: {peerId, autoDownload: {photo: 1}},
      log: {bindPrefix: () => vi.fn()},
      managers: {appMessagesManager: {getSponsoredMessage: vi.fn(async() => ads)}},
      sponsoredMessagesMids: [],
      sponsoredMessages: [],
      sponsoredMessagesAvailable: [],
      sponsoredMessageEvery: 0,
      messagesSinceLastSponsored: 0,
      sponsoredAfterMids: new Map(),
      sponsoredMessagesLoaded: false,
      liveSponsoredMessages: new WeakSet(),
      scrollable: {loadedAll: {bottom: true}},
      getMiddleware: (check?: () => boolean) => () => !check || check(),
      ...overrides
    });
  }

  describe('sponsored message views', () => {
    const PEER_ID = -100;

    function makeAd(randomId: number) {
      return {_: 'sponsoredMessage', random_id: new Uint8Array([randomId]), message: 'ad', url: 'https://t.me/x', title: 'x', button_text: 'Open'};
    }

    function makeHarness(sponsoredMessages: any) {
      const viewSponsoredMessage = vi.fn((randomId: Uint8Array) => Promise.resolve(true));
      const renderNewMessage = vi.fn();
      const harness: any = makeSponsoredHarness(PEER_ID, sponsoredMessages, {
        managers: {appMessagesManager: {
          getSponsoredMessage: () => Promise.resolve(sponsoredMessages),
          viewSponsoredMessage
        }},
        batchProcessor: {},
        generateLocalFirstMessage: async(service: boolean, fill: (message: any) => void, addOffset: number) => {
          const message = {_: 'message', id: -addOffset, mid: -addOffset, peerId: PEER_ID, date: 0, pFlags: {local: true}};
          fill(message);
          return message;
        },
        renderNewMessage
      });

      const load = async() => {
        harness.loadSponsoredMessages();
        await harness.getSponsoredMessagePromise;
      };

      const show = (message: {mid: number}) => {
        const bubble = document.createElement('div');
        bubble.classList.add('bubble', 'is-sponsored');
        bubble.dataset.mid = '' + message.mid;
        bubble.dataset.peerId = '' + PEER_ID;
        const button = document.createElement('div');
        button.classList.add('webpage-footer');
        bubble.append(button);
        harness.onViewed(button);
      };

      return {harness, load, show, renderNewMessage, viewSponsoredMessage};
    }

    test('an ad of a channel that shows one is reported once it is seen', async() => {
      const ad = makeAd(1);
      const {load, show, renderNewMessage, viewSponsoredMessage} = makeHarness({_: 'messages.sponsoredMessages', messages: [ad]});
      await load();

      expect(renderNewMessage).toHaveBeenCalledTimes(1);
      show(renderNewMessage.mock.calls[0][0]);
      expect(viewSponsoredMessage).toHaveBeenCalledTimes(1);
      expect(viewSponsoredMessage).toHaveBeenCalledWith(ad.random_id);
    });

    const makePhoto = (id: number) => ({_: 'photo', id, sizes: [{_: 'photoSize', type: 'x', w: 320, h: 180, size: 100}]});
    const spyOnDownload = async(result: Promise<string>) => {
      const {default: appDownloadManager} = await import('@lib/appDownloadManager');
      const download = vi.spyOn(appDownloadManager, 'downloadMediaURL').mockReturnValue(result as any);
      onTestFinished(() => download.mockRestore());
      return download;
    };

    test.each(['loads', 'fails to load'])('an ad with a picture comes once the picture %s', async(outcome) => {
      const picture = deferredPromise<string>();
      const download = await spyOnDownload(picture);
      const ad = {...makeAd(1), media: {_: 'messageMediaPhoto', pFlags: {}, photo: makePhoto(1)}};
      const {load, renderNewMessage} = makeHarness({_: 'messages.sponsoredMessages', messages: [ad]});
      const loading = load();
      await vi.waitFor(() => expect(download).toHaveBeenCalled());
      await pause(0);
      expect(renderNewMessage).not.toHaveBeenCalled();

      if(outcome === 'loads') picture.resolve('blob:');
      else picture.reject(new Error('NETWORK'));
      await loading;
      expect(renderNewMessage).toHaveBeenCalledTimes(1);
    });

    test('an ad with a video waits for its cover, and asks only the cache where photos are not loaded by themselves', async() => {
      const download = await spyOnDownload(Promise.resolve('blob:'));
      const document = {_: 'document', id: 3, thumbs: makePhoto(3).sizes};
      const {harness, load} = makeHarness({_: 'messages.sponsoredMessages', messages: [{...makeAd(1), media: {_: 'messageMediaDocument', pFlags: {}, document}}]});
      harness.chat.autoDownload.photo = 0;
      await load();
      expect(download).toHaveBeenCalledExactlyOnceWith({media: document, thumb: document.thumbs[0], onlyCache: true});
    });

    test('a video with nothing but a blur for a cover is not downloaded for it', async() => {
      const download = await spyOnDownload(Promise.resolve('blob:'));
      const document = {_: 'document', id: 3, thumbs: [{_: 'photoStrippedSize', type: 'i', bytes: new Uint8Array(3)}]};
      const {load, renderNewMessage} = makeHarness({_: 'messages.sponsoredMessages', messages: [{...makeAd(1), media: {_: 'messageMediaDocument', pFlags: {}, document}}]});
      await load();
      expect(download).not.toHaveBeenCalled();
      expect(renderNewMessage).toHaveBeenCalledTimes(1);
    });

    test('the ads of a channel that shows them between its posts are reported, each one as it is seen', async() => {
      const ads = [makeAd(1), makeAd(2), makeAd(3)];
      const {harness, load, show, renderNewMessage, viewSponsoredMessage} = makeHarness({_: 'messages.sponsoredMessages', posts_between: 3, messages: ads});
      await load();

      expect(renderNewMessage).toHaveBeenCalledTimes(1);
      show(renderNewMessage.mock.calls[0][0]);
      expect(viewSponsoredMessage).toHaveBeenLastCalledWith(ads[0].random_id);

      const next = harness.sponsoredMessagesAvailable.shift();
      show(next);
      expect(viewSponsoredMessage).toHaveBeenLastCalledWith(ads[1].random_id);
      expect(viewSponsoredMessage).toHaveBeenCalledTimes(2);
    });

    test('an ad seen again is not reported again', async() => {
      const {load, show, renderNewMessage, viewSponsoredMessage} = makeHarness({_: 'messages.sponsoredMessages', messages: [makeAd(1)]});
      await load();

      const message = renderNewMessage.mock.calls[0][0];
      show(message);
      show(message);
      expect(viewSponsoredMessage).toHaveBeenCalledTimes(1);
    });
  });

  describe('a press on the picture of an ad', () => {
    const PEER_ID = -100;
    const {openMedia} = useMockAppMediaViewer();

    afterEach(() => {
      document.body.replaceChildren();
      openMedia.mockClear();
    });

    function makeAd(media?: MessageMedia) {
      const photo = {_: 'photo', id: '1', sizes: []} as any as Photo.photo;
      const message = {
        _: 'message',
        mid: -1,
        peerId: PEER_ID,
        pFlags: {sponsored: true, local: true},
        message: '',
        sponsoredMessage: {_: 'sponsoredMessage', pFlags: {}, random_id: new Uint8Array([1]), photo, media},
        media: {
          _: 'messageMediaWebPage',
          pFlags: {},
          webpage: {_: 'webPage', pFlags: {}, photo: (media as MessageMedia.messageMediaPhoto)?.photo, document: (media as MessageMedia.messageMediaDocument)?.document}
        }
      } as any as Message.message;

      const bubble = makeMessageBubble(PEER_ID, -1);
      bubble.classList.add('is-sponsored', 'has-webpage', 'single-media');
      (bubble as any).message = message;
      const box = document.createElement('a');
      box.className = 'webpage';
      const preview = document.createElement('div');
      preview.className = 'webpage-preview';
      const img = document.createElement('img');
      preview.append(img);
      const resizer = document.createElement('div');
      resizer.className = 'webpage-preview-resizer';
      resizer.append(preview);
      box.append(resizer);
      bubble.append(box);
      document.body.append(bubble);

      return {message, box, img};
    }

    const adPhoto = {
      _: 'messageMediaPhoto',
      pFlags: {},
      photo: {_: 'photo', id: '2', sizes: []} as any as Photo.photo
    } as MessageMedia;
    const adDocument = (type: 'gif' | 'video') => ({
      _: 'messageMediaDocument',
      pFlags: {},
      document: {_: 'document', id: '3', type}
    } as any as MessageMedia);

    test.each([
      ['its advertiser\'s photo', 1, undefined],
      ['its own photo', 1, adPhoto],
      ['its GIF', 1, adDocument('gif')],
      ['its video', 0, adDocument('video')]
    ])('%s: a click follows the ad\'s link %i times, and opens the viewer otherwise', async(_, times, media) => {
      const {message, box, img} = makeAd(media);
      const bubbles = constructChatBubbles(ChatBubbles, {
        type: ChatType.Chat,
        peerId: PEER_ID,
        container: document.createElement('div'),
        log: makeChatLogMock(),
        isPreview: false,
        selection: {isSelecting: false},
        getMessage: (): undefined => undefined,
        appImManager: {getStackFromElement: noop, clickIfSponsoredMessage: noop}
      });
      const follow = vi.fn();
      (bubbles as any).webPageClickCallbacks.set(box, follow);
      (bubbles as any).getBubble = () => box.closest('.bubble');
      await bubbles.onBubblesClick({target: img, preventDefault: noop, stopPropagation: noop, stopImmediatePropagation: noop} as any);
      expect(follow).toHaveBeenCalledTimes(times);
      expect(openMedia.mock.calls).toEqual(times ? [] : [[expect.objectContaining({message})]]);
    });
  });

  describe.each([false, true])('a message appended at the bottom (short history: %s)', (shortHistory) => {
    it.each([false, true])('follows a new post, but leaves an ad below the viewport (sponsored: %s)', async(sponsored) => {
      const message = {
        _: 'message',
        pFlags: {sponsored},
        peerId: 10,
        mid: 100,
        date: 1,
        message: ''
      } as unknown as Message.message;
      const render = vi.fn(async() => {});
      const scrollToEnd = vi.fn(async() => {});
      const cancelPreservePaddingScroll = vi.fn();
      const chatInner = document.createElement('div');
      const setScrollPositionSilently = vi.fn();
      const harness = Object.assign(Object.create(ChatBubbles.prototype), {
        chat: {type: ChatType.Chat, cancelPreservePaddingScroll},
        getRenderedHistory: (): string[] => [],
        chatInner,
        scrollable: {
          loadedAll: {bottom: true},
          container: {clientHeight: 500, scrollHeight: shortHistory ? 500 : 1000},
          setScrollPositionSilently
        },
        scrolledDown: true,
        getBubble: (): HTMLElement | undefined => undefined,
        renderGroupedItem: (): Promise<void> | undefined => undefined,
        getMiddleware: () => () => true,
        performHistoryResult: render,
        scrollToEnd
      });

      await (harness as any)._renderNewMessage(message);

      expect(render).toHaveBeenCalledWith({history: [message]}, false, undefined, sponsored ? expect.objectContaining({isOutOfSight: expect.any(Function)}) : undefined);
      expect(scrollToEnd).toHaveBeenCalledTimes(sponsored ? 0 : 1);
      expect(cancelPreservePaddingScroll).toHaveBeenCalledTimes(sponsored ? 0 : 2);
      expect(setScrollPositionSilently).toHaveBeenCalledTimes(shortHistory && !sponsored ? 1 : 0);
      expect(chatInner.style.paddingTop).toBe('');
    });
  });

  describe('messages that come while nobody looks', () => {
    function setup(isAway: boolean) {
      const isIdle = vi.spyOn(idleController, 'isIdle', 'get').mockReturnValue(isAway);
      onTestFinished(() => isIdle.mockRestore());
      const bubbles: {[mid: string]: HTMLElement} = {};
      const list = document.createElement('div');
      document.body.append(list);
      onTestFinished(() => list.remove());
      const viewport = document.createElement('div');
      viewport.getBoundingClientRect = () => ({top: 60} as DOMRect);
      // * a screen of 500 px, messages of 100 px, the list at its end before each
      const scrollToEnd = vi.fn(async() => {}), scrollToBubble = vi.fn(async() => {}), updateScrolledDown = vi.fn();
      const harness: any = Object.assign(Object.create(ChatBubbles.prototype), {
        chat: {type: ChatType.Chat, cancelPreservePaddingScroll: noop, bubblesViewport: viewport},
        chatInner: list,
        scrollable: {
          loadedAll: {bottom: true},
          container: {clientHeight: 500, scrollHeight: 1000},
          getDistanceToEnd: () => 100
        },
        scrolledDown: true,
        getBubble: (fullMid: string) => bubbles[fullMid],
        renderGroupedItem: (): Promise<void> | undefined => undefined,
        getMiddleware: () => () => true,
        performHistoryResult: async({history: [{mid}]}: {history: Message.message[]}) => {
          Object.values(bubbles).forEach((bubble, idx, {length}) => {
            bubble.getBoundingClientRect = () => ({top: 560 - 100 * (length - 1 - idx)} as DOMRect);
          });
          const bubble = document.createElement('div');
          Object.assign(bubble.dataset, {mid, peerId: 10});
          bubble.getBoundingClientRect = () => ({top: 560} as DOMRect);
          list.append(bubbles[makeFullMid(10 as PeerId, mid!)] = bubble);
        },
        scrollToEnd,
        scrollToBubble,
        updateScrolledDown
      });
      const come = async(mids: number[], age = 0) => {
        for(const mid of mids) {
          await harness._renderNewMessage({_: 'message', pFlags: {}, peerId: 10, mid, date: Date.now() / 1000 - age, message: ''});
        }
      };
      return {harness, bubbles, come, scrollToEnd, scrollToBubble, updateScrolledDown, lines: () => [...list.children].map((bubble) => bubble.classList.contains('is-first-unread'))};
    }

    it('stop the chat at the first of them once it would leave the screen', async() => {
      const {bubbles, come, scrollToEnd, scrollToBubble, updateScrolledDown, lines} = setup(true);
      await come([1, 2, 3, 4]);
      expect(scrollToEnd).toHaveBeenCalledTimes(4);
      expect(updateScrolledDown).not.toHaveBeenCalled();
      expect(lines()).toEqual([false, false, false, false]);

      await come([5, 6, 7]);
      expect(scrollToEnd.mock.calls.length).toBeLessThan(7);
      expect(scrollToBubble).toHaveBeenLastCalledWith(bubbles['10_1'], 'start');
      expect(updateScrolledDown, 'the list is no longer at its end').toHaveBeenCalled();
      expect(lines()).toEqual([true, false, false, false, false, false, false]);
    });

    it('are followed to the end by somebody who is there', async() => {
      const {come, scrollToEnd, scrollToBubble, lines} = setup(false);
      await come([1, 2, 3, 4, 5, 6, 7]);
      expect(scrollToEnd).toHaveBeenCalledTimes(7);
      expect(scrollToBubble).not.toHaveBeenCalled();
      expect(lines()).not.toContain(true);
    });

    describe('for the computer slept or the line was lost', () => {
      it('stop the chat at the first of them, the window in use again or not', async() => {
        const {bubbles, come, scrollToBubble, lines} = setup(false);
        await come([1, 2, 3, 4, 5, 6, 7], 60);
        expect(scrollToBubble).toHaveBeenLastCalledWith(bubbles['10_1'], 'start');
        expect(lines()).toEqual([true, false, false, false, false, false, false]);
      });

      it('are followed to the end while they all fit on the screen', async() => {
        const {come, scrollToEnd, scrollToBubble} = setup(false);
        await come([1, 2], 60);
        expect(scrollToEnd).toHaveBeenCalledTimes(2);
        expect(scrollToBubble).not.toHaveBeenCalled();
      });

      it('are followed to the end when they have been read on another device', async() => {
        const {harness, come, scrollToEnd, scrollToBubble, lines} = setup(false);
        harness.chat.historyStorage = {readMaxId: 7};
        harness.findFirstUnreadFullMid = (): FullMid | undefined => undefined;
        await come([1, 2, 3, 4, 5, 6, 7], 60);
        expect(scrollToEnd).toHaveBeenCalledTimes(7);
        expect(scrollToBubble).not.toHaveBeenCalled();
        expect(lines()).not.toContain(true);
      });
    });
  });

  describe('Do Not Hide Ads in an open channel', () => {
    const PEER_ID = -10;

    const ADS: MessagesSponsoredMessages = {
      _: 'messages.sponsoredMessages',
      posts_between: 3,
      messages: [{_: 'sponsoredMessage'} as any],
      chats: [],
      users: []
    };

    function makeHarness(overrides: Record<string, any> = {}) {
      return makeSponsoredHarness(PEER_ID, ADS, {
        generateSponsoredMessage: vi.fn(async(_: unknown, idx: number) => ({mid: -1 - idx})),
        deleteMessagesByIds: vi.fn(),
        renderNewMessage: vi.fn(),
        ...overrides
      });
    }

    const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

    test('turned off, the shown ads and the queued ones go at once, and no load asks again', () => {
      const shown = [makeFullMid(PEER_ID, -1), makeFullMid(PEER_ID, -2)];
      const harness = makeHarness({
        sponsoredMessagesMids: shown.slice(),
        sponsoredMessagesAvailable: [{mid: -3}],
        sponsoredMessageEvery: 3,
        sponsoredMessagesLoaded: true
      });
      harness.sponsoredAfterMids.set(5, {mid: -4});

      harness.onSponsoredMessagesToggle(false);

      expect(harness.deleteMessagesByIds).toHaveBeenCalledWith(shown);
      expect(harness.sponsoredMessagesMids).toEqual([]);
      expect(harness.sponsoredMessagesAvailable).toEqual([]);
      expect(harness.sponsoredAfterMids.size).toBe(0);
      expect(harness.sponsoredMessageEvery).toBe(0);
      expect(harness.sponsoredMessagesLoaded).toBe(true);
    });

    test('turned back on, the next load asks for them again', async() => {
      const harness = makeHarness({sponsoredMessagesLoaded: true});

      harness.onSponsoredMessagesToggle(true);
      expect(harness.sponsoredMessagesLoaded).toBe(false);

      await harness.loadSponsoredMessages();
      await harness.getSponsoredMessagePromise;
      expect(harness.managers.appMessagesManager.getSponsoredMessage).toHaveBeenCalledWith(PEER_ID);
    });

    test('a load left alone puts its ads in place', async() => {
      const harness = makeHarness();

      harness.loadSponsoredMessages();
      await harness.getSponsoredMessagePromise;

      expect(harness.renderNewMessage).toHaveBeenCalledWith({mid: -1});
      expect(harness.sponsoredMessageEvery).toBe(3);
      expect(harness.sponsoredMessagesLoaded).toBe(true);
    });

    test('an answer that comes after the ads were turned off shows nothing', async() => {
      const answer = deferredPromise<MessagesSponsoredMessages>();
      const harness = makeHarness({
        managers: {appMessagesManager: {getSponsoredMessage: vi.fn(() => answer)}}
      });

      harness.loadSponsoredMessages();
      harness.onSponsoredMessagesToggle(false);
      answer.resolve(ADS);
      await flush();

      expect(harness.generateSponsoredMessage).not.toHaveBeenCalled();
      expect(harness.renderNewMessage).not.toHaveBeenCalled();
      expect(harness.sponsoredMessageEvery).toBe(0);
      expect(harness.sponsoredMessagesLoaded).toBe(true);
    });

    test('ads still being made when they were turned off are never queued', async() => {
      const made = deferredPromise<{mid: number}>();
      const harness = makeHarness({generateSponsoredMessage: vi.fn(() => made)});

      harness.loadSponsoredMessages();
      await vi.waitFor(() => expect(harness.generateSponsoredMessage).toHaveBeenCalled());
      harness.onSponsoredMessagesToggle(false);
      made.resolve({mid: -1});
      await flush();

      expect(harness.sponsoredMessagesAvailable).toEqual([]);
      expect(harness.renderNewMessage).not.toHaveBeenCalled();
      expect(harness.sponsoredMessagesLoaded).toBe(true);
    });

    test('ads turned off and on while the first ones were made register their ids once', async() => {
      const made: ReturnType<typeof deferredPromise<{mid: number}>>[] = [];
      const harness = makeHarness({
        generateSponsoredMessage: (ChatBubbles.prototype as any).generateSponsoredMessage,
        generateLocalFirstMessage: vi.fn(() => {
          const deferred = deferredPromise<{mid: number}>();
          made.push(deferred);
          return deferred;
        })
      });

      harness.loadSponsoredMessages();
      await vi.waitFor(() => expect(made).toHaveLength(1));
      harness.onSponsoredMessagesToggle(false);
      harness.onSponsoredMessagesToggle(true);
      harness.loadSponsoredMessages();
      await vi.waitFor(() => expect(made).toHaveLength(2));

      made[0].resolve({mid: -1});
      made[1].resolve({mid: -1});
      await harness.getSponsoredMessagePromise;
      await flush();

      const fullMid = makeFullMid(PEER_ID, -1);
      expect(harness.sponsoredMessagesMids).toEqual([fullMid]);
      expect(harness.renderNewMessage).toHaveBeenCalledTimes(1);

      harness.onSponsoredMessagesToggle(false);
      expect(harness.deleteMessagesByIds).toHaveBeenLastCalledWith([fullMid]);
    });

    test('an id held twice is taken away once', () => {
      const fullMid = makeFullMid(PEER_ID, -1);
      const harness = makeHarness({sponsoredMessagesMids: [fullMid, fullMid]});

      harness.onSponsoredMessagesToggle(false);

      expect(harness.deleteMessagesByIds).toHaveBeenCalledWith([fullMid]);
    });

    test('an ad whose render still waited when they were turned off is not put in', async() => {
      const harness = makeHarness({
        generateSponsoredMessage: (ChatBubbles.prototype as any).generateSponsoredMessage,
        generateLocalFirstMessage: vi.fn(async() => ({_: 'message', mid: -1, pFlags: {local: true, sponsored: true}})),
        safeRenderMessage: vi.fn()
      });
      const ad = await harness.generateSponsoredMessage({_: 'sponsoredMessage'}, 0, () => true);

      harness.processLocalMessageRender(ad);
      expect(harness.safeRenderMessage).toHaveBeenCalledTimes(1);

      harness.onSponsoredMessagesToggle(false);
      harness.processLocalMessageRender(ad);
      expect(harness.safeRenderMessage).toHaveBeenCalledTimes(1);
    });

    test('an ad made for a load that was dropped is never rendered', async() => {
      const harness = makeHarness({
        generateSponsoredMessage: (ChatBubbles.prototype as any).generateSponsoredMessage,
        generateLocalFirstMessage: vi.fn(async() => ({_: 'message', mid: -1, pFlags: {local: true, sponsored: true}})),
        safeRenderMessage: vi.fn()
      });
      const ad = await harness.generateSponsoredMessage({_: 'sponsoredMessage'}, 0, () => false);

      harness.processLocalMessageRender(ad);
      expect(harness.safeRenderMessage).not.toHaveBeenCalled();
    });
  });
});

describe('chat unread read guards', () => {
  const PEER_ID = -100;
  let focusSpy: ReturnType<typeof vi.spyOn>;

  function makeHarness({historyMaxId = (): number => 4} = {}) {
    let focus: () => void;
    focusSpy?.mockRestore();
    focusSpy = vi.spyOn(idleController, 'getFocusPromise').mockImplementation(() => {
      const focused = deferred();
      focus = focused.resolve;
      return focused.promise;
    });

    const messages = new Map<number, Message.message | Message.messageService>();
    const readHistory = vi.fn((options: {peerId: PeerId, maxId: number}) => Promise.resolve());
    const readMessages = vi.fn((peerId: PeerId, mids: number[]) => Promise.resolve());
    const harness: any = Object.assign(Object.create(ChatBubbles.prototype), {
      chat: {
        type: ChatType.Chat,
        peerId: PEER_ID,
        isPreview: false,
        getHistoryMaxId: historyMaxId,
        getMessage: (mid: number) => messages.get(mid)
      },
      managers: {appMessagesManager: {readHistory, readMessages}},
      log: Object.assign(vi.fn(), {error: vi.fn(), warn: vi.fn()}),
      scrollable: {loadedAll: {bottom: true}},
      bubbleGroups: {groups: []},
      observer: {observe: vi.fn(), unobserve: vi.fn()},
      unreaded: new Map(),
      unreadedContent: new Map(),
      unreadedSeen: new Set(),
      unreadedContentSeen: new Set(),
      getMiddleware: () => () => true
    });

    const see = (mid: number) => {
      const bubble = document.createElement('div');
      harness.setUnreadObserver('history', bubble, mid);
      harness.onUnreadedInViewport('history', bubble, mid);
    };

    return {harness, messages, readHistory, readMessages, see, focus: () => focus()};
  }

  afterEach(() => {
    focusSpy?.mockRestore();
    focusSpy = undefined;
  });

  describe('a message seen reads the chat', () => {
    test('returning through another chat’s notification leaves the previous chat unread until it is shown again', async() => {
      const {harness, readHistory, see, focus} = makeHarness();
      const {chat} = harness;
      chat.isMainChat = true;
      chat.appImManager = {chat};
      see(5);
      const [bubble] = harness.observer.observe.mock.calls[0];
      chat.appImManager.chat = {peerId: 20};
      focus();
      await pause(0);

      expect(readHistory).not.toHaveBeenCalled();
      expect(harness.observer.observe).toHaveBeenCalledTimes(2);
      expect(harness.unreaded.get(bubble)).toBe(5);

      chat.appImManager.chat = chat;
      harness.onUnreadedInViewport('history', bubble, 5);
      focus();
      await pause(0);
      expect(readHistory).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({peerId: PEER_ID, maxId: 5}));
    });

    test('a mention seen in a message of the group the supergroup came from is read in that group', async() => {
      const {harness, messages, readMessages, focus} = makeHarness();
      const groupPeerId = (77 as ChatId).toPeerId(true);
      const mention = (mid: number, peerId: PeerId) => messages.set(mid, {
        _: 'message', id: mid, mid, peerId, date: 0, message: '', pFlags: {mentioned: true, media_unread: true}
      } as any as Message.message);
      mention(5, PEER_ID);
      mention(6, groupPeerId);
      for(const mid of [5, 6]) {
        const bubble = document.createElement('div');
        harness.setUnreadObserver('content', bubble, mid);
        harness.onUnreadedInViewport('content', bubble, mid);
      }
      focus();
      await pause(0);

      expect(readMessages.mock.calls).toEqual([[PEER_ID, [5]], [groupPeerId, [6]]]);
    });

    test('when the list has no message of the chat left by the focus, the chat is read up to it', async() => {
      const {harness, readHistory, see, focus} = makeHarness();
      see(5);
      focus();
      await pause(0);

      expect(readHistory).toHaveBeenCalledTimes(1);
      expect(readHistory.mock.calls[0][0]).toMatchObject({peerId: PEER_ID, maxId: 5});
      expect(harness.readPromise).toBeUndefined();
      expect(harness.log.error).not.toHaveBeenCalled();
    });

    test('the last one that came reads own messages under it too, but not one that came since and is not rendered yet', async() => {
      const {harness, readHistory, see, focus} = makeHarness({historyMaxId: () => 8});
      harness.getRenderedHistory = () => [makeFullMid(PEER_ID, 7), makeFullMid(PEER_ID, 5)];
      harness.chat.getMessage = (fullMid: FullMid) => ({_: 'message', pFlags: {out: fullMid === makeFullMid(PEER_ID, 7) || undefined}});
      see(5);
      focus();
      await pause(0);

      expect(readHistory.mock.calls[0][0]).toMatchObject({peerId: PEER_ID, maxId: 7});
    });

    test('a read that fails to be worked out leaves the next message seen to read the chat', async() => {
      const historyMaxId = vi.fn((): number => {
        throw new Error('history is gone');
      });
      const {harness, readHistory, see, focus} = makeHarness({historyMaxId});
      see(5);
      focus();
      await pause(0);
      expect(readHistory).not.toHaveBeenCalled();
      expect(harness.readPromise).toBeUndefined();

      historyMaxId.mockImplementation(() => 4);
      see(6);
      focus();
      await pause(0);

      expect(readHistory).toHaveBeenCalledTimes(1);
      expect(readHistory.mock.calls[0][0]).toMatchObject({peerId: PEER_ID, maxId: 6});
      expect(harness.readPromise).toBeUndefined();
    });
  });

  describe('a mention seen reads its message', () => {
    const service = (pFlags: Message.messageService['pFlags']): Message.messageService => ({
      _: 'messageService',
      id: 10,
      mid: 10,
      peerId: PEER_ID,
      peer_id: {_: 'peerChannel', channel_id: 100},
      date: 0,
      action: {_: 'messageActionPinMessage'},
      pFlags
    });

    test('a service message that takes no reactions is watched, and read once seen', async() => {
      const {harness, messages, readMessages, focus} = makeHarness();
      const message = service({mentioned: true, media_unread: true});
      messages.set(message.mid!, message);
      const bubble = document.createElement('div');

      harness.observeUnreadContent(bubble, message);
      expect(harness.unreadedContent.get(bubble)).toBe(10);

      harness.onUnreadedInViewport('content', bubble, harness.unreadedContent.get(bubble));
      focus();
      await pause(0);
      expect(readMessages).toHaveBeenCalledWith(PEER_ID, [10]);
    });

    test('a mention in the caption of an album\'s other message is read as the album is seen', async() => {
      const {harness, messages, readMessages, focus} = makeHarness();
      const [main, other] = [10, 11].map((mid) => ({
        _: 'message',
        id: mid,
        mid,
        peerId: PEER_ID,
        grouped_id: '1',
        pFlags: mid === 11 ? {mentioned: true, media_unread: true} : {}
      }) as Message.message);
      messages.set(main.mid!, main);
      messages.set(other.mid!, other);
      const getAlbum = vi.mocked(apiManagerProxy.getMessagesByGroupedId).mockReturnValue([main, other]);
      const bubble = document.createElement('div');

      try {
        harness.observeUnreadContent(bubble, main);
        expect(harness.unreadedContent.get(bubble)).toBe(10);

        harness.onUnreadedInViewport('content', bubble, harness.unreadedContent.get(bubble));
        focus();
        await pause(0);
        expect(readMessages).toHaveBeenCalledWith(PEER_ID, [11]);
      } finally {
        getAlbum.mockReset();
      }
    });

    test('a mention already read, and one of an ephemeral message, are not watched', () => {
      const {harness} = makeHarness();
      const read = service({mentioned: true});
      const ephemeral = {
        _: 'message',
        id: 11,
        mid: 11,
        peerId: PEER_ID,
        peer_id: {_: 'peerChannel', channel_id: 100},
        date: 0,
        message: '@me',
        ephemeral_id: 1,
        ephemeral_receiver_id: 1,
        pFlags: {ephemeral: true, mentioned: true, media_unread: true}
      } as Message.message;

      for(const message of [read, ephemeral]) {
        harness.observeUnreadContent(document.createElement('div'), message);
      }

      expect(harness.unreadedContent.size).toBe(0);
      expect(harness.observer.observe).not.toHaveBeenCalled();
    });
  });
});

describe('scrolling to a quoted fragment', () => {
  function measuredRange(bubble: HTMLElement, textHighlight: TextHighlightMatch) {
    Range.prototype.getBoundingClientRect ??= () => new DOMRect();
    const measure = vi.spyOn(Range.prototype, 'getBoundingClientRect');
    try {
      ChatBubbles.prototype['measureFocus'](bubble, {textHighlight}, 0, {startElement: bubble, margin: 0});
      return measure.mock.contexts[0] as Range | undefined;
    } finally {
      measure.mockRestore();
    }
  }

  test.each(['document', 'audio'])('counts the quote offset from the %s caption, while search still finds the file name', async(kind) => {
    const {default: getRichSelection} = await import('@helpers/dom/getRichSelection');
    const {getSingleTextSelection} = await import('@components/chat/messageTextCopy');
    const bubble = makeMessageBubble(10, 1);
    bubble.innerHTML = '<div class="message spoilers-container"><div class="document-container"><div class="document-wrapper">' +
      `<div class="${kind}">Plan.pdf 100 KB</div><div class="document-message">Plan A. Plan B.</div></div></div></div>`;
    expect(measuredRange(bubble, {type: 'search', query: 'Plan.pdf'})?.toString()).toBe('Plan.pdf');
    const caption = bubble.querySelector('.document-message')!.firstChild!;
    const selection = document.createRange();
    selection.setStart(caption, 8);
    selection.setEnd(caption, 12);
    const selected = getSingleTextSelection(selection, '.spoilers-container')!;
    const quote = getRichSelection(selected.element, selected.range);
    expect.soft(quote).toMatchObject({text: 'Plan', offset: 8});
    const range = measuredRange(bubble, {type: 'quote', text: quote.text, offset: quote.offset});
    expect(range?.startContainer).toBe(caption);
    expect(range?.startOffset).toBe(8);
  });

  test('the sender above the first file of a group is outside its caption', () => {
    const item = document.createElement('div');
    item.className = 'document-container grouped-item is-first';
    item.innerHTML = '<div class="document-wrapper"><div class="name">Alice</div>' +
      '<div class="document">Plan.pdf</div><div class="document-message">Plan A. Plan B.</div></div>';

    const range = measuredRange(item, {type: 'quote', text: 'Plan', offset: 8});
    expect(range?.startContainer).toBe(item.querySelector('.document-message')!.firstChild);
    expect(range?.startOffset).toBe(8);
  });
});

describe('discussion reply target', () => {
  const DISCUSSION_PEER_ID = -20 as PeerId;
  const THREAD_ID = 5;
  const POST_MID = 77;

  function getTarget(options: {history: number[], messages?: {[mid: number]: any}}, mid = POST_MID) {
    const getHistory = vi.fn(async() => ({count: options.history.length, history: options.history, isEnd: {}}));
    const harness = Object.assign(Object.create(ChatBubbles.prototype), {
      chat: {
        threadId: THREAD_ID,
        getMessageByPeer: (peerId: PeerId, mid: number) => options.messages?.[mid]
      },
      managers: {appMessagesManager: {getHistory}}
    });

    const promise: Promise<{peerId: PeerId, mid: number}> = harness.getDiscussionReplyTarget(DISCUSSION_PEER_ID, mid);
    return {promise, getHistory};
  }

  test('asks the thread for its first message', async() => {
    const {promise, getHistory} = getTarget({history: []});
    await promise;
    expect(getHistory).toHaveBeenCalledWith({
      peerId: DISCUSSION_PEER_ID,
      threadId: THREAD_ID,
      limit: 1,
      offsetId: 1,
      addOffset: -1
    });
  });

  test('a reply to the post goes to its copy that starts the thread', async() => {
    const {promise} = getTarget({
      history: [THREAD_ID],
      messages: {[THREAD_ID]: {_: 'message', mid: THREAD_ID, peerId: DISCUSSION_PEER_ID, fwd_from: {channel_post: POST_MID}}}
    });
    await expect(promise).resolves.toEqual({peerId: DISCUSSION_PEER_ID, mid: THREAD_ID});
  });

  test('an empty history: the reply goes where it points', async() => {
    await expect(getTarget({history: []}).promise).resolves.toEqual({peerId: DISCUSSION_PEER_ID, mid: POST_MID});
  });

  test('a first message that is not at hand: the reply goes where it points', async() => {
    await expect(getTarget({history: [THREAD_ID]}).promise).resolves.toEqual({peerId: DISCUSSION_PEER_ID, mid: POST_MID});
  });

  test('a first message that is no copy of this post: the reply goes where it points', async() => {
    const messages = {
      [THREAD_ID]: {_: 'message', mid: THREAD_ID, peerId: DISCUSSION_PEER_ID, fwd_from: {channel_post: POST_MID + 1}}
    };
    await expect(getTarget({history: [THREAD_ID], messages}).promise).resolves.toEqual({peerId: DISCUSSION_PEER_ID, mid: POST_MID});
    await expect(getTarget({history: [THREAD_ID], messages: {[THREAD_ID]: {_: 'messageService', mid: THREAD_ID}}}).promise)
    .resolves.toEqual({peerId: DISCUSSION_PEER_ID, mid: POST_MID});
  });
});

describe('a name pressed in the direct messages of a channel', () => {
  const DIRECT_PEER_ID = -30 as PeerId;
  const CHANNEL_PEER_ID = -31 as PeerId;
  const WRITER = 40 as PeerId;
  const AUTHOR = 41 as PeerId;

  const message = {
    _: 'message',
    mid: 5,
    peerId: DIRECT_PEER_ID,
    fromId: WRITER,
    fwdFromId: AUTHOR,
    saved_peer_id: outputPeer(WRITER)
  };

  async function press(peerId: PeerId, chat: {isMonoforum?: boolean, canManageDirectMessages?: boolean} = {}) {
    const setInnerPeer = vi.fn();
    const bubbles = constructChatBubbles(ChatBubbles, {
      type: ChatType.Chat,
      peerId: DIRECT_PEER_ID,
      container: document.createElement('div'),
      log: makeChatLogMock(),
      isPreview: false,
      isMonoforum: true,
      canManageDirectMessages: true,
      selection: {isSelecting: false},
      getMessage: (fullMid: FullMid) => fullMid === makeFullMid(DIRECT_PEER_ID, message.mid) ? message : undefined,
      appImManager: {getStackFromElement: noop, setInnerPeer, clickIfSponsoredMessage: noop},
      ...chat
    });
    const bubble = makeMessageBubble(DIRECT_PEER_ID, message.mid);
    await bubbles.onBubblesClick({target: appendPeerName(bubble, peerId), preventDefault: noop, stopPropagation: noop} as any);
    expect(setInnerPeer).toHaveBeenCalledTimes(1);
    const {peerId: opened, monoforumThreadId} = setInnerPeer.mock.calls[0][0];
    return {opened, monoforumThreadId};
  }

  test('opens the thread of the one it is with', async() => {
    await expect(press(WRITER)).resolves.toEqual({opened: DIRECT_PEER_ID, monoforumThreadId: WRITER});
  });

  test.each([
    ['the author of what is forwarded there', AUTHOR],
    ['the channel itself', CHANNEL_PEER_ID]
  ])('opens %s as any other chat does', async(_, peerId) => {
    await expect(press(peerId)).resolves.toEqual({opened: peerId, monoforumThreadId: undefined});
  });

  test.each([
    ['who does not answer for the channel', {canManageDirectMessages: false}],
    ['in another chat', {isMonoforum: false}]
  ])('opens the peer for one %s', async(_, chat) => {
    await expect(press(WRITER, chat)).resolves.toEqual({opened: WRITER, monoforumThreadId: undefined});
  });
});

describe('suspicious peer', () => {
  const MY_ID = 7 as PeerId;
  const USER_ID = 42 as PeerId;
  const SUSPICIOUS: PeerSettings = {_: 'peerSettings', pFlags: {report_spam: true, block_contact: true, add_contact: true}};

  let prevMyId: PeerId;
  let prevIsIdle: boolean;

  beforeEach(() => {
    prevMyId = rootScope.myId;
    prevIsIdle = idleController.isIdle;
    rootScope.myId = MY_ID;
    // * the user is at the window: jsdom's document never has the focus, so the chat would wait for it
    idleController.isIdle = false;
  });

  afterEach(() => {
    rootScope.myId = prevMyId;
    idleController.isIdle = prevIsIdle;
    vi.mocked(apiManagerProxy.getUser).mockReset();
  });

  function createHarness(peerId: PeerId, peerSettings?: PeerSettings) {
    const readHistory = vi.fn(() => Promise.resolve());
    const harness = Object.assign(Object.create(ChatBubbles.prototype), {
      chat: {
        peerId,
        type: ChatType.Chat,
        isPreview: false,
        getHistoryMaxId: () => 150
      },
      managers: {
        appMessagesManager: {readHistory},
        appProfileManager: {getPeerSettings: vi.fn(() => Promise.resolve(SUSPICIOUS))}
      },
      unreaded: new Map<HTMLElement, number>(),
      unreadedSeen: new Set<number>(),
      unreadedChat: {peerId},
      observer: {unobserve: vi.fn()},
      scrollable: {loadedAll: {top: false, bottom: false}},
      getRenderedHistory: (): string[] | undefined => undefined,
      getMiddleware: () => () => true,
      log: Object.assign(vi.fn(), {error: vi.fn(), warn: vi.fn()}),
      messageLinkPolicyStates: new Set(),
      hiddenLinksPendingBubbles: new Set(),
      handleMessageLinkPolicyChange: vi.fn()
    }) as any;

    if(peerSettings) {
      harness.setPeerSettings(peerId, peerSettings);
    }

    return {harness, readHistory};
  }

  const see = (harness: any, mid: number) => {
    const element = document.createElement('div');
    harness.unreaded.set(element, mid);
    harness.onUnreadedInViewport('history', element, mid);
  };

  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  describe('reads in the chat of a user the bar may offer to report', () => {
    test.each([
      {name: 'while it offers to', peerSettings: SUSPICIOUS},
      {name: 'before their settings say whether it does', peerSettings: undefined as PeerSettings | undefined}
    ])('are sent at once $name', async({peerSettings}) => {
      const {harness, readHistory} = createHarness(USER_ID, peerSettings);
      see(harness, 100);
      await settle();
      expect(readHistory).toHaveBeenCalledOnce();
      expect(readHistory).toHaveBeenLastCalledWith(expect.objectContaining({peerId: USER_ID, maxId: 100}));

      harness.onScrolledAllDown();
      expect(readHistory).toHaveBeenLastCalledWith(expect.objectContaining({peerId: USER_ID, maxId: 150, force: true}));
    });
  });

  describe('the settings of a sender who is not a contact', () => {
    test('the plate never brought, after a jump cut it off, are asked for by the chat itself', async() => {
      vi.mocked(apiManagerProxy.getUser).mockReturnValue({_: 'user', id: USER_ID, pFlags: {}} as any);
      const {harness} = createHarness(USER_ID);
      harness.requestMissingPeerSettings(USER_ID);
      await settle();
      expect(harness.managers.appProfileManager.getPeerSettings).toHaveBeenCalledWith(USER_ID);
      expect(harness.handleMessageLinkPolicyChange).toHaveBeenCalledWith(false, true);

      const known = createHarness(USER_ID, SUSPICIOUS);
      known.harness.requestMissingPeerSettings(USER_ID);
      expect(known.harness.managers.appProfileManager.getPeerSettings).not.toHaveBeenCalled();

      vi.mocked(apiManagerProxy.getUser).mockReturnValue({_: 'user', id: USER_ID, pFlags: {contact: true}} as any);
      const contact = createHarness(USER_ID);
      contact.harness.requestMissingPeerSettings(USER_ID);
      expect(contact.harness.managers.appProfileManager.getPeerSettings).not.toHaveBeenCalled();
    });
  });

  describe('a message sent to a suspicious user', () => {
    function createProfileManager(peerSettings: {[peerId: PeerId]: PeerSettings} = {}) {
      const processLocalUpdate = vi.fn();
      let answer: (settings: PeerSettings) => void;
      const manager = Object.assign(Object.create(AppProfileManager.prototype), {
        peerSettings,
        peerSettingsLoading: new Map(),
        apiUpdatesManager: {processLocalUpdate},
        appPeersManager: {
          getOutputPeer: (peerId: PeerId) => ({_: 'peerUser', user_id: peerId}),
          getInputPeerById: (peerId: PeerId) => ({_: 'inputPeerUser', user_id: peerId}),
          isMonoforum: () => false
        },
        appChatsManager: {saveApiChats: vi.fn()},
        appUsersManager: {saveApiUsers: vi.fn()},
        apiManager: {
          invokeApiSingleProcess: ({processResult}: any) => new Promise((resolve) => {
            answer = (settings) => resolve(processResult({_: 'messages.peerSettings', settings, chats: [], users: []}));
          })
        }
      });
      return {manager, processLocalUpdate, answer: (settings: PeerSettings) => answer(settings)};
    }

    test('ends the report and block offers, and only them', () => {
      const settings: PeerSettings = structuredClone(SUSPICIOUS);
      const {manager, processLocalUpdate} = createProfileManager({[USER_ID]: settings});

      manager.endSuspiciousPeer(USER_ID);
      expect(settings.pFlags).toEqual({add_contact: true});
      expect(processLocalUpdate).toHaveBeenCalledOnce();

      manager.endSuspiciousPeer(USER_ID);
      expect(processLocalUpdate).toHaveBeenCalledOnce();
    });

    test('a send answered while the settings are on the way ends the settings that come', async() => {
      const {manager, answer} = createProfileManager();
      const promise = manager.getPeerSettings(USER_ID);
      manager.endSuspiciousPeer(USER_ID);
      answer(structuredClone(SUSPICIOUS));
      expect((await promise).pFlags).toEqual({add_contact: true});
      expect(manager.peerSettingsLoading.size).toBe(0);

      const next = createProfileManager();
      const nextPromise = next.manager.getPeerSettings(USER_ID);
      next.answer(structuredClone(SUSPICIOUS));
      expect((await nextPromise).pFlags).toEqual(SUSPICIOUS.pFlags);
    });

    function createSending(peerId = USER_ID) {
      const {manager: appProfileManager} = createProfileManager();
      const endSuspiciousPeer = vi.spyOn(appProfileManager, 'endSuspiciousPeer');
      const manager = Object.assign(Object.create(AppMessagesManager.prototype), {
        appProfileManager,
        appPeersManager: {peerId: MY_ID},
        tempFinalizeCallbacks: {},
        pendingByRandomId: {},
        pendingTopMsgs: {},
        getMessagePeer: () => peerId,
        getHistoryMessagesStorage: () => ({key: 'history'}),
        getScheduledMessagesStorage: () => ({key: 'scheduled'}),
        getMonoforumThreadId: (): undefined => undefined,
        getHistoryStorage: () => ({history: {unshift: vi.fn()}}),
        saveMessages: vi.fn(),
        setDialogTopMessage: vi.fn(),
        updateMessageContextForInserting: vi.fn()
      }) as any;

      const send = (options: {isScheduled?: boolean, noOutgoingMessage?: boolean} = {}, promise?: Promise<void>) => {
        const message = {_: 'message', id: 0.0001, mid: 0.0001, random_id: '1', peerId, pFlags: {out: true}, promise};
        manager.beforeMessageSending(message, {...options, processAfter: () => {}});
        return message.id;
      };

      const confirm = (tempId: number) => manager.takeTempFinalizeCallbacks(peerId, tempId)?.endSuspiciousPeer?.callback({});
      const waits = (tempId: number) => manager.tempFinalizeCallbacks[makeFullMid(peerId, tempId)];

      return {manager, appProfileManager, endSuspiciousPeer, send, confirm, waits};
    }

    test('ends it once the server has the message, not before', async() => {
      const {appProfileManager, endSuspiciousPeer, send, confirm} = createSending();
      appProfileManager.peerSettings[USER_ID] = structuredClone(SUSPICIOUS);
      const tempId = send();
      expect(endSuspiciousPeer).not.toHaveBeenCalled();

      await confirm(tempId);
      expect(appProfileManager.peerSettings[USER_ID].pFlags).toEqual({add_contact: true});
    });

    test('settings that come between the send and the answer are ended too', async() => {
      const {appProfileManager, send, confirm} = createSending();
      const tempId = send();
      appProfileManager.peerSettings[USER_ID] = structuredClone(SUSPICIOUS);

      await confirm(tempId);
      expect(appProfileManager.peerSettings[USER_ID].pFlags).toEqual({add_contact: true});
    });

    test('a send that makes no message of its own ends it once it is answered', async() => {
      const {appProfileManager, send} = createSending();
      appProfileManager.peerSettings[USER_ID] = structuredClone(SUSPICIOUS);
      let answer!: () => void;
      send({noOutgoingMessage: true}, new Promise<void>((resolve) => answer = resolve));
      await settle();
      expect(appProfileManager.peerSettings[USER_ID].pFlags).toEqual(SUSPICIOUS.pFlags);

      answer();
      await settle();
      expect(appProfileManager.peerSettings[USER_ID].pFlags).toEqual({add_contact: true});

      const refused = createSending();
      refused.send({noOutgoingMessage: true}, Promise.reject(new Error('PEER_FLOOD')));
      await settle();
      expect(refused.endSuspiciousPeer).not.toHaveBeenCalled();
    });

    test('a refused one, a scheduled one, or one to a group or to Saved Messages changes nothing', () => {
      const refused = createSending();
      refused.manager.rejectPendingMessageCallbacks(USER_ID, refused.send(), {type: 'PEER_FLOOD'});
      expect(refused.endSuspiciousPeer).not.toHaveBeenCalled();

      const scheduled = createSending();
      expect(scheduled.waits(scheduled.send({isScheduled: true}))).toBeUndefined();

      for(const peerId of [-USER_ID as PeerId, MY_ID]) {
        const other = createSending(peerId);
        expect(other.waits(other.send())).toBeUndefined();
      }
    });
  });
});

describe('chat loading skeleton integration', () => {
  test('picks outgoing variant for Saved Messages My Notes even when isLikeGroup is true', () => {
    const myId = 100 as PeerId;
    const prevMyId = rootScope.myId;
    rootScope.myId = myId;
    try {
      const harness = Object.assign(Object.create(ChatBubbles.prototype), {
        chat: {
          peerId: myId,
          threadId: myId,
          type: ChatType.Saved,
          isBroadcast: false,
          isLikeGroup: true,
          isBubbleless: false
        }
      });

      expect((harness as any).getLoadingSkeletonOptions()).toEqual({
        variant: 'outgoing',
        hasAvatar: false,
        bubbleless: false
      });

      harness.chat.threadId = 200 as PeerId;
      expect((harness as any).getLoadingSkeletonOptions()).toEqual({
        variant: 'group',
        hasAvatar: false,
        bubbleless: false
      });

      harness.chat.type = ChatType.Chat;
      harness.chat.threadId = undefined;
      expect((harness as any).getLoadingSkeletonOptions()).toEqual({
        variant: 'dm',
        hasAvatar: true,
        bubbleless: false
      });
    } finally {
      rootScope.myId = prevMyId;
    }
  });

  function makeAboveSkeletonHarness() {
    const container = document.createElement('div');
    const scrollable = document.createElement('div');
    const chatInner = document.createElement('div');
    const group = document.createElement('div');
    group.className = 'bubbles-date-group';
    chatInner.append(group);
    scrollable.append(chatInner);
    container.append(scrollable);

    const show = vi.fn();
    const hide = vi.fn();
    const harness = Object.assign(Object.create(ChatBubbles.prototype), {
      container,
      chatInner,
      scrollable: {container: scrollable, loadedAll: {top: false, bottom: true}},
      loadingSkeleton: {show, hide},
      setPeerTempId: 1,
      chat: {
        peerId: 123 as PeerId,
        type: ChatType.Chat,
        isBroadcast: false,
        isLikeGroup: false,
        isBubbleless: false,
        chatPaddingTop: [() => 72],
        chatPaddingBottom: [() => 64]
      }
    });

    return {harness, container, group, show, hide};
  }

  test('hides the above-messages skeleton after a same-chat fast-path re-select increments setPeerTempId', async() => {
    const {harness, container, group, show, hide} = makeAboveSkeletonHarness();
    vi.spyOn(container, 'getBoundingClientRect').mockReturnValue({top: 0, bottom: 800, left: 0, right: 600, width: 600, height: 800} as DOMRect);
    vi.spyOn(group, 'getBoundingClientRect').mockReturnValue({top: 640, bottom: 720, left: 0, right: 600, width: 600, height: 80} as DOMRect);

    const wait = deferred<void>();
    (harness as any).showAboveMessagesSkeleton(wait.promise);
    await pause(30);
    expect(show).toHaveBeenCalledTimes(1);

    // Simulate same-chat fast-path re-select incrementing setPeerTempId without replacing chatInner.
    harness.setPeerTempId = 2;
    wait.resolve();
    await pause(0);
    expect(hide).toHaveBeenCalledTimes(1);
  });

  test('does not mount the above-messages skeleton when waitPromise already settled', async() => {
    const {harness, show} = makeAboveSkeletonHarness();
    (harness as any).showAboveMessagesSkeleton(Promise.resolve());
    await pause(30);
    expect(show).not.toHaveBeenCalled();
  });

  test('playLadderAppearance primes only animated targets and cleans up superseded replays', async() => {
    const liteSpy = vi.spyOn(liteMode, 'isAvailable').mockReturnValue(true);
    const container = document.createElement('div');
    const chatInner = document.createElement('div');
    const scrollable = document.createElement('div');
    scrollable.append(chatInner);
    container.append(scrollable);
    document.body.append(container);

    const makeBubble = (fullMid: string) => {
      const bubble = document.createElement('div');
      bubble.className = 'bubble';
      const wrapper = document.createElement('div');
      wrapper.className = 'bubble-content-wrapper';
      bubble.append(wrapper);
      return {fullMid, bubble, wrapper};
    };

    const g1 = document.createElement('section');
    g1.className = 'bubbles-date-group';
    const b98 = makeBubble('10_98');
    const b99 = makeBubble('10_99');
    g1.append(b98.bubble, b99.bubble);

    const g2 = document.createElement('section');
    g2.className = 'bubbles-date-group';
    const d2 = document.createElement('div');
    d2.className = 'bubble service is-date';
    const d2Content = document.createElement('div');
    d2Content.className = 'bubble-content';
    d2.append(d2Content);
    const d2Fake = document.createElement('div');
    d2Fake.className = 'bubble service is-date is-fake';
    const d2FakeContent = document.createElement('div');
    d2FakeContent.className = 'bubble-content';
    d2Fake.append(d2FakeContent);
    const b100 = makeBubble('10_100');
    g2.append(d2, d2Fake, b100.bubble);

    chatInner.append(g1, g2);

    const byMid: Record<string, HTMLElement> = {
      '10_100': b100.bubble,
      '10_99': b99.bubble,
      '10_98': b98.bubble
    };
    const harness = Object.assign(Object.create(ChatBubbles.prototype), {
      container,
      chat: {},
      chatInner,
      scrollable: {container: scrollable},
      skippedMids: new Set(),
      bubbleGroups: {getItemByBubble: (): any => undefined},
      getRenderedHistory: () => ['10_100', '10_99', '10_98'],
      getBubble: (fullMid: string) => byMid[fullMid],
      setStickyDateManually: vi.fn(),
      log: Object.assign(vi.fn(), {bindPrefix: () => Object.assign(vi.fn(), {warn: vi.fn()})})
    });

    try {
      // 1. Numeric descending order across digit boundaries ("10_100" -> "10_99" -> "10_98") must include all bubbles and preserve stagger delays.
      const firstReplay = (harness as any).playLadderAppearance('10_100', false);
      expect(b100.wrapper.classList.contains('zoom-fade')).toBe(true);
      expect(b99.wrapper.classList.contains('zoom-fade')).toBe(true);
      expect(b98.wrapper.classList.contains('zoom-fade')).toBe(true);
      expect(b100.wrapper.style.transitionDelay).toBe('4ms');
      expect(b99.wrapper.style.transitionDelay).toBe('40ms');
      expect(b98.wrapper.style.transitionDelay).toBe('80ms');
      expect(d2Content.classList.contains('can-zoom-fade')).toBe(true);

      // 2. Starting an Above replay before the Overlay replay finishes must settle the superseded promise and clean up omitted anchor/date elements.
      const secondReplay = (harness as any).playLadderAppearance('10_100', true);
      await expect(firstReplay).resolves.toBeDefined();
      expect(b100.wrapper.classList.contains('can-zoom-fade')).toBe(false);
      expect(b100.wrapper.classList.contains('zoom-fade')).toBe(false);
      expect(d2Content.classList.contains('can-zoom-fade')).toBe(false);
      expect(b99.wrapper.classList.contains('zoom-fade')).toBe(true);
      expect(b98.wrapper.classList.contains('zoom-fade')).toBe(true);
      expect(b99.wrapper.style.transitionDelay).toBe('1ms');
      expect(b98.wrapper.style.transitionDelay).toBe('10ms');

      // 3. Jumping to a non-primary album item ("10_99.5" / missing mid) anchors outward from the nearest rendered bubble ("10_99").
      const albumReplay = (harness as any).playLadderAppearance('10_99.5', false);
      await expect(secondReplay).resolves.toBeDefined();
      expect(b99.wrapper.style.transitionDelay).toBe('4ms');
      expect(b100.wrapper.style.transitionDelay).toBe('40ms');
      expect(b98.wrapper.style.transitionDelay).toBe('40ms');

      // 4. When viewport rects are available, sandbox replays animate only the displayed date copy
      // (`.is-fake` when sticky dates are off, regular when `has-sticky-dates` is set) and skip offscreen nodes.
      vi.spyOn(scrollable, 'getBoundingClientRect').mockReturnValue({top: 0, bottom: 500, height: 500} as DOMRect);
      vi.spyOn(b100.bubble, 'getBoundingClientRect').mockReturnValue({top: 400, bottom: 460, height: 60} as DOMRect);
      vi.spyOn(b99.bubble, 'getBoundingClientRect').mockReturnValue({top: 300, bottom: 360, height: 60} as DOMRect);
      vi.spyOn(b98.bubble, 'getBoundingClientRect').mockReturnValue({top: -200, bottom: -140, height: 60} as DOMRect);
      vi.spyOn(d2Content, 'getBoundingClientRect').mockReturnValue({top: 20, bottom: 50, height: 30} as DOMRect);
      vi.spyOn(d2FakeContent, 'getBoundingClientRect').mockReturnValue({top: 20, bottom: 50, height: 30} as DOMRect);

      const nonStickyReplay = (harness as any).playLadderAppearance('10_100', false);
      await expect(albumReplay).resolves.toBeDefined();
      expect(b98.wrapper.classList.contains('zoom-fade')).toBe(false);
      expect(b99.wrapper.classList.contains('zoom-fade')).toBe(true);
      expect(d2FakeContent.classList.contains('can-zoom-fade')).toBe(true);
      expect(d2Content.classList.contains('can-zoom-fade')).toBe(false);

      container.classList.add('has-sticky-dates');
      vi.spyOn(d2Content, 'getBoundingClientRect').mockReturnValue({top: -100, bottom: -70, height: 30} as DOMRect);
      (harness as any).playLadderAppearance('10_100', false);
      await expect(nonStickyReplay).resolves.toBeDefined();
      expect(d2Content.classList.contains('can-zoom-fade')).toBe(false);
      expect(d2FakeContent.classList.contains('can-zoom-fade')).toBe(false);

      // 5. Broadcast channels with author profiles (`signature_profiles` -> `isLikeGroup`) keep avatars in skeleton options.
      const makeChannelOpts = (isLikeGroup: boolean) => (ChatBubbles.prototype as any).getLoadingSkeletonOptions.call({
        chat: {
          isBroadcast: true,
          isLikeGroup,
          isBubbleless: false,
          type: ChatType.Chat,
          peerId: -100 as PeerId,
          threadId: undefined
        },
        hasBubblelessPeerAvatars: () => false
      });
      expect(makeChannelOpts(false)).toEqual({variant: 'channel', hasAvatar: false, bubbleless: false});
      expect(makeChannelOpts(true)).toEqual({variant: 'channel', hasAvatar: true, bubbleless: false});
      // 6. Local placeholder bubbles (e.g. bot description mid 0, outside grouped history) keep their ladder animation.
      const localBubble = makeBubble('10_0');
      byMid['10_0'] = localBubble.bubble;
      const localReplay = (harness as any).animateAsLadder('10_0', ['10_98', '10_99', '10_100'], false, 0, '');
      expect(localBubble.wrapper.classList.contains('zoom-fade')).toBe(true);
      expect(localBubble.wrapper.style.transitionDelay).toBe('4ms');
      (harness as any).finishActiveLadder?.();
      await expect(localReplay).resolves.toBeDefined();

      // 7. Migrated-group mixed-peer history prefers the exact target mid over lexicographic peer comparison.
      const migratedNew = makeBubble('-100_1');
      const migratedTarget = makeBubble('-200_4');
      const migratedOld = makeBubble('-200_3');
      byMid['-100_1'] = migratedNew.bubble;
      byMid['-200_4'] = migratedTarget.bubble;
      byMid['-200_3'] = migratedOld.bubble;
      (harness as any).getRenderedHistory = () => ['-100_1', '-200_4', '-200_3'];
      const migratedReplay = (harness as any).animateAsLadder('-200_4', [], false, 0, '');
      expect(migratedTarget.wrapper.style.transitionDelay).toBe('4ms');
      expect(migratedNew.wrapper.style.transitionDelay).toBe('40ms');
      expect(migratedOld.wrapper.style.transitionDelay).toBe('40ms');
      (harness as any).finishActiveLadder?.();
      await expect(migratedReplay).resolves.toBeDefined();
    } finally {
      (harness as any).finishActiveLadder?.();
      container.remove();
      liteSpy.mockRestore();
    }
  });

  test('keeps mounted history visible when an uncached same-peer jump supersedes another jump', async() => {
    const peerId = 42 as PeerId;
    const container = document.createElement('div');
    const scrollContainer = document.createElement('div');
    const mountedInner = document.createElement('div');
    mountedInner.className = 'bubbles-inner';
    const detachedStaging = document.createElement('div');
    detachedStaging.className = 'bubbles-inner';
    const paddingTop = document.createElement('div');
    const paddingBottom = document.createElement('div');
    scrollContainer.append(paddingTop, mountedInner, paddingBottom);
    container.append(scrollContainer);

    const show = vi.fn();
    const replaceChildren = vi.fn();
    const historyStorage: any = {
      maxId: 500,
      history: {first: [], last: [], findSliceOffset: (): any => null}
    };

    const harness = Object.assign(Object.create(ChatBubbles.prototype), {
      container,
      chatInner: detachedStaging,
      paddingTop,
      paddingBottom,
      scrollable: {
        container: scrollContainer,
        loadedAll: {top: false, bottom: false},
        replaceChildren,
        setScrollPositionSilently: noop,
        updateThumb: noop,
        onScroll: noop
      },
      chat: {
        peerId,
        type: ChatType.Chat,
        isBroadcast: false,
        isLikeGroup: false,
        isBubbleless: false,
        isBot: false,
        animationGroup: 'chat',
        getHistoryStorage: () => historyStorage,
        getMessage: (): any => undefined,
        getDialogOrTopic: async(): Promise<any> => undefined,
        appImManager: {getChatSavedPosition: (): any => undefined},
        prepareFinishPeerChange: async() => noop,
        revealPreparedBackground: noop,
        chatPaddingTop: [() => 72],
        chatPaddingBottom: [() => 64]
      },
      managers: {
        appMessagesManager: {
          getReadMaxIdIfUnread: async() => 0,
          getInboxReadMaxId: async() => 0
        }
      },
      log: makeChatLogMock(),
      setPeerTempId: 0,
      followStack: [],
      unreaded: new Map(),
      dateMessages: {},
      getMountedBubble: async(): Promise<any> => undefined,
      skippedMids: new Set(),
      getBubbleByPoint: (): any => undefined,
      getRenderedHistory: (): any[] => [],
      cleanupKeepingPeer: noop,
      refreshTestPeerNonContactState: noop,
      createChatInner: () => {
        const el = document.createElement('div');
        el.className = 'bubbles-inner';
        return el;
      },
      gradientUnion: {setInner: noop},
      lazyLoadQueue: {lock: noop, unlock: noop},
      getFirstScreen: noop,
      getHistory1: async() => ({
        cached: false,
        promise: new Promise<void>(() => {}),
        waitPromise: new Promise<void>(() => {})
      }),
      loadingSkeleton: {show, hide: noop, hideTopPagination: noop}
    });

    await harness.setPeer({peerId, lastMsgId: 10, samePeer: true, sameSearch: true});
    expect(show).not.toHaveBeenCalled();
    expect(replaceChildren).not.toHaveBeenCalled();
    expect(mountedInner.parentElement).toBe(scrollContainer);
  });
});

describe('what is taken for the first screen', () => {
  const post = (mid: number, h: number) => ({
    _: 'message',
    pFlags: {},
    mid,
    message: '',
    media: {
      _: 'messageMediaPhoto',
      pFlags: {},
      photo: {_: 'photo', sizes: [{_: 'photoSize', type: 'x', w: 400, h, size: 1}]}
    }
  }) as unknown as Message.message;

  function getOnScreen(posts: Message.message[], history: number[], newestMid?: number) {
    const harness: any = Object.assign(Object.create(ChatBubbles.prototype), {
      scrollableSize: {width: 800, height: 900},
      scrollable: {onScrollOffset: 300},
      chat: {
        peerId: 10,
        managers: rootScope.managers,
        chatPaddingTop: [() => 60],
        chatPaddingBottom: [() => 60],
        appSettings: {messagesTextSize: 16},
        appState: {translatedPeers: {}},
        peerTranslation: {enabled: () => false},
        getMessage: (mid: number) => posts.find((post) => post.mid === mid)
      }
    });

    const {sight} = harness.cutToFirstScreen({history}, {at: 'end'}, newestMid);
    return posts.map(({mid}) => mid!).filter((mid) => sight.isOnScreen(mid));
  }

  // 780 px between the bars: two of 320 and the edge of a third
  const posts = [5, 4, 3, 2, 1].map((mid) => post(mid, 300));

  test('is the last message, which is not in the history, and what fits above it', () => {
    expect(getOnScreen(posts, [4, 3, 2, 1], 5)).toEqual([5, 4, 3]);
  });

  test('counts the last message once when the history has it', () => {
    expect(getOnScreen(posts, [5, 4, 3, 2, 1], 5)).toEqual([5, 4, 3]);
    expect(getOnScreen(posts, [5, 4, 3, 2, 1])).toEqual([5, 4, 3]);
  });
});

test('the arrow of a pinned message opens its own chat or topic, at a message of the group it was before too', async() => {
  const peerId = (100 as ChatId).toPeerId(true);
  const oldGroup = (50 as ChatId).toPeerId(true);
  const setInnerPeer = vi.fn();
  const bubbles = constructChatBubbles(ChatBubbles, {
    type: ChatType.Pinned,
    peerId,
    threadId: 7,
    container: document.createElement('div'),
    log: makeChatLogMock(),
    isPreview: false,
    selection: {isSelecting: false},
    getMessage: (): undefined => undefined,
    appImManager: {getStackFromElement: noop, setInnerPeer, clickIfSponsoredMessage: noop}
  });
  for(const from of [peerId, oldGroup]) {
    const bubble = makeMessageBubble(peerId, 37);
    bubble.dataset.savedFrom = makeFullMid(from, 37);
    const arrow = document.createElement('div');
    arrow.className = 'goto-original';
    bubble.append(arrow);
    await bubbles.onBubblesClick({target: arrow, preventDefault: noop, stopPropagation: noop} as any);
    expect(setInnerPeer).toHaveBeenLastCalledWith(expect.objectContaining({peerId, threadId: 7, lastMsgId: 37, lastMsgPeerId: from}));
  }
});
