// @vitest-environment ./src/tests/domEnv.ts
import {constructChatBubbles, constructListeningChatBubbles, loadChatBubbles, LOAD_CHAT_BUBBLES_TIMEOUT, makeMessageBubble, makeRenderMessageHarness, useMockAppMediaViewer} from '@/tests/helpers/chatBubbles';
import '@lib/polyfill';
import '@helpers/peerIdPolyfill';
import pause from '@helpers/schedulers/pause';
import positionElementByIndex from '@helpers/dom/positionElementByIndex';
import whichChild from '@helpers/dom/whichChild';
import liteMode from '@helpers/liteMode';
import SuperIntersectionObserver from '@helpers/dom/superIntersectionObserver';
import {getMiddleware} from '@helpers/middleware';
import {FullMid, makeFullMid, splitFullMid} from '@appManagers/utils/messages/fullMid';
import {NULL_PEER_ID} from '@appManagers/constants';
import {ChatType} from '@components/chat/chatType';
import {BubbleTimelineKey, compareBubbleTimelineKeys, makeBubbleTimelineKey} from '@components/chat/bubbleTimelineOrder';
import {MEDIA_SPOILER_CLASS} from '@components/wrappers/mediaSpoilerClass';
import {getSolidMessageBodyStructure} from '@components/chat/bubbleParts/solidMessageShell';
import {createPendingWidgetEditHandler} from '@components/chat/bubbleParts/widgetEdit';
import {removeSpoiler} from '@components/wrappers/mediaSpoiler';
import rootScope from '@lib/rootScope';
import apiManagerProxy from '@lib/apiManagerProxy';
import generateEmptyThumb from '@lib/storages/utils/thumbs/generateEmptyThumb';
import {logger, LogTypes} from '@lib/logger';
import lang from '@/lang';
import {formatTime} from '@helpers/date';
import {getFullDate} from '@helpers/date/getFullDate';
import numberThousandSplitter from '@helpers/number/numberThousandSplitter';
import {getSendingStatusIconState} from '@components/sendingStatusIcon';
import wrapDocument from '@components/wrappers/document';
import referencePhoto from '@/tests/helpers/referencePhoto';
import {ManualIntersectionObserverMock} from '@/tests/mocks/intersectionObserver';
import type {MyDocument} from '@appManagers/appDocsManager';
import type {Document as TgDocument, Message, MessageFwdHeader} from '@layer';

let ChatBubbles: typeof import('@components/chat/bubbles').default;
let BubbleGroups: typeof import('@components/chat/bubbleGroups').default;
let STICKY_OFFSET: number;
let MessageRender: typeof import('@components/chat/messageRender').MessageRender;
let wrapVideo: typeof import('@components/wrappers/video').default;
let clickEventName: string;
let appDownloadManager: typeof import('@lib/appDownloadManager').default;

beforeAll(async() => {
  const loaded = await loadChatBubbles();
  ChatBubbles = loaded.bubbles.default;
  BubbleGroups = loaded.BubbleGroups;
  STICKY_OFFSET = loaded.bubbles.STICKY_OFFSET;
  MessageRender = (await import('@components/chat/messageRender')).MessageRender;
  wrapVideo = (await import('@components/wrappers/video')).default;
  clickEventName = (await import('@helpers/dom/clickEvent')).CLICK_EVENT_NAME;
  appDownloadManager = (await import('@lib/appDownloadManager')).default;
  (await import('@stores/appState')).setAppStateSilent('appConfig', {});
  await (await import('@lib/langPack')).default.getCacheLangPackAndApply();
}, LOAD_CHAT_BUBBLES_TIMEOUT);

describe('bubble agent answer room', () => {
  const SCREEN = 600;

  function makeHarness(roomHeight: string) {
    const chatInner = document.createElement('div');
    const question = document.createElement('div');
    chatInner.append(question);
    const paddingBottom = document.createElement('div');
    const container = document.createElement('div');
    container.append(chatInner, paddingBottom);
    document.body.append(container);
    Object.defineProperty(container, 'clientHeight', {value: SCREEN});

    const room = document.createElement('div');
    room.style.height = roomHeight;
    paddingBottom.before(room);

    let questionTop = 100;
    let listEnd = 200;
    let paddingTopPx = 0, paddingBottomPx = 0;
    question.getBoundingClientRect = () => ({top: questionTop} as DOMRect);
    const heights: string[] = [];
    room.getBoundingClientRect = () => {
      heights.push('read:' + room.style.height);
      return {top: listEnd} as DOMRect;
    };

    const harness: any = Object.assign(Object.create(ChatBubbles.prototype), {
      chatInner,
      paddingBottom,
      agentAnswerRoom: room,
      scrollable: {container},
      chat: {isAgent: true, chatPaddingTop: [() => paddingTopPx], chatPaddingBottom: [() => paddingBottomPx]}
    });

    return {
      harness,
      room,
      question,
      heights,
      setLayout: (top: number, end: number) => {
        questionTop = top;
        listEnd = end;
      },
      setPaddings: (top: number, bottom: number) => {
        paddingTopPx = top;
        paddingBottomPx = bottom;
      }
    };
  }

  afterEach(() => {
    document.body.replaceChildren();
  });

  test('a new question is measured with the last one\'s room in place, and the room is written once', () => {
    const {harness, room, question, heights} = makeHarness('250px');
    const observer = new MutationObserver(() => {});
    observer.observe(room, {attributes: true, attributeFilter: ['style']});

    harness.reserveAgentAnswerRoom(question);
    expect(heights).toEqual(['read:250px']);
    expect(observer.takeRecords().length).toBe(1);
    expect(room.style.height).toBe(SCREEN - 100 + 'px');
    observer.disconnect();
  });

  test('the room left after a message comes in says whether it needs a scroll', () => {
    const {harness, question, setLayout} = makeHarness('0px');
    harness.reserveAgentAnswerRoom(question);
    expect(harness.hasAgentAnswerRoom()).toBe(true);

    setLayout(100, 400);
    expect(harness.updateAgentAnswerRoom()).toBe(true);

    setLayout(100, 900);
    expect(harness.updateAgentAnswerRoom()).toBe(false);
    expect(harness.hasAgentAnswerRoom()).toBe(false);
  });

  test('a chat rendered anew goes back to the position it is given', () => {
    const setPeer = vi.fn();
    const harness: any = Object.assign(Object.create(ChatBubbles.prototype), {
      chat: {type: 'chat', peerId: 10},
      cleanup: vi.fn(),
      setPeer
    });
    const position = {mids: [3, 2, 1], top: 120, anchor: {fullMid: '10_2', top: 40}};
    harness.reload(position);
    expect(setPeer).toHaveBeenCalledWith(expect.objectContaining({samePeer: true, savedPosition: position}));

    harness.reload();
    expect(setPeer).toHaveBeenLastCalledWith(expect.objectContaining({savedPosition: undefined}));
  });

  test('at the chat\'s end there is no position to keep: it is rendered from its end', () => {
    const harness: any = Object.assign(Object.create(ChatBubbles.prototype), {
      scrollable: {getDistanceToEnd: () => 0, loadedAll: {bottom: true}},
      chat: {},
      getRenderedLength: () => 10,
      getViewportSlice: (): {invisibleBottom: HTMLElement[]} => ({invisibleBottom: []})
    });
    expect(harness.getScrollPosition()).toBeUndefined();
  });

  // The viewport spans y=100…700. `behind` is the extra distance the list extends under the composer.
  function makeLongLastMessage(top: number, bottom: number, {composer = 0, behind = 0, chat = {}}: {
    composer?: number,
    behind?: number,
    chat?: object
  } = {}) {
    const container = document.createElement('div');
    const bubblesViewport = document.createElement('div');
    const bubble = document.createElement('div');
    bubble.classList.add('bubble');
    bubble.dataset.mid = '7';
    bubble.dataset.peerId = '10';
    container.append(bubble);
    container.getBoundingClientRect = () => ({top: 100, bottom: 700, left: 0, right: 400, width: 400, height: 600} as DOMRect);
    bubblesViewport.getBoundingClientRect = () => ({top: 100, bottom: 700 - composer, left: 0, right: 400, width: 400, height: 600 - composer} as DOMRect);
    const rect = {top, bottom, left: 0, right: 400, width: 400, height: bottom - top} as DOMRect;
    bubble.getBoundingClientRect = () => rect;
    const sliceViewport = vi.fn();
    const harness: any = Object.assign(Object.create(ChatBubbles.prototype), {
      scrollable: {
        container,
        scrollPosition: 5000,
        getDistanceToEnd: () => bottom - 700 + behind,
        loadedAll: {bottom: true}
      },
      chat: {bubblesViewport, ...chat},
      getRenderedLength: () => 1,
      getRenderedHistory: () => ['10_7'],
      sliceViewport,
      getViewportSlice: () => ({invisibleTop: [] as any[], visible: [{element: bubble, rect}], invisibleBottom: [] as any[]})
    });
    return {harness, sliceViewport};
  }

  test('only the start of the last message in sight: the position is kept on that message, where it stands', () => {
    const {harness} = makeLongLastMessage(150, 2700);
    const position = harness.getScrollPosition();
    expect(position).toBeDefined();
    expect(position.anchor).toEqual({fullMid: '10_7', top: 50});
    expect(position.top).toBe(5000);
  });

  test('the middle of the last message in sight: the position is kept on that message, above the screen\'s top', () => {
    const {harness} = makeLongLastMessage(-900, 1700);
    expect(harness.getScrollPosition()?.anchor).toEqual({fullMid: '10_7', top: -1000});
  });

  test('the end of the last message in sight: the chat is at its end, no position is kept', () => {
    const {harness} = makeLongLastMessage(-1900, 700);
    expect(harness.getScrollPosition()).toBeUndefined();
  });

  test('a chat left while a new message scrolls in is at its end: no position is kept', () => {
    const {harness} = makeLongLastMessage(-900, 1100);
    harness.chatInner = harness.scrollingToBubble = document.createElement('div');
    harness.scrolledDown = true;
    harness.getLastBubble = (): undefined => undefined;
    expect(harness.getScrollPosition()).toBeUndefined();

    // * turned back by hand on the way
    harness.scrolledDown = false;
    expect(harness.getScrollPosition()).toBeDefined();
  });

  test('the bottom of a page with newer messages still loading keeps the reading position', () => {
    const {harness} = makeLongLastMessage(-1900, 700);
    harness.scrollable.loadedAll.bottom = false;
    expect(harness.getScrollPosition()?.anchor).toEqual({fullMid: '10_7', top: -2000});
  });

  test('the end of the last message behind the composer is not in sight: the position is kept on that message', () => {
    const {harness} = makeLongLastMessage(-900, 680, {composer: 100, behind: 100});
    expect(harness.getScrollPosition()?.anchor).toEqual({fullMid: '10_7', top: -1000});
  });

  test('the end of the last message just over the composer is in sight: no position is kept', () => {
    const {harness} = makeLongLastMessage(-900, 600, {composer: 100, behind: 200});
    expect(harness.getScrollPosition()).toBeUndefined();
  });

  test('Saved Messages filtered by a tag keeps where it is read for a re-render of its look', () => {
    const {harness} = makeLongLastMessage(-900, 1700, {chat: {savedReaction: [{_: 'reactionEmoji', emoticon: '👍'}]}});
    expect(harness.getScrollPosition()?.anchor).toEqual({fullMid: '10_7', top: -1000});
  });

  test('the room gives the bottom padding what it takes, the question staying where it is', () => {
    const {harness, room, question, setPaddings} = makeHarness('0px');
    harness.reserveAgentAnswerRoom(question);
    expect(room.style.height).toBe(SCREEN - 100 + 'px');

    setPaddings(0, 40);
    expect(harness.followChatPadding(true)).toBe(-40);
    expect(room.style.height).toBe(SCREEN - 100 - 40 + 'px');
    expect(room.classList.contains('follows-padding')).toBe(true);

    setPaddings(0, 0);
    expect(harness.followChatPadding(false)).toBe(40);
    expect(room.style.height).toBe(SCREEN - 100 + 'px');
    expect(room.classList.contains('follows-padding')).toBe(false);

    harness.followChatPadding(true);
    harness.updateAgentAnswerRoom();
    expect(room.classList.contains('follows-padding')).toBe(false);
  });

  test('a padding taking more than the room has ends the room', () => {
    const {harness, room, question, setPaddings} = makeHarness('0px');
    harness.reserveAgentAnswerRoom(question);
    setPaddings(0, SCREEN);
    expect(harness.followChatPadding(true)).toBe(-(SCREEN - 100));
    expect(room.style.height).toBe('0px');
    expect(harness.hasAgentAnswerRoom()).toBe(false);
  });

  test('with no room under a question the padding reads nothing', () => {
    const {harness, room, heights} = makeHarness('0px');
    expect(harness.followChatPadding(true)).toBe(0);
    expect(heights).toEqual([]);
    expect(room.style.height).toBe('0px');
  });

  function contentWatch(harness: any) {
    const {resize, observed} = harness.agentAnswerRoomWatch;
    return {
      observed: observed as Set<Element>,
      resize: resize as ResizeObserver & {callback: ResizeObserverCallback, disconnect: ReturnType<typeof vi.fn>},
      resized: () => resize.callback([], resize)
    };
  }

  test('an answer deleted gives the room back once its placeholder has gone', () => {
    const {harness, room, question, setLayout} = makeHarness('0px');
    harness.reserveAgentAnswerRoom(question);
    const {observed, resized} = contentWatch(harness);
    expect(observed.has(question)).toBe(true);

    setLayout(100, 400);
    resized();
    expect(room.style.height).toBe(SCREEN - 300 + 'px');

    resized();
    expect(room.style.height).toBe(SCREEN - 300 + 'px');
    setLayout(100, 300);
    resized();
    expect(room.style.height).toBe(SCREEN - 200 + 'px');
    setLayout(100, 200);
    resized();
    expect(room.style.height).toBe(SCREEN - 100 + 'px');
  });

  test('a part under the question growing by itself (a widget) takes the room it grows by', () => {
    const {harness, room, question, setLayout} = makeHarness('0px');
    harness.reserveAgentAnswerRoom(question);
    const {resized} = contentWatch(harness);

    setLayout(100, 260);
    resized();
    expect(room.style.height).toBe(SCREEN - 160 + 'px');

    setLayout(100, 900);
    resized();
    expect(room.style.height).toBe('0px');
    expect(harness.hasAgentAnswerRoom()).toBe(false);
    expect(contentWatch(harness).observed.size).toBe(0);
  });

  test('a part coming in under the question is watched, one above it is not', async() => {
    const {harness, question} = makeHarness('0px');
    const above = document.createElement('div');
    harness.chatInner.prepend(above);
    harness.reserveAgentAnswerRoom(question);
    const {observed} = contentWatch(harness);
    expect(observed.has(above)).toBe(false);

    const day = document.createElement('div');
    harness.chatInner.append(day);
    await Promise.resolve();
    expect(observed.has(day)).toBe(true);
    expect(observed.has(question)).toBe(true);

    day.remove();
    await Promise.resolve();
    expect(observed.has(day)).toBe(false);
  });

  test('the question going out of the list takes the room along', async() => {
    const {harness, room, question} = makeHarness('0px');
    harness.reserveAgentAnswerRoom(question);
    expect(harness.hasAgentAnswerRoom()).toBe(true);

    document.body.append(question);
    await Promise.resolve();
    expect(room.style.height).toBe('0px');
    expect(harness.hasAgentAnswerRoom()).toBe(false);
    expect(contentWatch(harness).observed.size).toBe(0);
  });
});

describe('bubble groups order', () => {
  const PEER_ID = 10 as PeerId;
  const MY_ID = 20 as PeerId;
  const DAY = 86400;
  const T = DAY * 20000 + 3600;

  let prevMyId: PeerId;

  beforeEach(() => {
    prevMyId = rootScope.myId;
    rootScope.myId = MY_ID;
  });

  afterEach(() => {
    rootScope.myId = prevMyId;
    document.body.replaceChildren();
  });

  type TestMessage = Message.message & {name: string};

  function incoming(name: string, mid: number, date: number): TestMessage {
    return {
      _: 'message',
      pFlags: {},
      id: mid,
      mid,
      date,
      message: name,
      peer_id: {_: 'peerUser', user_id: PEER_ID.toUserId()},
      peerId: PEER_ID,
      fromId: PEER_ID,
      name
    };
  }

  function outgoing(name: string, mid: number, date: number): TestMessage {
    return {...incoming(name, mid, date), pFlags: {out: true}, fromId: MY_ID};
  }

  function sending(name: string, mid: number, date: number): TestMessage {
    return {...outgoing(name, mid, date), pending: true};
  }

  function confirmed(message: TestMessage, mid: number, date = message.date): TestMessage {
    const {pending, ...rest} = message;
    return {...rest, id: mid, mid, date};
  }

  function ephemeral(name: string, mid: number, date: number, order: number): TestMessage {
    return {
      ...incoming(name, mid, date),
      pFlags: {ephemeral: true},
      ephemeral_id: mid,
      ephemeral_receiver_id: MY_ID.toUserId(),
      ephemeral_order: order
    } as TestMessage;
  }

  function makeChat(type = ChatType.Chat) {
    const root = document.createElement('div');
    document.body.append(root);
    const middlewareHelper = getMiddleware();
    const dateContainers = new Map<number, {container: HTMLElement, groupsLength: number}>();
    const changedMids = new Map<number, number>();
    const chat: any = {
      type,
      peerId: PEER_ID,
      isOutMessage: (message: Message.message) => !!message.pFlags?.out,
      bubbles: {
        getMiddleware: () => middlewareHelper.get(),
        getDateForDateContainer: (timestamp: number) => ({dateTimestamp: Math.floor(timestamp / DAY) * DAY * 1000}),
        getDateContainerByTimestamp: (timestamp: number) => {
          let dateContainer = dateContainers.get(timestamp);
          if(!dateContainer) {
            const container = document.createElement('div');
            container.classList.add('bubbles-date-group');
            for(let i = 0; i < STICKY_OFFSET; ++i) {
              container.append(document.createElement('span'));
            }

            dateContainers.set(timestamp, dateContainer = {container, groupsLength: 0});
            const later = [...dateContainers.keys()].sort((a, b) => a - b).find((key) => key > timestamp);
            root.insertBefore(container, later === undefined ? null : dateContainers.get(later)!.container);
          }

          return dateContainer;
        },
        deleteEmptyDateGroups: () => {},
        changedMids
      },
      selection: {isSelecting: false},
      getMessageByPeer: (_: PeerId, mid: number) => mirror.get(mid)
    };
    const mirror = new Map<number, TestMessage>();

    const bubbleGroups = new BubbleGroups(chat);
    const bubblesToReplace = new Map<HTMLElement, {regroupMessage?: Message.message}>();
    const registry: Record<string, HTMLElement> = {};
    const harness = Object.assign(Object.create(ChatBubbles.prototype), {
      chat,
      chatInner: root,
      bubbles: registry,
      changedMids,
      bubbleGroups,
      bubblesToReplace,
      isAvatarNeeded: () => false,
      createScrollSaver: () => {
        ++scrollSaves;
        return {save: () => {}, restore: () => {}};
      },
      setUnreadDelimiter: (): void => undefined,
      prepareToSaveScroll: () => ({}),
      lazyLoadQueue: {setAllSeen: () => {}},
      safeRenderMessage: (): void => undefined
    }) as any;
    const batchLog = Object.assign(() => {}, {groupCollapsed: () => {}, groupEnd: () => {}});
    let scrollSaves = 0;

    const bubbles = new Map<string, HTMLElement>();
    const makeBubble = (message: TestMessage) => {
      const bubble = document.createElement('div');
      bubble.classList.add('bubble');
      bubble.dataset.name = message.name;
      bubbles.set(message.name, bubble);
      return bubble;
    };

    return {
      root,
      bubbleGroups,
      stageReplacement(name: string) {
        const transaction: {regroupMessage?: Message.message} = {};
        bubblesToReplace.set(bubbles.get(name)!, transaction);
        return transaction;
      },
      render(...messages: TestMessage[]) {
        const {groups} = harness.groupBubbles(messages.map((message) => ({
          bubble: makeBubble(message),
          message,
          reverse: false
        })));
        bubbleGroups.mountUnmountGroups(groups);
      },
      startRendering(...messages: TestMessage[]) {
        return messages.map((message) => {
          const bubble = makeBubble(message);
          registry[harness.makeFullMid(message)] = bubble;
          return {bubble, message, reverse: false, promises: [] as Promise<any>[], updatePosition: true};
        });
      },
      batch(queue: Array<{bubble: HTMLElement, message: TestMessage}>) {
        return harness.processBatch(queue, <T>(promise: T) => promise, batchLog);
      },
      sent(message: TestMessage, mid: number) {
        const bubble = bubbles.get(message.name)!;
        mirror.set(mid, confirmed(message, mid));
        harness.changedMids.set(message.mid, mid);
        delete registry[harness.makeFullMid(message)];
        registry[harness.makeFullMid(confirmed(message, mid))] = bubble;
        bubble.dataset.mid = '' + mid;
      },
      rerenderAlbum(was: TestMessage, main: TestMessage) {
        const bubble = bubbles.get(was.name)!;
        const fullMid = harness.makeFullMid(was);
        registry[fullMid] = bubble;
        harness.rerenderGroupedBubble(bubble, fullMid, main);
      },
      history() {
        return harness.getRenderedHistory('asc');
      },
      update(message: TestMessage, options?: {regroup?: boolean}) {
        harness.updateGroupedMessage(bubbles.get(message.name), message, options);
      },
      finalize(message: TestMessage) {
        harness.repositionMessageBubblePreservingScroll(bubbles.get(message.name), message);
      },
      commitReplacement(message: TestMessage) {
        bubbleGroups.mountUnmountGroups(harness.repositionMessageBubble(bubbles.get(message.name), message, false));
      },
      scrollSaves() {
        return scrollSaves;
      },
      remove(name: string) {
        bubbleGroups.removeAndUnmountBubble(bubbles.get(name)!);
      },
      // as `destroyBubble` leaves it for the time the deleted bubble fades
      removeLeavingPlaceholder(name: string) {
        const bubble = bubbles.get(name)!;
        const group = bubble.parentElement!, day = group.parentElement!;
        const groupIndex = whichChild(group), index = whichChild(bubble);
        this.remove(name);
        const [parent, position] = group.parentElement ? [group, index] : [day, groupIndex];
        positionElementByIndex(document.createElement('div'), parent, position, -1);
      },
      order() {
        return Array.from(root.querySelectorAll<HTMLElement>('.bubble')).map((bubble) => bubble.dataset.name);
      },
      days() {
        return Array.from(root.children).map((day) => {
          return Array.from(day.querySelectorAll<HTMLElement>('.bubble')).map((bubble) => bubble.dataset.name);
        }).filter((names) => names.length);
      },
      groups() {
        return Array.from(root.querySelectorAll('.bubbles-group')).map((group) => {
          return Array.from(group.querySelectorAll<HTMLElement>('.bubble')).map((bubble) => bubble.dataset.name);
        });
      },
      expectConsistent() {
        const name = (item: {bubble: HTMLElement}) => item.bubble.dataset.name;
        expect(bubbleGroups.itemsArr.map(name).reverse()).toEqual(this.order());
        expect(bubbleGroups.groups.map((group) => group.items.map(name).reverse()).reverse()).toEqual(this.groups());
        expect(bubbleGroups.itemsArr.every((item) => item.mounted && item.bubble.isConnected)).toBe(true);
      }
    };
  }

  describe('messages that come between the ones on the screen', () => {
    test('take their places in a group that another\'s message splits at the same time', () => {
      const chat = makeChat();
      chat.render(outgoing('1', 101, T), outgoing('2', 102, T), outgoing('5', 105, T), outgoing('8', 108, T));
      chat.render(incoming('3', 103, T), outgoing('6', 106, T), outgoing('7', 107, T));

      expect(chat.order()).toEqual(['1', '2', '3', '5', '6', '7', '8']);
      chat.expectConsistent();
    });

    test('take their places in a group split twice', () => {
      const chat = makeChat();
      chat.render(outgoing('1', 101, T), outgoing('4', 104, T), outgoing('7', 107, T), outgoing('10', 110, T));
      chat.render(incoming('2', 102, T), outgoing('5', 105, T), incoming('6', 106, T), outgoing('8', 108, T), outgoing('9', 109, T));

      expect(chat.order()).toEqual(['1', '2', '4', '5', '6', '7', '8', '9', '10']);
      chat.expectConsistent();
    });
  });

  describe('messages that come while a deleted one fades', () => {
    test('stand below the older groups when the deleted one was a group of its own', () => {
      const chat = makeChat();
      chat.render(incoming('1', 101, T), outgoing('2', 102, T), incoming('3', 103, T));
      chat.removeLeavingPlaceholder('1');
      chat.render(outgoing('4', 104, T));

      expect(chat.order()).toEqual(['2', '3', '4']);
      chat.expectConsistent();
    });

    test('stand below the older ones of the group the deleted one was in', () => {
      const chat = makeChat();
      chat.render(outgoing('1', 101, T), outgoing('2', 102, T), outgoing('3', 103, T));
      chat.removeLeavingPlaceholder('2');
      chat.render(outgoing('4', 104, T));

      expect(chat.order()).toEqual(['1', '3', '4']);
      chat.expectConsistent();
    });

    test('stand above everything when they are the oldest', () => {
      const chat = makeChat();
      chat.render(incoming('5', 105, T), outgoing('6', 106, T), incoming('7', 107, T));
      chat.removeLeavingPlaceholder('5');
      chat.render(incoming('4', 104, T));

      expect(chat.order()).toEqual(['4', '6', '7']);
      chat.expectConsistent();
    });
  });

  describe('forwards from accounts that hide themselves', () => {
    function hidden(name: string, mid: number, date: number, fromName: string): TestMessage {
      return {
        ...incoming(name, mid, date),
        fromId: NULL_PEER_ID,
        fwd_from: {_: 'messageFwdHeader', pFlags: {}, from_name: fromName, date: date - 3600}
      };
    }

    test('share a group only under one name', () => {
      const chat = makeChat();
      chat.render(hidden('a', 100, T, 'Alice'), hidden('b', 101, T, 'Bob'), hidden('c', 102, T, 'Bob'));

      expect(chat.groups()).toEqual([['a'], ['b', 'c']]);
      chat.expectConsistent();
    });

    test('leave the group of a name they no longer have', () => {
      const chat = makeChat();
      chat.render(hidden('a', 100, T, 'Alice'), hidden('b', 101, T, 'Alice'));
      expect(chat.groups()).toEqual([['a', 'b']]);

      chat.update(hidden('b', 101, T, 'Bob'));

      expect(chat.groups()).toEqual([['a'], ['b']]);
      chat.expectConsistent();
    });
  });

  describe('a send the server confirms', () => {
    test.each([
      ['a file the text sent during its upload was read before', 103, 'sent'],
      ['a text read before its confirmation came', 101, 'read']
    ])('%s: %d comes %s', async(_, mid, status) => {
      const chat: any = {
        type: ChatType.Chat,
        peerId: PEER_ID,
        messagesStorageKey: '10_history',
        getHistoryStorage: () => ({readOutboxMaxId: 102}),
        container: document.createElement('div'),
        log: logger('test', LogTypes.None)
      };
      const events = vi.mocked(rootScope.addEventListener).mockClear();
      const bubbles: any = constructChatBubbles(ChatBubbles, chat);
      const listeners = Object.fromEntries(events.mock.calls);
      const tempId = 100.0001;
      const tempMessage = sending('', tempId, T);
      const message = confirmed(tempMessage, mid, T + 125);
      const bubble = makeMessageBubble(PEER_ID, tempId);
      bubble.classList.add('is-outgoing', 'is-out');
      bubble.append(Object.assign(document.createElement('span'), {className: 'time'}));
      document.body.append(bubble);
      bubbles.bubbles[makeFullMid(tempMessage)] = bubble;
      bubbles.unreadOut.add(tempId);

      bubbles.updateUnreadByDialog();
      listeners.message_sent({storageKey: chat.messagesStorageKey, tempId, tempMessage, mid, message});
      await new Promise(requestAnimationFrame);

      expect(getSendingStatusIconState(bubble.querySelector('.time-sending-status')!)).toBe(status);
    });

    test('keeps an incoming message that arrives late above the sends that came after it', () => {
      const chat = makeChat();
      const x = incoming('x', 100, T);
      chat.render(x);

      const a = sending('a', 100.0001, T + 10);
      const b = sending('b', 100.0002, T + 11);
      chat.render(a);
      chat.render(b);
      expect(chat.order()).toEqual(['x', 'a', 'b']);

      chat.update(confirmed(a, 102));
      expect(chat.order()).toEqual(['x', 'a', 'b']);
      chat.render(incoming('i', 101, T + 9));
      expect(chat.order()).toEqual(['x', 'i', 'a', 'b']);
      chat.update(confirmed(b, 103));
      expect(chat.order()).toEqual(['x', 'i', 'a', 'b']);
      chat.render(sending('c', 103.0001, T + 20));

      expect(chat.order()).toEqual(['x', 'i', 'a', 'b', 'c']);
      expect(chat.groups()).toEqual([['x', 'i'], ['a', 'b', 'c']]);
      chat.expectConsistent();
    });

    test('takes the later sends along when a send is rebuilt from the server message', () => {
      const chat = makeChat();
      chat.render(incoming('x', 100, T));
      const a = sending('a', 100.0001, T + 10);
      chat.render(a);
      chat.render(sending('b', 100.0002, T + 11));

      chat.update(confirmed(a, 101), {regroup: true});

      expect(chat.order()).toEqual(['x', 'a', 'b']);
      chat.expectConsistent();
    });

    test('keeps the view in place with one measurement however many sends move', () => {
      const chat = makeChat();
      chat.render(incoming('x', 100, T));
      const [a, ...later] = [100.0001, 100.0002, 100.0003, 100.0004, 100.0005].map((mid, idx) => {
        return sending('abcde'[idx], mid, T + 10 + idx);
      });
      for(const send of [a, ...later]) {
        chat.render(send);
      }
      chat.render(incoming('i', 101, T + 20));
      expect(chat.order()).toEqual(['x', 'a', 'b', 'c', 'd', 'e', 'i']);
      const savesBefore = chat.scrollSaves();

      chat.update(confirmed(a, 102));

      expect(chat.order()).toEqual(['x', 'i', 'a', 'b', 'c', 'd', 'e']);
      expect(chat.scrollSaves() - savesBefore).toBe(1);
      chat.expectConsistent();
    });

    test('works the same whichever of two confirmations reaches the bubble first', () => {
      const chat = makeChat();
      chat.render(incoming('x', 100, T));
      const a = sending('a', 100.0001, T + 10);
      chat.render(a);

      chat.update(confirmed(a, 101));
      chat.update(confirmed(a, 101));

      expect(chat.order()).toEqual(['x', 'a']);
      chat.expectConsistent();
    });

    test('puts a message that arrives meanwhile under what is still being sent, and the sends under it when sent', () => {
      const chat = makeChat();
      chat.render(incoming('x', 100, T));
      const a = sending('a', 100.0001, T + 10);
      const b = sending('b', 100.0002, T + 11);
      chat.render(a);
      chat.render(b);
      chat.render(incoming('i', 101, T + 12));

      expect(chat.order()).toEqual(['x', 'a', 'b', 'i']);
      expect(chat.groups()).toEqual([['x'], ['a', 'b'], ['i']]);
      chat.expectConsistent();

      chat.update(confirmed(a, 102));

      expect(chat.order()).toEqual(['x', 'i', 'a', 'b']);
      expect(chat.groups()).toEqual([['x', 'i'], ['a', 'b']]);
      chat.expectConsistent();

      chat.update(confirmed(b, 103));

      expect(chat.order()).toEqual(['x', 'i', 'a', 'b']);
      chat.expectConsistent();
    });

    test('moves a long upload once, when it is sent, however many messages go out meanwhile', () => {
      const chat = makeChat();
      chat.render(incoming('x', 100, T));
      const f = sending('f', 100.0001, T + 1);
      chat.render(f);

      const t1 = sending('t1', 100.0002, T + 5);
      chat.render(t1);
      chat.update(confirmed(t1, 101));
      expect(chat.order()).toEqual(['x', 'f', 't1']);

      const t2 = sending('t2', 101.0001, T + 6);
      chat.render(t2);
      chat.update(confirmed(t2, 102));
      expect(chat.order()).toEqual(['x', 'f', 't1', 't2']);
      chat.expectConsistent();

      chat.update(confirmed(f, 103, T + 600));

      expect(chat.order()).toEqual(['x', 't1', 't2', 'f']);
      expect(chat.groups()).toEqual([['x'], ['t1', 't2'], ['f']]);
      chat.expectConsistent();
    });

    test('puts a send whose bubble comes in after an earlier send was confirmed behind that one', async() => {
      const chat = makeChat();
      chat.render(incoming('x', 100, T));
      const a = sending('a', 100.0001, T + 10);
      const b = sending('b', 100.0002, T + 11);
      const c = sending('c', 100.0003, T + 12);
      await chat.batch(chat.startRendering(a));

      chat.sent(a, 102);
      chat.update(confirmed(a, 102));
      await chat.batch(chat.startRendering(b));
      expect(chat.order()).toEqual(['x', 'a', 'b']);
      chat.render(incoming('i', 101, T + 9));
      expect(chat.order()).toEqual(['x', 'i', 'a', 'b']);
      await chat.batch(chat.startRendering(c));

      expect(chat.order()).toEqual(['x', 'i', 'a', 'b', 'c']);
      expect(chat.groups()).toEqual([['x', 'i'], ['a', 'b', 'c']]);
      chat.expectConsistent();

      chat.sent(c, 103);
      chat.update(confirmed(c, 103));
      expect(chat.order()).toEqual(['x', 'i', 'a', 'b', 'c']);
      chat.sent(b, 104);
      chat.update(confirmed(b, 104));

      expect(chat.order()).toEqual(['x', 'i', 'a', 'c', 'b']);
      chat.expectConsistent();
    });

    test('puts a late bubble behind an earlier send the server took before its own bubble came in', async() => {
      const chat = makeChat();
      chat.render(incoming('x', 100, T));
      const a = sending('a', 100.0001, T + 10);
      const b = sending('b', 100.0002, T + 11);
      const queue = chat.startRendering(a);
      chat.sent(a, 101);
      await chat.batch(queue);
      chat.update(confirmed(a, 101));
      chat.render(incoming('i', 102, T + 12));
      await chat.batch(chat.startRendering(b));

      expect(chat.order()).toEqual(['x', 'a', 'b', 'i']);
      chat.expectConsistent();
    });

    test('keeps late bubbles in the order they were sent, whichever comes in first', async() => {
      const chat = makeChat();
      chat.render(incoming('x', 100, T));
      const a = sending('a', 100.0001, T + 10);
      const [b, c, d, e] = [100.0002, 100.0003, 100.0004, 100.0005].map((mid, idx) => sending('bcde'[idx], mid, T + 11 + idx));
      await chat.batch(chat.startRendering(a));
      await chat.batch(chat.startRendering(b));
      chat.sent(a, 102);
      chat.update(confirmed(a, 102));
      expect(chat.order()).toEqual(['x', 'a', 'b']);

      await chat.batch(chat.startRendering(e));
      await chat.batch(chat.startRendering(c));
      await chat.batch(chat.startRendering(d));

      expect(chat.order()).toEqual(['x', 'a', 'b', 'c', 'd', 'e']);
      chat.expectConsistent();
    });

    test('puts a send made after the earlier ones were moved behind a confirmed one after them', async() => {
      const chat = makeChat();
      chat.render(incoming('x', 100, T));
      const a = sending('a', 100.0001, T + 10);
      const b = sending('b', 100.0002, T + 11);
      chat.render(a);
      chat.render(b);
      chat.sent(a, 101);
      chat.update(confirmed(a, 101));

      chat.render(sending('c', 101.0001, T + 12));

      expect(chat.order()).toEqual(['x', 'a', 'b', 'c']);
      chat.expectConsistent();
    });

    test('leaves a long upload rendered late above the messages sent after it', async() => {
      const chat = makeChat();
      chat.render(incoming('x', 100, T));
      const f = sending('f', 100.0001, T + 1);
      const t1 = sending('t1', 100.0002, T + 5);
      await chat.batch(chat.startRendering(t1));
      chat.sent(t1, 101);
      chat.update(confirmed(t1, 101));
      await chat.batch(chat.startRendering(f));

      expect(chat.order()).toEqual(['x', 'f', 't1']);
      chat.expectConsistent();
    });

    test('keeps a send above a message the server made after it', () => {
      const chat = makeChat();
      chat.render(incoming('x', 100, T));
      const a = sending('a', 100.0001, T + 10);
      chat.render(a);
      chat.render(incoming('i', 103, T + 11));

      expect(chat.order()).toEqual(['x', 'a', 'i']);

      chat.update(confirmed(a, 102));

      expect(chat.order()).toEqual(['x', 'a', 'i']);
      expect(chat.groups()).toEqual([['x'], ['a'], ['i']]);
      chat.expectConsistent();
    });

    test('groups by the date the server gave the message', () => {
      const chat = makeChat();
      chat.render(incoming('x', 100, T));
      const a = sending('a', 100.0001, T + 10);
      chat.render(a);

      chat.update(confirmed(a, 101, T + 300));
      chat.render(outgoing('b', 102, T + 301));

      expect(chat.groups()).toEqual([['x'], ['a', 'b']]);
      chat.expectConsistent();
    });

    test('joins the group before it when the server dates it close enough', () => {
      const chat = makeChat();
      chat.render(outgoing('x', 100, T));
      const a = sending('a', 100.0001, T + 200);
      chat.render(a);
      expect(chat.groups()).toEqual([['x'], ['a']]);

      chat.update(confirmed(a, 101, T + 50));

      expect(chat.groups()).toEqual([['x', 'a']]);
      chat.expectConsistent();
    });

    test('moves a send the server dates the next day under that day', () => {
      const chat = makeChat();
      const midnight = T - 3600 + DAY;
      chat.render(incoming('x', 100, midnight - 30));
      const a = sending('a', 100.0001, midnight - 1);
      chat.render(a);

      chat.update(confirmed(a, 101, midnight + 1));

      expect(chat.days()).toEqual([['x'], ['a']]);
      chat.expectConsistent();
    });

    test('keeps a send still on its way at midnight under its own day', () => {
      const chat = makeChat();
      const midnight = T - 3600 + DAY;
      chat.render(incoming('x', 100, midnight - 60));
      const a = sending('a', 100.0001, midnight - 10);
      chat.render(a);
      chat.render(incoming('y', 101, midnight + 10));

      expect(chat.days()).toEqual([['x', 'a'], ['y']]);
      chat.expectConsistent();

      chat.update(confirmed(a, 102, midnight + 20));

      expect(chat.days()).toEqual([['x'], ['y', 'a']]);
      chat.expectConsistent();
    });

    test('keeps a send moved behind an earlier one under its own day', () => {
      const chat = makeChat();
      const midnight = T - 3600 + DAY;
      chat.render(incoming('x', 100, midnight - 60));
      const a = sending('a', 100.0001, midnight - 10);
      const b = sending('b', 100.0002, midnight - 5);
      chat.render(a);
      chat.render(b);
      chat.render(incoming('y', 101, midnight + 5));

      chat.update(confirmed(a, 102, midnight + 10));

      expect(chat.days()).toEqual([['x', 'b'], ['y', 'a']]);
      chat.expectConsistent();

      chat.update(confirmed(b, 103, midnight + 11));

      expect(chat.days()).toEqual([['x'], ['y', 'a', 'b']]);
      chat.expectConsistent();
    });

    test('leaves a replacement being staged to the batch that commits it', () => {
      const chat = makeChat();
      chat.render(incoming('x', 100, T));
      const a = sending('a', 100.0001, T + 10);
      chat.render(a);
      chat.render(incoming('i', 101, T + 11));
      const transaction = chat.stageReplacement('a');

      const final = confirmed(a, 102);
      chat.update(final);

      expect(chat.order()).toEqual(['x', 'a', 'i']);
      expect(transaction.regroupMessage).toBe(final);
      chat.expectConsistent();
    });

    test('shows the sends the server took before the batch that mounts them began', async() => {
      const chat = makeChat();
      chat.render(incoming('x', 100, T));
      const a = sending('a', 100.0001, T + 10);
      await chat.batch(chat.startRendering(a));
      chat.sent(a, 101);
      chat.update(confirmed(a, 101));

      const b = sending('b', 101.0001, T + 11);
      const c = sending('c', 101.0002, T + 12);
      const queue = chat.startRendering(b, c);
      chat.sent(b, 102);
      chat.sent(c, 103);
      await chat.batch(queue);

      expect(chat.order()).toEqual(['x', 'a', 'b', 'c']);
      expect(chat.groups()).toEqual([['x'], ['a', 'b', 'c']]);
      chat.expectConsistent();

      chat.update(confirmed(b, 102));
      chat.update(confirmed(c, 103));

      expect(chat.order()).toEqual(['x', 'a', 'b', 'c']);
      expect(chat.groups()).toEqual([['x'], ['a', 'b', 'c']]);
      chat.expectConsistent();
    });

    test('groups a scheduled send the server took before its batch began by the message it became', async() => {
      // Scheduled chats receive no history_update to rekey the bubble after message_sent.
      const chat = makeChat(ChatType.Scheduled);
      const a = sending('a', 100.0001, T + 600);
      const queue = chat.startRendering(a);
      chat.sent(a, 101);
      await chat.batch(queue);

      expect(chat.history()).toEqual(['10_101']);
      chat.expectConsistent();
    });

    test.each([
      ['a send the server took before its render began', () => {
        const a = sending('a', 100.0001, T + 10);
        return {event: a, now: confirmed(a, 101), changedMids: new Map([[a.mid, 101]])};
      }],
      ['a message edited in the batch it came in', () => {
        const a = incoming('a', 101, T + 10);
        return {event: a, now: {...a, message: 'a, edited', edit_date: T + 11}, changedMids: new Map<number, number>()};
      }]
    ])('renders %s as it is by now', async(_, make) => {
      const {event, now, changedMids} = make();
      const safeRenderMessage = vi.fn();
      const harness = Object.assign(Object.create(ChatBubbles.prototype), {
        log: {bindPrefix: () => () => {}},
        chatInner: document.createElement('div'),
        getMiddleware: () => () => true,
        scrollable: {loadedAll: {top: true, bottom: true}},
        changedMids,
        chat: {getMessageByPeer: (peerId: PeerId, mid: number) => peerId === PEER_ID && mid === now.mid ? now : undefined},
        batchProcessor: {},
        safeRenderMessage,
        checkIfEmptyPlaceholderNeeded: (): void => undefined
      }) as any;

      await harness.performHistoryResult({history: [event]}, false);

      expect(safeRenderMessage).toHaveBeenCalledOnce();
      expect(safeRenderMessage.mock.calls[0][0].message).toBe(now);
    });
  });

  describe('an album', () => {
    test('goes by its oldest item when that one comes after the album was rendered', () => {
      const chat = makeChat();
      chat.render(incoming('x', 99, T));
      const b: TestMessage = {...incoming('b', 101, T + 1), grouped_id: 'g'};
      chat.render(b);

      chat.rerenderAlbum(b, {...incoming('a', 100, T + 1), grouped_id: 'g'});

      expect(chat.history()).toEqual(['10_99', '10_100']);
      chat.expectConsistent();
    });
  });

  describe('grouping', () => {
    test('joins the nearest group of a sender, not one further away', () => {
      const chat = makeChat();
      chat.render(outgoing('1', 1, T + 300));
      chat.render(outgoing('2', 2, T + 100));
      chat.render(outgoing('3', 3, T + 200));

      expect(chat.order()).toEqual(['1', '2', '3']);
      expect(chat.groups()).toEqual([['1'], ['2', '3']]);
      chat.expectConsistent();
    });

    test('keeps every message on screen when a deletion joins two groups', () => {
      const chat = makeChat();
      chat.render(outgoing('3', 3, T + 100));
      chat.render(outgoing('1', 1, T));
      chat.render(outgoing('2', 2, T + 200));
      chat.render(incoming('s', 4, T + 140));
      chat.render(outgoing('5', 5, T + 150));
      expect(chat.order()).toEqual(['1', '2', '3', 's', '5']);

      chat.remove('s');

      expect(chat.order()).toEqual(['1', '2', '3', '5']);
      expect(chat.groups()).toEqual([['1'], ['2', '3', '5']]);
      chat.expectConsistent();
    });
  });

  describe('ephemeral messages', () => {
    const EPHEMERAL = 0x200000000;

    test('go between the history messages dated around them', () => {
      const chat = makeChat();
      chat.render(incoming('40', 40, T - 1), incoming('50', 50, T + 1));
      chat.render(ephemeral('e', EPHEMERAL + 7, T, 1));

      expect(chat.order()).toEqual(['40', 'e', '50']);
      chat.expectConsistent();
    });

    test('come after a history message of the same second, and after each other in the order they came', () => {
      const chat = makeChat();
      chat.render(incoming('100', 100, T));
      chat.render(ephemeral('second', EPHEMERAL + 1, T, 2), ephemeral('first', EPHEMERAL + 50, T, 1));

      expect(chat.order()).toEqual(['100', 'first', 'second']);
      chat.expectConsistent();
    });

    test('are placed from the history around them even when a batch brings them first', () => {
      const chat = makeChat();
      chat.render(ephemeral('e', EPHEMERAL + 7, T, 1), incoming('40', 40, T - 1), incoming('50', 50, T + 1));

      expect(chat.order()).toEqual(['40', 'e', '50']);
      chat.expectConsistent();
    });

    test('stay put when history with skewed dates comes around them', () => {
      const chat = makeChat();
      chat.render(outgoing('r1', 100, T + 2), incoming('r2', 101, T));
      chat.render(ephemeral('e', EPHEMERAL + 1, T + 1, 1));
      chat.render(sending('a', 101.0001, T + 3));

      expect(chat.order()).toEqual(['r1', 'r2', 'e', 'a']);
      chat.expectConsistent();
    });

    test('let a message that arrives after them follow them', () => {
      const chat = makeChat();
      chat.render(incoming('100', 100, T));
      chat.render(ephemeral('e', EPHEMERAL + 1, T + 5, 1));
      chat.render(incoming('101', 101, T + 4));
      const a = sending('a', 101.0001, T + 6);
      chat.render(a);
      chat.update(confirmed(a, 102));

      expect(chat.order()).toEqual(['100', 'e', '101', 'a']);
      chat.expectConsistent();
    });

    test('stay under the command they answer when the answer comes before the command is confirmed', () => {
      const chat = makeChat();
      chat.render(incoming('x', 100, T));
      const command = sending('command', 100.0001, T + 10);
      chat.render(command);
      chat.render(ephemeral('answer', EPHEMERAL + 1, T + 11, 1));
      expect(chat.order()).toEqual(['x', 'command', 'answer']);

      chat.update(confirmed(command, 101, T + 10));

      expect(chat.order()).toEqual(['x', 'command', 'answer']);
      chat.expectConsistent();
    });

    test.each(['on its own bubble', 'by its batch'] as const)('stay under a streamed message made final %s', (way) => {
      const chat = makeChat();
      chat.render(incoming('h', 100, T));
      const draft = incoming('draft', 100.0001, T + 1);
      chat.render(draft);
      chat.render(ephemeral('e', EPHEMERAL + 1, T + 2, 1));
      expect(chat.order()).toEqual(['h', 'draft', 'e']);

      const final: TestMessage = {...draft, id: 101, mid: 101};
      if(way === 'on its own bubble') chat.finalize(final);
      else chat.commitReplacement(final);

      expect(chat.order()).toEqual(['h', 'draft', 'e']);
      chat.expectConsistent();
    });

    test('come before an upload the server dates after them', () => {
      const chat = makeChat();
      chat.render(incoming('x', 100, T));
      const f = sending('f', 100.0001, T);
      chat.render(f);
      chat.render(ephemeral('e', EPHEMERAL + 1, T + 60, 1));
      expect(chat.order()).toEqual(['x', 'f', 'e']);

      chat.update(confirmed(f, 101, T + 600));

      expect(chat.order()).toEqual(['x', 'e', 'f']);
      chat.expectConsistent();
    });

    test('older than every message on screen go above them, under older history loaded later', () => {
      const chat = makeChat();
      chat.render(incoming('100', 100, T));
      chat.render(ephemeral('e', EPHEMERAL + 1, T - 60, 1));
      chat.render(incoming('90', 90, T - 120));

      expect(chat.order()).toEqual(['90', 'e', '100']);
      chat.expectConsistent();
    });
  });

  describe('the timeline key', () => {
    function key(message: TestMessage, position = message.mid!) {
      return makeBubbleTimelineKey(message, message.mid!, Math.floor(message.date / DAY) * DAY * 1000, position);
    }

    test('orders history by id even when dates disagree', () => {
      expect(compareBubbleTimelineKeys(key(incoming('a', 50, T + 1)), key(incoming('b', 100, T)))).toBeLessThan(0);
    });

    test('is a total order', () => {
      const keys: BubbleTimelineKey[] = [
        key(incoming('a', 100, T + 2)),
        key(incoming('b', 101, T)),
        key(incoming('c', 102, T + 1)),
        key(ephemeral('e', 0x200000001, T + 1, 1), 101),
        key(ephemeral('f', 0x200000002, T + 1, 2), 101),
        key(ephemeral('g', 0x200000003, T, 3), 100),
        key(sending('s', 102.0001, T - 10)),
        key(sending('t', 102.0002, T - 20)),
        key(sending('u', 102.0003, T - DAY)),
        key(incoming('d', 103, T + DAY)),
        key(incoming('o', 104, T - DAY))
      ];

      const sign = (value: number) => Math.sign(value);
      for(const a of keys) {
        expect(compareBubbleTimelineKeys(a, a)).toBe(0);
        for(const b of keys) {
          expect(sign(compareBubbleTimelineKeys(a, b)) + sign(compareBubbleTimelineKeys(b, a))).toBe(0);
          for(const c of keys) {
            if(compareBubbleTimelineKeys(a, b) < 0 && compareBubbleTimelineKeys(b, c) < 0) {
              expect(compareBubbleTimelineKeys(a, c)).toBeLessThan(0);
            }
          }
        }
      }
    });
  });
});

describe('bubble updates', () => {
  describe('bubble edit in place', () => {
    const message = {_: 'message', peerId: 10, mid: 5, pFlags: {}, message: 'caption'};

    function makeHarness(local: (() => void | false) | undefined, bodyTakes: boolean) {
      const bubble = document.createElement('div');
      const updateLocalOnEdit = new Map<HTMLElement, () => void | false>();
      if(local) updateLocalOnEdit.set(bubble, vi.fn(local));
      const harness: any = Object.assign(Object.create(ChatBubbles.prototype), {
        contexts: new Map(),
        updateLocalOnEdit,
        updateSolidMessageBody: vi.fn(() => bodyTakes)
      });

      return {harness, bubble};
    }

    test('a message withheld by the edit is rendered anew, whatever could take it', () => {
      const {harness, bubble} = makeHarness(() => {}, true);
      const reason = {_: 'restrictionReason', platform: 'all', reason: 'terms', text: 'Not available here'};
      expect(harness.editInPlace(bubble, {...message, restriction_reason: [reason]})).toBe(false);
      expect(harness.editInPlace(bubble, message)).toBe(true);
    });

    test('a part that cannot take the edit has the bubble rendered anew, though the body would take it', () => {
      const {harness, bubble} = makeHarness(() => false, true);
      expect(harness.editInPlace(bubble, message)).toBe(false);
      expect(harness.updateSolidMessageBody).not.toHaveBeenCalled();
    });

    test('a part that takes it, and the body too', () => {
      const {harness, bubble} = makeHarness(() => {}, true);
      expect(harness.editInPlace(bubble, message)).toBe(true);
      expect(harness.updateSolidMessageBody).toHaveBeenCalledWith(bubble, message);
    });

    test('a part that takes it, where the body does not (a widget\'s state under an unchanged caption)', () => {
      const {harness, bubble} = makeHarness(() => {}, false);
      expect(harness.editInPlace(bubble, message)).toBe(true);
    });

    test('the body alone, or nothing', () => {
      expect(makeHarness(undefined, true).harness.editInPlace(document.createElement('div'), message)).toBe(true);
      const {harness, bubble} = makeHarness(undefined, false);
      expect(harness.editInPlace(bubble, message)).toBe(false);
      expect(harness.editInPlace(bubble, {...message, _: 'messageService'})).toBe(false);
    });

    test.each([
      ['a scheduled message put off to another day is made anew, to stand under that day', ChatType.Scheduled, 86400, false],
      ['a scheduled message with another text only takes it in place', ChatType.Scheduled, 0, true],
      ['a sent message takes it in place whatever its date', ChatType.Chat, 86400, true]
    ])('%s', (_name, type, later, inPlace) => {
      const rendered: any = {...message, date: 1000};
      const edited: any = {...rendered, message: 'edited', date: 1000 + later};
      const harness: any = Object.assign(Object.create(ChatBubbles.prototype), {
        chat: {type, isOurMessage: () => false},
        getSolidMessageBody: () => ({message: rendered, structure: getSolidMessageBodyStructure(rendered), revision: 0}),
        modifyBubble: () => {}
      });
      expect(harness.updateSolidMessageBody(document.createElement('div'), edited)).toBe(inPlace);
    });

    test('a widget\'s bubble whose widget does not run (still loading, or failed to load) is made anew for new HTML, though its caption\'s body would take it', () => {
      const widget = (payload: number[]) => ({_: 'messageMediaWidget', pFlags: {}, width: 0, height: 0, payload: new Uint8Array(payload)});
      const rendered: any = {...message, media: widget([1])};
      const {harness, bubble} = makeHarness(undefined, true);
      harness.updateLocalOnEdit.set(bubble, createPendingWidgetEditHandler(rendered));
      expect(harness.editInPlace(bubble, {...rendered, media: widget([2])})).toBe(false);
      expect(harness.updateSolidMessageBody).not.toHaveBeenCalled();
      expect(harness.editInPlace(bubble, {...rendered, reactions: {_: 'messageReactions', pFlags: {}, results: []}})).toBe(true);
    });
  });

  describe('bubble rerender when loaded', () => {
    const PEER_ID = 10;

    function makeHarness() {
      const message = {_: 'message', peerId: PEER_ID, mid: 5, pFlags: {}};
      const edited = {...message, message: 'edited'};
      const bubble = document.createElement('div');
      const harness: any = Object.assign(Object.create(ChatBubbles.prototype), {
        chat: {getMessageByPeer: () => edited},
        bubbles: {[makeFullMid(PEER_ID, 5)]: bubble},
        safeRenderMessage: vi.fn(async(): Promise<undefined> => undefined)
      });

      return {harness, bubble, message, edited};
    }

    test('the bubble still the list\'s: rendered again, as the message is now', () => {
      const {harness, bubble, message, edited} = makeHarness();
      harness.rerenderWhenLoaded(bubble, message);
      expect(harness.safeRenderMessage).toHaveBeenCalledWith({message: edited, reverse: true, bubble});
    });

    test('the message deleted, or the bubble sliced away, meanwhile: nothing is rendered', () => {
      const {harness, bubble, message} = makeHarness();
      harness.bubbles = {};
      harness.rerenderWhenLoaded(bubble, message);
      expect(harness.safeRenderMessage).not.toHaveBeenCalled();
    });

    test('the bubble rendered anew meanwhile: the old one is not rendered over it', () => {
      const {harness, bubble, message} = makeHarness();
      harness.bubbles[makeFullMid(PEER_ID, 5)] = document.createElement('div');
      harness.rerenderWhenLoaded(bubble, message);
      expect(harness.safeRenderMessage).not.toHaveBeenCalled();
    });
  });

  describe('bubble imported forward', () => {
    const PEER_ID = 777 as PeerId;

    function renderTime(pFlags: MessageFwdHeader.messageFwdHeader['pFlags']) {
      const message = {
        _: 'message',
        mid: 41,
        peerId: PEER_ID,
        fromId: PEER_ID,
        date: 1794680560,
        pFlags: {},
        message: 'hello',
        fwd_from: {_: 'messageFwdHeader', pFlags, from_name: 'Alice Carter', date: 1551778867}
      } as any as Message.message;

      return MessageRender.setTime({
        chat: {getPostAuthor: (): undefined => undefined, isAnyGroup: false} as any,
        chatType: ChatType.Chat,
        message,
        isOut: false,
        middleware: getMiddleware().get()
      });
    }

    test('an imported message says so beside its time and first in the time\'s tooltip', () => {
      const time = renderTime({imported: true});
      const shown = time.querySelector('.time-inner');
      const marks = time.querySelectorAll('.time-imported');

      expect(marks).toHaveLength(2);
      expect(marks[0].parentElement).toBe(time);
      expect(marks[1].parentElement).toBe(shown);
      marks.forEach((mark) => expect(mark.textContent).toBe(lang.ImportedMessage));
      expect(shown!.getAttribute('title')!.split('\n')[0]).toBe(lang.ImportedInfo);
    });

    test('a forward from an account that hides itself says nothing of an import', () => {
      const time = renderTime({});

      expect(time.querySelector('.time-imported')).toBeNull();
      expect(time.querySelector('.time-inner')!.getAttribute('title')).not.toContain(lang.ImportedInfo);
    });
  });

  describe('bubble new message sight and short history top padding', () => {
    function makeHarness(scrolledDown: boolean, own: object = {setTopPadding: () => ({})}) {
      const harness: any = Object.assign(Object.create(ChatBubbles.prototype), {
        scrollable: {loadedAll: {bottom: true, top: true}},
        chat: {type: 'chat', cancelPreservePaddingScroll: vi.fn()},
        scrolledDown,
        getBubble: (): undefined => undefined,
        getRenderedHistory: (): string[] => [],
        renderGroupedItem: (): undefined => undefined,
        getMiddleware: () => () => true,
        scrollToEnd: vi.fn(() => Promise.resolve()),
        performHistoryResult: vi.fn(() => Promise.resolve())
      }, own);

      return harness;
    }

    const message = {_: 'message', peerId: 10, mid: 5, pFlags: {}, message: ''};

    test('a message coming while the list is at its end goes in in sight', async() => {
      const harness = makeHarness(true);
      await harness._renderNewMessage(message);
      const [, , , sight] = harness.performHistoryResult.mock.calls[0];
      expect(sight).toBeUndefined();
      expect(harness.scrollToEnd).toHaveBeenCalled();
    });

    test('a message coming while the list is scrolled up from its end goes in out of sight', async() => {
      const harness = makeHarness(false);
      await harness._renderNewMessage(message);
      const [, , , sight] = harness.performHistoryResult.mock.calls[0];
      expect(sight.isOutOfSight(message.mid)).toBe(true);
      expect(harness.scrollToEnd).not.toHaveBeenCalled();
    });

    const SCREEN = 500;

    function makeShortHistoryHarness() {
      const scrolls: (() => void)[] = [];
      const chatInner = document.createElement('div');
      const harness = makeHarness(true, {
        scrollable: {
          loadedAll: {bottom: true, top: true},
          container: {clientHeight: SCREEN, scrollHeight: SCREEN},
          setScrollPositionSilently: vi.fn()
        },
        chatInner,
        topPaddingHolds: 0,
        getLastBubble: (): undefined => undefined,
        scrollToEnd: vi.fn(() => new Promise<void>((resolve) => scrolls.push(resolve)))
      });

      return {harness, chatInner, scrolls};
    }

    test('the room above a short history stays until the last scroll to a new message ends', async() => {
      const {harness, chatInner, scrolls} = makeShortHistoryHarness();

      await harness._renderNewMessage(message);
      await pause(0);
      expect(chatInner.style.paddingTop).toBe(`${SCREEN}px`);

      await harness._renderNewMessage({...message, mid: message.mid + 1});
      await pause(0);
      expect(scrolls).toHaveLength(2);

      scrolls[0]();
      await pause(0);
      expect(chatInner.style.paddingTop).toBe(`${SCREEN}px`);

      scrolls[1]();
      await pause(0);
      expect(chatInner.style.paddingTop).toBe('');
      expect(harness.topPaddingHolds).toBe(0);
    });

    test('a short history gets its room again for the next message after the last scroll ends', async() => {
      const {harness, chatInner, scrolls} = makeShortHistoryHarness();

      await harness._renderNewMessage(message);
      await pause(0);
      scrolls[0]();
      await pause(0);
      expect(chatInner.style.paddingTop).toBe('');

      await harness._renderNewMessage({...message, mid: message.mid + 1});
      await pause(0);
      expect(chatInner.style.paddingTop).toBe(`${SCREEN}px`);
      expect(harness.scrollable.setScrollPositionSilently).toHaveBeenCalledTimes(2);
    });
  });

  describe('replaced bubbles are unobserved', () => {
    const FULL_MID = makeFullMid(-100, 5);

    function makeBubble() {
      const bubble = document.createElement('div');
      bubble.middlewareHelper = getMiddleware();
      bubble.timeSpan = document.createElement('span');
      bubble.append(bubble.timeSpan);
      return bubble;
    }

    function makeHarness() {
      const observer = new SuperIntersectionObserver();
      const callbacks = {
        unreadedObserverCallback: vi.fn(),
        unreadedContentObserverCallback: vi.fn(),
        viewsObserverCallback: vi.fn(),
        readMetricsObserverCallback: vi.fn(),
        stickerEffectObserverCallback: vi.fn(),
        messageEffectObserverCallback: vi.fn(),
        guestChatHintObserverCallback: vi.fn()
      };

      const harness: any = Object.assign(Object.create(ChatBubbles.prototype), callbacks, {
        observer,
        unreaded: new Map(),
        unreadedContent: new Map(),
        readMetricsBubbles: new Map(),
        bubblesToReplace: new Map(),
        bubbles: {},
        hiddenLinksPendingBubbles: new Set(),
        skippedMids: new Set(),
        bubbleGroups: {getItemByBubble: () => ({mounted: true}), changeBubbleByBubble: vi.fn()},
        log: Object.assign(vi.fn(), {error: vi.fn()})
      });

      const watch = (bubble: HTMLElement) => {
        observer.observe(bubble, callbacks.viewsObserverCallback);
        observer.observe(bubble, callbacks.readMetricsObserverCallback);
        harness.readMetricsBubbles.set(bubble, 5);
        observer.observe(bubble.timeSpan!, callbacks.unreadedObserverCallback);
        harness.unreaded.set(bubble.timeSpan, 5);
      };

      const isWatched = (bubble: HTMLElement) => {
        return observer.has(bubble, callbacks.viewsObserverCallback) ||
          observer.has(bubble, callbacks.readMetricsObserverCallback) ||
          observer.has(bubble.timeSpan!, callbacks.unreadedObserverCallback) ||
          harness.readMetricsBubbles.has(bubble) ||
          harness.unreaded.has(bubble.timeSpan);
      };

      const replace = (source: HTMLElement) => {
        const candidate = makeBubble();
        watch(candidate);
        harness.bubbles[FULL_MID] = candidate;
        harness.bubblesToReplace.set(candidate, {source, fullMid: FULL_MID});
        return candidate;
      };

      const source = makeBubble();
      watch(source);
      const candidate = replace(source);

      return {harness, isWatched, source, candidate};
    }

    test('the bubble replaced by one rendered anew is watched no more, the new one is', () => {
      const {harness, isWatched, source, candidate} = makeHarness();

      harness.commitBubbleReplacements(new Set([candidate]), undefined, []);

      expect(isWatched(source)).toBe(false);
      expect(isWatched(candidate)).toBe(true);
    });

    test('a render whose place another took meanwhile is watched no more, the bubble shown still is', () => {
      const {harness, isWatched, source, candidate} = makeHarness();
      harness.bubbles[FULL_MID] = source;

      harness.commitBubbleReplacements(new Set([candidate]), undefined, []);

      expect(isWatched(candidate)).toBe(false);
      expect(isWatched(source)).toBe(true);
    });

    test('a replacement called off leaves the bubble shown watched, not the render dropped', () => {
      const {harness, isWatched, source, candidate} = makeHarness();

      harness.cancelPendingBubbleReplacement(source);

      expect(isWatched(candidate)).toBe(false);
      expect(isWatched(source)).toBe(true);
    });
  });

  describe('bubble updates while rendering and grouped albums', () => {
    const PEER_ID = 10 as PeerId;

    afterEach(() => {
      document.body.replaceChildren();
      vi.mocked(apiManagerProxy.getMessagesByGroupedId).mockReset();
    });

    function photoMessage(mid: number, photoId: string, groupedId?: string): Message.message {
      return {
        _: 'message',
        pFlags: {},
        id: mid,
        mid,
        peer_id: {_: 'peerUser', user_id: PEER_ID},
        peerId: PEER_ID,
        date: 1,
        message: '',
        grouped_id: groupedId,
        media: {_: 'messageMediaPhoto', pFlags: {}, photo: {_: 'photoEmpty', id: photoId}}
      };
    }

    describe('a photo album in the chat', () => {
      const {openMedia} = useMockAppMediaViewer();

      async function renderAlbum() {
        const {default: wrapAlbum} = await vi.importActual<typeof import('@components/wrappers/album')>('@components/wrappers/album');
        const messages = [11, 12, 13].map((mid) => {
          const message = photoMessage(mid, String(mid), 'g');
          const photo = referencePhoto(String(mid), []);
          Object.assign(photo.sizes[0], {w: 1600, h: 900});
          message.media = {_: 'messageMediaPhoto', pFlags: {}, photo};
          return message;
        });
        const bubble = makeMessageBubble(PEER_ID, 11);
        bubble.classList.add('photo', 'is-album', 'is-grouped');
        const attachmentDiv = bubble.appendChild(document.createElement('div'));
        attachmentDiv.className = 'attachment';
        const harness = makeRenderMessageHarness(ChatBubbles, {
          type: ChatType.Chat, peerId: PEER_ID,
          getMessage: (id: FullMid) => messages.find((message) => makeFullMid(message) === id)
        }, {getRenderedHistory: () => [makeFullMid(messages[0])], getBubble: () => bubble});
        const loadPromises: Promise<unknown>[] = [];
        await vi.mocked(apiManagerProxy.getCacheContext).withImplementation(() => generateEmptyThumb('x'), async() => {
          wrapAlbum({
            messages, attachmentDiv, chat: harness.chat, middleware: getMiddleware().get(), isOut: false,
            lazyLoadQueue: {push: vi.fn()} as any, loadPromises
          });
          await Promise.all(loadPromises);
        });
        return {attachmentDiv, harness};
      }

      test('opening the only loaded photo keeps its neighbours in album order', async() => {
        const {attachmentDiv, harness} = await renderAlbum();
        const [first, second] = attachmentDiv.querySelectorAll('.album-item-media');
        first.append(document.createElement('canvas'));
        const image = second.appendChild(document.createElement('img'));
        expect(harness.checkTargetForMediaViewer(image, new MouseEvent('click'))).toBe(true);

        const [{message, prevTargets, nextTargets}] = openMedia.mock.lastCall!;
        expect(message.mid).toBe(12);
        expect(nextTargets).toMatchObject([{mid: 13}]);
        expect(prevTargets).toMatchObject([{mid: 11}]);
      });
    });

    describe('a render asked for while the same message is being rendered', () => {
      function setup() {
        const chatInner = document.createElement('div');
        document.body.append(chatInner);
        const middlewareHelper = getMiddleware();
        const chatInnerMiddlewareHelper = getMiddleware().get().create();
        const bubbles: Record<string, HTMLElement> = {};
        const renders: Array<{message: Message.message, done: () => void}> = [];
        const mirror = new Map<number, Message.message>();
        const harness = Object.assign(Object.create(ChatBubbles.prototype), {
          renderingMessages: new Set<string>(),
          pendingRerenders: new Map(),
          bubbles,
          skippedMids: new Set<string>(),
          bubblesToReplace: new Map(),
          hiddenLinksPendingBubbles: new Set<HTMLElement>(),
          bubbleGroups: {changeBubbleByBubble: vi.fn(), getItemByBubble: vi.fn()},
          chat: {isBotforum: false, peerId: PEER_ID, getMessageByPeer: (_: PeerId, mid: number) => mirror.get(mid)},
          chatInner,
          chatInnerMiddlewareHelper,
          managers: {},
          getMiddleware: () => middlewareHelper.get(),
          renderMessage: vi.fn(({bubble, message, reverse}) => new Promise((resolve) => {
            renders.push({message, done: () => resolve({bubble, message, reverse, promises: []})});
          })),
          renderMessagesQueue: vi.fn(),
          log: {error: vi.fn()}
        }) as any;

        return {harness, bubbles, renders, mirror};
      }

      test('runs again on its bubble once that render is done, with the latest message only', async() => {
        const {harness, bubbles, renders} = setup();
        const first = harness.safeRenderMessage({message: photoMessage(100, 'a')});
        const bubble = bubbles['10_100'];

        harness.safeRenderMessage({message: photoMessage(100, 'b'), bubble});
        harness.safeRenderMessage({message: photoMessage(100, 'c'), bubble});
        expect(renders.map(({message}) => (message.media as any).photo.id)).toEqual(['a']);

        renders[0].done();
        await first;

        expect(renders.map(({message}) => (message.media as any).photo.id)).toEqual(['a', 'c']);
        expect(harness.bubblesToReplace.get(bubbles['10_100']).source).toBe(bubble);
      });

      test('runs on the message as it is by then: an edit applied in place meanwhile is newer', async() => {
        const {harness, bubbles, renders, mirror} = setup();
        const first = harness.safeRenderMessage({message: photoMessage(100, 'a')});
        const bubble = bubbles['10_100'];

        harness.safeRenderMessage({message: photoMessage(100, 'b'), bubble});
        mirror.set(100, {...photoMessage(100, 'a'), message: 'a newer caption'});

        renders[0].done();
        await first;

        expect(renders[1].message).toBe(mirror.get(100));
      });

      test('is not run twice when it is a new render of the same message', async() => {
        const {harness, renders} = setup();
        const first = harness.safeRenderMessage({message: photoMessage(100, 'a')});
        harness.safeRenderMessage({message: photoMessage(100, 'a')});

        renders[0].done();
        await first;

        expect(renders).toHaveLength(1);
      });
    });

    describe('an album item that comes after its album has a bubble', () => {
      function setup(type = ChatType.Chat) {
        const bubbles: Record<string, HTMLElement> = {};
        const harness = Object.assign(Object.create(ChatBubbles.prototype), {
          bubbles,
          skippedMids: new Set<string>(),
          chat: {type, peerId: PEER_ID},
          safeRenderMessage: vi.fn(() => Promise.resolve()),
          updateGroupedMessage: vi.fn()
        }) as any;
        const albumBubble = (fullMid: string, length: number) => {
          const bubble = document.createElement('div');
          (bubble as any).groupedLength = length;
          bubbles[fullMid] = bubble;
          return bubble;
        };
        const albumIs = (...messages: Message.message[]) => {
          vi.mocked(apiManagerProxy.getMessagesByGroupedId).mockReturnValueOnce(messages);
        };

        return {harness, bubbles, albumBubble, albumIs};
      }

      test('renders that bubble again with every item there is', () => {
        const {harness, albumBubble, albumIs} = setup();
        const bubble = albumBubble('10_100', 1);
        const [first, second] = [photoMessage(100, 'a', 'g'), photoMessage(101, 'b', 'g')];
        albumIs(first, second);

        expect(harness.renderGroupedItem(second)).toBeInstanceOf(Promise);
        expect(harness.safeRenderMessage).toHaveBeenCalledWith({message: first, reverse: true, bubble});
      });

      test('leaves a bubble that has it already', () => {
        const {harness, albumBubble, albumIs} = setup();
        albumBubble('10_100', 2);
        const [first, second] = [photoMessage(100, 'a', 'g'), photoMessage(101, 'b', 'g')];
        albumIs(first, second);

        expect(harness.renderGroupedItem(second)).toBe(false);
        expect(harness.safeRenderMessage).not.toHaveBeenCalled();
      });

      test('moves the bubble and its grouping item to an item older than the one it went by', () => {
        const {harness, bubbles, albumBubble, albumIs} = setup();
        const bubble = albumBubble('10_101', 1);
        const [first, second] = [photoMessage(100, 'a', 'g'), photoMessage(101, 'b', 'g')];
        albumIs(first, second);

        harness.renderGroupedItem(first);

        expect(bubbles['10_101']).toBeUndefined();
        expect(harness.updateGroupedMessage).toHaveBeenCalledWith(bubble, first);
        expect(harness.safeRenderMessage).toHaveBeenCalledWith({message: first, reverse: true, bubble});
      });

      test('keeps the grouping item of a bubble whose first item stays', () => {
        const {harness, albumBubble, albumIs} = setup();
        albumBubble('10_100', 1);
        const [first, second] = [photoMessage(100, 'a', 'g'), photoMessage(101, 'b', 'g')];
        albumIs(first, second);

        harness.renderGroupedItem(second);

        expect(harness.updateGroupedMessage).not.toHaveBeenCalled();
      });

      test.each([
        ['a message of no album', ChatType.Chat, undefined],
        ['the pinned list, where items go one by one', ChatType.Pinned, 'g']
      ] as const)('does nothing for %s', (_, type, groupedId) => {
        const {harness, albumBubble, albumIs} = setup(type);
        albumBubble('10_100', 1);
        albumIs(photoMessage(100, 'a', 'g'), photoMessage(101, 'b', 'g'));

        expect(harness.renderGroupedItem(photoMessage(101, 'b', groupedId))).toBeUndefined();
        expect(harness.safeRenderMessage).not.toHaveBeenCalled();
      });
    });
  });
});

describe('chat extended media poll', () => {
  let hidden: boolean, columnShown: boolean;
  let hiddenSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.useFakeTimers();
    hidden = false;
    columnShown = true;
    hiddenSpy = vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
  });

  afterEach(() => {
    vi.useRealTimers();
    hiddenSpy.mockRestore();
  });

  const PEER_ID = -100;

  function makeHarness(getExtendedMedia = vi.fn((peerId: PeerId, mids: number[]) => Promise.resolve([]))) {
    const appImManager: {chat?: unknown, chats: unknown[], isChatColumnShown: () => boolean} = {
      chats: [],
      isChatColumnShown: () => columnShown
    };
    const chat = {peerId: PEER_ID, appImManager};
    appImManager.chat = chat;
    appImManager.chats.push(chat);
    const harness: any = Object.assign(Object.create(ChatBubbles.prototype), {
      chat,
      managers: {appMessagesManager: {getExtendedMedia}},
      extendedMediaMessages: new Set<number>(),
      bubbles: {}
    });

    const render = (mid: number) => {
      harness.bubbles[`${PEER_ID}_${mid}`] = document.createElement('div');
      harness.extendedMediaMessages.add(mid);
      harness.setExtendedMediaMessagesPollInterval();
    };

    return {harness, appImManager, getExtendedMedia, render};
  }

  test('the paid media of the list is asked for every 30 seconds', async() => {
    const {getExtendedMedia, render} = makeHarness();
    render(5);
    render(6);

    await vi.advanceTimersByTimeAsync(30_000);
    expect(getExtendedMedia).toHaveBeenCalledTimes(1);
    expect(getExtendedMedia).toHaveBeenLastCalledWith(PEER_ID, [5, 6]);

    await vi.advanceTimersByTimeAsync(30_000);
    expect(getExtendedMedia).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(30_000);
    expect(getExtendedMedia).toHaveBeenCalledTimes(3);
  });

  test('a request that fails is made again 30 seconds later', async() => {
    const getExtendedMedia = vi.fn((peerId: PeerId, mids: number[]) => Promise.reject({type: 'MSG_ID_INVALID'}) as Promise<never[]>);
    const {render} = makeHarness(getExtendedMedia);
    render(5);

    await vi.advanceTimersByTimeAsync(30_000);
    expect(getExtendedMedia).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(30_000);
    expect(getExtendedMedia).toHaveBeenCalledTimes(2);
  });

  test('no paid media left: nothing more is asked for, until a bubble of it is rendered again', async() => {
    const {harness, getExtendedMedia, render} = makeHarness();
    render(5);

    await vi.advanceTimersByTimeAsync(30_000);
    expect(getExtendedMedia).toHaveBeenCalledTimes(1);

    harness.extendedMediaMessages.delete(5);
    delete harness.bubbles[`${PEER_ID}_5`];
    await vi.advanceTimersByTimeAsync(90_000);
    expect(getExtendedMedia).toHaveBeenCalledTimes(1);

    render(7);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(getExtendedMedia).toHaveBeenCalledTimes(2);
    expect(getExtendedMedia).toHaveBeenLastCalledWith(PEER_ID, [7]);
  });

  test('the paid media of a list on its way out is not asked for as the next chat\'s', async() => {
    const {harness, getExtendedMedia, render} = makeHarness();
    render(5);

    harness.bubbles = {};
    harness.chat.peerId = -200;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(getExtendedMedia).not.toHaveBeenCalled();
  });

  test('a chat another one is opened over, and a hidden tab, ask for nothing until they are seen again', async() => {
    const {appImManager, harness, getExtendedMedia, render} = makeHarness();
    render(5);

    appImManager.chat = {};
    appImManager.chats.push(appImManager.chat);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(getExtendedMedia).not.toHaveBeenCalled();

    appImManager.chat = harness.chat;
    hidden = true;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(getExtendedMedia).not.toHaveBeenCalled();

    hidden = false;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(getExtendedMedia).toHaveBeenCalledTimes(1);
  });

  test('a chat whose column a phone has left for the chat list asks for nothing until it is shown again', async() => {
    const {getExtendedMedia, render} = makeHarness();
    render(5);

    columnShown = false;
    await vi.advanceTimersByTimeAsync(90_000);
    expect(getExtendedMedia).not.toHaveBeenCalled();

    columnShown = true;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(getExtendedMedia).toHaveBeenCalledTimes(1);
  });

  test('a chat preview, which stands by itself over the chats, asks for its paid media', async() => {
    const {appImManager, getExtendedMedia, render} = makeHarness();
    appImManager.chats.length = 0;
    appImManager.chat = {};
    appImManager.chats.push(appImManager.chat);
    columnShown = false;
    render(5);

    await vi.advanceTimersByTimeAsync(30_000);
    expect(getExtendedMedia).toHaveBeenCalledTimes(1);
  });
});

test('the time tooltip follows exact views and forwards even when the short count stays the same', async({onTestFinished}) => {
  const I18n = (await import('@lib/langPack')).default;
  onTestFinished(() => I18n.forceRTL(undefined));
  const peerId = -100 as PeerId;
  const mid = 9;
  const chat = {
    type: ChatType.Chat, peerId, getPostAuthor: (): undefined => undefined,
    container: document.createElement('div'), log: logger('test', LogTypes.None)
  };
  const {bubbles, listeners} = constructListeningChatBubbles(ChatBubbles, chat);
  onTestFinished(() => bubbles.destroy());
  const message = {
    _: 'message', peerId, mid, pFlags: {post: true}, date: 1790000000, edit_date: 1790000123, message: 'News', views: 126, forwards: 2
  } as Message.message;
  const bubble = makeMessageBubble(peerId, mid);
  bubble.append(MessageRender.setTime({chat: chat as any, chatType: chat.type, message, isOut: false, middleware: getMiddleware().get()}));
  bubbles.bubbles[makeFullMid(peerId, mid)] = bubble;
  bubbles.modifyBubble = (apply: () => void) => apply();
  const time = bubble.querySelector<HTMLElement>('.time-inner')!;
  const dates = time.title.split('\n').slice(0, 2);
  for(const [views, forwards] of [[354, 8], [1250, 9], [1251, 9], [1251, 10]]) {
    I18n.forceRTL(views > 1000);
    listeners.messages_views([{peerId, mid, views, forwards}]);
    expect(time.querySelector('.post-views')?.textContent).toBe(views === 354 ? '354' : '1.3K');
    expect(time.title.split('\n')).toEqual([
      ...dates, I18n.format('ViewsTooltip', true, [numberThousandSplitter(views)]), I18n.format('SharesTooltip', true, [String(forwards)])
    ]);
  }

  listeners.messages_views([{peerId, mid, views: 1252}]);
  expect(time.title).toContain(I18n.format('SharesTooltip', true, ['10']));
});

test('editing a message refreshes its visible replies even when the original has scrolled away', async() => {
  const peerId = -100 as PeerId;
  const storageKey = 'storage';
  const message = {_: 'message', peerId, mid: 5, message: 'Edited', pFlags: {}};
  const reply = {
    ...message,
    mid: 8,
    message: 'OK',
    reply_to_mid: message.mid,
    reply_to: {_: 'messageReplyHeader', pFlags: {}, reply_to_msg_id: message.mid}
  };
  const {bubbles, listeners} = constructListeningChatBubbles(ChatBubbles, {
    type: ChatType.Chat, peerId, messagesStorageKey: storageKey, getMessage: () => reply,
    container: document.createElement('div'), log: logger('test', LogTypes.None)
  });
  const bubble = Object.assign(document.createElement('div'), {middlewareHelper: getMiddleware()});
  bubbles.bubbles[makeFullMid(peerId, reply.mid)] = bubble;
  bubbles.needUpdate.push({peerId, mid: reply.mid, replyToPeerId: peerId, replyMid: message.mid});
  bubbles.managers = {appMessagesManager: {getMessageByPeer: async() => message}};
  const refresh = vi.spyOn(MessageRender, 'setReply').mockResolvedValue(undefined);
  try {
    listeners.message_edit({storageKey, peerId, mid: message.mid, message});
    await vi.waitFor(() => expect(refresh).toHaveBeenCalledWith(expect.objectContaining({bubble, message: reply, fromUpdate: true})));
  } finally {
    refresh.mockRestore();
    bubbles.destroy();
  }
});

describe('an edit that changes the bot\'s buttons', () => {
  const PEER_ID = -100;
  const chat: Record<string, any> = {
    type: ChatType.Chat,
    peerId: PEER_ID,
    messagesStorageKey: 'storage',
    isMonoforum: false,
    container: document.createElement('div'),
    log: logger('test', LogTypes.None)
  };
  let onEdit: (event: {storageKey: string, message: any}) => void;
  let bubbles: any;

  beforeAll(() => {
    const addEventListener = vi.mocked(rootScope.addEventListener);
    addEventListener.mockReset();
    bubbles = constructChatBubbles(ChatBubbles, chat);
    [, onEdit] = (addEventListener.mock.calls as any[]).find(([name]) => name === 'message_edit');
  });

  const makeRows = (text: string) => [{
    _: 'keyboardInlineButtonRow',
    buttons: [{_: 'keyboardInlineButton', text, type: {_: 'inlineButtonTypeUrl', url: 'https://example.com'}}]
  }];

  const edit = (bubble: HTMLElement, text?: string) => {
    const safeRenderMessage = vi.fn();
    Object.assign(bubbles, {getBubble: () => bubble, safeRenderMessage});
    bubbles.contexts.set(bubble, {inlineButtonRows: makeRows('Before')});
    onEdit({
      storageKey: chat.messagesStorageKey,
      message: {
        _: 'message', peerId: PEER_ID, mid: 5, pFlags: {}, message: '',
        ...(text && {reply_markup: {_: 'replyInlineMarkup', pFlags: {}, rows: makeRows(text)}})
      }
    });
    return safeRenderMessage;
  };

  test.each(['a poll', 'a place'])('under %s has the bubble drawn anew, any other does not', (kind) => {
    const bubble = document.createElement('div');
    if(kind === 'a place') bubble.innerHTML = '<a class="geo-container"></a>';
    else bubbles.updateLocalOnEdit.set(bubble, () => {});

    expect(edit(bubble, 'Before')).not.toHaveBeenCalled();
    expect(edit(bubble, 'After')).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({bubble}));
    expect(edit(bubble)).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({bubble}));
  });
});

test.each([
  {before: 2800, during: 2800, expected: 2800},
  {before: 3400, during: 3300, expected: 3300},
  {before: 3400, during: 3400, expected: 3600},
  {before: 3400, during: 3700, newer: true, expected: 3700},
  {before: 3400, during: 3400, partial: true, expected: 3400}
])('a link preview on confirmation follows the end only if still reading there (%o)', async({before, during, newer, partial, expected}) => {
  const peerId = 42, tempId = 50.01, mid = 51;
  const chat = {
    type: ChatType.Chat, peerId, messagesStorageKey: 'storage', isMonoforum: false,
    container: document.createElement('div'), log: logger('test', LogTypes.None),
    bubblesViewport: document.createElement('div'), input: {}, getBottomRoomSlide: () => ({shift: 0})
  };
  const add = vi.mocked(rootScope.addEventListener);
  add.mockClear();
  const bubbles: any = constructChatBubbles(ChatBubbles, chat);
  const onSent = add.mock.calls.find(([name]) => name === 'message_sent')![1] as any;
  const original = makeMessageBubble(peerId, tempId);
  const list = bubbles.scrollable.container;
  let height = 4000;
  Object.defineProperties(list, {scrollHeight: {get: () => height}, clientHeight: {value: 600}, offsetHeight: {value: 600}});
  list.scrollTop = before;
  list.getBoundingClientRect = chat.bubblesViewport.getBoundingClientRect = () => new DOMRect(0, 0, 400, 600);
  list.append(original);
  document.body.append(list);
  const motion = vi.spyOn(liteMode, 'isAvailable').mockReturnValue(false);
  const url = 'https://telegram.org/';
  const tempMessage = {_: 'message', peerId, id: tempId, mid: tempId, message: url, pFlags: {out: true}};
  const message = {
    ...tempMessage, id: mid, mid,
    media: {_: 'messageMediaWebPage', pFlags: {}, webpage: {_: 'webPage', pFlags: {}, id: '100', url}}
  };
  bubbles.bubbles[makeFullMid(peerId, tempId)] = original;
  const lastItem: {bubble: HTMLElement} = {bubble: original};
  bubbles.bubbleGroups = {
    lastGroup: {lastItem},
    changeBubbleByBubble: (_: HTMLElement, bubble: HTMLElement) => {
      lastItem.bubble = bubble;
    }
  };
  bubbles.scrollable.loadedAll.bottom = !partial;
  bubbles.chatInnerMiddlewareHelper = getMiddleware();
  bubbles.scrolledDown = before === 3400;
  bubbles.renderMessage = async({bubble}: {bubble: HTMLElement}) => {
    bubble.getBoundingClientRect = () => new DOMRect(0, 3900 - list.scrollTop, 320, 296);
    return {bubble, message, promises: []};
  };
  bubbles.renderMessagesQueue = (render: Promise<{bubble: HTMLElement}>) => {
    bubbles.batchProcessor = {queuePromise: render.then(({bubble}) => {
      height += 200;
      original.replaceWith(bubble);
      if(newer) {
        height += 100;
        lastItem.bubble = makeMessageBubble(peerId, mid + 1);
        list.append(lastItem.bubble);
      }
      list.scrollTop = during;
    })};
  };
  try {
    onSent({storageKey: chat.messagesStorageKey, tempId, tempMessage, mid, message});
    await pause(0);
    expect(bubbles.getBubble(peerId, mid).isConnected).toBe(true);
    expect(original.isConnected).toBe(false);
    expect(list.scrollTop).toBe(expected);
  } finally {
    motion.mockRestore();
    list.remove();
    bubbles.destroy();
  }
});

describe('chat grouped edit store', () => {
  const PEER_ID = -100;

  const chat: Record<string, any> = {
    type: ChatType.Chat,
    peerId: PEER_ID,
    messagesStorageKey: 'storage',
    container: document.createElement('div'),
    log: logger('test', LogTypes.None)
  };
  let listeners: Record<string, (...args: any[]) => any>;
  let bubbles: any;
  const bubble = document.createElement('div');

  beforeAll(() => {
    ({bubbles, listeners} = constructListeningChatBubbles(ChatBubbles, chat));
  });

  beforeEach(() => {
    chat.type = ChatType.Chat;
    Object.assign(bubbles, {
      getBubble: (fullMid: string) => fullMid === makeFullMid(PEER_ID, 5) ? bubble : undefined,
      rerenderGroupedBubble: vi.fn(),
      modifyBubble: vi.fn()
    });
  });

  afterEach(() => {
    vi.mocked(apiManagerProxy.getMessagesByGroupedId).mockReset();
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

  test('the pinned messages do not put what is left of an album in the place of its deleted item', () => {
    chat.type = ChatType.Pinned;
    listeners.grouped_edit({peerId: PEER_ID, groupedId: '1', deletedMids: [5], messages: album(false).slice(1)});
    expect(bubbles.rerenderGroupedBubble).not.toHaveBeenCalled();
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

  test.each([
    ['tells what a stake came to once the dice has stopped, and not before', {_: 'messages.emojiGameOutcome', stake_ton_amount: '100000000', ton_amount: '0'}, 1],
    ['leaves an ordinary dice as it was drawn', undefined, 0]
  ])('a thrown dice %s', (_, game_outcome, times) => {
    const media = {_: 'messageMediaDice', emoticon: '🎲', value: 3, game_outcome};
    const message = {_: 'message', peerId: PEER_ID, mid: 7, id: 7, pFlags: {out: true}, media};
    const tempMessage = {...message, mid: 1, id: 1, pending: true, media: {...media, value: 0, game_outcome: undefined as any}};
    const releaseDice = vi.fn();
    const dice = document.createElement('div');
    Object.assign(bubbles, {
      getBubble: (fullMid: string) => [1, 7].some((mid) => makeFullMid(PEER_ID, mid) === fullMid) ? dice : undefined,
      updateSolidMessageBodyIdentity: vi.fn(),
      safeRenderMessage: vi.fn()
    });
    bubbles.contexts.set(dice, {releaseDice});
    vi.mocked(apiManagerProxy.getMessageFromStorage).mockReturnValue(message as any);

    listeners.message_sent({storageKey: chat.messagesStorageKey, tempId: 1, tempMessage, mid: 7, message});
    expect(releaseDice.mock.calls[0][0]).toBe(3);
    expect(bubbles.safeRenderMessage).not.toHaveBeenCalled();

    releaseDice.mock.calls[0][1]?.();
    expect(bubbles.safeRenderMessage).toHaveBeenCalledTimes(times);
    if(times) expect(bubbles.safeRenderMessage).toHaveBeenCalledWith({message, reverse: true, bubble: dice});
  });
});

test('a date sticks below the top bar from the first render, before any resize', ({onTestFinished}) => {
  const original = IntersectionObserver;
  vi.stubGlobal('IntersectionObserver', ManualIntersectionObserverMock);
  onTestFinished(() => {
    vi.stubGlobal('IntersectionObserver', original);
    ManualIntersectionObserverMock.reset();
  });
  const bubbles = constructChatBubbles(ChatBubbles, {
    type: ChatType.Chat,
    container: document.createElement('div'),
    log: logger('test', LogTypes.None),
    chatPaddingTop: [() => 72],
    chatPaddingBottom: [() => 64]
  });
  onTestFinished(() => bubbles.destroy());

  const {container} = bubbles.getDateContainerByTimestamp(Date.now() / 1000);
  for(const target of [container, container.querySelector('.sticky_sentinel')!]) {
    const observer = ManualIntersectionObserverMock.instances.find((it) => it.targets.has(target));
    expect(observer?.options?.rootMargin).toBe('-72px 0px -64px 0px');
  }
});

describe('the date plates of a chat left open over midnight', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test('call the day before by its date', () => {
    vi.useFakeTimers({toFake: ['Date']});
    vi.setSystemTime(new Date(2026, 10, 10, 22, 0));
    const bubbles: any = constructChatBubbles(ChatBubbles, {
      type: ChatType.Chat,
      container: document.createElement('div'),
      log: logger('test', LogTypes.None)
    });
    bubbles.dateMessages = {};
    const {container} = bubbles.getDateContainerByTimestamp(Date.now() / 1000);
    const labels = () => Array.from(container.querySelectorAll('.service-msg') as NodeListOf<HTMLElement>, (label) => label.textContent);
    expect(labels()).toEqual([expect.not.stringContaining('10'), expect.not.stringContaining('10')]);

    vi.setSystemTime(new Date(2026, 10, 11, 9, 0));
    window.dispatchEvent(new Event('focus'));
    expect(labels()).toEqual([expect.stringContaining('10'), expect.stringContaining('10')]);
    bubbles.disposeDayChange();
  });
});

describe('chat reactions poll', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const PEER_ID = -100;

  function makeHarness(getMessagesReactions: (peerId: PeerId, mids: number[]) => Promise<void>) {
    const middlewareHelper = getMiddleware();
    const harness: any = Object.assign(Object.create(ChatBubbles.prototype), {
      chat: {
        peerId: PEER_ID,
        isChannel: true,
        appImManager: {chats: []},
        getMessage: (fullMid: FullMid) => ({_: 'messageService', peerId: PEER_ID, mid: splitFullMid(fullMid).mid})
      },
      middlewareHelper,
      managers: {appReactionsManager: {getMessagesReactions: vi.fn(getMessagesReactions)}},
      getRenderedHistory: (): FullMid[] => [makeFullMid(PEER_ID, 7), makeFullMid(PEER_ID, 8)]
    });

    return {harness, middlewareHelper, getMessagesReactions: harness.managers.appReactionsManager.getMessagesReactions};
  }

  test('a refused request does not stop the refresh: the next one goes 10 seconds later', async() => {
    let calls = 0;
    const {harness, getMessagesReactions} = makeHarness(() => ++calls === 1 ? Promise.reject({type: 'FLOOD_WAIT_120', code: 420}) : Promise.resolve());

    harness.setFetchReactionsInterval(Promise.resolve());
    await vi.advanceTimersByTimeAsync(500);
    expect(getMessagesReactions).toHaveBeenCalledTimes(1);
    expect(getMessagesReactions).toHaveBeenLastCalledWith(PEER_ID, [7, 8]);

    await vi.advanceTimersByTimeAsync(10_000);
    expect(getMessagesReactions).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(10_000);
    expect(getMessagesReactions).toHaveBeenCalledTimes(3);
  });

  test('a hidden tab asks for nothing, one seen again does', async() => {
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    const {harness, middlewareHelper, getMessagesReactions} = makeHarness(() => Promise.resolve());

    try {
      harness.setFetchReactionsInterval(Promise.resolve());
      await vi.advanceTimersByTimeAsync(30_500);
      expect(getMessagesReactions).not.toHaveBeenCalled();

      hidden.mockReturnValue(false);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(getMessagesReactions).toHaveBeenCalledTimes(1);
    } finally {
      middlewareHelper.clean();
      hidden.mockRestore();
    }
  });

  test('a chat another is opened over asks for nothing', async() => {
    const {harness, middlewareHelper, getMessagesReactions} = makeHarness(() => Promise.resolve());
    const over = {};
    const appImManager = harness.chat.appImManager = {chat: over, chats: [harness.chat, over], isChatColumnShown: () => true};

    harness.setFetchReactionsInterval(Promise.resolve());
    await vi.advanceTimersByTimeAsync(10_500);
    expect(getMessagesReactions).not.toHaveBeenCalled();

    appImManager.chat = harness.chat;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(getMessagesReactions).toHaveBeenCalledTimes(1);
    middlewareHelper.clean();
  });

  test('the chat left: the refresh stops', async() => {
    const {harness, middlewareHelper, getMessagesReactions} = makeHarness(() => Promise.resolve());

    harness.setFetchReactionsInterval(Promise.resolve());
    await vi.advanceTimersByTimeAsync(500);
    expect(getMessagesReactions).toHaveBeenCalledTimes(1);

    middlewareHelper.clean();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(getMessagesReactions).toHaveBeenCalledTimes(1);
  });
});

test.each(['photo', 'video', 'gif'] as const)('a single %s keeps its proportions when the chat limits its width', async(type) => {
  const {default: wrapPhoto} = await import('@components/wrappers/photo');
  const preview = referencePhoto('1', []);
  const photo = type === 'photo' ? preview : {_: 'document', id: '1', type, w: 800, h: 600, thumbs: preview.sizes} as MyDocument;
  const media = type === 'photo' ? {_: 'messageMediaPhoto', pFlags: {}, photo} : {_: 'messageMediaDocument', pFlags: {}, document: photo};
  const message = {_: 'message', message: '', media} as Message.message;
  const container = document.createElement('div');
  container.className = 'attachment';
  vi.mocked(apiManagerProxy.getCacheContext).mockReturnValueOnce(generateEmptyThumb('x'));
  await wrapPhoto({photo, message, container, boxWidth: 340, boxHeight: 340, lazyLoadQueue: {push: vi.fn()} as any});

  expect(container.style.aspectRatio).toBe('340 / 255');
  expect(container.classList).toContain('media-container-responsive');
});

describe('a video before its preview loads', () => {
  const {openMedia, setSearchContext} = useMockAppMediaViewer();
  let downloadMediaURL: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    openMedia.mockClear();
    setSearchContext.mockClear();
    downloadMediaURL = vi.spyOn(appDownloadManager, 'downloadMediaURL');
  });

  afterEach(() => {
    downloadMediaURL.mockRestore();
    document.body.replaceChildren();
    document.documentElement.removeAttribute('dir');
  });

  async function makePreview(options: {size?: number, canAutoplay?: boolean, onlyPreview?: boolean, type?: 'video' | 'gif', thumbs?: MyDocument['thumbs']} = {}) {
    const doc = {
      _: 'document',
      id: '1',
      mime_type: 'video/mp4',
      size: options.size ?? 410078932,
      type: options.type ?? 'video',
      thumbs: options.thumbs,
      w: options.thumbs ? 720 : 1920,
      h: options.thumbs ? 1280 : 1080,
      duration: 1420,
      supportsStreaming: true
    } as MyDocument;
    const message = {
      _: 'message',
      mid: 1,
      peerId: 1,
      pFlags: {},
      message: options.thumbs ? 'Weekend' : '',
      media: {_: 'messageMediaDocument', pFlags: {}, document: doc}
    } as Message.message;
    const bubble = makeMessageBubble(message.peerId!, message.mid!);
    bubble.classList.add('video');
    const attachment = document.createElement('div');
    attachment.className = 'attachment';
    bubble.append(attachment);
    document.body.append(bubble);

    const wrapped = await wrapVideo({
      doc,
      message,
      autoDownload: options.thumbs && {photo: 0, video: 0, file: 0},
      container: attachment,
      boxWidth: 480,
      boxHeight: 480,
      canAutoplay: options.canAutoplay,
      onlyPreview: options.onlyPreview,
      middleware: getMiddleware().get()
    });

    const harness = Object.assign(Object.create(ChatBubbles.prototype), {
      chat: {type: ChatType.Chat, peerId: 1, getMessage: () => message},
      skippedMids: new Set(),
      getRenderedHistory: () => ['1_1'],
      getBubble: () => bubble,
      log: vi.fn()
    });
    const click = (element: HTMLElement) => {
      const event = new MouseEvent('click', {bubbles: true, cancelable: true});
      return harness.checkTargetForMediaViewer(element, event);
    };
    return {bubble, attachment, message, harness, click, wrapped, doc};
  }

  test.each(['video', 'gif'] as const)('a single %s keeps its proportions even without a preview', async(type) => {
    const {attachment} = await makePreview({type, canAutoplay: false, onlyPreview: true});
    expect(attachment.style.aspectRatio).toBe('480 / 270');
    expect(attachment.classList).toContain('media-container-responsive');
  });

  test.each(['ltr', 'rtl'])('opens the viewer from its empty attachment in %s', async(dir) => {
    document.documentElement.dir = dir;
    const {attachment, message, click} = await makePreview();
    expect(attachment.querySelector('img, video, canvas, .preloader-container')).toBeNull();
    expect(attachment.querySelector('.video-play')).not.toBeNull();
    expect(openMedia).not.toHaveBeenCalled();
    expect(downloadMediaURL).not.toHaveBeenCalled();

    expect(click(attachment)).toBe(true);
    expect(openMedia).toHaveBeenCalledWith(expect.objectContaining({message, target: attachment}));
  });

  test.each(['ltr', 'rtl'])('offers Download only on the video in %s', async(dir) => {
    document.documentElement.dir = dir;
    using _touch = vi.spyOn(await import('@environment/touchSupport'), 'default', 'get').mockReturnValue(false);
    const {default: ChatContextMenu} = await vi.importActual<typeof import('@components/chat/contextMenu')>('@components/chat/contextMenu');
    const {attachment, bubble, message} = await makePreview();
    const play = attachment.querySelector<HTMLButtonElement>('.video-play')!;
    expect(play).not.toBeNull();
    expect(ChatContextMenu.canDownload(message, attachment)).toBe(true);
    expect(ChatContextMenu.canDownload(message, play)).toBe(true);
    expect(ChatContextMenu.canDownload(message, bubble)).toBe(false);
    expect(ChatContextMenu.canDownload(message, attachment, true)).toBe(false);
  });

  // * as in the native apps: a spoiler is no protection, and Android saves 18+ media only once it is shown
  test.each([
    ['under a spoiler', false, true],
    ['marked 18+', true, false]
  ])('%s, is offered for Download covered: %s', async(_, isSensitive, isOffered) => {
    using _touch = vi.spyOn(await import('@environment/touchSupport'), 'default', 'get').mockReturnValue(false);
    const {default: ChatContextMenu} = await vi.importActual<typeof import('@components/chat/contextMenu')>('@components/chat/contextMenu');
    const {attachment, bubble, message} = await makePreview();
    const canDownload = (target?: HTMLElement) => ChatContextMenu.canDownload(message, target, false, document.body);
    const cover = (element: HTMLElement) => {
      const spoiler = document.createElement('div');
      spoiler.className = MEDIA_SPOILER_CLASS;
      if(isSensitive) spoiler.dataset.isSensitive = 'true';
      element.append(spoiler);
      return spoiler;
    };

    const spoiler = cover(attachment);
    expect(canDownload(spoiler)).toBe(isOffered);
    expect(canDownload(attachment)).toBe(isOffered);
    // a selection has no target
    expect(canDownload()).toBe(isOffered);
    // the spoiler of any other media lies beside it
    attachment.classList.remove('video-no-thumbnail');
    expect(canDownload(spoiler)).toBe(isOffered);
    attachment.classList.add('video-no-thumbnail');

    removeSpoiler(spoiler);
    expect(canDownload(attachment)).toBe(true);

    // an album's bubble has the mid of its first item: another one still covered holds back only itself
    attachment.classList.add('grouped-item');
    attachment.dataset.mid = '' + message.mid;
    cover(bubble);
    expect(canDownload(attachment)).toBe(true);
  });

  test('opens from a click targeted at the native play button', async() => {
    const {attachment, message, click} = await makePreview();
    attachment.addEventListener('click', (event) => click(event.target as HTMLElement));

    // Native buttons send their click to the button itself, unlike pointer hits through the overlay.
    attachment.querySelector<HTMLButtonElement>('.video-play')!.click();

    expect(openMedia).toHaveBeenCalledOnce();
    expect(openMedia).toHaveBeenCalledWith(expect.objectContaining({message}));
  });

  test.each(['ltr', 'rtl'])('opens a portrait video with photo downloads off in %s', async(dir) => {
    document.documentElement.dir = dir;
    using _blur = vi.spyOn(await import('@helpers/blur'), 'default').mockImplementation(() => ({
      canvas: Object.assign(document.createElement('canvas'), {className: 'canvas-thumbnail'}),
      promise: Promise.resolve()
    }));
    const cover = referencePhoto('2', []);
    cover.sizes.unshift({_: 'photoStrippedSize', type: 'i', bytes: new Uint8Array([1, 16, 16, 42])});
    downloadMediaURL.mockRejectedValue(new Error('cache miss'));
    await vi.mocked(apiManagerProxy.getCacheContext).withImplementation(() => generateEmptyThumb('x'), async() => {
      const {attachment, message, click, wrapped, doc} = await makePreview({thumbs: cover.sizes as TgDocument.document['thumbs'], size: 4000000, canAutoplay: false});
      await expect(wrapped.loadPromise).rejects.toThrow('cache miss');
      expect(downloadMediaURL).toHaveBeenCalledWith(expect.objectContaining({media: doc, onlyCache: true}));
      const poster = attachment.querySelector<HTMLElement>('.media-container-aspecter canvas')!;
      expect(poster).toBeTruthy();
      expect(click(poster)).toBe(true);
      expect(openMedia).toHaveBeenCalledWith(expect.objectContaining({message, target: poster}));
      expect(click(attachment.querySelector('.video-play')!)).toBe(true);
    });
  });

  test('opens from the play button over a picture too', async() => {
    const {attachment, message, click} = await makePreview();
    attachment.classList.remove('video-no-thumbnail');
    attachment.prepend(document.createElement('img'));

    expect(click(attachment.querySelector('.video-play')!)).toBe(true);
    expect(openMedia).toHaveBeenCalledWith(expect.objectContaining({message}));
  });

  test.each([true, false])('the play button of a video under a spoiler does not open it (with a picture: %s)', async(hasPicture) => {
    const {attachment, click} = await makePreview();
    attachment.classList.toggle('video-no-thumbnail', !hasPicture);
    const spoiler = document.createElement('div');
    spoiler.className = MEDIA_SPOILER_CLASS;
    attachment.append(spoiler);

    click(attachment.querySelector('.video-play')!);
    expect(openMedia).not.toHaveBeenCalled();
  });

  test.each([0, 14])('opens at the timestamp %s of a timecode link, which has no event', async(timestamp) => {
    const {attachment, message, harness} = await makePreview();
    expect(harness.checkTargetForMediaViewer(attachment, undefined, timestamp)).toBe(true);
    expect(openMedia).toHaveBeenCalledWith(expect.objectContaining({message, mediaTimestamp: timestamp}));
  });

  test('opens from the duration label too', async() => {
    const {attachment, click} = await makePreview();
    expect(click(attachment.querySelector('.video-time')!)).toBe(true);
    expect(openMedia).toHaveBeenCalledOnce();
  });

  test('hands an upload preloader the click instead of opening the viewer', async() => {
    const {attachment, click} = await makePreview();
    const preloader = document.createElement('div');
    preloader.className = 'preloader-container';
    const onClick = vi.fn();
    preloader.addEventListener(clickEventName, onClick);
    attachment.append(preloader);

    click(attachment);

    expect(onClick).toHaveBeenCalledOnce();
    expect(openMedia).not.toHaveBeenCalled();
  });

  test('does not turn the bubble or its caption into a viewer trigger', async() => {
    const {bubble, click} = await makePreview();
    const caption = document.createElement('span');
    bubble.append(caption);
    expect(click(caption)).toBeUndefined();
    expect(click(bubble)).toBeUndefined();
    expect(openMedia).not.toHaveBeenCalled();
  });

  test('leaves log messages read-only', async() => {
    const {attachment, harness, click} = await makePreview();
    harness.chat.type = ChatType.Logs;
    expect(click(attachment)).toBeUndefined();
    expect(openMedia).not.toHaveBeenCalled();
  });

  test('also opens a small video when autoplay is disabled', async() => {
    const {attachment, click} = await makePreview({size: 1024, canAutoplay: false});
    expect(click(attachment)).toBe(true);
    expect(openMedia).toHaveBeenCalledOnce();
  });

  test('does not change the GIF preview path', async() => {
    const {attachment, click} = await makePreview({type: 'gif', canAutoplay: false, onlyPreview: true});
    expect(click(attachment)).toBeUndefined();
    expect(openMedia).not.toHaveBeenCalled();
  });

  test('does not change a preview-only video that allows autoplay', async() => {
    const {attachment, click} = await makePreview({canAutoplay: true, onlyPreview: true});
    expect(click(attachment)).toBeUndefined();
    expect(openMedia).not.toHaveBeenCalled();
  });

  test('keeps the existing image target when a thumbnail is present', async() => {
    const {attachment, message, click} = await makePreview();
    const image = document.createElement('img');
    attachment.append(image);
    expect(click(image)).toBe(true);
    expect(openMedia).toHaveBeenCalledWith(expect.objectContaining({message, target: image}));
  });
});
