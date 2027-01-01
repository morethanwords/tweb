// @vitest-environment ./src/tests/domEnv.ts
import {loadChatBubbles, LOAD_CHAT_BUBBLES_TIMEOUT, makeMessageBubble, makeRenderMessageHarness} from '@/tests/helpers/chatBubbles';
import '@helpers/peerIdPolyfill';
import {getMiddleware} from '@helpers/middleware';
import {SliceEnd} from '@helpers/slicedArray';
import {ChatType} from '@components/chat/chatType';
import {makeFullMid, splitFullMid, type FullMid} from '@appManagers/utils/messages/fullMid';
import createHistoryStorage from '@appManagers/utils/messages/createHistoryStorage';
import type {Message} from '@layer';

let ChatBubbles: typeof import('@components/chat/bubbles').default;
let BubbleGroups: typeof import('@components/chat/bubbleGroups').default;

beforeAll(async() => {
  const loaded = await loadChatBubbles();
  ChatBubbles = loaded.bubbles.default;
  BubbleGroups = loaded.BubbleGroups;
}, LOAD_CHAT_BUBBLES_TIMEOUT);

function makeHistory(newest: number, peerId = 10) {
  const storage = createHistoryStorage({type: 'history', peerId});
  const mids = Array.from({length: 40}, (_, i) => newest - i);
  storage.history.insertSlice(mids)!.setEnd(SliceEnd.Bottom);
  storage.count = newest;
  const messages = new Map(mids.map((mid) => [mid, {
    _: 'message', id: mid, peerId, fromId: 20, date: 1700000000 + mid, mid, message: 'post', pFlags: {}
  } as Message.message]));
  const getMessage = (id: number | FullMid) => messages.get(typeof(id) === 'number' ? id : splitFullMid(id).mid);
  const chat: any = {
    type: ChatType.Chat, peerId, managers: {}, getMessage,
    getMessageByPeer: (_: PeerId, mid: number) => getMessage(mid),
    historyStorage: storage, getHistoryStorage: () => storage, getHistoryMaxId: () => storage.maxId,
    requestHistoryOptionsPart: {peerId}, isOutMessage: (message: Message.message) => !!message.pFlags.out,
    chatPaddingTop: [() => 56], chatPaddingBottom: [() => 54],
    appSettings: {messagesTextSize: 16},
    appState: {translatedPeers: {}}, peerTranslation: {enabled: () => false}
  };
  const middleware = getMiddleware();
  const host = chat.bubbles = makeRenderMessageHarness(ChatBubbles, chat, {
    bubbleGroups: new BubbleGroups(chat), bubbles: {},
    isAvatarNeeded: () => false, getMiddleware: () => middleware.get(),
    scrollableSize: {width: 720, height: 720}, scrollable: {onScrollOffset: 300, loadedAll: {top: false}}
  });
  const insert = async(ids: number[]) => {
    host.groupBubbles(ids.map((mid) => {
      const bubble = host.bubbles[makeFullMid(peerId, mid)] = makeMessageBubble(peerId, mid);
      const message = messages.get(mid)!;
      if('action' in message) bubble.classList.add('service');
      else if(message.pFlags.out) bubble.classList.add('is-out');
      return {bubble, message, reverse: true};
    }));
    await host.setUnreadDelimiter();
  };
  return {host, messages, storage, mids, insert};
}

test('a saved page still opens when the message following its anchor has been deleted', () => {
  const {host, messages} = makeHistory(103);
  messages.delete(101);
  const render = vi.fn(async() => {});
  const page = {history: [103, 102, 101, 100, 99]};
  const first = {at: 'position', mid: 100, top: -8};
  expect(() => host.renderFirstScreen(page, first, render)).not.toThrow();
  expect(render).toHaveBeenCalledOnce();
});

test.each([101, 104])('a jump keeps the divider on the first incoming post (%i) across the cut', async(firstIncoming) => {
  const {host, storage, messages, mids, insert} = makeHistory(107, -10);
  storage.readMaxId = 100;
  for(let mid = 101; mid < firstIncoming; ++mid) messages.get(mid)!.pFlags.out = true;
  messages.get(104)!.message = messages.get(107)!.message = 'line\n'.repeat(60);
  const page = {history: mids.slice(0, 9), isEnd: {bottom: true, top: false}};
  const {cut, sight} = host.cutToFirstScreen(page, {at: 'message', mid: 106});
  sight.dispose();
  expect(cut.beyond.history).toContain(101);
  await insert(page.history);
  expect(host.firstUnreadFullMid).toBeUndefined();
  await insert(cut.beyond.history);
  expect(host.firstUnreadFullMid).toBe(makeFullMid(-10, firstIncoming));
  expect(host.getBubble(host.firstUnreadFullMid).classList.contains('is-first-unread')).toBe(true);
});

test('a jump into a separate page waits for the read boundary even when its oldest post is on screen', async() => {
  const {host, storage, mids, insert} = makeHistory(139, -10);
  storage.readMaxId = 100;
  const older = storage.history.first.splice(mids.indexOf(110), 11);
  await insert(storage.history.first);
  expect(host.firstUnreadFullMid).toBeUndefined();
  storage.history.insertSlice([111, ...older]);
  await insert(older);
  expect(host.firstUnreadFullMid).toBe(makeFullMid(-10, 101));
});

test.each([
  {newest: 107, visible: true},
  {newest: 101, visible: false}
])('scrolling away and back preserves the original unread divider (visible: $visible)', async({newest, visible}) => {
  const {host, storage, insert} = makeHistory(newest);
  host.bubblesToReplace = new Map();
  host.chatInner = document.createElement('div');
  host.dateMessages = {};
  host.scrollable.loadedAll.bottom = false;
  host.scrollable.ignoreNextScrollEvent = vi.fn();
  storage.readMaxId = 100;
  await insert([101, 100]);
  host.bubbleGroups.mountUnmountGroups(host.bubbleGroups.groups);
  const original = host.getBubble(10, 101);
  expect(original.classList.contains('is-first-unread')).toBe(visible);

  storage.readMaxId = 101;
  host.deleteViewportSlice({invisibleTop: [], invisibleBottom: [{element: original}]}, true);
  expect(host.chatInner.contains(original)).toBe(false);
  storage.history.first.unshift(newest + 1);
  await insert([101]);
  host.bubbleGroups.mountUnmountGroups(host.bubbleGroups.groups);
  const reloaded = host.getBubble(10, 101);
  expect(reloaded).not.toBe(original);
  expect(host.chatInner.contains(reloaded)).toBe(true);
  expect(reloaded.classList.contains('is-first-unread')).toBe(visible);
});

test.each([true, false])('the divider uses the direction of a service message (outgoing: %s)', async(outgoing) => {
  const {host, storage, messages, insert} = makeHistory(107, -10);
  storage.readMaxId = 100;
  Object.assign(messages.get(101)!, {_: 'messageService', action: {_: 'messageActionPinMessage'}, pFlags: {out: outgoing}});
  const page = [104, 103, 102, 101, 100];
  const first = host.placeFirstScreen(page.map((mid) => messages.get(mid)), {at: 'unread', readMaxId: 100}, 720);
  expect(page[first.index]).toBe(outgoing ? 102 : 101);
  await insert(page);
  expect(host.firstUnreadFullMid).toBe(makeFullMid(-10, outgoing ? 102 : 101));
});

test('a hidden service entry at the read boundary needs no visible bubble', async() => {
  const {host, storage, messages, insert} = makeHistory(107, -10);
  storage.readMaxId = 100;
  Object.assign(messages.get(101)!, {_: 'messageService', action: {_: 'messageActionHistoryClear'}});
  await insert([104, 103, 102]);
  expect(host.firstUnreadFullMid).toBe(makeFullMid(-10, 102));
});
