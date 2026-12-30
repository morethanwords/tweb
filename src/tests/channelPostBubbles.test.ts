// @vitest-environment ./src/tests/domEnv.ts
import {constructListeningChatBubbles, loadChatBubbles, LOAD_CHAT_BUBBLES_TIMEOUT, makeChatLogMock, makeMessageBubble, makeRenderMessageHarness} from '@/tests/helpers/chatBubbles';
import '@helpers/peerIdPolyfill';
import {createStore} from 'solid-js/store';
import {getMiddleware} from '@helpers/middleware';
import {makeFullMid} from '@appManagers/utils/messages/fullMid';
import {ChatType} from '@components/chat/chatType';
import type {Message} from '@layer';

let ChatBubbles: typeof import('@components/chat/bubbles').default;
const peerId = (15005 as ChatId).toPeerId(true);
const mid = 37;
const base = {peerId, mid, id: mid, peer_id: {_: 'peerChannel', channel_id: peerId.toChatId()}, date: 1794680560} as const;

beforeAll(async() => {
  vi.doUnmock('@components/wrappers/messageActionTextNew');
  vi.doUnmock('@components/wrappers/messageActionTextNewUnsafe');
  ChatBubbles = (await loadChatBubbles()).bubbles.default;
  (await import('@stores/appState')).setAppStateSilent('appConfig', {});
  await (await import('@lib/langPack')).default.getCacheLangPackAndApply();
}, LOAD_CHAT_BUBBLES_TIMEOUT);

test('the divider follows the first comment and the deletion of the last one', async() => {
  const [historyStorage, setHistory] = createStore({count: 0 as number | null});
  const bubbles = makeRenderMessageHarness(ChatBubbles, {
    type: ChatType.Discussion, peerId, threadId: 36, historyStorage,
    isOurMessage: () => false, appImManager: {}
  });
  const bubble = makeMessageBubble(peerId, mid);
  const message: Message.messageService = {
    ...base, _: 'messageService', pFlags: {is_single: true},
    action: {_: 'messageActionDiscussionStarted'}
  };
  const helper = getMiddleware();
  onTestFinished(() => helper.destroy());
  const {promises} = await bubbles.renderMessage({bubble, message, middleware: helper.get()});
  await Promise.all(promises);
  const divider = bubble.querySelector('.service-msg')!;
  expect(divider.textContent).toBe('No comments here yet...');
  setHistory('count', 1);
  expect(divider.textContent).toBe('Discussion started');
  setHistory('count', 0);
  expect(divider.textContent).toBe('No comments here yet...');
  setHistory('count', null);
  expect(divider.textContent).toBe('Discussion started');
});

test.each([
  [172, 389, '389', '389'],
  [1201, 1202, '1.2K', '1\u00a0202']
])('the time tooltip shows the exact view count after %i → %i', async(before, views, short, exact) => {
  const {MessageRender} = await import('@components/chat/messageRender');
  const chat = {
    type: ChatType.Chat, peerId, isBroadcast: true, container: document.createElement('div'),
    log: makeChatLogMock(), getPostAuthor: (): undefined => undefined
  };
  const {bubbles, listeners} = constructListeningChatBubbles(ChatBubbles, chat);
  onTestFinished(() => bubbles.destroy());
  const message: Message.message = {
    ...base, _: 'message', message: 'News', pFlags: {post: true},
    edit_date: base.date + 1, views: before, forwards: 7
  };
  const bubble = makeMessageBubble(peerId, mid);
  bubble.append(MessageRender.setTime({
    chat: bubbles.chat, chatType: chat.type, message, isOut: false, middleware: getMiddleware().get()
  }));
  bubbles.bubbles[makeFullMid(peerId, mid)] = bubble;
  const shown = bubble.querySelector<HTMLElement>('.time-inner')!;
  const [sent, edited] = shown.title.split('\n');
  listeners.messages_views([{peerId, mid, views}]);
  bubbles.flushBubbleModifications();
  expect(shown.querySelector('.post-views')!.textContent).toBe(short);
  expect(shown.title.split('\n')).toEqual([sent, edited, 'Views: ' + exact, 'Shares: 7']);
});
