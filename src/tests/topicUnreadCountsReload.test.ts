import '@helpers/peerIdPolyfill';
import {AppMessagesManager} from '@appManagers/appMessagesManager';
import {makeChannelIds} from '@/tests/helpers/channelIds';
import SlicedArray, {SliceEnd} from '@helpers/slicedArray';
import {logger, LogTypes} from '@lib/logger';

const {channelId, peerId, idsManager, mid} = makeChannelIds(5 as ChatId);
const topicId = mid(100);

function setup({isForum, topic, chat}: {isForum: boolean, topic?: {unread_mentions_count: number}, chat?: {unread_mentions_count: number}}) {
  const manager = new AppMessagesManager();
  const counts = (dialog?: {unread_mentions_count: number}) => dialog && {
    unread_count: 0,
    unread_reactions_count: 0,
    unread_poll_votes_count: 0,
    ...dialog
  };
  const getForumTopicById = vi.fn().mockResolvedValue(undefined);
  Object.assign(manager as any, {
    log: logger('MESSAGES', LogTypes.None),
    unreadMentions: {},
    goToNextMentionPromises: {},
    appMessagesIdsManager: idsManager,
    appPeersManager: {
      isForum: () => isForum,
      isBotforum: () => false,
      isChannel: () => true,
      getPeerId: () => peerId
    },
    dialogsStorage: {
      getAnyDialog: (_peerId: PeerId, threadId?: number) => counts(threadId ? (isForum ? topic : undefined) : chat),
      getForumTopicById
    },
    rootScope: {dispatchEvent: vi.fn()}
  });
  vi.spyOn(manager, 'getMessageByPeer').mockReturnValue(undefined);
  vi.spyOn(manager as any, 'getMonoforumThreadId').mockReturnValue(undefined);
  const reloadConversation = vi.spyOn(manager, 'reloadConversation').mockReturnValue(undefined as any);

  const asked = () => ({
    topics: getForumTopicById.mock.calls.map(([, threadId]) => threadId),
    chat: reloadConversation.mock.calls.length > 0
  });

  return {manager, asked};
}

const readElsewhere = (manager: AppMessagesManager) => (manager as any).onUpdateReadMessagesContents({
  _: 'updateChannelReadMessagesContents',
  channel_id: channelId,
  top_msg_id: 100,
  messages: [150]
});

describe('the counts of a message not loaded here', () => {
  test('in a forum\'s topic, read elsewhere: the topic\'s and the forum\'s are asked for', () => {
    const {manager, asked} = setup({isForum: true, topic: {unread_mentions_count: 1}, chat: {unread_mentions_count: 1}});

    readElsewhere(manager);

    expect(asked()).toEqual({topics: [topicId], chat: true});
  });

  test('in a forum\'s topic not loaded here, read elsewhere: the forum\'s count holds it', () => {
    const {manager, asked} = setup({isForum: true, chat: {unread_mentions_count: 1}});

    readElsewhere(manager);

    expect(asked()).toEqual({topics: [topicId], chat: true});
  });

  test('in a thread of comments, read elsewhere: its chat\'s are asked for', () => {
    const {manager, asked} = setup({isForum: false, chat: {unread_mentions_count: 1}});

    readElsewhere(manager);

    expect(asked()).toEqual({topics: [], chat: true});
  });

  test('with no count left anywhere, read elsewhere: nothing is asked for', () => {
    const {manager, asked} = setup({isForum: true, topic: {unread_mentions_count: 0}, chat: {unread_mentions_count: 0}});

    readElsewhere(manager);

    expect(asked()).toEqual({topics: [], chat: false});
  });

  test('in a forum\'s topic, reacted to: the topic\'s and the forum\'s are asked for', () => {
    const {manager, asked} = setup({isForum: true, topic: {unread_mentions_count: 0}, chat: {unread_mentions_count: 0}});

    (manager as any).onUpdateMessageReactions({
      _: 'updateMessageReactions',
      peer: {_: 'peerChannel', channel_id: channelId},
      msg_id: 150,
      top_msg_id: 100,
      reactions: {_: 'messageReactions', pFlags: {}, results: []}
    });

    expect(asked()).toEqual({topics: [topicId], chat: true});
  });
});

describe('the jump to the next mention of a forum\'s topic', () => {
  test('with none left, while the topic counts some: the topic\'s and the forum\'s are asked for', async() => {
    const {manager, asked} = setup({isForum: true, topic: {unread_mentions_count: 2}, chat: {unread_mentions_count: 2}});
    const mentions = (manager as any).unreadMentions[`${peerId}_${topicId}`] = new SlicedArray<number>();
    mentions.first.setEnd(SliceEnd.Both);

    await manager.goToNextMention({peerId, threadId: topicId});

    expect(asked()).toEqual({topics: [topicId], chat: true});
  });
});

test('the mentions of a whole forum read, its topics count none and their lists are asked for anew', async() => {
  const {manager} = setup({isForum: true, chat: {unread_mentions_count: 2}});
  const lists: Record<string, SlicedArray<number>> = {};
  for(const key of [`${peerId}`, `${peerId}_${topicId}`, `${peerId}_${topicId}_reaction`]) {
    lists[key] = new SlicedArray();
    lists[key].insertSlice([mid(150)]);
  }
  (manager as any).unreadMentions = lists;
  (manager as any).dialogsStorage.getFolder = () => ({dialogs: [{_: 'forumTopic', id: topicId, unread_mentions_count: 2}]});
  (manager as any).appPeersManager.getInputPeerById = () => ({_: 'inputPeerChannel'});
  (manager as any).apiUpdatesManager = {processLocalUpdate: () => {}};
  (manager as any).apiManager = {invokeApi: async() => ({_: 'messages.affectedHistory', pts: 1, pts_count: 0, offset: 0})};
  const modify = vi.spyOn(manager as any, 'modifyCachedMentionsAndSave').mockImplementation(() => {});

  await manager.readMentions(peerId);
  expect(Object.keys(lists)).toEqual([`${peerId}`, `${peerId}_${topicId}_reaction`]);
  expect(modify).toHaveBeenCalledWith({peerId, threadId: topicId, addMention: -2});
});
