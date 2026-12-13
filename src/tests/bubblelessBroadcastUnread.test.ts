import {loadChatBubbles, LOAD_CHAT_BUBBLES_TIMEOUT, makeMessageBubble, makeRenderMessageHarness} from '@/tests/helpers/chatBubbles';
import {getMiddleware} from '@helpers/middleware';
import {ChatType} from '@components/chat/chatType';
import '@helpers/peerIdPolyfill';
import type {Message} from '@layer';

/**
 * A channel's post is read once its end is seen, where its time stands. Without bubbles the time is shown in the header,
 * and the message's own stays at the post's end, unseen and of no size (not `display: none`, which is never seen:
 * _chatBubbleless.scss), for the post to be read by as with bubbles: by its end, not as soon as its start shows.
 */

vi.mock('@components/wrappers/getPeerTitle', () => ({default: async() => 'Channel'}));
vi.mock('@components/generateTitleIcons', () => ({default: async() => ({elements: [] as HTMLElement[]})}));

let ChatBubbles: typeof import('@components/chat/bubbles').default;

beforeAll(async() => {
  ChatBubbles = (await loadChatBubbles()).bubbles.default;
  (await import('@stores/appState')).setAppStateSilent('appConfig', {});
  await (await import('@lib/langPack')).default.getCacheLangPackAndApply();
}, LOAD_CHAT_BUBBLES_TIMEOUT);

afterEach(() => {
  document.body.replaceChildren();
});

const PEER_ID = -100 as PeerId;

function makeHarness(isBubbleless: boolean) {
  const chat: any = {
    type: ChatType.Chat,
    peerId: PEER_ID,
    isBroadcast: true,
    isBubbleless,
    isOurMessage: () => false,
    isOutMessage: () => false,
    isForwardOfForward: () => false,
    canSend: () => false,
    canChooseTheme: () => false,
    getPostAuthor: (): undefined => undefined,
    getMessageByPeer: (): undefined => undefined,
    appImManager: {customEmojiSize: undefined},
    getMessage: (): undefined => undefined
  };

  // * the post is above what was read
  return makeRenderMessageHarness(ChatBubbles, chat, {getRenderReadMaxId: () => Promise.resolve(0)});
}

async function renderUnreadPost(isBubbleless: boolean) {
  const message = {
    _: 'message',
    mid: 7,
    id: 7,
    peerId: PEER_ID,
    fromId: PEER_ID,
    peer_id: {_: 'peerChannel', channel_id: PEER_ID.toChatId()},
    date: 0,
    views: 1,
    pFlags: {post: true, unread: true},
    message: 'a post'
  } as any as Message.message;

  const bubble = makeMessageBubble(PEER_ID, message.mid);
  const harness = makeHarness(isBubbleless);
  await harness.renderMessage({message, bubble, middleware: getMiddleware().get()});
  const [watched] = [...harness.unreaded.keys()] as HTMLElement[];
  return {bubble, watched, harness};
}

test.each([false, true])('an unread post is read by its time, at its end (without bubbles: %s)', async(isBubbleless) => {
  const {bubble, watched, harness} = await renderUnreadPost(isBubbleless);
  expect(harness.unreaded.size).toBe(1);
  expect(watched).toBe(bubble.querySelector('.time'));
  expect(harness.unreaded.get(watched)).toBe(7);
});
