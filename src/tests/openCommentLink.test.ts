// @vitest-environment ./src/tests/domEnv.ts
import {toastNew} from '@/tests/mocks/toastSpy';
import '@/tests/mocks/appImManagerUi';

import {AppImManager} from '@lib/appImManager';
import '@helpers/peerIdPolyfill';

const CHANNEL_ID = 1006503122 as ChatId;
const CHANNEL_PEER_ID = CHANNEL_ID.toPeerId(true);
const GROUP_PEER_ID = (1000000001 as ChatId).toPeerId(true);
const channel = {_: 'channel', id: CHANNEL_ID, pFlags: {broadcast: true}} as any;

const prototype = AppImManager.prototype as any;

function makeHost(getDiscussionMessage: (peerId: PeerId, mid: number) => Promise<any>) {
  const host = {
    managers: {
      appMessagesIdsManager: {generateMessageId: (id: number) => id},
      appMessagesManager: {getDiscussionMessage: vi.fn(getDiscussionMessage)}
    },
    chat: {peerId: 0 as PeerId},
    openComment: prototype.openComment,
    openThread: vi.fn(),
    setInnerPeer: vi.fn()
  };

  return host;
}

afterEach(() => {
  vi.clearAllMocks();
});

describe('a comment link', () => {
  test('opens the thread of the root the server gives, at the comment', async() => {
    const host = makeHost(async() => ({peerId: GROUP_PEER_ID, mid: 472}));
    await prototype.op.call(host, {peer: channel, lastMsgId: 153, commentId: 475});

    expect(host.managers.appMessagesManager.getDiscussionMessage).toHaveBeenCalledWith(CHANNEL_PEER_ID, 153);
    expect(host.openThread).toHaveBeenCalledWith(expect.objectContaining({peerId: GROUP_PEER_ID, threadId: 472, lastMsgId: 475}));
    expect(toastNew).not.toHaveBeenCalled();
  });

  test('takes the comment over a thread named with it', async() => {
    const host = makeHost(async() => ({peerId: GROUP_PEER_ID, mid: 472}));
    await prototype.op.call(host, {peer: channel, lastMsgId: 153, commentId: 475, threadId: 5});

    expect(host.openThread).toHaveBeenCalledTimes(1);
    expect(host.openThread).toHaveBeenCalledWith(expect.objectContaining({peerId: GROUP_PEER_ID, threadId: 472, lastMsgId: 475}));
  });

  test.each([
    ['the post is not there', {type: 'MSG_ID_INVALID'}, 'MessageNotFound'],
    ['the group cannot be reached', {type: 'CHANNEL_PRIVATE'}, 'Community.GroupNotAccessible'],
    ['the user is banned in the group', {type: 'USER_BANNED_IN_CHANNEL'}, 'Community.GroupNotAccessible']
  ])('says so when %s', async(_, error, langPackKey) => {
    const host = makeHost(async() => {
      throw error;
    });
    await prototype.op.call(host, {peer: channel, lastMsgId: 153, commentId: 799032});

    expect(host.openThread).not.toHaveBeenCalled();
    expect(toastNew).toHaveBeenCalledWith({langPackKey});
  });

  test('says the message is not there when the post has no discussion', async() => {
    const host = makeHost(async(): Promise<undefined> => undefined);
    await prototype.op.call(host, {peer: channel, lastMsgId: 153, commentId: 799032});

    expect(host.openThread).not.toHaveBeenCalled();
    expect(toastNew).toHaveBeenCalledWith({langPackKey: 'MessageNotFound'});
  });
});

describe('a message opened in a forum, whose topic is asked for first', () => {
  test.each([
    ['opens in its topic', true, 1],
    ['does not open over a chat chosen meanwhile', false, 0]
  ])('%s', async(_name, isStillWanted, opened) => {
    const forum = {...channel, pFlags: {forum: true}};
    const host = {
      managers: {
        appChatsManager: {isForum: async() => true},
        appMessagesIdsManager: {generateMessageId: (id: number) => id},
        appMessagesManager: {
          reloadMessage: async() => ({
            _: 'message', peerId: CHANNEL_PEER_ID, mid: 9, pFlags: {},
            reply_to: {_: 'messageReplyHeader', pFlags: {forum_topic: true}, reply_to_msg_id: 7}
          })
        },
        dialogsStorage: {getForumTopicOrReload: async() => ({})}
      },
      chat: {peerId: 0 as PeerId},
      openThread: prototype.openThread,
      peersAskedFor: 0,
      askForPeer: prototype.askForPeer,
      setInnerPeer: vi.fn()
    };
    await prototype.op.call(host, {peer: forum, lastMsgId: 9}, () => isStillWanted);
    expect(host.setInnerPeer).toHaveBeenCalledTimes(opened);
  });
});
