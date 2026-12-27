// @vitest-environment ./src/tests/domEnv.ts
import {loadChatBubbles, LOAD_CHAT_BUBBLES_TIMEOUT} from '@/tests/helpers/chatBubbles';
import '@helpers/peerIdPolyfill';
import type {MessageSenderFilter} from '@config/state';
import type ChatSenderFilter from '@components/chat/senderFilter';
import apiManagerProxy from '@lib/apiManagerProxy';
import isMessageFromBot from '@appManagers/utils/messages/isMessageFromBot';
import {getMiddleware} from '@helpers/middleware';
import {ChatType} from '@components/chat/chatType';

const GROUP_ID = (100 as ChatId).toPeerId(true);
const CHANNEL_ID = (101 as ChatId).toPeerId(true);
const PERSON_ID = (1 as UserId).toPeerId(false);
const BOT_ID = (2 as UserId).toPeerId(false);
const HIDDEN = 'is-filtered-out';
const DAY = 86_400;

const isBot = (peerId: PeerId) => peerId === BOT_ID;

let BubbleGroups: typeof import('@components/chat/bubbleGroups').default;
let ChatBubbles: typeof import('@components/chat/bubbles').default;
let senderFilterModule: typeof import('@components/chat/senderFilter');

beforeAll(async() => {
  ({bubbles: {default: ChatBubbles}, BubbleGroups} = await loadChatBubbles());
  senderFilterModule = await import('@components/chat/senderFilter');
  // * one mock for all its methods
  vi.mocked(apiManagerProxy.getUser).mockImplementation((id) => (id as PeerId === BOT_ID ? {pFlags: {bot: true}} : undefined) as any);
}, LOAD_CHAT_BUBBLES_TIMEOUT);

const cleanups: VoidFunction[] = [];
afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup());
  document.body.replaceChildren();
});

function setup(options: {saved?: MessageSenderFilter, chat?: Record<string, any>} = {}) {
  const peerMiddlewareHelper = getMiddleware();
  cleanups.push(() => peerMiddlewareHelper.destroy());
  const chatInner = document.createElement('div');
  document.body.append(chatInner);

  const dates = new Map<number, any>();
  const applySenderFilter = vi.fn(() => {
    groups.groups.forEach((group) => group.updateFilteredOut());
    groups.updateGroupsClassNames();
  });
  const appState: any = {messageSenderFilters: options.saved ? {[GROUP_ID]: options.saved} : {}, botMessagesNotify: {}};
  const chat: any = {
    peerId: GROUP_ID,
    type: ChatType.Chat,
    isAnyGroup: true,
    appState,
    setAppState: (key: string, id: string, value: any) => appState[key][id] = value,
    fullPeer: (): undefined => undefined,
    getMessageByPeer: (): undefined => undefined,
    isOutMessage: () => false,
    topbar: {updateSenderFilterPlate: vi.fn()},
    bubbles: {
      getMiddleware: () => peerMiddlewareHelper.get(),
      getDateForDateContainer: (timestamp: number) => ({dateTimestamp: Math.floor(timestamp / DAY) * DAY * 1000}),
      getDateContainerByTimestamp: (timestamp: number) => {
        let date = dates.get(timestamp);
        if(!date) {
          const container = document.createElement('section');
          chatInner.append(container);
          dates.set(timestamp, date = {container, groupsLength: 0});
        }
        return date;
      },
      deleteEmptyDateGroups: () => {},
      changedMids: new Map(),
      applySenderFilter,
      checkHistoryEdges: vi.fn()
    },
    ...options.chat
  };
  const filter: ChatSenderFilter = chat.senderFilter = new senderFilterModule.default(chat);
  const groups = new BubbleGroups(chat);
  filter.load();

  return {
    chat,
    filter,
    groups,
    dates,
    chatInner,
    add(mid: number, fromId: PeerId, date = DAY + mid) {
      const bubble = document.createElement('div');
      bubble.className = 'bubble';
      bubble.dataset.mid = '' + mid;
      const message: any = {_: 'message', pFlags: {}, mid, id: mid, peerId: GROUP_ID, fromId, date, message: ''};
      groups.prepareForGrouping(bubble, message, false);
      groups.mountUnmountGroups([...groups.groupUngrouped()]);
      return bubble;
    }
  };
}

const isShown = (bubble: HTMLElement) => !bubble.closest('.' + HIDDEN);

describe('who a message is from', () => {
  const from = (fromId: PeerId | undefined, fields: Record<string, any> = {}) => {
    return isMessageFromBot({_: 'message', pFlags: {}, fromId, ...fields} as any, isBot);
  };

  test('a bot, a guest one included', () => {
    expect(from(BOT_ID)).toBe(true);
    expect(from(BOT_ID, {guestchat_via_from: {_: 'peerUser', user_id: PERSON_ID.toUserId()}})).toBe(true);
    expect(from(BOT_ID, {_: 'messageService', action: {_: 'messageActionPinMessage'}})).toBe(true);
  });

  test('a person: also through an inline bot, forwarding a bot\'s message or as a channel', () => {
    expect(from(PERSON_ID)).toBe(false);
    expect(from(PERSON_ID, {via_bot_id: BOT_ID.toUserId()})).toBe(false);
    expect(from(PERSON_ID, {fwdFromId: BOT_ID})).toBe(false);
    expect(from(CHANNEL_ID)).toBe(false);
    expect(from(undefined)).toBe(false);
  });
});

describe('the filter of a group', () => {
  test('hides what is not asked for, as it comes and once chosen', () => {
    const {filter, add} = setup();
    const person = add(1, PERSON_ID);
    const bot = add(2, BOT_ID);
    expect([person, bot].map(isShown)).toEqual([true, true]);

    filter.set('people');
    expect([person, bot, add(3, BOT_ID), add(4, PERSON_ID)].map(isShown)).toEqual([true, false, false, true]);
    expect(filter.getHiddenLength()).toBe(2);

    filter.set('bots');
    expect([person, bot].map(isShown)).toEqual([false, true]);

    filter.set(undefined);
    expect([person, bot].map(isShown)).toEqual([true, true]);
    expect(filter.getHiddenLength()).toBe(0);
  });

  test('is kept by chat and is there before the first message', () => {
    const {chat, filter, add} = setup({saved: 'people'});
    expect(isShown(add(1, BOT_ID))).toBe(false);

    filter.set('bots');
    expect(chat.appState.messageSenderFilters[GROUP_ID]).toBe('bots');
    chat.peerId = CHANNEL_ID;
    filter.load();
    expect(filter.getValue()).toBeUndefined();
  });

  test.each([
    ['a private chat', {isAnyGroup: false}],
    ['scheduled messages', {type: ChatType.Scheduled}],
    ['channel direct messages', {isMonoforum: true}],
    ['a preview', {isPreview: true}]
  ])('is not in force in %s', (_, chat) => {
    const {filter, add} = setup({saved: 'people', chat});
    expect(filter.isAvailable()).toBe(false);
    expect(isShown(add(1, BOT_ID))).toBe(true);
  });

  test('going to a hidden message shows everything and keeps the choice', () => {
    const {chat, filter, add} = setup({saved: 'people'});
    const bot = add(1, BOT_ID);

    filter.suspend();
    expect(isShown(bot)).toBe(true);
    expect(filter.getSaved()).toBe('people');
    expect(chat.appState.messageSenderFilters[GROUP_ID]).toBe('people');

    filter.resume();
    expect(isShown(bot)).toBe(false);
  });

  test('the first and the last group and the days are counted by what is shown', () => {
    const {filter, groups, dates, add} = setup();
    add(1, BOT_ID, DAY + 1);
    const first = add(2, PERSON_ID, DAY * 2 + 1);
    const last = add(3, PERSON_ID, DAY * 3 + 1);
    add(4, BOT_ID, DAY * 3 + 2);
    filter.set('people');

    const marked = (className: string) => groups.groups.filter(({container}) => container.classList.contains(className));
    expect(marked('bubbles-group-first')).toEqual([groups.getItemByBubble(first)!.group]);
    expect(marked('bubbles-group-last')).toEqual([groups.getItemByBubble(last)!.group]);
    expect([...dates.values()].map(({container}) => container.classList.contains(HIDDEN)).sort()).toEqual([false, false, true]);
  });

  test('a deleted message is not counted, one only taken out of the list is', () => {
    const {filter, groups, add} = setup({saved: 'people'});
    groups.removeAndUnmountBubble(add(1, BOT_ID));
    add(1, BOT_ID);
    add(2, BOT_ID);
    expect(filter.getHiddenLength()).toBe(2);

    filter.onDelete(1);
    expect(filter.getHiddenLength()).toBe(1);
  });

  test('is offered where a bot was seen or is listed', () => {
    const {chat, filter, add} = setup();
    add(1, PERSON_ID);
    expect(filter.hasBots()).toBe(false);
    chat.fullPeer = () => ({_: 'channelFull', bot_info: [{_: 'botInfo'}]});
    expect(filter.hasBots()).toBe(true);
    chat.fullPeer = (): undefined => undefined;
    add(2, BOT_ID);
    expect(filter.hasBots()).toBe(true);
  });
});

describe('loading the history past what is hidden', () => {
  const loadPages = (filter: ChatSenderFilter, count: number) => {
    for(let i = 0; i < count; ++i) filter.trackPage()();
  };

  test('goes on by itself, and only by request after too many pages with nothing to show', () => {
    const {chat, filter, add} = setup({saved: 'people'});
    const {SENDER_FILTER_MAX_EMPTY_PAGES} = senderFilterModule;
    loadPages(filter, SENDER_FILTER_MAX_EMPTY_PAGES - 1);
    expect(chat.bubbles.checkHistoryEdges).toHaveBeenCalledTimes(SENDER_FILTER_MAX_EMPTY_PAGES - 1);
    expect(filter.isPaused()).toBe(false);
    loadPages(filter, 1);
    expect(filter.isPaused()).toBe(true);

    filter.keepLooking();
    expect(filter.isPaused()).toBe(false);
    loadPages(filter, SENDER_FILTER_MAX_EMPTY_PAGES);
    expect(filter.isPaused()).toBe(true);
    add(1, BOT_ID);
    expect(filter.isPaused()).toBe(true);
    add(2, PERSON_ID);
    expect(filter.isPaused()).toBe(false);
  });

  test('a page fetched ahead is not one with nothing to show', () => {
    const {chat, filter} = setup({saved: 'people'});
    for(let i = 0; i < 50; ++i) filter.trackPage(true)();
    expect(filter.isPaused()).toBe(false);
    expect(chat.bubbles.checkHistoryEdges).toHaveBeenCalledTimes(50);
  });

  test('a page with something to show starts the count over', () => {
    const {filter, add} = setup({saved: 'people'});
    loadPages(filter, 9);
    const finish = filter.trackPage();
    add(1, PERSON_ID);
    finish();
    loadPages(filter, 9);
    expect(filter.isPaused()).toBe(false);
  });

  test('a page that failed is asked for again only by request, as there may be nothing to scroll', () => {
    const {chat, filter} = setup({saved: 'people'});
    filter.trackPage(true)(true);
    expect(filter.isPaused()).toBe(false);
    expect(chat.bubbles.checkHistoryEdges).toHaveBeenCalledTimes(1);
    filter.trackPage()(true);
    expect(filter.isPaused()).toBe(true);
    filter.keepLooking();
    expect(filter.isPaused()).toBe(false);
  });

  test('does nothing without a filter', () => {
    const {chat, filter} = setup();
    loadPages(filter, 50);
    expect(filter.isPaused()).toBe(false);
    expect(chat.bubbles.checkHistoryEdges).not.toHaveBeenCalled();
  });
});

describe('what is cut from the list as it is scrolled', () => {
  const part = (element: HTMLElement) => ({element, rect: undefined as any, visibleRect: undefined as any});

  // `h` is hidden, `s` is shown
  const slice = (kinds: string, visibleFrom: number, visibleTo: number) => {
    const elements = [...kinds].map((kind, i) => {
      const element = document.createElement('div');
      element.dataset.i = '' + i;
      element.dataset.kind = kind;
      return element;
    });
    const shown = elements.filter((element) => element.dataset.kind === 's');
    const result = senderFilterModule.addFilteredOutToSlice({
      invisibleTop: shown.slice(0, visibleFrom).map(part),
      visible: shown.slice(visibleFrom, visibleTo).map(part),
      invisibleBottom: shown.slice(visibleTo).map(part)
    }, elements);
    const ids = (parts: {element: HTMLElement}[]) => parts.map(({element}) => +element.dataset.i!);
    return {top: ids(result.invisibleTop), bottom: ids(result.invisibleBottom)};
  };

  test('hidden messages go with the shown ones beyond them', () => {
    expect(slice('hshshshsh', 1, 3)).toEqual({top: [0, 1, 2], bottom: [6, 7, 8]});
  });

  test('hidden messages at an edge where nothing is cut stay: the next page starts from them', () => {
    expect(slice('hhshshh', 0, 2)).toEqual({top: [], bottom: []});
  });

  test('nothing to show, nothing to cut', () => {
    expect(slice('hhh', 0, 0)).toEqual({top: [], bottom: []});
  });
});

describe('the message list', () => {
  const makeBubbles = (stand: ReturnType<typeof setup>, order: HTMLElement[]) => {
    const bubbles = Object.fromEntries(order.map((bubble) => [`${GROUP_ID}_${bubble.dataset.mid}`, bubble]));
    return Object.assign(Object.create(ChatBubbles.prototype), {
      chat: stand.chat,
      bubbles,
      bubbleGroups: stand.groups,
      skippedMids: new Set()
    }) as any;
  };

  test('takes the last shown message for the last one and the nearest shown one for a neighbour', () => {
    const stand = setup({saved: 'people'});
    const order = [PERSON_ID, BOT_ID, PERSON_ID, BOT_ID].map((fromId, i) => stand.add(i + 1, fromId));
    const list = makeBubbles(stand, order);
    expect(list.getLastBubble()).toBe(order[2]);
    expect(list.findNextMountedBubbleByMsgId(`${GROUP_ID}_4`, true)).toBe(order[2]);
    expect(list.findFirstUnreadFullMid(1)).toBe(`${GROUP_ID}_3`);
  });

  test('showing all keeps the reader at the first message wholly in sight, not at one under the top bar', () => {
    const stand = setup({saved: 'people', chat: {bubblesViewport: {getBoundingClientRect: () => new DOMRect(0, 100, 500, 400)}}});
    const order = [PERSON_ID, BOT_ID, PERSON_ID, PERSON_ID].map((fromId, i) => stand.add(i + 1, fromId));
    const [underTopBar, hidden, read] = order;
    const rects = new Map([[underTopBar, 60], [read, 120], [order[3], 170]]);
    order.forEach((bubble) => {
      const top = rects.get(bubble);
      bubble.getBoundingClientRect = () => top === undefined ? new DOMRect() : new DOMRect(0, top, 300, 50);
    });

    stand.dates.forEach(({container}) => container.classList.add('bubbles-date-group'));
    const container = stand.chatInner;
    container.getBoundingClientRect = () => new DOMRect(0, -20, 500, 600);
    const saveElement = vi.fn();
    const restore = vi.fn(() => expect(isShown(hidden)).toBe(true));
    const list = Object.assign(makeBubbles(stand, order), {
      chatInner: stand.chatInner,
      scrolledDown: false,
      scrollable: {container, onScroll: vi.fn()},
      createScrollSaver: () => ({saveElement, restore}),
      updateScrolledDown: vi.fn()
    });
    stand.chat.bubbles.applySenderFilter = () => list.applySenderFilter();

    stand.filter.set(undefined);
    expect(saveElement).toHaveBeenCalledExactlyOnceWith(read, 'top');
    expect(restore).toHaveBeenCalledOnce();
  });

  test('a hidden message, which has no width, does not teach how much of the text a line takes', () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({measureText: (text: string) => ({width: text.length * 10})} as any);
    onTestFinished(() => vi.mocked(HTMLCanvasElement.prototype.getContext).mockRestore());
    const message = {_: 'message', pFlags: {}, mid: 1, message: 'a report of a bot'};
    const stand = setup({saved: 'people', chat: {
      appSettings: {translations: {enabledPeers: {}}, messagesTextSize: 16},
      getMessage: () => message,
      managers: {}
    }});
    const text = document.createElement('div');
    text.className = 'message';
    text.style.lineHeight = '20px';
    stand.add(1, BOT_ID).append(text);
    stand.dates.forEach(({container}) => container.classList.add('bubbles-date-group'));
    const list = Object.assign(makeBubbles(stand, []), {
      chatInner: stand.chatInner,
      scrollableSize: {width: 500, height: 600}
    });

    list.rememberLayout();
    expect(list.measureFirstScreen({history: [1]}).getHeight(message, false)).toBeLessThan(100);
  });
});
