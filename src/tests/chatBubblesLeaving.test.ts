// @vitest-environment ./src/tests/domEnv.ts
import {constructChatBubbles, loadChatBubbles, LOAD_CHAT_BUBBLES_TIMEOUT, makeMessageBubble} from '@/tests/helpers/chatBubbles';
import '@helpers/peerIdPolyfill';
import deferred from '@/tests/helpers/deferred';
import flushTimers from '@/tests/helpers/flushTimers';
import {ChatType} from '@components/chat/chatType';
import {getMiddleware} from '@helpers/middleware';
import {logger, LogTypes} from '@lib/logger';

const PEER_ID = (10).toPeerId(true);
const DISCUSSION_PEER_ID = (20).toPeerId(true);
const MID = 5;
const REPLY_TO_MID = 3;
const THREAD_ID = 7;

let ChatBubbles: typeof import('@components/chat/bubbles').default;
let Chat: typeof import('@components/chat/chat').default;

beforeAll(async() => {
  ChatBubbles = (await loadChatBubbles()).bubbles.default;
  Chat = (await import('@components/chat/chat')).default;
}, 2 * LOAD_CHAT_BUBBLES_TIMEOUT);

/** The bubbles of an open chat, whose slow request (`answer`) is what a click waits for */
function openChat(type: ChatType, {replyToChannelId, ...fields}: {
  replyToChannelId?: ChatId,
  isForum?: boolean,
  isAllMessagesForum?: boolean,
  threadId?: number
} = {}) {
  const answer = deferred<any>();
  const setInnerPeer = vi.fn();
  const open = vi.fn();
  const setMessageId = vi.fn();
  const middlewareHelper = getMiddleware();
  const message = {
    _: 'message',
    peerId: PEER_ID,
    mid: MID,
    replies: {channel_id: 20},
    reply_to: {
      _: 'messageReplyHeader',
      pFlags: {},
      reply_to_msg_id: REPLY_TO_MID,
      reply_to_peer_id: replyToChannelId && {_: 'peerChannel', channel_id: replyToChannelId}
    }
  };

  const chat: Record<string, any> = {
    type,
    peerId: PEER_ID,
    container: document.createElement('div'),
    log: logger('test', LogTypes.None)
  };
  const bubbles: any = constructChatBubbles(ChatBubbles, chat);
  let peersAskedFor = 0;
  const appImManager: Record<string, any> = {
    chat,
    setInnerPeer,
    open,
    getStackFromElement: (): undefined => undefined,
    askForPeer: () => {
      const askedFor = ++peersAskedFor;
      return () => askedFor === peersAskedFor;
    }
  };
  Object.assign(chat, {
    appImManager,
    middlewareHelper,
    getScreenMiddleware: Chat.prototype.getScreenMiddleware,
    isReplyElsewhere: Chat.prototype.isReplyElsewhere,
    isPreview: false,
    isForum: false,
    isAllMessagesForum: false,
    isOtherChatsSearch: false,
    isChannel: true,
    threadId: undefined,
    monoforumThreadId: undefined,
    requestHistoryOptionsPart: {},
    selection: {isSelecting: false},
    getMessage: () => message,
    setMessageId,
    ...fields
  });
  Object.assign(bubbles, {
    checkTargetForMediaViewer: () => false,
    resolveAdminLogUnsafe: () => ({type: 'default', message}),
    managers: {
      appMessagesManager: {
        getMessageWithReplies: async() => message,
        getDiscussionMessage: () => answer.promise,
        getHistory: () => answer.promise,
        reloadMessage: () => answer.promise,
        requestHistory: () => answer.promise
      },
      appMessagesIdsManager: {generateMessageId: async(mid: number) => mid}
    }
  });

  return {
    bubbles,
    chat,
    appImManager,
    setInnerPeer,
    open,
    setMessageId,
    click: (className: 'replies' | 'reply') => {
      const bubble = makeMessageBubble(PEER_ID, MID);
      bubble.classList.add('is-reply');
      const target = document.createElement('div');
      target.className = className;
      bubble.append(target);
      bubbles.logsByBubble.set(bubble, {});
      void bubbles.onBubblesClick({target});
      return flushTimers();
    },
    answer: (value: any) => {
      answer.resolve(value);
      return flushTimers();
    },
    // * what `Chat.setPeer` does first
    goToOtherPeer: () => {
      chat.peerId = (11).toPeerId(true);
      middlewareHelper.clean();
    },
    openChatOnTop: () => appImManager.chat = {middlewareHelper: getMiddleware()}
  };
}

const DISCUSSION_ROOT = {_: 'message', peerId: DISCUSSION_PEER_ID, mid: 7};
const LEAVES = ['goToOtherPeer', 'openChatOnTop'] as const;

// * where a click leads, and the answer it waits for
const CLICKS = [
  ['the comments of a post', ChatType.Chat, 'replies', DISCUSSION_ROOT, {peerId: DISCUSSION_PEER_ID, threadId: 7, type: ChatType.Discussion}],
  ['the message replied to in a discussion', ChatType.Discussion, 'reply', {history: []}, {peerId: PEER_ID, lastMsgId: REPLY_TO_MID}],
  ['the message replied to in the admin log', ChatType.Logs, 'reply', {_: 'message', mid: REPLY_TO_MID}, {peerId: PEER_ID, lastMsgId: REPLY_TO_MID}]
] as const;

describe.each(CLICKS)('a click that opens %s', (_name, type, className, value, opened) => {
  test('opens it once it is found', async() => {
    const {click, answer, setInnerPeer} = openChat(type);
    await click(className);
    expect(setInnerPeer).not.toHaveBeenCalled();
    await answer(value);
    expect(setInnerPeer).toHaveBeenCalledTimes(1);
    expect(setInnerPeer).toHaveBeenCalledWith(expect.objectContaining(opened));
  });

  test.each(LEAVES)('leaves alone the chat the person has gone to meanwhile (%s)', async(leave) => {
    const harness = openChat(type);
    await harness.click(className);
    harness[leave]();
    await harness.answer(value);
    expect(harness.setInnerPeer).not.toHaveBeenCalled();
  });
});

test('of two posts pressed in a row, the comments of the last one open, whichever is found first', async() => {
  const {bubbles, chat, click, setInnerPeer} = openChat(ChatType.Chat);
  const answers = [deferred<any>(), deferred<any>()];
  let asked = 0;
  bubbles.managers.appMessagesManager.getDiscussionMessage = () => answers[asked++].promise;
  // * the comments that open become the open chat
  setInnerPeer.mockImplementation(() => chat.appImManager.chat = {middlewareHelper: getMiddleware()});

  await click('replies');
  await click('replies');
  answers[0].resolve(DISCUSSION_ROOT);
  await flushTimers();
  answers[1].resolve({...DISCUSSION_ROOT, mid: 9});
  await flushTimers();

  expect(setInnerPeer.mock.calls.map(([options]) => options.threadId)).toEqual([9]);
});

describe('the comments of a post in News, whose chat is never the open one', () => {
  test('open once they are found', async() => {
    const {click, answer, openChatOnTop, setInnerPeer} = openChat(ChatType.News);
    openChatOnTop();
    await click('replies');
    await answer(DISCUSSION_ROOT);
    expect(setInnerPeer).toHaveBeenCalledTimes(1);
  });

  test('do not open over a chat opened meanwhile', async() => {
    const {click, answer, openChatOnTop, setInnerPeer} = openChat(ChatType.News);
    openChatOnTop();
    await click('replies');
    openChatOnTop();
    await answer(DISCUSSION_ROOT);
    expect(setInnerPeer).not.toHaveBeenCalled();
  });
});

describe('a click on the message replied to', () => {
  test.each([
    ['another chat, from a topic', ChatType.Chat, true, 20 as ChatId, DISCUSSION_PEER_ID],
    ['another chat, from the comments', ChatType.Discussion, false, 20 as ChatId, DISCUSSION_PEER_ID],
    ['another topic of the forum', ChatType.Chat, true, 10 as ChatId, PEER_ID]
  ])('that is in %s, opens it where it is, not in the thread open here', async(_name, type, isForum, replyToChannelId, peerId) => {
    const {click, open, setInnerPeer} = openChat(type, {isForum, replyToChannelId, threadId: THREAD_ID});
    // * at once: the thread's own history is not asked
    await click('reply');
    expect(open).toHaveBeenCalledOnce();
    expect(open.mock.lastCall![0]).toMatchObject({peerId, lastMsgId: REPLY_TO_MID});
    expect(open.mock.lastCall![0].threadId).toBeUndefined();
    expect(setInnerPeer).not.toHaveBeenCalled();
  });

  test.each([
    ['another topic, stays in the forum shown as messages', {isAllMessagesForum: true, replyToChannelId: 10 as ChatId}, undefined],
    ['the same topic, stays in the topic', {threadId: THREAD_ID}, THREAD_ID]
  ])('that is in %s', async(_name, fields, threadId) => {
    const {click, open, setInnerPeer} = openChat(ChatType.Chat, {isForum: true, ...fields});
    await click('reply');
    expect(open).not.toHaveBeenCalled();
    expect(setInnerPeer.mock.lastCall![0]).toMatchObject({peerId: PEER_ID, lastMsgId: REPLY_TO_MID, threadId});
  });
});
