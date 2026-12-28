// @vitest-environment ./src/tests/domEnv.ts
import {loadChatBubbles, LOAD_CHAT_BUBBLES_TIMEOUT, makeSenderFilterOff} from '@/tests/helpers/chatBubbles';
import deferredPromise from '@helpers/cancellablePromise';
import {ChatType} from '@components/chat/chatType';
import {SliceEnd} from '@helpers/slicedArray';
import {getMiddleware} from '@helpers/middleware';
import '@helpers/peerIdPolyfill';

vi.mock('@helpers/liteMode', () => ({default: {isAvailable: () => true}}));

let ChatBubbles: typeof import('@components/chat/bubbles').default;

beforeAll(async() => {
  ChatBubbles = (await loadChatBubbles()).bubbles.default;
}, LOAD_CHAT_BUBBLES_TIMEOUT);

function makeHarness(chatInner = document.createElement('div')) {
  const firstScreen = deferredPromise<void>();
  const freshPage = deferredPromise<any>();
  const peerChange = deferredPromise<void>();
  const harness: any = Object.assign(Object.create(ChatBubbles.prototype), {
    chat: {
      type: ChatType.Chat,
      peerId: 10,
      isBroadcast: false,
      setPeerPromise: peerChange,
      senderFilter: makeSenderFilterOff(),
      getMessage: () => ({_: 'message', pFlags: {}}),
      getHistoryStorage: () => ({history: {
        slice: {isEnd: (end: SliceEnd) => end === SliceEnd.Bottom},
        sliceMe: (): any => ({slice: []})
      }})
    },
    isFirstLoad: true,
    middlewareHelper: getMiddleware(),
    chatInner,
    scrollable: {container: document.createElement('div')},
    requestHistory: async() => ({cached: false, result: freshPage}),
    getRenderedHistory: (): any[] => [],
    renderFirstScreen: () => ({promise: firstScreen}),
    performHistoryResult: async() => {
      harness.messagesQueueOnRenderAdditional?.();
    },
    loadMoreHistory: vi.fn(),
    log: Object.assign(vi.fn(), {bindPrefix: () => Object.assign(vi.fn(), {warn: vi.fn()})})
  });

  return {harness, firstScreen, freshPage};
}

test('the zoom of the fresh page rendered after the list is mounted comes in, and the jump\'s highlights wait no more', async() => {
  const {harness, firstScreen, freshPage} = makeHarness();
  const result = await harness.getHistory(undefined, true, false, '10_10');
  harness.messagesQueueOnRenderAdditional();
  firstScreen.resolve();
  await result.promise;

  harness.startHeldLadder();
  let settled = false;
  harness.waitForJumpToSettle(Promise.resolve()).then(() => settled = true);

  freshPage.resolve({history: [9]});
  await result.waitPromise;
  await new Promise((resolve) => setTimeout(resolve));

  expect(harness.resolveLadderAnimation).toBeUndefined();
  expect(settled).toBe(true);
});

test('the zoom of a render before the list is mounted waits for it', async() => {
  const {harness, firstScreen, freshPage} = makeHarness();
  const result = await harness.getHistory(undefined, true, false, '10_10');
  harness.messagesQueueOnRenderAdditional();
  firstScreen.resolve();
  await result.promise;

  let settled = false;
  harness.waitForJumpToSettle(Promise.resolve()).then(() => settled = true);
  freshPage.resolve({history: [9]});
  await result.waitPromise;
  await new Promise((resolve) => setTimeout(resolve));

  expect(harness.resolveLadderAnimation).toBeTypeOf('function');
  expect(settled).toBe(false);

  harness.startHeldLadder();
  await new Promise((resolve) => setTimeout(resolve));

  expect(harness.resolveLadderAnimation).toBeUndefined();
  expect(settled).toBe(true);
});

test('the fresh page that comes to a list its cached part already fills comes in without the zoom', async() => {
  const chatInner = document.createElement('div');
  const date = document.createElement('div');
  date.className = 'bubble is-date';
  const oldest = document.createElement('div');
  oldest.className = 'bubble';
  oldest.getBoundingClientRect = () => ({top: -100} as DOMRect);
  chatInner.append(date, oldest);
  document.body.append(chatInner);
  const {harness, firstScreen, freshPage} = makeHarness(chatInner);
  const animateAsLadder = harness.animateAsLadder = vi.fn(async() => {});
  const result = await harness.getHistory(undefined, true, false, '10_10');
  const appearance = harness.ladderAppearance;
  harness.messagesQueueOnRenderAdditional();
  firstScreen.resolve();
  await result.promise;
  harness.startHeldLadder();

  freshPage.resolve({history: [9]});
  await result.waitPromise;
  await new Promise((resolve) => setTimeout(resolve));

  expect(animateAsLadder).not.toHaveBeenCalled();
  expect(appearance.isFulfilled).toBe(true);
  expect(harness.loadMoreHistory).toHaveBeenCalledWith(true, true);
  chatInner.remove();
});

describe('what is rendered while an opening is on its way', () => {
  function makeRender() {
    const {harness} = makeHarness();
    delete harness.performHistoryResult;
    const zoom = vi.fn();
    Object.assign(harness, {
      messagesQueueOnRenderAdditional: zoom,
      changedMids: new Map(),
      batchProcessor: {},
      sponsoredMessagesAvailable: [],
      getMessageAsItIsNow: (message: any) => message,
      ephemeralHistoryLoaded: true,
      safeRenderMessage: vi.fn(async() => {}),
      checkIfEmptyPlaceholderNeeded: vi.fn()
    });
    harness.scrollable.loadedAll = {top: true, bottom: true};

    return {harness, zoom, message: {_: 'message', peerId: 10, mid: 9, pFlags: {}}};
  }

  test('a message that comes by itself leaves the zoom to the page', async() => {
    const {harness, zoom, message} = makeRender();

    await harness.performHistoryResult({history: [message]}, false);
    expect(harness.safeRenderMessage.mock.calls[0][0].canAnimateLadder).toBe(false);
    expect(zoom).not.toHaveBeenCalled();

    await harness.performHistoryResult({history: [message]}, true, true);
    expect(harness.safeRenderMessage.mock.calls[1][0].canAnimateLadder).toBe(true);
    expect(zoom).toHaveBeenCalled();
  });

  test('a page of the chat left meanwhile is not put into the list of the next one', async() => {
    const {harness, zoom, message} = makeRender();
    harness.scrollable.loadedAll = {top: false, bottom: false};
    harness.setLoaded = vi.fn();

    const render = harness.performHistoryResult({history: [message], isEnd: {top: true, bottom: true}}, true, true);
    harness.middlewareHelper.clean();
    await render;

    expect(harness.setLoaded).not.toHaveBeenCalled();
    expect(harness.safeRenderMessage).not.toHaveBeenCalled();
    expect(zoom).not.toHaveBeenCalled();
  });
});
