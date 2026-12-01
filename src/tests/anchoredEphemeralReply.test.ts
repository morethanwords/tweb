import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import ChatBubbles from '@components/chat/bubbles';
import {makeMessageContextMenuButtons} from '@/tests/helpers/messageContextMenu';
import {makeHistoryManager} from '@/tests/helpers/messagesHistory';
import type {AppMessagesManager} from '@appManagers/appMessagesManager';
import {setAppStateSilent} from '@stores/appState';
import type {Message} from '@layer';

vi.mock('@lib/appImManager', () => ({AppImManager: class {}, APP_TABS: {}, default: {}}));

/**
 * A bot can show one member a text of its own in place of its post (an ephemeral message anchored to it): the post
 * keeps its id, and only this reader sees the other text. A reply to it would answer the post for everyone else while
 * quoting what only this reader saw, so no way of starting a reply starts one on it - the menu, a double click or a
 * swipe, Ctrl+Up - and Ctrl+Up goes on to the message before it.
 */

const GROUP_ID = (50 as ChatId).toPeerId(true);
const BOT_ID = (7 as UserId).toPeerId(false);

const previousMessage = {
  _: 'message',
  mid: 29,
  peerId: GROUP_ID,
  fromId: BOT_ID,
  date: 0,
  message: 'an earlier post',
  pFlags: {}
} as any as Message.message;

function botPost(anchored: boolean) {
  return {
    _: 'message',
    mid: 30,
    peerId: GROUP_ID,
    fromId: BOT_ID,
    date: 0,
    message: anchored ? 'the text only this reader sees' : 'the post',
    pFlags: anchored ? {ephemeral_anchored: true} : {},
    ...(anchored ? {ephemeral_id: 72, ephemeral_receiver_id: 1} : {})
  } as any as Message.message;
}

async function menuOffersReply(message: Message.message) {
  const buttons = makeMessageContextMenuButtons(message, {
    isLegacy: false,
    managers: {appMessagesManager: {canEditMessage: async() => false}}
  });
  return !!await buttons.get('Reply').verify();
}

// * what a double click or a swipe on the bubble asks before it starts a reply
function gestureRepliesTo(message: Message.message) {
  const bubble = document.createElement('div');
  bubble.dataset.mid = '' + message.mid;
  bubble.dataset.peerId = '' + message.peerId;
  const bubbles = Object.assign(Object.create(ChatBubbles.prototype), {chat: {peerId: GROUP_ID, getMessage: () => message}});
  return bubbles.canReplyToBubble(bubble) as boolean;
}

async function ctrlUpRepliesTo(message: Message.message) {
  const manager: AppMessagesManager = makeHistoryManager(GROUP_ID, [previousMessage, message]);
  return (await manager.getFirstMessageToEdit({peerId: GROUP_ID, forReply: true, up: true}))?.mid;
}

beforeAll(() => {
  setAppStateSilent('appConfig', {} as any);
});

test('a bot\'s post is replied to from the menu, by a gesture and by Ctrl+Up', async() => {
  const post = botPost(false);
  expect.soft(await menuOffersReply(post)).toBe(true);
  expect.soft(gestureRepliesTo(post)).toBe(true);
  expect.soft(await ctrlUpRepliesTo(post)).toBe(post.mid);
});

test('the same post showing an anchored ephemeral text is replied to in none of these ways', async() => {
  const post = botPost(true);
  expect.soft(await menuOffersReply(post)).toBe(false);
  expect.soft(gestureRepliesTo(post)).toBe(false);
  expect.soft(await ctrlUpRepliesTo(post)).toBe(previousMessage.mid);
});
