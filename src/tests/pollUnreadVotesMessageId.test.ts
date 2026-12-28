import '@helpers/peerIdPolyfill';
import {AppPollsManager} from '@appManagers/appPollsManager';
import {AppMessagesManager} from '@appManagers/appMessagesManager';
import {AppMessagesIdsManager} from '@appManagers/appMessagesIdsManager';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import {Message, Peer} from '@layer';

const basicChatId = 20 as ChatId;
const channelId = 60 as ChatId;

function setup(messages: Message.message[], isForum = false) {
  const manager = new AppPollsManager() as any;
  const modifyCachedMentionsOfThread = vi.fn();
  Object.assign(manager, {
    appMessagesIdsManager: new AppMessagesIdsManager(),
    appPeersManager: {
      getPeerId,
      isChannel: (peerId: PeerId) => peerId === channelId.toPeerId(true),
      isForum: () => isForum,
      isBotforum: () => false
    },
    appMessagesManager: {
      getMessageByPeer: (peerId: PeerId, mid: number) => messages.find((message) => message.peerId === peerId && message.mid === mid),
      getMessageForumThreadId: (): undefined => undefined,
      modifyCachedMentionsOfThread
    }
  });

  return {manager, modifyCachedMentionsOfThread};
}

function ownPoll(peerId: PeerId, mid: number) {
  return {_: 'message', peerId, mid, pFlags: {out: true}, media: {_: 'messageMediaPoll'}} as Message.message;
}

describe('an own poll\'s unread votes, named by the update', () => {
  test('in a basic group reach its message', () => {
    const peerId = basicChatId.toPeerId(true);
    const {manager, modifyCachedMentionsOfThread} = setup([ownPoll(peerId, 5)]);
    const peer: Peer = {_: 'peerChat', chat_id: basicChatId};

    manager.bumpUnreadPollVotes({poll_id: '1', peer, msg_id: 5}, true);

    expect(modifyCachedMentionsOfThread).toHaveBeenCalledWith(expect.objectContaining({peerId, mid: 5, addPollVote: true}));
  });

  test('in a channel reach its message', () => {
    const peerId = channelId.toPeerId(true);
    const mid = new AppMessagesIdsManager().generateMessageId(7, channelId);
    const {manager, modifyCachedMentionsOfThread} = setup([ownPoll(peerId, mid)]);
    const peer: Peer = {_: 'peerChannel', channel_id: channelId};

    manager.bumpUnreadPollVotes({poll_id: '1', peer, msg_id: 7}, false);

    expect(modifyCachedMentionsOfThread).toHaveBeenCalledWith(expect.objectContaining({peerId, mid, addPollVote: false}));
  });

  test.each([
    ['are counted by the topic and by its forum', true, [1, 3], [2, 4]],
    ['are off the forum\'s count once', false, [1, 3], [0, 2]],
    ['are not taken off the forum again after all of the topic\'s were read at once', false, [0, 3], [0, 3]]
  ])('in a topic %s', (_name, add, before, after) => {
    const peerId = channelId.toPeerId(true);
    const ids = new AppMessagesIdsManager();
    const mid = ids.generateMessageId(7, channelId);
    const threadId = ids.generateMessageId(3, channelId);
    const reply_to: any = {_: 'messageReplyHeader', pFlags: {forum_topic: true}, reply_to_msg_id: threadId};
    const {manager} = setup([{...ownPoll(peerId, mid), reply_to}], true);

    const topic = {_: 'forumTopic', id: threadId, peerId, unread_poll_votes_count: before[0]};
    const forum = {_: 'dialog', peerId, unread_poll_votes_count: before[1]};
    const messagesManager = new AppMessagesManager() as any;
    Object.assign(messagesManager, {
      appPeersManager: manager.appPeersManager,
      rootScope: {dispatchEvent: () => {}},
      dialogsStorage: {
        getAnyDialog: (_peerId: PeerId, topicId?: number) => topicId ? topic : forum,
        prepareDialogUnreadCountModifying: () => () => {},
        setDialogToState: () => {}
      },
      getMessageByPeer: manager.appMessagesManager.getMessageByPeer
    });
    manager.appMessagesManager = messagesManager;

    manager.bumpUnreadPollVotes({poll_id: '1', peer: {_: 'peerChannel', channel_id: channelId}, msg_id: 7}, add);

    expect([topic.unread_poll_votes_count, forum.unread_poll_votes_count]).toEqual(after);
  });
});
