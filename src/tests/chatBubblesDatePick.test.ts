// @vitest-environment ./src/tests/domEnv.ts
import type {Mock} from 'vitest';
import {constructChatBubbles, loadChatBubbles, LOAD_CHAT_BUBBLES_TIMEOUT, makeChatLogMock} from '@/tests/helpers/chatBubbles';
import '@helpers/peerIdPolyfill';
import {ChatType} from '@components/chat/chatType';
import {makeChannelIds} from '@/tests/helpers/channelIds';
import {makeMessagesManager} from '@/tests/helpers/messageSending';

const PEER_ID = 100 as PeerId;
const TAG = {_: 'reactionEmoji', emoticon: '👍'};
const DAY = 1_700_000_000;

let ChatBubbles: typeof import('@components/chat/bubbles').default;

beforeAll(async() => {
  ChatBubbles = (await loadChatBubbles()).bubbles.default;
}, LOAD_CHAT_BUBBLES_TIMEOUT);

function openDay(chat: {type: ChatType, threadId?: number, savedReaction?: any[]}, canClickDate = true) {
  const container = document.createElement('div');
  container.classList.toggle('can-click-date', canClickDate);
  const bubbles: any = constructChatBubbles(ChatBubbles, {
    peerId: PEER_ID,
    isPreview: false,
    threadId: undefined,
    monoforumThreadId: undefined,
    savedReaction: undefined,
    container,
    log: makeChatLogMock(),
    ...chat
  });

  const group = document.createElement('section');
  group.className = 'bubbles-date-group';
  group.innerHTML = '<div class="bubble service is-date"><div class="bubble-content"></div></div><div class="bubble"></div>';
  const [date, message] = Array.from(group.children) as HTMLElement[];
  bubbles.dateMessages = {[DAY * 1000]: {div: date, container: group, firstTimestamp: DAY * 1000, groupsLength: 1}};
  return {bubbles, message, dateContent: date.firstElementChild};
}

describe('a press on a date', () => {
  let showDatePickerPopup: Mock;
  beforeAll(async() => {
    showDatePickerPopup = (await import('@components/popups/datePicker')).default as unknown as Mock;
  });
  beforeEach(() => {
    showDatePickerPopup.mockClear();
  });

  const press = async(...args: Parameters<typeof openDay>) => {
    const {bubbles, dateContent} = openDay(...args);
    await bubbles.onBubblesClick({target: dateContent});
    return showDatePickerPopup.mock.lastCall?.[0];
  };

  test.each([ChatType.Pinned, ChatType.Scheduled])('where dates are not links (%s) opens nothing', async(type) => {
    await press({type}, false);
    expect(showDatePickerPopup).not.toHaveBeenCalled();
  });

  test('in a private chat offers to clear days of it', async() => {
    const options = await press({type: ChatType.Chat});
    expect(options.initDate.getTime()).toBe(DAY * 1000);
    expect(options.canMultiSelect).toBe(true);
    expect(options.multiSelectAction).toBeDefined();
  });

  test.each([
    ['notes with a tag', {type: ChatType.Chat, savedReaction: [TAG]}],
    ['notes saved from one chat', {type: ChatType.Saved, threadId: 5}],
    ['a topic', {type: ChatType.Chat, threadId: 5}],
    ['pinned messages', {type: ChatType.Pinned}],
    ['scheduled messages', {type: ChatType.Scheduled}],
    ['messages with a hashtag', {type: ChatType.Search}]
  ])('in a part of the history (%s) does not offer to clear days', async(_name, chat) => {
    const options = await press(chat);
    expect(options.canMultiSelect).toBe(false);
    expect(options.multiSelectAction).toBeUndefined();
  });
});

const {peerId, mid} = makeChannelIds();
const legacyPeerId = (50 as ChatId).toPeerId(true);

type HistoryRequest = {peerId: PeerId, offsetDate: number, addOffset: number, limit: number};
type TestMessage = {mid: number, peerId: PeerId, date: number};

describe('a date picked in a supergroup made of a basic group', () => {
  // * the newest first, as the server gives them
  const legacyHistory: TestMessage[] = [
    {mid: 3, peerId: legacyPeerId, date: 300},
    {mid: 2, peerId: legacyPeerId, date: 200},
    {mid: 1, peerId: legacyPeerId, date: 100}
  ];
  const ownHistory: TestMessage[] = [
    {mid: mid(2), peerId, date: 2000},
    {mid: mid(1), peerId, date: 1000}
  ];
  const histories: {[peerId: PeerId]: TestMessage[]} = {};

  // * `offset_date` starts the page from the first message before the date, `add_offset` moves that start
  const requestHistory = async({peerId, offsetDate, addOffset, limit}: HistoryRequest) => {
    const history = histories[peerId];
    if(!history) throw {type: 'CHAT_ID_INVALID'};
    const index = history.findIndex(({date}) => date < offsetDate);
    const start = Math.max(0, (index === -1 ? history.length : index) + addOffset);
    return {messages: history.slice(start, start + limit)};
  };

  const setMessageId = vi.fn();
  let bubbles: any;

  beforeAll(() => {
    bubbles = constructChatBubbles(ChatBubbles, {
      type: ChatType.Chat,
      peerId,
      threadId: undefined,
      requestHistoryOptionsPart: {peerId},
      container: document.createElement('div'),
      log: makeChatLogMock(),
      setMessageId
    });
    bubbles.managers = {
      appMessagesManager: {
        getMigration: async() => ({prev: legacyPeerId}),
        requestHistory
      }
    };
  });

  beforeEach(() => {
    histories[legacyPeerId] = legacyHistory;
    histories[peerId] = ownHistory;
  });

  // * what is opened: a message with no chat of its own named is one of the chat on screen
  const pick = async(timestamp: number) => {
    setMessageId.mockClear();
    bubbles.onDatePick(timestamp);
    await vi.waitFor(() => expect(setMessageId).toHaveBeenCalledTimes(1));
    const {lastMsgId, lastMsgPeerId = peerId} = setMessageId.mock.calls[0][0];
    return {peerId: lastMsgPeerId, mid: lastMsgId};
  };

  test('before it became one opens that day in the old group\'s messages', async() => {
    expect(await pick(150)).toEqual({peerId: legacyPeerId, mid: 2});
  });

  test('after that opens the supergroup\'s own', async() => {
    expect(await pick(1500)).toEqual({peerId, mid: mid(2)});
  });

  test('between the last message there and the first one here opens the first one here', async() => {
    expect(await pick(500)).toEqual({peerId, mid: mid(1)});
  });

  test('opens the first one here when the old group\'s messages cannot be asked for', async() => {
    delete histories[legacyPeerId];
    expect(await pick(150)).toEqual({peerId, mid: mid(1)});
  });
});

describe('history asked for by a date', () => {
  function request(monoforumThreadId?: PeerId) {
    const {manager} = makeMessagesManager();
    const invokeApiSingleProcess = vi.fn();
    Object.assign((manager as any).apiManager, {invokeApiSingleProcess});
    Object.assign((manager as any).appPeersManager, {getInputPeerById: (peerId: PeerId) => ({inputOf: peerId})});
    void manager.requestHistory({peerId, monoforumThreadId, offsetId: 0, limit: 2, addOffset: -1, offsetDate: 150});
    return invokeApiSingleProcess.mock.calls[0][0];
  }

  test('in one person\'s chat of a channel\'s direct messages is that chat\'s', () => {
    const correspondentPeerId = (42 as UserId).toPeerId(false);
    const {method, params} = request(correspondentPeerId);
    expect(method).toBe('messages.getSavedHistory');
    expect(params.parent_peer).toEqual({inputOf: peerId});
    expect(params.peer).toEqual({inputOf: correspondentPeerId});
  });

  test('elsewhere is the whole chat\'s', () => {
    const {method, params} = request();
    expect(method).toBe('messages.getHistory');
    expect(params.peer).toEqual({inputOf: peerId});
  });
});
