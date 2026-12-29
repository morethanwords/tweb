import '@helpers/peerIdPolyfill';
import {AppMessagesManager} from '@appManagers/appMessagesManager';
import {AppPollsManager} from '@appManagers/appPollsManager';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import {Message, PollResults} from '@layer';
import {logger, LogTypes} from '@lib/logger';
import {makeChannelIds} from '@/tests/helpers/channelIds';

const {channelId, peerId, idsManager, mid} = makeChannelIds(5 as ChatId);
const topicId = mid(100);
const POLL_ID = '7';

const makeResults = (pFlags: PollResults['pFlags'] = {}): PollResults => ({_: 'pollResults', pFlags});

function setup({votes, unread, isForum = false, loaded = true, forwarded}: {votes: number, unread?: boolean, isForum?: boolean, loaded?: boolean, forwarded?: boolean}) {
  const messages = new Map<number, Message.message>();
  const chat = {_: 'dialog', pFlags: {}, peerId, unread_poll_votes_count: votes} as any;
  const topic = {_: 'forumTopic', pFlags: {}, id: topicId, peerId, unread_poll_votes_count: votes} as any;
  const handlers: Record<string, (update: any) => void> = {};
  const dispatchEvent = vi.fn();
  const invokeApi = vi.fn((method: string, _params?: any) => Promise.resolve<any>(
    method === 'messages.readPollVotes' ? {_: 'messages.affectedHistory', pts: 1, pts_count: 0, offset: 0} : true
  ));

  const pollsManager = new AppPollsManager() as any;
  const messagesManager = new AppMessagesManager() as any;
  const shared = {
    log: logger('POLLS', LogTypes.None),
    appMessagesIdsManager: idsManager,
    appPeersManager: {
      getPeerId,
      isForum: () => isForum,
      isBotforum: () => false,
      isChannel: () => true,
      getInputPeerById: () => ({_: 'inputPeerChannel', channel_id: channelId, access_hash: '0'})
    },
    rootScope: {dispatchEvent, addEventListener: () => {}},
    apiManager: {invokeApi},
    appChatsManager: {getChannelInput: () => ({_: 'inputChannel', channel_id: channelId, access_hash: '0'})},
    appPollsManager: pollsManager,
    appMessagesManager: messagesManager,
    apiUpdatesManager: {
      addMultipleEventsListeners: (listeners: any) => Object.assign(handlers, listeners),
      processLocalUpdate: (update: any) => {
        if(update._ === 'updateChannelReadMessagesContents') messagesManager.onUpdateReadMessagesContents(update);
      }
    }
  };
  Object.assign(pollsManager, shared);
  Object.assign(messagesManager, shared, {
    unreadMentions: {},
    getMessageByPeer: (_peerId: PeerId, mid: number) => messages.get(mid),
    saveMessageMedia: () => {},
    dialogsStorage: {
      getAnyDialog: (_peerId: PeerId, threadId?: number) => threadId ? (isForum ? topic : undefined) : chat,
      getDialogOnly: () => chat,
      prepareDialogUnreadCountModifying: () => () => {},
      setDialogToState: () => {}
    }
  });
  const reload = messagesManager.reloadConversationOrTopic = vi.fn();
  pollsManager.after();

  const poll: any = {_: 'poll', id: POLL_ID, pFlags: {creator: true, public_voters: true}, question: {_: 'textWithEntities', text: '?', entities: []}, answers: []};
  if(loaded) {
    const message = {
      _: 'message',
      id: 150,
      mid: mid(150),
      peerId,
      peer_id: {_: 'peerChannel', channel_id: channelId},
      pFlags: {out: true},
      date: 1,
      message: '',
      reply_to: {_: 'messageReplyHeader', pFlags: isForum ? {forum_topic: true} : {}, reply_to_msg_id: topicId},
      media: {_: 'messageMediaPoll', pFlags: {}, poll, results: makeResults(unread ? {has_unread_votes: true} : {})}
    } as any as Message.message;
    messages.set(message.mid!, message);
    Object.assign(message.media as any, pollsManager.savePoll(poll, (message.media as any).results, message));

    if(forwarded) {
      const copy = {...message, id: 160, mid: mid(160), fwd_from: {_: 'messageFwdHeader', pFlags: {}, date: 1}} as Message.message;
      messages.set(copy.mid!, copy);
      pollsManager.updatePollToMessage(copy, true);
    }
  }

  const vote = (pFlags: PollResults['pFlags'], fields: object = {}) => handlers.updateMessagePoll({
    _: 'updateMessagePoll',
    peer: {_: 'peerChannel', channel_id: channelId},
    msg_id: 150,
    poll_id: POLL_ID,
    results: makeResults(pFlags),
    ...fields
  });

  return {chat, topic, poll, vote, reload, invokeApi, messagesManager, pollsManager};
}

describe('a vote in an own poll', () => {
  test('that was never loaded here has the chat\'s count asked for', () => {
    const {vote, reload} = setup({votes: 0, loaded: false});
    vote({has_unread_votes: true});
    expect(reload).toHaveBeenCalledExactlyOnceWith(peerId, undefined);
  });

  test('named whole by the update, its message not here, asks too, of its topic', () => {
    const {vote, reload, poll} = setup({votes: 0, loaded: false, isForum: true});
    vote({has_unread_votes: true}, {poll, top_msg_id: 100});
    expect(reload).toHaveBeenCalledExactlyOnceWith(peerId, topicId);
  });

  test('that is not here is asked about with every vote, and the way to it is looked up anew', () => {
    const {vote, reload, poll, messagesManager} = setup({votes: 0, loaded: false, isForum: true});
    const keys = [undefined, topicId].map((threadId) => messagesManager.getUnreadMentionsKey({peerId, threadId, isPollVote: true}));
    vote({has_unread_votes: true}, {poll, top_msg_id: 100});
    for(const key of keys) messagesManager.unreadMentions[key] = {};
    vote({has_unread_votes: true}, {poll, top_msg_id: 100});
    expect(reload).toHaveBeenCalledTimes(2);
    expect(messagesManager.unreadMentions).toEqual({});
  });

  test('that is not here and has no unread votes asks for nothing while the chat counts none', () => {
    const {vote, reload} = setup({votes: 0, loaded: false});
    vote({});
    expect(reload).not.toHaveBeenCalled();
  });

  test.each([{}, {min: true as const}])('puts one on the badge, once for the poll (%o)', (pFlags) => {
    const {vote, chat, reload} = setup({votes: 0});
    vote({...pFlags, has_unread_votes: true});
    vote({...pFlags, has_unread_votes: true});
    expect(chat.unread_poll_votes_count).toBe(1);
    expect(reload).not.toHaveBeenCalled();
  });
});

test('a vote whose update names no message is not counted for the forwarded copy too', () => {
  const {vote, chat} = setup({votes: 0, forwarded: true});
  vote({has_unread_votes: true}, {peer: undefined, msg_id: undefined});
  expect(chat.unread_poll_votes_count).toBe(1);
});

describe('all the unread votes read at once', () => {
  test('in a chat: the next vote is counted again', async() => {
    const {messagesManager, chat, vote} = setup({votes: 3, unread: true});
    await messagesManager.readMentions(peerId, undefined, false, true);
    expect(chat.unread_poll_votes_count).toBe(0);

    vote({has_unread_votes: true});
    expect(chat.unread_poll_votes_count).toBe(1);
  });

  test('in a topic: its poll is read, and is one less for the forum', async() => {
    const {messagesManager, pollsManager, topic, chat} = setup({votes: 1, unread: true, isForum: true});
    chat.unread_poll_votes_count = 4;
    await messagesManager.readMentions(peerId, topicId, false, true);
    expect([topic.unread_poll_votes_count, chat.unread_poll_votes_count]).toEqual([0, 3]);
    expect(pollsManager.getPoll(POLL_ID).results.pFlags.has_unread_votes).toBeUndefined();
  });

  test('in a topic with polls not loaded here: the server says how many are left to the forum', async() => {
    const {messagesManager, topic, reload} = setup({votes: 3, unread: true, isForum: true});
    await messagesManager.readMentions(peerId, topicId, false, true);
    expect(topic.unread_poll_votes_count).toBe(0);
    expect(reload).toHaveBeenCalledExactlyOnceWith(peerId);
  });

  test('in another topic: the poll stays unread', () => {
    const {pollsManager, chat} = setup({votes: 1, unread: true, isForum: true});
    pollsManager.onAllUnreadPollVotesRead(peerId, mid(101));
    expect(pollsManager.getPoll(POLL_ID).results.pFlags.has_unread_votes).toBe(true);
    expect(chat.unread_poll_votes_count).toBe(1);
  });
});

describe('the unread votes of a poll seen', () => {
  test('on a forwarded copy stay unread at the original', async() => {
    const {messagesManager, pollsManager, chat} = setup({votes: 1, unread: true, forwarded: true});
    await messagesManager.readMessages(peerId, [mid(160)]);
    expect(chat.unread_poll_votes_count).toBe(1);
    expect(pollsManager.getPoll(POLL_ID).results.pFlags.has_unread_votes).toBe(true);
  });

  test('are read with their message, and the next vote is counted again', async() => {
    const {messagesManager, pollsManager, chat, invokeApi, vote} = setup({votes: 2, unread: true});
    await messagesManager.readMessages(peerId, [mid(150)]);

    expect(invokeApi.mock.calls).toEqual([['channels.readMessageContents', expect.objectContaining({id: [150]})]]);
    expect(chat.unread_poll_votes_count).toBe(1);
    expect(pollsManager.getPoll(POLL_ID).results.pFlags.has_unread_votes).toBeUndefined();

    vote({has_unread_votes: true});
    expect(chat.unread_poll_votes_count).toBe(2);
  });
});
