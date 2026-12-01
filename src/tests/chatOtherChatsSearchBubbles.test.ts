import {loadChatBubbles, LOAD_CHAT_BUBBLES_TIMEOUT, makeChatLogMock, makeMessageBubble} from '@/tests/helpers/chatBubbles';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {ChatType} from '@components/chat/chatType';
import {makeFullMid, type FullMid} from '@appManagers/utils/messages/fullMid';
import {NULL_PEER_ID} from '@appManagers/constants';
import '@helpers/peerIdPolyfill';
import type {Message} from '@layer';

/**
 * A hashtag looked up in "My Messages" or "Public Posts" lists other chats' messages in the chat it was opened from,
 * and channels number their posts alike: post 7 of another channel and post 7 of the open one share an id. What is
 * done to a found message is done to it in its own chat - never to the open chat's message of its number.
 */

let ChatBubbles: typeof import('@components/chat/bubbles').default;
const openMedia = vi.fn();
const setSearchContext = vi.fn();

const OPEN_CHANNEL_ID = (10 as ChatId).toPeerId(true);
const OTHER_CHANNEL_ID = (20 as ChatId).toPeerId(true);

beforeAll(async() => {
  ChatBubbles = (await loadChatBubbles()).bubbles.default;
  registerHotReloadGuard({AppMediaViewer: class {
    setSearchContext = setSearchContext.mockReturnValue(this);
    openMedia = openMedia;
  } as any});
}, LOAD_CHAT_BUBBLES_TIMEOUT);

afterEach(() => {
  document.body.replaceChildren();
  openMedia.mockClear();
  setSearchContext.mockClear();
});

function photoPost(peerId: PeerId, mid: number) {
  return {
    _: 'message',
    mid,
    peerId,
    date: 0,
    message: '#sale',
    pFlags: {},
    media: {_: 'messageMediaPhoto', pFlags: {}, photo: {_: 'photo', id: '' + mid, sizes: []}}
  } as any as Message.message;
}

function createHarness(isOtherChatsSearch: boolean) {
  // * the open channel's post, then another channel's post of the same number as one of the open channel's
  const messages = [photoPost(OPEN_CHANNEL_ID, 310), photoPost(OTHER_CHANNEL_ID, 7)];
  const bubbles = new Map(messages.map((message) => {
    const bubble = makeMessageBubble(message.peerId, message.mid);
    const attachment = document.createElement('div');
    attachment.className = 'attachment';
    attachment.append(document.createElement('img'));
    bubble.append(attachment);
    document.body.append(bubble);
    return [makeFullMid(message), bubble];
  }));

  const getMessage = (fullMid: string) => messages.find((message) => makeFullMid(message) === fullMid);
  const harness = Object.assign(Object.create(ChatBubbles.prototype), {
    chat: {
      type: isOtherChatsSearch ? ChatType.Search : ChatType.Chat,
      peerId: OPEN_CHANNEL_ID,
      isOtherChatsSearch,
      getMessage
    },
    skippedMids: new Set(),
    getRenderedHistory: () => [...bubbles.keys()],
    getBubble: (fullMid: FullMid) => bubbles.get(fullMid),
    log: makeChatLogMock()
  });

  return {harness, bubbleOf: (message: Message.message) => bubbles.get(makeFullMid(message)), messages};
}

test('the media viewer pages from a found post to the next one in that one\'s own chat, not around it in the open chat', () => {
  const {harness, bubbleOf, messages: [ownPost, otherPost]} = createHarness(true);
  const img = bubbleOf(ownPost).querySelector('img');
  expect(harness.checkTargetForMediaViewer(img, new MouseEvent('click', {cancelable: true}))).toBe(true);

  const [{nextTargets}] = openMedia.mock.lastCall;
  expect(nextTargets.map(({peerId, mid}: {peerId: PeerId, mid: number}) => ({peerId, mid}))).toEqual([
    {peerId: OTHER_CHANNEL_ID, mid: otherPost.mid}
  ]);
  // * a list of no one chat: nothing the open chat gets meanwhile joins it
  expect(setSearchContext).toHaveBeenCalledWith(expect.objectContaining({useSearch: false, peerId: NULL_PEER_ID}));
});

test('the media viewer of a chat still pages through the chat\'s own media', () => {
  const {harness, bubbleOf, messages: [ownPost]} = createHarness(false);
  harness.checkTargetForMediaViewer(bubbleOf(ownPost).querySelector('img'), new MouseEvent('click', {cancelable: true}));
  expect(setSearchContext).toHaveBeenCalledWith(expect.objectContaining({useSearch: true, peerId: OPEN_CHANNEL_ID}));
});

test('a found post of another chat is not replied to by a gesture, a post of the open chat is', () => {
  const {harness, bubbleOf, messages: [ownPost, otherPost]} = createHarness(true);
  expect(harness.canReplyToBubble(bubbleOf(ownPost))).toBe(true);
  expect(harness.canReplyToBubble(bubbleOf(otherPost))).toBe(false);
});
