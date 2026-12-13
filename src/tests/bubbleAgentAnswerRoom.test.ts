import {loadChatBubbles, LOAD_CHAT_BUBBLES_TIMEOUT} from '@/tests/helpers/chatBubbles';
import '@helpers/peerIdPolyfill';

/**
 * An agent's chat leaves room under the user's question for the answer (`reserveAgentAnswerRoom`): the screen less
 * what stands from the question to the end of the list. A new question is measured with the last one's room in place
 * and the room written once; whether a message coming in needs a scroll is by the room left after it.
 * Bubble Mode switched re-renders the chat on the messages being read (`reload` with `getScrollPosition`).
 */

let ChatBubbles: typeof import('@components/chat/bubbles').default;

beforeAll(async() => {
  ChatBubbles = (await loadChatBubbles()).bubbles.default;
}, LOAD_CHAT_BUBBLES_TIMEOUT);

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

  // * where the question and the list's end stand: the room's top is the list's end, whatever the room's height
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

  // * an answer that fits in the room: no scroll
  setLayout(100, 400);
  expect(harness.updateAgentAnswerRoom()).toBe(true);

  // * an answer longer than the room has taken it all: the list scrolls as usual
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

// * a chat of one long last message, its screen 600 px high from 100 to 700, the message from `top` to `bottom`; the
// * composer takes `composer` px of the screen's bottom, the list going on behind it by `behind` px more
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
  // * the message starts 50 px under the screen's top and goes on 2000 px below the screen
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

test('the end of the last message behind the composer is not in sight: the position is kept on that message', () => {
  // * the composer takes the screen's lowest 100 px, and the message ends 20 px above the list's end, behind it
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
  // * the screen less what stands from the question to the list's end
  expect(room.style.height).toBe(SCREEN - 100 + 'px');

  // * the composer grows by two lines: the room is that much lower, in the padding's time
  setPaddings(0, 40);
  expect(harness.followChatPadding(true)).toBe(-40);
  expect(room.style.height).toBe(SCREEN - 100 - 40 + 'px');
  expect(room.classList.contains('follows-padding')).toBe(true);

  // * back: the room is as high as before, at once with the padding when it changes at once
  setPaddings(0, 0);
  expect(harness.followChatPadding(false)).toBe(40);
  expect(room.style.height).toBe(SCREEN - 100 + 'px');
  expect(room.classList.contains('follows-padding')).toBe(false);

  // * an answer growing into the room changes it at once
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

// * the room's own watch over what stands under the question (`watchAgentAnswerRoomContent`), as the browser calls it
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

  // * the answer came in under the question
  setLayout(100, 400);
  resized();
  expect(room.style.height).toBe(SCREEN - 300 + 'px');

  // * deleted, it leaves a placeholder as high as it was, which goes down to nothing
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

  // * outgrown the screen: the room ends, and nothing is watched any longer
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

  // * a new day's messages
  const day = document.createElement('div');
  harness.chatInner.append(day);
  await Promise.resolve();
  expect(observed.has(day)).toBe(true);
  expect(observed.has(question)).toBe(true);

  // * gone again (a deletion's placeholder going)
  day.remove();
  await Promise.resolve();
  expect(observed.has(day)).toBe(false);
});

test('the question going out of the list takes the room along', async() => {
  const {harness, room, question} = makeHarness('0px');
  harness.reserveAgentAnswerRoom(question);
  expect(harness.hasAgentAnswerRoom()).toBe(true);

  // * deleted with its day: moved out of the list for its way out
  document.body.append(question);
  await Promise.resolve();
  expect(room.style.height).toBe('0px');
  expect(harness.hasAgentAnswerRoom()).toBe(false);
  expect(contentWatch(harness).observed.size).toBe(0);
});
