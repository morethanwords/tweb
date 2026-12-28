// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import ChatContextMenu from '@components/chat/contextMenu';
import {ChatType} from '@components/chat/chatType';
import type {MessageFwdHeader, Peer} from '@layer';

const GROUP = (9).toPeerId(true);
const BASIC_GROUP = (6).toPeerId(true);
const THREAD_ID = 500;
const COMMENT_ID = 81998;
const POST_ID = 5060;
const USERNAMES: {[peerId: PeerId]: string} = {
  [(7).toPeerId(true)]: 'news',
  [(8).toPeerId(true)]: 'source',
  [(3).toPeerId(false)]: 'author',
  [GROUP]: 'group'
};
const NEWS: Peer = {_: 'peerChannel', channel_id: 7};
const FROM_SOURCE: Partial<MessageFwdHeader.messageFwdHeader> = {from_id: {_: 'peerChannel', channel_id: 8}, channel_post: 10};

function makeMenu(fwd_from?: Partial<MessageFwdHeader.messageFwdHeader>, fromId = (7).toPeerId(true)) {
  return Object.assign(Object.create(ChatContextMenu.prototype), {
    chat: {type: ChatType.Discussion, threadId: THREAD_ID},
    message: {_: 'message', peerId: GROUP, mid: COMMENT_ID, pFlags: {}},
    messagePeerId: GROUP,
    managers: {
      appMessagesManager: {
        getMessageByPeer: async() => ({_: 'message', peerId: GROUP, mid: THREAD_ID, fromId, fwd_from})
      },
      appPeersManager: {
        getPeerUsername: async(peerId: PeerId) => USERNAMES[peerId],
        isChannel: async(peerId: PeerId) => peerId !== BASIC_GROUP
      }
    }
  });
}

async function copyLink(...args: Parameters<typeof makeMenu>) {
  return (await makeMenu(...args).getUrlToMessage()).url;
}

describe('the link to a comment names the post in the channel it is commented in', () => {
  const link = `https://t.me/news/${POST_ID}?comment=${COMMENT_ID}`;
  const post = {saved_from_peer: NEWS, saved_from_msg_id: POST_ID};
  const ownPost = {...post, from_id: NEWS, channel_post: POST_ID};

  test('for a post of its own', async() => {
    expect(await copyLink(ownPost)).toBe(link);
  });

  test('for a post forwarded from another channel', async() => {
    expect(await copyLink({...post, ...FROM_SOURCE})).toBe(link);
  });

  test('for a post forwarded from a user', async() => {
    expect(await copyLink({...post, from_id: {_: 'peerUser', user_id: 3}})).toBe(link);
  });

  test('for a post signed with its author\'s profile', async() => {
    expect(await copyLink(ownPost, (3).toPeerId(false))).toBe(link);
  });
});

test('the link to a message in a thread of the group\'s own names the thread', async() => {
  const link = `https://t.me/group/${THREAD_ID}/${COMMENT_ID}`;
  expect(await copyLink()).toBe(link);
  expect(await copyLink(FROM_SOURCE)).toBe(link);
});

describe('a message has a link only in a channel or a supergroup, once it is sent', () => {
  const getLink = (peerId: PeerId, pFlags: object = {}) => Object.assign(makeMenu(), {
    chat: {type: ChatType.Chat},
    message: {_: 'message', peerId, mid: COMMENT_ID, pFlags},
    messagePeerId: peerId
  }).getUrlToMessage();

  test('a sent one of a supergroup has', async() => {
    expect((await getLink(GROUP)).url).toBe(`https://t.me/group/${COMMENT_ID}`);
  });

  test('one of a basic group has none', async() => {
    expect(await getLink(BASIC_GROUP)).toBeUndefined();
  });

  test('one still being sent has none', async() => {
    expect(await getLink(GROUP, {out: true, is_outgoing: true})).toBeUndefined();
  });
});
