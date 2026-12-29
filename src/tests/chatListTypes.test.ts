// @vitest-environment ./src/tests/domEnv.ts
import {constructChatBubbles, loadChatBubbles, LOAD_CHAT_BUBBLES_TIMEOUT, makeMessageBubble} from '@/tests/helpers/chatBubbles';
import '@helpers/peerIdPolyfill';
import flushTimers from '@/tests/helpers/flushTimers';
import {ChatType} from '@components/chat/chatType';
import {getMiddleware} from '@helpers/middleware';
import {logger, LogTypes} from '@lib/logger';

// One class draws every list of a chat: what holds for the history does not hold for the others
const PEER_ID = (10 as ChatId).toPeerId(true);
const OTHER_PEER_ID = (20 as ChatId).toPeerId(true);
const THREAD_ID = 7;
const MID = 9;
const REPLY_TO_MID = 3;

let ChatBubbles: typeof import('@components/chat/bubbles').default;

beforeAll(async() => {
  ChatBubbles = (await loadChatBubbles()).bubbles.default;
}, LOAD_CHAT_BUBBLES_TIMEOUT);

function makeReplyClick(type: ChatType, {isOtherChatsSearch = false, messagePeerId = PEER_ID, pFlags = {}} = {}) {
  const message = {
    _: 'message',
    peerId: messagePeerId,
    mid: MID,
    pFlags: {},
    reply_to: {_: 'messageReplyHeader', pFlags, reply_to_msg_id: REPLY_TO_MID}
  };
  const chat: Record<string, any> = {type, peerId: PEER_ID, container: document.createElement('div'), log: logger('test', LogTypes.None)};
  const bubbles: any = constructChatBubbles(ChatBubbles, chat);
  const setInnerPeer = vi.fn();
  const middlewareHelper = getMiddleware();
  Object.assign(chat, {
    appImManager: {chat, setInnerPeer, getStackFromElement: (): undefined => undefined},
    middlewareHelper,
    getScreenMiddleware: () => middlewareHelper.get(),
    isPreview: false,
    isForum: true,
    isChannel: true,
    isOtherChatsSearch,
    threadId: THREAD_ID,
    selection: {isSelecting: false},
    getMessage: () => message
  });
  bubbles.checkTargetForMediaViewer = () => false;

  const bubble = makeMessageBubble(PEER_ID, MID);
  bubble.classList.add('is-reply');
  const target = document.createElement('div');
  target.className = 'reply';
  bubble.append(target);
  return {bubbles, setInnerPeer, click: () => {
    void bubbles.onBubblesClick({target});
    return flushTimers();
  }};
}

/** The message replied to is the second of an album, which stands under its first */
function mountScheduledAlbum(bubbles: any) {
  const album = makeMessageBubble(PEER_ID, REPLY_TO_MID - 1);
  const attachment = document.createElement('div');
  attachment.className = 'attachment';
  const [, item] = [REPLY_TO_MID - 1, REPLY_TO_MID].map((mid) => {
    const item = document.createElement('div');
    item.className = 'grouped-item';
    Object.assign(item.dataset, {mid: '' + mid, peerId: '' + PEER_ID});
    item.append(document.createElement('img'));
    attachment.append(item);
    return item;
  });
  album.append(attachment);
  const getMessage = bubbles.chat.getMessage;
  bubbles.chat.getMessageByPeer = (_peerId: PeerId, mid: number) => mid === REPLY_TO_MID ? {mid, peerId: PEER_ID, grouped_id: '1'} : getMessage(mid);
  Object.assign(bubbles, {
    getGroupedBubble: async() => ({bubble: album, peerId: PEER_ID, mid: REPLY_TO_MID - 1}),
    scrollToBubble: vi.fn(),
    highlightBubble: vi.fn()
  });
  return {album, item, media: item.firstElementChild};
}

async function clickReply(...args: Parameters<typeof makeReplyClick>) {
  const {setInnerPeer, click} = makeReplyClick(...args);
  await click();
  expect(setInnerPeer).toHaveBeenCalledOnce();
  return setInnerPeer.mock.lastCall![0];
}

describe('a click on the message replied to', () => {
  test.each([ChatType.Pinned, ChatType.Scheduled, ChatType.Search, ChatType.Static])('from the %s list goes to the history', async(type) => {
    const options = await clickReply(type);
    expect(options).toMatchObject({peerId: PEER_ID, lastMsgId: REPLY_TO_MID, threadId: THREAD_ID});
    expect(options.type).toBeUndefined();
  });

  test('of one scheduled message to another stays in their list', async() => {
    const {bubbles, setInnerPeer, click} = makeReplyClick(ChatType.Scheduled, {pFlags: {reply_to_scheduled: true}});
    const {album, item} = mountScheduledAlbum(bubbles);
    await click();
    expect(bubbles.scrollToBubble).toHaveBeenCalledWith(album, 'center');
    expect(bubbles.highlightBubble).toHaveBeenCalledWith(item);
    expect(setInnerPeer).not.toHaveBeenCalled();
  });

  test('a time in a scheduled reply plays the scheduled video replied to', async() => {
    const {bubbles, setInnerPeer} = makeReplyClick(ChatType.Scheduled, {pFlags: {reply_to_scheduled: true}});
    const {album, media} = mountScheduledAlbum(bubbles);
    bubbles.checkTargetForMediaViewer = vi.fn();
    const reply = makeMessageBubble(PEER_ID, MID);
    Object.assign(reply.dataset, {replyToPeerId: '' + PEER_ID, replyToMid: '' + REPLY_TO_MID});
    bubbles.playMediaWithTimestamp(reply, 15);
    await flushTimers();
    expect(bubbles.scrollToBubble).toHaveBeenCalledWith(album, 'center');
    expect(bubbles.checkTargetForMediaViewer).toHaveBeenCalledWith(media, undefined, 15);
    expect(setInnerPeer).not.toHaveBeenCalled();
  });

  test('from the history stays in it', async() => {
    expect((await clickReply(ChatType.Chat)).type).toBe(ChatType.Chat);
  });

  test('from other chats\' messages does not take the topic open here along', async() => {
    const options = await clickReply(ChatType.Search, {isOtherChatsSearch: true, messagePeerId: OTHER_PEER_ID});
    expect(options.peerId).toBe(OTHER_PEER_ID);
    expect(options.threadId).toBeUndefined();
  });
});
