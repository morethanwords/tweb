// @vitest-environment ./src/tests/domEnv.ts
import {useOfflineTestClient} from './api/harness';

describe('unread mentions and reactions are counted once', () => {
  const getClient = useOfflineTestClient();

  const counts = {unread_reactions_count: 0, unread_poll_votes_count: 0};
  const settings = {_: 'peerNotifySettings'};

  function setup(channelId: number, {forum, top, read, unread, mentions}: {
    forum?: boolean,
    top: number,
    read: number,
    unread: number,
    mentions: number
  }) {
    const managers: any = getClient().managers;
    managers.apiManager.invokeApi = vi.fn(() => new Promise<never>(() => {}));
    const peerId = -channelId;
    const mid = (id: number): number => managers.appMessagesIdsManager.generateMessageId(id, channelId);

    managers.appChatsManager.saveApiChats([{
      _: 'channel',
      id: channelId,
      access_hash: '0',
      title: 'Mentions',
      date: 0,
      version: 0,
      photo: {_: 'chatPhotoEmpty'},
      pFlags: forum ? {megagroup: true, forum: true} : {megagroup: true}
    }]);
    managers.apiUpdatesManager.channelStates ??= {};
    managers.apiUpdatesManager.channelStates[channelId] = {pts: 1, pendingPtsUpdates: [], syncPending: null, syncLoading: null};

    const dialog: any = managers.dialogsStorage.dialogs[peerId] = {
      _: 'dialog',
      peer: {_: 'peerChannel', channel_id: channelId},
      peerId,
      top_message: mid(top),
      read_inbox_max_id: mid(read),
      read_outbox_max_id: mid(top),
      unread_count: unread,
      unread_mentions_count: mentions,
      ...counts,
      notify_settings: settings,
      pts: 1,
      index_0: 0,
      folder_id: 0,
      pFlags: {}
    };

    const addHistory = (ids: number[], mentionIds: number[], threadId?: number) => {
      const messages = managers.appMessagesManager.getHistoryMessagesStorage(peerId);
      ids.forEach((id) => {
        messages.set(mid(id), {
          _: 'message',
          mid: mid(id),
          id,
          peerId,
          peer_id: {_: 'peerChannel', channel_id: channelId},
          date: 0,
          message: 'text',
          pFlags: {
            ...(id > read ? {unread: true} : {}),
            ...(mentionIds.includes(id) ? {mentioned: true, media_unread: true} : {})
          },
          reply_to: threadId && {
            _: 'messageReplyHeader',
            pFlags: {forum_topic: true},
            reply_to_msg_id: threadId,
            reply_to_top_id: threadId
          }
        });
      });

      const historyStorage = managers.appMessagesManager.getHistoryStorage(peerId, threadId);
      historyStorage._maxId = mid(top);
      historyStorage.readMaxId = mid(read);
      historyStorage.history.first.length = 0;
      historyStorage.history.first.push(...ids.map(mid).reverse());
    };

    const addTopic = ({top, read, unread, mentions, ...rest}: {top: number, read: number, unread: number, mentions: number, [key: string]: any}) => {
      const topicId = mid(10);
      const topic: any = {
        _: 'forumTopic',
        id: topicId,
        peerId,
        title: 'Topic',
        date: 0,
        icon_color: 0,
        from_id: {_: 'peerUser', user_id: 1},
        notify_settings: settings,
        top_message: mid(top),
        read_inbox_max_id: mid(read),
        read_outbox_max_id: mid(top),
        unread_count: unread,
        unread_mentions_count: mentions,
        ...counts,
        pts: 1,
        folder_id: 0,
        pFlags: {},
        ...rest
      };
      managers.dialogsStorage.getForumTopicsCache(peerId).topics.set(topicId, topic);
      return {topic, topicId};
    };

    const update = (update: any) => managers.apiUpdatesManager.processLocalUpdate({channel_id: channelId, ...update});

    return {managers, peerId, mid, dialog, addHistory, addTopic, update};
  }

  test('in a chat, read past and then seen', () => {
    const {dialog, addHistory, update} = setup(990001301, {top: 110, read: 100, unread: 10, mentions: 3});
    addHistory([101, 102, 103, 104, 105, 106, 107, 108, 109, 110], [101, 103, 105]);

    update({_: 'updateReadChannelInbox', max_id: 103, still_unread_count: undefined, pts: 0});
    update({_: 'updateChannelReadMessagesContents', messages: [101, 103]});

    expect(dialog.unread_count).toBe(7);
    expect(dialog.unread_mentions_count).toBe(1);
  });

  test('in a topic read whole and then seen: the forum keeps the mention of another topic', () => {
    const {dialog, addHistory, addTopic, update} = setup(990001302, {forum: true, top: 203, read: 200, unread: 3, mentions: 3});
    const {topic, topicId} = addTopic({top: 203, read: 200, unread: 3, mentions: 2});
    addHistory([201, 202, 203], [201, 202], topicId);

    update({_: 'updateReadChannelDiscussionInbox', top_msg_id: 10, read_max_id: 203});
    expect([topic.unread_mentions_count, dialog.unread_mentions_count]).toEqual([2, 3]);

    update({_: 'updateChannelReadMessagesContents', top_msg_id: 10, messages: [201, 202]});
    expect([topic.unread_mentions_count, dialog.unread_mentions_count]).toEqual([0, 1]);
  });

  test('with its message deleted, though the message itself was read already', () => {
    const {dialog, addHistory, update} = setup(990001303, {top: 110, read: 105, unread: 5, mentions: 2});
    addHistory([101, 102, 103, 104, 105, 106, 107, 108, 109, 110], [101, 107]);

    update({_: 'updateDeleteChannelMessages', messages: [101], pts: 1, pts_count: 0});

    expect(dialog.unread_count).toBe(5);
    expect(dialog.unread_mentions_count).toBe(1);
  });

  test('when it came in a voice message: counted at once, and read by playing it', () => {
    const {managers, mid, dialog, addHistory, update} = setup(990001305, {top: 100, read: 100, unread: 0, mentions: 0});
    addHistory([100], []);

    managers.appMessagesManager.onUpdateNewMessage({
      _: 'updateNewChannelMessage',
      message: {
        _: 'message',
        id: 101,
        mid: mid(101),
        peerId: dialog.peerId,
        fromId: 1,
        from_id: {_: 'peerUser', user_id: 1},
        peer_id: {_: 'peerChannel', channel_id: 990001305},
        date: 1,
        message: '',
        media: {_: 'messageMediaDocument', pFlags: {voice: true}, document: {_: 'document', id: '1', type: 'voice', pFlags: {}, attributes: [], mime_type: 'audio/ogg'}},
        pFlags: {mentioned: true, media_unread: true, unread: true}
      },
      pts: 1,
      pts_count: 0
    });
    expect(dialog.unread_mentions_count).toBe(1);

    update({_: 'updateChannelReadMessagesContents', messages: [101]});
    expect(dialog.unread_mentions_count).toBe(0);
  });

  test('a reaction to an own message sent on another device, which comes here with the reaction on it', () => {
    const {managers, mid, dialog, addHistory, update} = setup(990001306, {top: 100, read: 100, unread: 0, mentions: 0});
    addHistory([100], []);
    const reactions = {
      _: 'messageReactions',
      pFlags: {can_see_list: true},
      results: [{_: 'reactionCount', count: 1, reaction: {_: 'reactionEmoji', emoticon: '👍'}}],
      recent_reactions: [{
        _: 'messagePeerReaction',
        pFlags: {unread: true},
        peer_id: {_: 'peerUser', user_id: 2},
        date: 1,
        reaction: {_: 'reactionEmoji', emoticon: '👍'}
      }]
    };

    managers.appMessagesManager.onUpdateNewMessage({
      _: 'updateNewChannelMessage',
      message: {
        _: 'message',
        id: 101,
        mid: mid(101),
        peerId: dialog.peerId,
        fromId: 1,
        from_id: {_: 'peerUser', user_id: 1},
        peer_id: {_: 'peerChannel', channel_id: 990001306},
        date: 1,
        message: 'mine',
        reactions,
        pFlags: {out: true}
      },
      pts: 1,
      pts_count: 0
    });
    expect(dialog.unread_reactions_count).toBe(1);

    update({_: 'updateMessageReactions', peer: {_: 'peerChannel', channel_id: 990001306}, msg_id: 101, reactions: structuredClone(reactions)});
    expect(dialog.unread_reactions_count).toBe(1);
  });

  test('an old one played in a chat read to its end leaves the new one', () => {
    const {dialog, addHistory, update} = setup(990001307, {top: 102, read: 100, unread: 2, mentions: 2});
    addHistory([100, 101, 102], [101, 102]);

    update({_: 'updateReadChannelInbox', max_id: 102, still_unread_count: undefined, pts: 0});
    expect([dialog.unread_count, dialog.unread_mentions_count]).toEqual([0, 2]);

    update({_: 'updateChannelReadMessagesContents', messages: [101]});
    expect(dialog.unread_mentions_count).toBe(1);
  });

  test('the first part of a topic never read before leaves the rest of it unread', () => {
    const {mid, dialog, addHistory, addTopic, update} = setup(990001308, {forum: true, top: 203, read: 0, unread: 3, mentions: 3});
    const {topic, topicId} = addTopic({top: 203, read: 0, unread: 3, mentions: 2});
    addHistory([201, 202, 203], [201, 203], topicId);

    update({_: 'updateReadChannelDiscussionInbox', top_msg_id: 10, read_max_id: mid(201), local: true});
    expect([topic.unread_count, topic.unread_mentions_count, dialog.unread_mentions_count]).toEqual([2, 2, 3]);
  });

  // * tdesktop's RepliesList: `changeUnreadCountByPost`, `readTill`
  test('unread comments have a count of their own: read, deleted and new ones change it, not the group\'s', () => {
    const {managers, peerId, mid, dialog, addHistory, update} = setup(990001312, {top: 205, read: 200, unread: 9, mentions: 0});
    addHistory([201, 202, 203, 204, 205], [], mid(10));
    const comments = managers.appMessagesManager.getHistoryStorage(peerId, mid(10));
    comments.unreadCount = 5;
    const read = (id: number) => update({_: 'updateReadChannelDiscussionInbox', top_msg_id: 10, read_max_id: mid(id), local: true});

    read(202);
    expect([comments.unreadCount, dialog.unread_count]).toEqual([3, 9]);
    read(201);
    expect(comments.unreadCount).toBe(3);

    update({_: 'updateDeleteChannelMessages', messages: [204], pts: 1, pts_count: 0});
    expect(comments.unreadCount).toBe(2);

    managers.appMessagesManager.onUpdateNewMessage({
      _: 'updateNewChannelMessage',
      message: {
        _: 'message',
        id: 206,
        from_id: {_: 'peerUser', user_id: 1},
        peer_id: {_: 'peerChannel', channel_id: 990001312},
        date: 1,
        message: 'comment',
        pFlags: {},
        reply_to: {_: 'messageReplyHeader', pFlags: {}, reply_to_msg_id: 10, reply_to_top_id: 10}
      },
      pts: 1,
      pts_count: 0
    });
    expect(comments.unreadCount).toBe(3);

    read(206);
    expect(comments.unreadCount).toBe(0);
  });

  describe('all of a topic\'s read at once are not taken off the forum again', () => {
    const setupRead = (channelId: number, options: Parameters<typeof setup>[1], topicCounts: object) => {
      const context = setup(channelId, {...options, forum: true});
      const {topic, topicId} = context.addTopic({top: 203, read: 203, unread: 0, mentions: 0, ...topicCounts});
      return {...context, topic, topicId};
    };

    test('by the deletion of an old mention', () => {
      const {dialog, addHistory, topicId, update} = setupRead(990001309, {top: 203, read: 203, unread: 0, mentions: 1}, {});
      addHistory([201, 202, 203], [201], topicId);
      update({_: 'updateDeleteChannelMessages', messages: [201], pts: 1, pts_count: 0});
      expect(dialog.unread_mentions_count).toBe(1);
    });

    test('by an old mention seen', () => {
      const {dialog, addHistory, topicId, update} = setupRead(990001310, {top: 203, read: 203, unread: 0, mentions: 1}, {});
      addHistory([201, 202, 203], [201], topicId);
      update({_: 'updateChannelReadMessagesContents', top_msg_id: 10, messages: [201]});
      expect(dialog.unread_mentions_count).toBe(1);
    });

    test('and the forum\'s list of them is asked for anew', async() => {
      const {managers, peerId, topicId} = setupRead(990001311, {top: 203, read: 203, unread: 0, mentions: 3}, {unread_mentions_count: 2});
      managers.apiManager.invokeApi = vi.fn(async() => ({_: 'messages.affectedHistory', pts: 1, pts_count: 0, offset: 0}));
      const reload = vi.spyOn(managers.appMessagesManager, 'reloadConversationOrTopic').mockImplementation(() => {});
      const {unreadMentions} = managers.appMessagesManager;
      unreadMentions[peerId] = {};

      await managers.appMessagesManager.readMentions(peerId, topicId);
      expect(unreadMentions[peerId]).toBeUndefined();
      expect(reload).toHaveBeenCalledWith(peerId);
      reload.mockRestore();
    });
  });

  test('a comment read in its thread and deleted then is taken off its group, not read up to it', () => {
    const {mid, dialog, addHistory, update} = setup(990001312, {top: 110, read: 100, unread: 10, mentions: 0});
    addHistory([101, 102, 103, 104, 105, 106, 107, 108, 109, 110], []);
    const {managers, peerId} = {managers: getClient().managers as any, peerId: dialog.peerId};
    const comment = managers.appMessagesManager.getMessageByPeer(peerId, mid(105));
    comment.reply_to = {_: 'messageReplyHeader', pFlags: {}, reply_to_msg_id: mid(50), reply_to_top_id: mid(50)};

    update({_: 'updateReadChannelDiscussionInbox', top_msg_id: 50, read_max_id: mid(105), local: true});
    expect([comment.pFlags.unread, dialog.unread_count]).toEqual([undefined, 10]);

    update({_: 'updateDeleteChannelMessages', messages: [105], pts: 1, pts_count: 0});
    expect(dialog.unread_count).toBe(9);
  });

  test('a topic read on another device past messages not loaded here has its count asked for', () => {
    const {managers, mid, addHistory, addTopic, peerId, update} = setup(990001314, {forum: true, top: 300, read: 200, unread: 100, mentions: 0});
    const {topicId} = addTopic({top: 300, read: 200, unread: 100, mentions: 0});
    addHistory([248, 249, 250, 251], [], topicId);
    const ask = vi.spyOn(managers.dialogsStorage, 'getForumTopicById').mockImplementation(async() => {});

    update({_: 'updateReadChannelDiscussionInbox', top_msg_id: 10, read_max_id: 250});
    expect(ask).toHaveBeenCalledExactlyOnceWith(peerId, topicId);
    expect(managers.appMessagesManager.getHistoryStorage(peerId, mid(10)).isUnreadCountInexact).toBeUndefined();
    ask.mockRestore();
  });
});
