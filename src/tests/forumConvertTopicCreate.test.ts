// @vitest-environment ./src/tests/domEnv.ts
import {useOfflineTestClient} from './api/harness';

describe('forum conversion: a topic-create update applies the new topic locally', () => {
  const getClient = useOfflineTestClient();

  function makeMegagroup(channelId: number, title: string, forum: boolean) {
    getClient().managers.appChatsManager.saveApiChats([{
      _: 'channel',
      id: channelId,
      access_hash: '0',
      title,
      date: 0,
      version: 0,
      photo: {_: 'chatPhotoEmpty'},
      pFlags: forum ? {megagroup: true, forum: true} : {megagroup: true}
    } as any]);
  }

  function injectRootDialog(peerId: number, channelId: number) {
    const idsManager: any = getClient().managers.appMessagesIdsManager;
    const apiUpdates: any = getClient().managers.apiUpdatesManager;
    apiUpdates.channelStates ??= {};
    apiUpdates.channelStates[channelId] ??= {pts: 1, pendingPtsUpdates: [], syncPending: null, syncLoading: null};

    const topMid = idsManager.generateMessageId(2, channelId);
    (getClient().managers.dialogsStorage as any).dialogs[peerId] = {
      _: 'dialog',
      peer: {_: 'peerChannel', channel_id: channelId},
      peerId,
      top_message: topMid,
      read_inbox_max_id: topMid,
      read_outbox_max_id: topMid,
      unread_count: 0,
      unread_mentions_count: 0,
      unread_reactions_count: 0,
      notify_settings: {_: 'peerNotifySettings'},
      pts: 1,
      index_0: 0,
      folder_id: 0,
      pFlags: {}
    };
  }

  // An update from an unknown author is not applied.
  function knownAuthor() {
    getClient().managers.appUsersManager.saveApiUsers([{_: 'user', id: 1, access_hash: '0', first_name: 'User', pFlags: {}} as any]);
    return {_: 'peerUser', user_id: 1};
  }

  function fireTopicCreate(channelId: number, topicServerId: number, title: string, fields: object = {}) {
    const idsManager: any = getClient().managers.appMessagesIdsManager;
    getClient().managers.apiUpdatesManager.processLocalUpdate({
      _: 'updateNewChannelMessage',
      message: {
        _: 'messageService',
        id: topicServerId,
        peer_id: {_: 'peerChannel', channel_id: channelId},
        date: 1700000000,
        action: {
          _: 'messageActionTopicCreate',
          title,
          icon_color: 0x6FB9F0
        },
        pFlags: {},
        ...fields
      }
    } as any);
    return idsManager.generateMessageId(topicServerId, channelId);
  }

  test('control: chat already known as a forum -> topic is applied locally', () => {
    const channelId = 990000101;
    const peerId = -channelId;
    makeMegagroup(channelId, 'Forum control', true);
    injectRootDialog(peerId, channelId);

    const encodedTopicId = fireTopicCreate(channelId, 41, 'Control Topic');

    const topic = getClient().managers.dialogsStorage.getForumTopic(peerId as PeerId, encodedTopicId);
    expect(topic).toBeDefined();
    expect((topic as any)?.title).toBe('Control Topic');
  });

  test.each([
    {who: 'the account itself', channelId: 990000103, out: true, my: true, unread: 0},
    {who: 'somebody else', channelId: 990000104, out: undefined, my: false, unread: 1}
  ])('a topic created by $who can be managed by its author alone', ({channelId, out, my, unread}) => {
    const peerId = -channelId;
    makeMegagroup(channelId, 'Forum', true);
    injectRootDialog(peerId, channelId);

    const from_id = knownAuthor();
    const encodedTopicId = fireTopicCreate(channelId, 43, 'Topic', {from_id, pFlags: out ? {out} : {}});

    const {dialogsStorage} = getClient().managers;
    const topic = dialogsStorage.getForumTopic(peerId as PeerId, encodedTopicId)!;
    expect(topic.from_id).toEqual(from_id);
    expect(topic.unread_count).toBe(unread);
    expect(topic.read_inbox_max_id).toBe(out ? encodedTopicId : 0);
    expect(dialogsStorage.canManageTopic(topic)).toBe(my);
  });

  test('a new topic with a screenful of unread messages opens at the beginning', () => {
    const channelId = 990000105;
    const peerId = -channelId as PeerId;
    makeMegagroup(channelId, 'Forum', true);
    injectRootDialog(peerId, channelId);

    const {appMessagesManager, apiUpdatesManager, dialogsStorage} = getClient().managers;
    const from_id = knownAuthor();
    const threadId = fireTopicCreate(channelId, 43, 'Topic', {from_id});
    for(let id = 44; id <= 73; ++id) {
      apiUpdatesManager.processLocalUpdate({
        _: 'updateNewChannelMessage',
        message: {
          _: 'message', id, peer_id: {_: 'peerChannel', channel_id: channelId}, from_id,
          date: 1700000000 + id, message: 'Reply ' + id, pFlags: {},
          reply_to: {_: 'messageReplyHeader', reply_to_msg_id: 43, pFlags: {forum_topic: true}}
        }
      } as any);
    }

    expect(dialogsStorage.getForumTopic(peerId, threadId)?.unread_count).toBe(31);
    expect(appMessagesManager.getInboxReadMaxId(peerId, threadId)).toBe(0);
    expect(appMessagesManager.getReadMaxIdIfUnread(peerId, threadId)).toBe(threadId);
  });

  test('bug: topic-create arriving while the forum flag is still stale-false is still applied', () => {
    const channelId = 990000102;
    const peerId = -channelId;
    makeMegagroup(channelId, 'Just converted', false);
    injectRootDialog(peerId, channelId);

    expect(getClient().managers.appChatsManager.isForum(channelId as ChatId)).toBe(false);

    const encodedTopicId = fireTopicCreate(channelId, 42, 'Converted Topic');

    const topic = getClient().managers.dialogsStorage.getForumTopic(peerId as PeerId, encodedTopicId);
    expect(topic).toBeDefined();
    expect((topic as any)?.title).toBe('Converted Topic');
  });
});
