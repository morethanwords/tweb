// @vitest-environment ./src/tests/domEnv.ts
import {constructListeningChatBubbles, loadChatBubbles, LOAD_CHAT_BUBBLES_TIMEOUT, makeChatLogMock, makeMessageBubble, makeRenderMessageHarness} from '@/tests/helpers/chatBubbles';
import '@helpers/peerIdPolyfill';
import {createStore} from 'solid-js/store';
import {getMiddleware} from '@helpers/middleware';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {makeFullMid} from '@appManagers/utils/messages/fullMid';
import {ChatType} from '@components/chat/chatType';
import {getSendingStatusIconState} from '@components/sendingStatusIcon';
import {_useHistoryStorage} from '@stores/historyStorages';
import type {Message} from '@layer';
import {chosenCount, like, reactionsOf} from '@/tests/helpers/reactions';

vi.mock('@hooks/usePeerTranslation', () => ({default: (): undefined => undefined}));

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

test.each([
  [ChatType.Discussion, false],
  [ChatType.Discussion, true],
  [ChatType.Pinned, false],
  [ChatType.Pinned, true]
] as const)('chat and %s each keep reaction rows and time in sync (initially chosen: %s)', async(otherType, chosen) => {
  const {default: ReactionsElement} = await import('@components/chat/reactions');
  using _paid = vi.spyOn(ReactionsElement.prototype as any, 'shouldAddEmptyPaidReaction').mockReturnValue(false);
  using _effects = vi.spyOn(ReactionsElement.prototype as any, 'handleChangedResults').mockResolvedValue(undefined);

  const grouped = otherType === ChatType.Pinned;
  const albumMids = [mid, mid + 1];
  const message: Message.message = {...base, _: 'message', message: 'Hello', pFlags: {}, grouped_id: grouped ? '401' : undefined};
  const liked = {...message, reactions: reactionsOf({results: [chosenCount(like, 1, 0)]})};
  const views = [ChatType.Chat, otherType].map((type) => {
    const log = makeChatLogMock();
    const {bubbles, listeners} = constructListeningChatBubbles(ChatBubbles, {
      type, peerId, threadId: type === ChatType.Discussion ? 36 : undefined,
      isPreview: false, container: document.createElement('div'), log
    });
    if(grouped) bubbles.managers = {appMessagesManager: {getMidsByGroupedId: async() => albumMids}};
    document.body.append(bubbles.container);
    const copies = (type === ChatType.Pinned ? albumMids : [mid]).map((copyMid) => {
      const bubble = makeMessageBubble(peerId, copyMid);
      bubble.middlewareHelper = getMiddleware();
      bubble.innerHTML = '<div class="message">Hello<span class="time">12:34</span></div>';
      const content = bubble.querySelector<HTMLElement>('.message')!;
      const time = bubble.querySelector<HTMLElement>('.time')!;
      bubble.timeSpan = time;
      bubble.timeAppenders = [{element: content, callback: () => content.append(time)}];
      bubbles.bubbles[makeFullMid(peerId, copyMid)] = bubble;
      bubbles.chatInner.append(bubble);
      if(chosen) bubbles.appendReactionsElementToBubble(bubble, liked, liked);
      return bubble;
    });
    onTestFinished(() => {
      bubbles.container.remove();
      copies.forEach((bubble) => bubble.middlewareHelper?.destroy());
      bubbles.destroy();
    });
    return {copies, bubbles, listeners, log};
  });

  const change = [{message: chosen ? message : liked, changedResults: chosen ? [] : liked.reactions.results}];
  await Promise.all(views.map(({listeners}) => listeners.messages_reactions(change)));
  await Promise.all(views.map(({bubbles}) => bubbles.batchingModified));
  for(const {copies, log} of views) {
    expect(log.error).not.toHaveBeenCalled();
    for(const bubble of copies) {
      expect(bubble.querySelectorAll('reactions-element')).toHaveLength(chosen ? 0 : 1);
      expect(bubble.querySelectorAll('reaction-element.is-chosen')).toHaveLength(chosen ? 0 : 1);
      expect(bubble.querySelector('.time')?.textContent).toBe('12:34');
    }
  }
});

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

test.each([0, 500])('a new post after %i ms neither delays the view count nor drops views of posts scrolled past', (delay) => {
  const {bubbles} = constructListeningChatBubbles(ChatBubbles, {
    type: ChatType.Chat, peerId, isBroadcast: true, isPreview: false, isCovered: false,
    log: makeChatLogMock(), container: document.createElement('div'), selection: {isSelecting: false}
  });
  const incrementMessageViews = vi.fn();
  bubbles.managers = {appMessagesManager: {incrementMessageViews}};
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']});
  onTestFinished(() => {
    vi.useRealTimers();
    bubbles.destroy();
  });

  const show = (id: number) => {
    const bubble = makeMessageBubble(peerId, id);
    bubbles.bubbles[makeFullMid(peerId, id)] = bubble;
    bubbles.viewsObserverCallback({target: bubble, isIntersecting: true});
    return bubble;
  };

  show(38);
  vi.advanceTimersByTime(250);
  bubbles.cleanup();

  const first = show(37);
  vi.advanceTimersByTime(delay);
  show(35);
  bubbles.deleteViewportSlice({invisibleTop: [], invisibleBottom: [{element: first}]}, true);

  vi.advanceTimersByTime(999 - delay);
  expect(incrementMessageViews).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(incrementMessageViews).toHaveBeenCalledExactlyOnceWith(peerId, [37, 35]);
});

test('a non-member reopening comments sees a single check until the reply is read', async() => {
  registerHotReloadGuard({});
  const Chat = (await import('@components/chat/chat')).default;
  const threadId = mid - 2;
  const key = `replies_${peerId}_${threadId}` as const;
  const [, setHistory] = _useHistoryStorage(key);
  setHistory('readOutboxMaxId', mid - 1);
  const chat = Object.assign(Object.create(Chat.prototype), {
    type: ChatType.Discussion, peerId, threadId, isMegagroup: true,
    peer: {_: 'channel', pFlags: {megagroup: true, left: true}},
    managers: {appMessagesManager: {toggleHistoryKeySubscription: vi.fn()}},
    appImManager: {}
  });
  const bubbles = chat.bubbles = makeRenderMessageHarness(ChatBubbles, chat, {
    bubbles: {}, canForward: () => true, onSolidMessageBodyLayout: () => {}
  });
  const helper = getMiddleware();
  chat.changeHistoryStorageKey(key);
  onTestFinished(() => {
    helper.destroy();
    chat.changeHistoryStorageKey();
  });

  const render = async(id: number) => {
    const message: Message.message = {
      ...base, _: 'message', id, mid: id, message: 'Reply', pFlags: {out: true},
      reply_to: {_: 'messageReplyHeader', reply_to_msg_id: threadId, pFlags: {}}
    };
    const bubble = bubbles.bubbles[makeFullMid(peerId, id)] = makeMessageBubble(peerId, id);
    await bubbles.renderMessage({bubble, message, middleware: helper.get()});
    return bubble.querySelector<HTMLElement>('.time-inner .time-sending-status')!;
  };
  expect(getSendingStatusIconState(await render(mid - 1))).toBe('read');
  const last = await render(mid);
  expect(getSendingStatusIconState(last)).toBe('sent');
  setHistory('readOutboxMaxId', mid);
  expect(getSendingStatusIconState(last)).toBe('read');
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
