import {Message, MessagePeerReaction, MessageReactions, PeerNotifySettings, Reaction, ReactionsNotifySettings, Update} from '@layer';
import {AppMessagesManager} from '@appManagers/appMessagesManager';
import {AppMessagesIdsManager} from '@appManagers/appMessagesIdsManager';
import {AppNotificationsManager} from '@appManagers/appNotificationsManager';
import {AppPeersManager} from '@appManagers/appPeersManager';
import {AppReactionsManager} from '@appManagers/appReactionsManager';
import {MUTE_UNTIL} from '@appManagers/constants';
import SlicedArray, {SliceEnd} from '@helpers/slicedArray';
import deferred from '@/tests/helpers/deferred';
import {makeTimeManager} from '@/tests/helpers/deviceClock';
import flushTimers from '@/tests/helpers/flushTimers';
import {makeMonoforumDialog, makeMonoforumDialogsStorage} from '@/tests/helpers/monoforumDialogs';
import {stubModifyMessage} from '@/tests/helpers/modifyMessageStub';
import outputPeer from '@/tests/helpers/outputPeer';
import {fire, like, reactionsFromAll} from '@/tests/helpers/reactions';
import '@helpers/peerIdPolyfill';

const selfId = 1 as PeerId;
const peerId = 2 as PeerId;
const mid = 10;

function makeReactions(unread: boolean): MessageReactions & {recent_reactions: MessagePeerReaction[]} {
  return {
    _: 'messageReactions',
    pFlags: {can_see_list: true},
    results: [{_: 'reactionCount', count: 1, reaction: {_: 'reactionEmoji', emoticon: '👍'}}],
    recent_reactions: [{
      _: 'messagePeerReaction',
      pFlags: unread ? {unread: true} : {},
      peer_id: {_: 'peerUser', user_id: peerId.toUserId()},
      date: 1,
      reaction: {_: 'reactionEmoji', emoticon: '👍'}
    }]
  };
}

function makeHarness(unreadReactionsCount: number) {
  const manager = new AppMessagesManager() as any;
  const message = {
    _: 'message',
    pFlags: {out: true},
    id: mid,
    mid,
    peerId,
    peer_id: {_: 'peerUser', user_id: peerId.toUserId()},
    date: 1,
    message: 'hello',
    reactions: makeReactions(true)
  } as any as Message.message;
  const dialog = {
    _: 'dialog',
    pFlags: {},
    peer: {_: 'peerUser', user_id: peerId.toUserId()},
    peerId,
    top_message: mid,
    unread_count: 0,
    unread_mentions_count: 0,
    unread_reactions_count: unreadReactionsCount
  } as any;
  const events: Array<[string, any]> = [];
  const invokeApi = vi.fn((method: string, _params?: any): Promise<any> => {
    if(method === 'messages.readReactions' || method === 'messages.readMentions') {
      return Promise.resolve({_: 'messages.affectedHistory', pts: 2, pts_count: 1, offset: 0});
    }

    if(method === 'messages.readMessageContents') {
      return Promise.resolve({_: 'messages.affectedMessages', pts: 2, pts_count: 1});
    }

    return Promise.reject(new Error('unexpected ' + method));
  });

  Object.assign(manager, {
    unreadMentions: {},
    appMessagesIdsManager: {generateMessageId: (id: number) => id},
    appPeersManager: {
      peerId: selfId,
      getPeerId: (peer: any) => peer?.user_id?.toPeerId?.(false) ?? peerId,
      getInputPeerById: () => ({_: 'inputPeerUser', user_id: peerId.toUserId(), access_hash: '0'}),
      isForum: () => false,
      isBotforum: () => false,
      isChannel: () => false
    },
    getMonoforumThreadId: (): undefined => undefined,
    getMessageByPeer: () => message,
    pushBatchUpdate: vi.fn(),
    modifyMessage: (message: any, callback: (message: any) => void) => {
      callback(message);
      return message;
    },
    getNotifyPeerSettings: () => Promise.resolve({muted: true, showPreview: true}),
    monoforumDialogsStorage: makeMonoforumDialogsStorage(),
    dialogsStorage: {
      getAnyDialog: () => dialog,
      prepareDialogUnreadCountModifying: () => () => {},
      setDialogToState: vi.fn()
    },
    rootScope: {dispatchEvent: (name: string, payload: any) => events.push([name, payload])},
    apiManager: {invokeApi},
    apiUpdatesManager: {
      processLocalUpdate: vi.fn(),
      shouldWaitForSync: () => false,
      isInitialSync: () => false
    },
    appReactionsManager: new AppReactionsManager()
  });

  const update = (reactions: MessageReactions): Update.updateMessageReactions => ({
    _: 'updateMessageReactions',
    peer: {_: 'peerUser', user_id: peerId.toUserId()},
    msg_id: mid,
    reactions
  });

  return {manager, message, dialog, events, invokeApi, update};
}

describe('unread reactions counter', () => {
  test('a reaction taken off before it was seen takes the badge with it', () => {
    const {manager, dialog, update} = makeHarness(1);
    manager.onUpdateMessageReactions(update({_: 'messageReactions', pFlags: {can_see_list: true}, results: []}));
    expect(dialog.unread_reactions_count).toBe(0);
  });

  test('a reaction taken off while another one stays unread leaves one on the badge', () => {
    const {manager, dialog, message, update} = makeHarness(2);
    const reactions = makeReactions(true);
    message.reactions!.recent_reactions!.push({...reactions.recent_reactions[0], date: 2});
    manager.onUpdateMessageReactions(update(reactions));
    expect(dialog.unread_reactions_count).toBe(2);
  });

  test('a min update, which leaves the recent reactions out, keeps the unread one on the badge', () => {
    const {manager, dialog, update} = makeHarness(1);
    const {results} = makeReactions(true);
    manager.onUpdateMessageReactions(update({_: 'messageReactions', pFlags: {min: true}, results}));
    expect(dialog.unread_reactions_count).toBe(1);
  });

  test('the full reactions after a min update do not count or notify of the unread one again', () => {
    const {manager, dialog, update} = makeHarness(1);
    const reactions = makeReactions(true);
    const notify = vi.spyOn(manager as any, 'notifyAboutMessageReaction').mockResolvedValue(undefined);
    manager.onUpdateMessageReactions(update({_: 'messageReactions', pFlags: {min: true}, results: reactions.results}));
    manager.onUpdateMessageReactions(update(reactions));
    expect(dialog.unread_reactions_count).toBe(1);
    expect(notify).not.toHaveBeenCalled();
  });

  test('an unread reaction kept through a min update comes off the badge once read', () => {
    const {manager, message, dialog, update} = makeHarness(1);
    const {results} = makeReactions(true);
    manager.onUpdateMessageReactions(update({_: 'messageReactions', pFlags: {min: true}, results}));
    expect(dialog.unread_reactions_count).toBe(1);
    manager.onUpdateMessageReactions(update(manager.appReactionsManager.readReactions(message).reactions));
    expect(dialog.unread_reactions_count).toBe(0);
  });

  test('a min update without the unread reaction, though with another, takes the badge off', () => {
    const {manager, dialog, update} = makeHarness(1);
    const results: any[] = [{_: 'reactionCount', count: 1, reaction: fire}];
    manager.onUpdateMessageReactions(update({_: 'messageReactions', pFlags: {min: true}, results}));
    expect(dialog.unread_reactions_count).toBe(0);
  });

  test('a min update with no reactions left takes the badge off', () => {
    const {manager, dialog, update} = makeHarness(1);
    manager.onUpdateMessageReactions(update({_: 'messageReactions', pFlags: {min: true}, results: []}));
    expect(dialog.unread_reactions_count).toBe(0);
  });

  test('a reaction read the usual way, or in another session, comes off the badge and notifies of nothing', () => {
    const {manager, dialog, update} = makeHarness(1);
    const getNotifyPeerSettings = manager.getNotifyPeerSettings = vi.fn(manager.getNotifyPeerSettings);
    manager.onUpdateMessageReactions(update(makeReactions(false)));
    expect(dialog.unread_reactions_count).toBe(0);
    expect(getNotifyPeerSettings).not.toHaveBeenCalled();
  });

  test('a new reaction notifies of it', () => {
    const {manager, message, update} = makeHarness(0);
    message.reactions = undefined;
    const getNotifyPeerSettings = manager.getNotifyPeerSettings = vi.fn(manager.getNotifyPeerSettings);
    manager.onUpdateMessageReactions(update(makeReactions(true)));
    expect(getNotifyPeerSettings).toHaveBeenCalledTimes(1);
  });

  test('a new reaction in a chat whose text is hidden is notified of all the same', async() => {
    const {manager, message, update} = makeHarness(0);
    message.reactions = undefined;
    manager.getNotifyPeerSettings = () => Promise.resolve({muted: false, showPreview: false});
    const getMessageReactionNotifySettings = vi.fn().mockResolvedValue(undefined);
    manager.appNotificationsManager = {getMessageReactionNotifySettings};
    manager.onUpdateMessageReactions(update(makeReactions(true)));
    await vi.waitFor(() => expect(getMessageReactionNotifySettings).toHaveBeenCalledWith([peerId]));
  });

  test('a new reaction put before read ones, the newest first, notifies of it', () => {
    const {manager, message, update} = makeHarness(0);
    const read = makeReactions(false).recent_reactions[0];
    message.reactions = {...makeReactions(false), recent_reactions: [read, read, read]};
    const getNotifyPeerSettings = manager.getNotifyPeerSettings = vi.fn(manager.getNotifyPeerSettings);
    const unread = makeReactions(true).recent_reactions[0];
    manager.onUpdateMessageReactions(update({...makeReactions(true), recent_reactions: [unread, read, read]}));
    expect(getNotifyPeerSettings).toHaveBeenCalledTimes(1);
  });

  test('reading all reactions clears the badge and the cached list at once', async() => {
    const {manager, dialog, events} = makeHarness(3);
    const cached = new SlicedArray<number>();
    cached.insertSlice([30, 20, 10]);
    cached.first.setEnd(SliceEnd.Both);
    manager.unreadMentions[`${peerId}_reaction`] = cached;

    await manager.readMentions(peerId, undefined, true);

    expect(dialog.unread_reactions_count).toBe(0);
    expect(cached.length).toBe(0);
    expect(events.some(([name, payload]) => name === 'dialog_unread' && payload.dialog === dialog)).toBe(true);
  });
});

describe('unread reactions of a forum topic', () => {
  const topicId = 5;

  function makeForumHarness(topicCount: number, forumCount: number) {
    const harness = makeHarness(forumCount);
    const {manager, dialog} = harness;
    const topic = {_: 'forumTopic', pFlags: {}, id: topicId, peerId, unread_mentions_count: 0, unread_reactions_count: topicCount} as any;
    Object.assign(manager.appPeersManager, {isForum: () => true});
    manager.dialogsStorage.getAnyDialog = (_peerId: PeerId, threadId?: number) => threadId ? topic : dialog;
    manager.reloadConversationOrTopic = vi.fn();
    return {...harness, topic};
  }

  test('a new one is counted by the topic and by the forum', () => {
    const {manager, message, dialog, topic, update} = makeForumHarness(1, 3);
    message.reactions = undefined;
    manager.onUpdateMessageReactions({...update(makeReactions(true)), top_msg_id: topicId});
    expect([topic.unread_reactions_count, dialog.unread_reactions_count]).toEqual([2, 4]);
  });

  test('one read leaves both', () => {
    const {manager, dialog, topic, update} = makeForumHarness(1, 3);
    manager.onUpdateMessageReactions({...update(makeReactions(false)), top_msg_id: topicId});
    expect([topic.unread_reactions_count, dialog.unread_reactions_count]).toEqual([0, 2]);
  });

  test('one of a topic whose reactions were all read at once stays off the forum\'s count', () => {
    const {manager, dialog, topic, update} = makeForumHarness(0, 3);
    manager.onUpdateMessageReactions({...update(makeReactions(false)), top_msg_id: topicId});
    expect([topic.unread_reactions_count, dialog.unread_reactions_count]).toEqual([0, 3]);
  });

  test('all of the topic\'s read at once have the forum\'s count asked for again', async() => {
    const {manager, topic} = makeForumHarness(2, 3);
    await manager.readMentions(peerId, topicId, true);
    expect(topic.unread_reactions_count).toBe(0);
    expect(manager.reloadConversationOrTopic).toHaveBeenCalledExactlyOnceWith(peerId);
  });
});

const methods = (invokeApi: {mock: {calls: any[][]}}) => invokeApi.mock.calls.map(([method]) => method);

/** A channel whose messages read and reacted to go through the manager's own handlers */
function makeChannelManager({channelId, messages, parent, thread, invokeApi, ...overrides}: {
  channelId: ChatId,
  messages: Map<number, Message.message>,
  parent: any,
  thread?: any,
  invokeApi: (method: string, params?: any) => Promise<any>,
  [override: string]: any
}) {
  const manager = new AppMessagesManager() as any;
  Object.assign(manager, {
    unreadMentions: {},
    appMessagesIdsManager: {generateMessageId: (id: number) => id},
    getMessageByPeer: (_peerId: PeerId, mid: number) => messages.get(mid),
    getDialogOnly: () => parent,
    dialogsStorage: {
      getAnyDialog: (_peerId: PeerId, threadId?: number) => threadId ? thread : parent,
      getForumTopic: () => thread,
      prepareDialogUnreadCountModifying: () => () => {},
      processDialogForFilters: () => {},
      setDialogToState: vi.fn()
    },
    rootScope: {dispatchEvent: vi.fn()},
    apiManager: {
      invokeApi,
      invokeApiSingleProcess: ({method, params, processResult}: any) => invokeApi(method, params).then(processResult)
    },
    apiUpdatesManager: {
      processLocalUpdate: (update: Update) => {
        if(update._ === 'updateChannelReadMessagesContents') manager.onUpdateReadMessagesContents(update);
        else if(update._ === 'updateMessageReactions') manager.onUpdateMessageReactions(update);
      },
      shouldWaitForSync: () => false,
      isInitialSync: () => false
    },
    getChannelAvailableMinIdGeneration: () => 0,
    saveApiResult: vi.fn(),
    reloadConversation: vi.fn(),
    reloadConversationOrTopic: vi.fn(),
    ...overrides,
    appPeersManager: {
      getInputPeerById: () => ({_: 'inputPeerChannel', channel_id: channelId, access_hash: '0'}),
      isForum: () => false,
      isBotforum: () => false,
      isChannel: () => true,
      ...overrides.appPeersManager
    },
    appChatsManager: {
      getChannelInput: () => ({_: 'inputChannel', channel_id: channelId, access_hash: '0'}),
      ...overrides.appChatsManager
    }
  });
  stubModifyMessage(manager);
  return manager;
}

describe('reading the messages seen', () => {
  test('a reaction seen out of many reads that message alone', async() => {
    const {manager, invokeApi} = makeHarness(4700);
    await manager.readMessages(peerId, [mid]);
    expect(methods(invokeApi)).toEqual(['messages.readMessageContents']);
  });

  test('the last unread reaction seen reads the chat\'s reactions too', async() => {
    const {manager, invokeApi} = makeHarness(1);
    await manager.readMessages(peerId, [mid]);
    expect(methods(invokeApi)).toEqual(['messages.readMessageContents', 'messages.readReactions']);
  });

  function makeMentionHarness(unreadMentionsCount: number, serverUnreadIds: number[]) {
    const harness = makeHarness(0);
    const {manager, message, dialog, invokeApi} = harness;
    message.pFlags = {mentioned: true, media_unread: true};
    message.reactions = undefined;
    dialog.unread_mentions_count = unreadMentionsCount;

    const readContents = invokeApi.getMockImplementation()!;
    invokeApi.mockImplementation((method: string, params?: any) => {
      if(method === 'messages.getUnreadMentions') {
        return Promise.resolve({_: 'messages.messages', messages: serverUnreadIds.map((id) => ({...message, id, mid: id})), chats: [], users: []});
      }

      return readContents(method, params);
    });

    Object.assign(manager, {
      getChannelAvailableMinIdGeneration: () => 0,
      saveApiResult: vi.fn(),
      reloadConversationOrTopic: vi.fn()
    });
    manager.apiManager.invokeApiSingleProcess = ({method, params, processResult}: any) => invokeApi(method, params).then(processResult);

    return harness;
  }

  test('a mention seen out of several reads that message alone', async() => {
    const {manager, invokeApi} = makeMentionHarness(3, [mid, 20, 30]);
    await manager.readMessages(peerId, [mid]);
    expect(methods(invokeApi)).toEqual(['messages.readMessageContents']);
  });

  test('the last unread mention seen reads the chat\'s mentions once the server has no other', async() => {
    const {manager, invokeApi} = makeMentionHarness(1, []);
    await manager.readMessages(peerId, [mid]);
    expect(methods(invokeApi)).toEqual(['messages.readMessageContents', 'messages.getUnreadMentions', 'messages.readMentions']);
  });

  test('the last mention by the count here, while the server has another unread, reads nothing more and takes the server\'s count', async() => {
    const {manager, invokeApi} = makeMentionHarness(1, [20]);
    await manager.readMessages(peerId, [mid]);
    expect(methods(invokeApi)).toEqual(['messages.readMessageContents', 'messages.getUnreadMentions']);
    expect(manager.reloadConversationOrTopic).toHaveBeenCalledWith(peerId, undefined);
  });

  test('a forum topic\'s mentions seen one at a time come off the topic, and the last one reads the topic\'s', async() => {
    const channelId = 5 as ChatId;
    const forumPeerId = channelId.toPeerId(true);
    const topicId = 100;
    const messages = new Map([11, 12].map((id) => [id, {
      _: 'message',
      pFlags: {mentioned: true, media_unread: true},
      id,
      mid: id,
      peerId: forumPeerId,
      peer_id: {_: 'peerChannel', channel_id: channelId},
      reply_to: {_: 'messageReplyHeader', pFlags: {forum_topic: true}, reply_to_msg_id: topicId},
      date: 1,
      message: 'hi'
    } as any as Message.message]));
    const parent = {_: 'dialog', pFlags: {}, peerId: forumPeerId, unread_mentions_count: 2} as any;
    const topic = {_: 'forumTopic', pFlags: {}, id: topicId, peerId: forumPeerId, unread_mentions_count: 2} as any;
    const invokeApi = vi.fn((method: string, _params?: any): Promise<any> => {
      switch(method) {
        case 'channels.readMessageContents': return Promise.resolve(true);
        case 'messages.getUnreadMentions': return Promise.resolve({_: 'messages.messages', messages: [], chats: [], users: []});
        case 'messages.readMentions': return Promise.resolve({_: 'messages.affectedHistory', pts: 2, pts_count: 1, offset: 0});
      }

      return Promise.reject(new Error('unexpected ' + method));
    });
    const manager = makeChannelManager({channelId, messages, parent, thread: topic, invokeApi, appPeersManager: {isForum: () => true}});

    const cached = [`${forumPeerId}_${topicId}`, `${forumPeerId}`].map((key) => {
      const slicedArray = manager.unreadMentions[key] = new SlicedArray<number>();
      slicedArray.insertSlice([12, 11]);
      slicedArray.first.setEnd(SliceEnd.Both);
      return slicedArray;
    });

    await manager.readMessages(forumPeerId, [11]);
    expect(methods(invokeApi)).toEqual(['channels.readMessageContents']);
    expect([topic.unread_mentions_count, parent.unread_mentions_count]).toEqual([1, 1]);
    expect(cached.map((slicedArray) => [...slicedArray.slice])).toEqual([[12], [12]]);

    await manager.readMessages(forumPeerId, [12]);
    expect(methods(invokeApi)).toEqual(['channels.readMessageContents', 'channels.readMessageContents', 'messages.getUnreadMentions', 'messages.readMentions']);
    expect(invokeApi).toHaveBeenLastCalledWith('messages.readMentions', expect.objectContaining({top_msg_id: topicId}));
    expect([topic.unread_mentions_count, parent.unread_mentions_count]).toEqual([0, 0]);
  });
});

describe('unread reactions in the threads of a channel\'s direct messages', () => {
  const channelId = 5 as ChatId;
  const channelPeerId = channelId.toPeerId(true);
  const aliceId = (7 as UserId).toPeerId(false);
  const bobId = (8 as UserId).toPeerId(false);

  function setup() {
    const messages = new Map([[11, aliceId], [12, aliceId], [13, bobId]].map(([id, threadPeerId]) => [id, {
      _: 'message',
      pFlags: {out: true},
      id,
      mid: id,
      peerId: channelPeerId,
      peer_id: {_: 'peerChannel', channel_id: channelId},
      saved_peer_id: outputPeer(threadPeerId),
      date: 1,
      message: 'hi',
      reactions: makeReactions(true)
    } as any as Message.message]));
    const parent = {_: 'dialog', pFlags: {}, peerId: channelPeerId, unread_reactions_count: 3} as any;
    const getInputPeerById = (peerId: PeerId) => ({input: peerId});
    const dispatchEvent = vi.fn();

    const monoforumDialogsStorage = makeMonoforumDialogsStorage({rootScope: {dispatchEvent}});
    (monoforumDialogsStorage as any).saveDialogs({
      parentPeerId: channelPeerId,
      dialogs: [
        {...makeMonoforumDialog(aliceId, 12), unread_reactions_count: 2},
        {...makeMonoforumDialog(bobId, 13), unread_reactions_count: 1}
      ],
      count: 2
    });
    const refetch = vi.spyOn(monoforumDialogsStorage, 'updateDialogsByPeerId').mockImplementation(() => {});

    const invokeApi = vi.fn((method: string, params?: any): Promise<any> => {
      switch(method) {
        case 'channels.readMessageContents': return Promise.resolve(true);
        case 'messages.readReactions': return Promise.resolve({_: 'messages.affectedHistory', pts: 2, pts_count: 1, offset: 0});
        case 'messages.getUnreadReactions': return Promise.resolve({
          _: 'messages.messages',
          messages: [...messages.values()].reverse().filter((message) => (
            !params.saved_peer_id || (message.saved_peer_id as any).user_id.toPeerId(false) === params.saved_peer_id.input
          )),
          chats: [],
          users: []
        });
      }

      return Promise.reject(new Error('unexpected ' + method));
    });

    const manager = makeChannelManager({
      channelId,
      messages,
      parent,
      invokeApi,
      monoforumDialogsStorage,
      appPeersManager: {
        peerId: selfId,
        getPeerId: (peer: any) => peer.user_id?.toPeerId(false) ?? channelPeerId,
        getOutputPeer: outputPeer,
        getInputPeerById,
        isMonoforum: () => true
      },
      appChatsManager: {canManageDirectMessages: () => true},
      appReactionsManager: new AppReactionsManager(),
      pushBatchUpdate: vi.fn(),
      notifyAboutMessageReaction: vi.fn(),
      rootScope: {dispatchEvent},
      mergeHistoryResult: ({slicedArray, historyResult}: any) => {
        slicedArray.insertSlice(historyResult.messages.map((message: any) => message.id));
        slicedArray.first.setEnd(SliceEnd.Both);
      }
    });

    const count = (threadPeerId: PeerId) => monoforumDialogsStorage.getDialogByParent(channelPeerId, threadPeerId)!.unread_reactions_count;
    return {manager, messages, parent, invokeApi, refetch, count};
  }

  const options = {peerId: channelPeerId, monoforumThreadId: aliceId, isReaction: true};

  test('the button goes through the open thread only', async() => {
    const {manager, invokeApi} = setup();

    expect([await manager.goToNextMention(options), await manager.goToNextMention(options)]).toEqual([11, 12]);
    expect(invokeApi).toHaveBeenCalledExactlyOnceWith('messages.getUnreadReactions', expect.objectContaining({
      peer: {input: channelPeerId},
      saved_peer_id: {input: aliceId}
    }));
  });

  test('reading all of a thread\'s reactions names the thread and asks for its count', async() => {
    const {manager, invokeApi, refetch} = setup();

    await manager.readMentions(channelPeerId, undefined, true, undefined, aliceId);

    expect(invokeApi.mock.calls).toEqual([['messages.readReactions', {
      peer: {input: channelPeerId},
      saved_peer_id: {input: aliceId}
    }]]);
    expect(refetch).toHaveBeenCalledExactlyOnceWith({parentPeerId: channelPeerId, ids: [aliceId]});
  });

  test('reading all of the channel\'s reactions clears every thread', async() => {
    const {manager, count} = setup();
    await manager.goToNextMention(options);

    await manager.readMentions(channelPeerId, undefined, true);

    expect([count(aliceId), count(bobId)]).toEqual([0, 0]);
    expect(await manager.goToNextMention(options)).toBeUndefined();
  });

  test('a reaction seen comes off its thread, and the thread\'s last one leaves the others unread', async() => {
    const {manager, parent, invokeApi, count} = setup();

    await manager.readMessages(channelPeerId, [11]);
    expect([count(aliceId), count(bobId), parent.unread_reactions_count]).toEqual([1, 1, 2]);
    expect(methods(invokeApi)).toEqual(['channels.readMessageContents']);

    // the channel's own count has fallen behind
    parent.unread_reactions_count = 1;
    await manager.readMessages(channelPeerId, [12]);
    expect([count(aliceId), count(bobId)]).toEqual([0, 1]);
    expect(invokeApi).toHaveBeenLastCalledWith('messages.readReactions', expect.objectContaining({saved_peer_id: {input: aliceId}}));
  });

  const react = (manager: any, id: number, threadPeerId: PeerId) => manager.onUpdateMessageReactions({
    _: 'updateMessageReactions',
    peer: {_: 'peerChannel', channel_id: channelId},
    msg_id: id,
    saved_peer_id: outputPeer(threadPeerId),
    reactions: makeReactions(true)
  });

  test('a reaction just come is in its thread\'s count at once: seen, it leaves the ones not seen', async() => {
    const {manager, messages, invokeApi, count} = setup();
    messages.get(12)!.reactions = undefined;
    await manager.readMessages(channelPeerId, [13]);
    invokeApi.mockClear();
    manager.monoforumDialogsStorage.getDialogByParent(channelPeerId, aliceId).unread_reactions_count = 1;

    react(manager, 12, aliceId);
    expect(count(aliceId)).toBe(2);
    await manager.readMessages(channelPeerId, [12]);
    expect(count(aliceId)).toBe(1);
    expect(methods(invokeApi)).toEqual(['channels.readMessageContents']);
  });

  test('a list read whole is asked for again once a message not loaded gets a reaction', async() => {
    const {manager, invokeApi} = setup();
    await manager.goToNextMention(options);
    await manager.readMentions(channelPeerId, undefined, true, undefined, aliceId);
    expect(await manager.goToNextMention(options)).toBeUndefined();
    invokeApi.mockClear();

    react(manager, 99, aliceId);
    expect(await manager.goToNextMention(options)).toBe(11);
    expect(methods(invokeApi)).toEqual(['messages.getUnreadReactions']);
  });

  test('a new message that mentions is no reaction', () => {
    const storage = makeMonoforumDialogsStorage();
    (storage as any).saveDialogs({parentPeerId: channelPeerId, dialogs: [makeMonoforumDialog(aliceId, 12)], count: 1});

    storage.checkLastMessageForExistingDialog({
      _: 'message',
      pFlags: {unread: true, mentioned: true, media_unread: true},
      id: 20,
      mid: 20,
      peerId: channelPeerId,
      saved_peer_id: outputPeer(aliceId),
      date: 1,
      message: 'hi'
    } as any);

    expect(storage.getDialogByParent(channelPeerId, aliceId)).toMatchObject({unread_count: 1, unread_reactions_count: 0});
  });
});

describe('reaction notifications', () => {
  const forumPeerId = (10 as ChatId).toPeerId(true);
  const forumTopicServerId = 55;
  const reactorPeerId = (42 as UserId).toPeerId(false);
  const contactPeerId = (43 as UserId).toPeerId(false);

  function makePeerReaction(
    unread: boolean,
    reactorId: PeerId = reactorPeerId,
    reaction: Reaction = like,
    extraFlags?: MessagePeerReaction['pFlags']
  ): MessagePeerReaction {
    return {
      _: 'messagePeerReaction',
      pFlags: {...(unread ? {unread: true} : {}), ...extraFlags},
      peer_id: {_: 'peerUser', user_id: reactorId.toUserId()},
      date: 1,
      reaction
    };
  }

  function makePeerReactions(
    unread: boolean,
    reactorId: PeerId = reactorPeerId,
    reaction: Reaction = like
  ): MessageReactions {
    return {
      _: 'messageReactions',
      pFlags: {can_see_list: true},
      results: [{_: 'reactionCount', count: 1, reaction}],
      recent_reactions: [makePeerReaction(unread, reactorId, reaction)]
    };
  }

  function makeNotifyHarness(options: {
    peerId?: PeerId,
    isForum?: boolean,
    topicServerId?: number,
    contactPeerIds?: Set<PeerId>,
    linkedCommunityId?: ChatId,
    withDialog?: boolean,
    syncDeferred?: ReturnType<typeof deferred<void>>,
    peerSettingsDeferred?: ReturnType<typeof deferred<PeerNotifySettings>>,
    reactionsSettingsDeferred?: ReturnType<typeof deferred<ReactionsNotifySettings>>,
    failPeerLookup?: boolean | string,
    failCommunityLookup?: boolean,
    isInitialSync?: boolean | (() => boolean),
    peerNotifySettings?: Record<string, PeerNotifySettings>,
    reactionsNotifySettings?: ReactionsNotifySettings,
    blockedUserIds?: Set<UserId>,
    isProfileRefused?: boolean
  } = {}) {
    let syncDone = !options.syncDeferred;
    options.syncDeferred?.promise.then(() => {
      syncDone = true;
    });

    const targetPeerId = options.peerId ?? peerId;
    const channelId = targetPeerId.isAnyChat() ? targetPeerId.toChatId() : undefined;
    const appMessagesIdsManager = new AppMessagesIdsManager();
    const messageMid = appMessagesIdsManager.generateMessageId(mid, channelId);
    const localTopicId = options.topicServerId ?
      appMessagesIdsManager.generateMessageId(options.topicServerId, channelId) :
      undefined;
    const message = {
      _: 'message',
      pFlags: {out: true},
      id: mid,
      mid: messageMid,
      peerId: targetPeerId,
      peer_id: channelId ?
        {_: 'peerChannel', channel_id: channelId} :
        {_: 'peerUser', user_id: targetPeerId.toUserId()},
      reply_to: localTopicId ?
        {_: 'messageReplyHeader', pFlags: {forum_topic: true}, reply_to_msg_id: localTopicId} :
        undefined,
      date: 1,
      message: 'hello'
    } as any as Message.message;
    const dialog = options.withDialog ? {
      _: 'dialog',
      pFlags: {},
      peer: message.peer_id,
      peerId: targetPeerId,
      top_message: messageMid,
      unread_count: 0,
      unread_mentions_count: 0,
      unread_reactions_count: 0
    } as any : undefined;

    const routeNotification = vi.fn();
    const invokeApi = vi.fn((method: string, params?: any): Promise<any> => {
      if(method === 'account.getNotifySettings') {
        const peer = params.peer;
        if(peer._ === 'inputNotifyUsers' || peer._ === 'inputNotifyChats' || peer._ === 'inputNotifyBroadcasts') {
          return Promise.resolve(options.peerNotifySettings?.[peer._] ?? {_: 'peerNotifySettings', show_previews: true});
        }

        if(peer._ === 'inputNotifyForumTopic') {
          return Promise.resolve(options.peerNotifySettings?.[`topic_${peer.top_msg_id}`] ?? {_: 'peerNotifySettings'});
        }

        if(peer._ === 'inputNotifyCommunity') {
          if(options.failCommunityLookup) {
            return Promise.reject(new Error('COMMUNITY_LOOKUP_FAILED'));
          }

          return Promise.resolve(options.peerNotifySettings?.community ?? {_: 'peerNotifySettings'});
        }

        if(peer._ === 'inputNotifyPeer') {
          if(options.failPeerLookup) {
            return Promise.reject({type: options.failPeerLookup === true ? 'PEER_LOOKUP_FAILED' : options.failPeerLookup});
          }

          return options.peerSettingsDeferred ?
            options.peerSettingsDeferred.promise :
            Promise.resolve(options.peerNotifySettings?.peer ?? {_: 'peerNotifySettings'});
        }
      }

      if(method === 'account.getReactionsNotifySettings') {
        return options.reactionsSettingsDeferred ?
          options.reactionsSettingsDeferred.promise :
          Promise.resolve(options.reactionsNotifySettings ?? reactionsFromAll);
      }

      return Promise.reject(new Error('unexpected ' + method));
    });

    const appPeersManager = {
      peerId: selfId,
      getPeerId: (peer: any) => {
        if(peer?.user_id) return (peer.user_id as UserId).toPeerId(false);
        if(peer?.channel_id) return (peer.channel_id as ChatId).toPeerId(true);
        return targetPeerId;
      },
      getInputPeerById: (id: PeerId) => id.isUser() ?
        {_: 'inputPeerUser', user_id: id.toUserId(), access_hash: '0'} :
        {_: 'inputPeerChannel', channel_id: id.toChatId(), access_hash: '0'},
      getOutputPeer: outputPeer,
      getInputNotifyPeerById: AppPeersManager.prototype.getInputNotifyPeerById,
      isContact: (id: PeerId) => id.isUser() && !!options.contactPeerIds?.has(id),
      isBroadcast: () => false,
      isForum: () => !!options.isForum,
      isBotforum: () => false,
      isChannel: () => !!channelId,
      isCommunity: () => false
    };

    const appNotificationsManager = new AppNotificationsManager();
    Object.assign(appNotificationsManager as any, {
      rootScope: {dispatchEvent: vi.fn()},
      timeManager: makeTimeManager(0),
      apiManager: {invokeApi},
      apiUpdatesManager: {saveUpdate: vi.fn()},
      appStateManager: {getState: () => Promise.resolve({notifySettings: {}}), pushToState: vi.fn()},
      appPeersManager,
      appProfileManager: {
        isUserBlocked: async(id: UserId) => {
          if(options.isProfileRefused) throw {type: 'INTERNAL'};
          return !!options.blockedUserIds?.has(id);
        },
        isUserKnownBlocked: (id: UserId) => !!options.blockedUserIds?.has(id)
      },
      appChatsManager: {
        getChat: () => ({
          _: 'channel',
          id: channelId,
          linked_community_id: options.linkedCommunityId,
          pFlags: {}
        }),
        getChannelInput: (id: ChatId) => ({_: 'inputChannel', channel_id: id, access_hash: '0'})
      },
      appMessagesIdsManager,
      checkMuteUntilThrottled: vi.fn(),
      routeNotification
    });

    const manager = new AppMessagesManager() as any;
    Object.assign(manager, {
      unreadMentions: {},
      appMessagesIdsManager,
      appPeersManager,
      appNotificationsManager,
      getMonoforumThreadId: (): undefined => undefined,
      getMessageByPeer: () => message,
      getMessagePeer: (msg: any) => msg.peerId,
      pushBatchUpdate: vi.fn(),
      modifyMessage: (msg: any, callback: (msg: any) => void) => {
        callback(msg);
        return msg;
      },
      dialogsStorage: {
        getAnyDialog: () => dialog,
        prepareDialogUnreadCountModifying: () => () => {},
        setDialogToState: vi.fn()
      },
      rootScope: {dispatchEvent: vi.fn()},
      apiManager: {invokeApi},
      apiUpdatesManager: {
        processLocalUpdate: vi.fn(),
        shouldWaitForSync: () => !syncDone,
        waitForSync: () => options.syncDeferred?.promise ?? Promise.resolve(),
        isInitialSync: () => typeof(options.isInitialSync) === 'function' ? options.isInitialSync() : !!options.isInitialSync
      },
      appReactionsManager: new AppReactionsManager()
    });

    const sendReactionUpdate = (
      reactions: MessageReactions = makePeerReactions(true, reactorPeerId),
      topMsgId?: number
    ) => {
      manager.onUpdateMessageReactions({
        _: 'updateMessageReactions',
        peer: message.peer_id,
        msg_id: mid,
        top_msg_id: topMsgId,
        reactions
      });
    };

    return {manager, message, appNotificationsManager, routeNotification, invokeApi, sendReactionUpdate};
  }

  test('does not notify in a muted chat, including an unloaded archived dialog', async() => {
    const loaded = makeNotifyHarness({withDialog: true});
    loaded.appNotificationsManager.savePeerSettings({
      peerId,
      settings: {_: 'peerNotifySettings', mute_until: MUTE_UNTIL}
    });
    loaded.sendReactionUpdate();
    await flushTimers();
    expect(loaded.routeNotification).not.toHaveBeenCalled();

    const archived = makeNotifyHarness({
      withDialog: false,
      peerNotifySettings: {peer: {_: 'peerNotifySettings', mute_until: MUTE_UNTIL}}
    });
    archived.sendReactionUpdate();
    await flushTimers();
    expect(archived.invokeApi).toHaveBeenCalledWith('account.getNotifySettings', {
      peer: {_: 'inputNotifyPeer', peer: {_: 'inputPeerUser', user_id: peerId.toUserId(), access_hash: '0'}}
    });
    expect(archived.routeNotification).not.toHaveBeenCalled();
  });

  test('does not notify when the chat\'s global peer-type notifications are muted', async() => {
    const h = makeNotifyHarness({
      peerNotifySettings: {
        inputNotifyUsers: {_: 'peerNotifySettings', mute_until: MUTE_UNTIL, show_previews: true}
      }
    });
    h.sendReactionUpdate();
    await flushTimers();
    expect(h.routeNotification).not.toHaveBeenCalled();
  });

  test('respects forum topic mute overrides with or without top_msg_id in the update', async() => {
    const mutedTopic = makeNotifyHarness({
      peerId: forumPeerId,
      isForum: true,
      topicServerId: forumTopicServerId,
      peerNotifySettings: {
        peer: {_: 'peerNotifySettings', mute_until: 0},
        [`topic_${forumTopicServerId}`]: {_: 'peerNotifySettings', mute_until: MUTE_UNTIL}
      }
    });
    mutedTopic.sendReactionUpdate(makePeerReactions(true, reactorPeerId), forumTopicServerId);
    await flushTimers();
    expect(mutedTopic.invokeApi).toHaveBeenCalledWith('account.getNotifySettings', expect.objectContaining({
      peer: expect.objectContaining({_: 'inputNotifyForumTopic', top_msg_id: forumTopicServerId})
    }));
    expect(mutedTopic.routeNotification).not.toHaveBeenCalled();

    const mutedTopicNoTopId = makeNotifyHarness({
      peerId: forumPeerId,
      isForum: true,
      topicServerId: forumTopicServerId,
      peerNotifySettings: {
        peer: {_: 'peerNotifySettings', mute_until: 0},
        [`topic_${forumTopicServerId}`]: {_: 'peerNotifySettings', mute_until: MUTE_UNTIL}
      }
    });
    mutedTopicNoTopId.sendReactionUpdate();
    await flushTimers();
    expect(mutedTopicNoTopId.routeNotification).not.toHaveBeenCalled();

    const unmutedTopic = makeNotifyHarness({
      peerId: forumPeerId,
      isForum: true,
      topicServerId: forumTopicServerId,
      peerNotifySettings: {
        peer: {_: 'peerNotifySettings', mute_until: MUTE_UNTIL},
        [`topic_${forumTopicServerId}`]: {_: 'peerNotifySettings', mute_until: 0}
      }
    });
    unmutedTopic.sendReactionUpdate(makePeerReactions(true, reactorPeerId), forumTopicServerId);
    await flushTimers();
    expect(unmutedTopic.routeNotification).toHaveBeenCalledTimes(1);
  });

  test('inherits mute from a linked community', async() => {
    const h = makeNotifyHarness({
      peerId: forumPeerId,
      linkedCommunityId: 200 as ChatId,
      peerNotifySettings: {
        community: {_: 'peerNotifySettings', mute_until: MUTE_UNTIL}
      }
    });
    h.sendReactionUpdate();
    await flushTimers();
    expect(h.routeNotification).not.toHaveBeenCalled();
  });

  test('is silent about a reaction from someone blocked or muted, and tells about the next one', async() => {
    const both = {
      ...makePeerReactions(true, reactorPeerId),
      recent_reactions: [makePeerReaction(true, reactorPeerId, like), makePeerReaction(true, contactPeerId, like)]
    };
    // * a block known here stands when the profile could not be had
    for(const isProfileRefused of [false, true]) {
      const blocked = makeNotifyHarness({peerId: forumPeerId, blockedUserIds: new Set([reactorPeerId.toUserId()]), isProfileRefused});
      blocked.sendReactionUpdate();
      await flushTimers();
      expect(blocked.routeNotification).not.toHaveBeenCalled();
    }

    const muted = makeNotifyHarness({peerId: forumPeerId});
    muted.appNotificationsManager.savePeerSettings({
      peerId: reactorPeerId,
      settings: {_: 'peerNotifySettings', mute_until: MUTE_UNTIL}
    });
    muted.sendReactionUpdate(both);
    await flushTimers();
    expect(muted.routeNotification).toHaveBeenCalledTimes(1);
    expect(muted.routeNotification.mock.calls[0][1].peerReaction.peer_id).toEqual({
      _: 'peerUser',
      user_id: contactPeerId.toUserId()
    });
  });

  test('tells the notification to leave the sender out when reactions show no names', async() => {
    const hidden = makeNotifyHarness({peerId: forumPeerId, reactionsNotifySettings: {...reactionsFromAll, show_previews: false}});
    hidden.sendReactionUpdate();
    const shown = makeNotifyHarness({peerId: forumPeerId});
    shown.sendReactionUpdate();
    await flushTimers();
    expect(hidden.routeNotification.mock.calls[0][1].hideReactionSender).toBe(true);
    expect(shown.routeNotification.mock.calls[0][1].hideReactionSender).toBe(false);
  });

  test('respects ReactionsNotifySettings (off, contacts, all, silent sound) and ignores own reactions', async() => {
    const off = makeNotifyHarness({
      reactionsNotifySettings: {_: 'reactionsNotifySettings', sound: {_: 'notificationSoundDefault'}, show_previews: true}
    });
    off.sendReactionUpdate();
    await flushTimers();
    expect(off.routeNotification).not.toHaveBeenCalled();

    const contactsOnly = makeNotifyHarness({
      contactPeerIds: new Set([contactPeerId]),
      reactionsNotifySettings: {
        _: 'reactionsNotifySettings',
        messages_notify_from: {_: 'reactionNotificationsFromContacts'},
        sound: {_: 'notificationSoundDefault'},
        show_previews: true
      }
    });
    contactsOnly.sendReactionUpdate(makePeerReactions(true, reactorPeerId));
    await flushTimers();
    expect(contactsOnly.routeNotification).not.toHaveBeenCalled();

    const mixedContacts = makeNotifyHarness({
      contactPeerIds: new Set([contactPeerId]),
      reactionsNotifySettings: {
        _: 'reactionsNotifySettings',
        messages_notify_from: {_: 'reactionNotificationsFromContacts'},
        sound: {_: 'notificationSoundNone'},
        show_previews: true
      }
    });
    mixedContacts.sendReactionUpdate({
      _: 'messageReactions',
      pFlags: {can_see_list: true},
      results: [
        {_: 'reactionCount', count: 1, reaction: like},
        {_: 'reactionCount', count: 1, reaction: fire}
      ],
      recent_reactions: [
        makePeerReaction(true, reactorPeerId, like),
        makePeerReaction(true, contactPeerId, fire)
      ]
    });
    await flushTimers();
    expect(mixedContacts.routeNotification).toHaveBeenCalledTimes(1);
    expect(mixedContacts.routeNotification.mock.calls[0][1].peerReaction.peer_id).toEqual({
      _: 'peerUser',
      user_id: contactPeerId.toUserId()
    });
    expect(mixedContacts.routeNotification.mock.calls[0][1].noSound).toBe(true);

    const ownSendAs = makeNotifyHarness();
    ownSendAs.sendReactionUpdate({
      _: 'messageReactions',
      pFlags: {can_see_list: true},
      results: [{_: 'reactionCount', count: 1, reaction: like}],
      recent_reactions: [makePeerReaction(true, reactorPeerId, like, {my: true})]
    });
    await flushTimers();
    expect(ownSendAs.routeNotification).not.toHaveBeenCalled();
  });

  test('waits for sync and drops notifications muted or read before dispatch', async() => {
    const syncDeferred = deferred<void>();
    const mutedDuringSync = makeNotifyHarness({syncDeferred});
    mutedDuringSync.sendReactionUpdate();
    await flushTimers();
    expect(mutedDuringSync.routeNotification).not.toHaveBeenCalled();
    mutedDuringSync.appNotificationsManager.savePeerSettings({
      peerId,
      settings: {_: 'peerNotifySettings', mute_until: MUTE_UNTIL}
    });
    syncDeferred.resolve();
    await flushTimers();
    expect(mutedDuringSync.routeNotification).not.toHaveBeenCalled();

    const reactionsDeferred = deferred<ReactionsNotifySettings>();
    const readDuringLoad = makeNotifyHarness({reactionsSettingsDeferred: reactionsDeferred});
    readDuringLoad.sendReactionUpdate();
    await flushTimers();
    readDuringLoad.sendReactionUpdate(makePeerReactions(false, reactorPeerId));
    reactionsDeferred.resolve(reactionsFromAll);
    await flushTimers();
    expect(readDuringLoad.routeNotification).not.toHaveBeenCalled();

    const reactionsForMute = deferred<ReactionsNotifySettings>();
    const mutedWhileLoading = makeNotifyHarness({reactionsSettingsDeferred: reactionsForMute});
    mutedWhileLoading.sendReactionUpdate();
    await flushTimers();
    mutedWhileLoading.appNotificationsManager.savePeerSettings({
      peerId,
      settings: {_: 'peerNotifySettings', mute_until: MUTE_UNTIL}
    });
    reactionsForMute.resolve(reactionsFromAll);
    await flushTimers();
    expect(mutedWhileLoading.routeNotification).not.toHaveBeenCalled();
  });

  test('propagates isInitialSync captured when the reaction update arrived', async() => {
    let initialSync = true;
    const peerSettingsDeferred = deferred<PeerNotifySettings>();
    const h = makeNotifyHarness({
      peerSettingsDeferred,
      isInitialSync: () => initialSync
    });
    h.sendReactionUpdate();
    initialSync = false;
    peerSettingsDeferred.resolve({_: 'peerNotifySettings', mute_until: 0});
    await flushTimers();
    expect(h.routeNotification).toHaveBeenCalledTimes(1);
    expect(h.routeNotification.mock.calls[0][2]).toBe(true);
  });

  test('notifies by the chat type\'s settings when the chat\'s own cannot be loaded', async() => {
    const mention = makeNotifyHarness({
      peerId: forumPeerId,
      failPeerLookup: true,
      failCommunityLookup: true,
      linkedCommunityId: 200 as ChatId
    });
    const mentionMessage = {
      ...mention.message,
      pFlags: {unread: true, mentioned: true}
    };
    mention.manager.notificationsToHandle = {
      [`${forumPeerId}`]: {topMessage: mentionMessage, isInitialSync: false}
    };
    mention.manager.handleNotifications();
    await flushTimers();
    expect(mention.routeNotification).toHaveBeenCalledTimes(1);

    for(const typeMuted of [false, true]) {
      const options = {
        peerId: forumPeerId,
        failPeerLookup: true,
        peerNotifySettings: {
          inputNotifyChats: {_: 'peerNotifySettings', show_previews: true, mute_until: typeMuted ? MUTE_UNTIL : 0} as PeerNotifySettings
        }
      };
      const ordinary = makeNotifyHarness(options);
      ordinary.manager.notificationsToHandle = {
        [`${forumPeerId}`]: {topMessage: {...ordinary.message, pFlags: {unread: true}}, isInitialSync: false}
      };
      ordinary.manager.handleNotifications();
      await flushTimers();
      expect(ordinary.routeNotification).toHaveBeenCalledTimes(typeMuted ? 0 : 1);

      const reaction = makeNotifyHarness(options);
      reaction.sendReactionUpdate();
      await flushTimers();
      expect(reaction.routeNotification).toHaveBeenCalledTimes(typeMuted ? 0 : 1);
    }
  });

  test('stays silent while the server asks to wait with the chat\'s settings: it may be muted', async() => {
    const h = makeNotifyHarness({peerId: forumPeerId, failPeerLookup: 'FLOOD_WAIT_90'});
    for(let i = 0; i < 2; ++i) {
      h.manager.notificationsToHandle = {
        [`${forumPeerId}`]: {topMessage: {...h.message, pFlags: {unread: true}}, isInitialSync: false}
      };
      h.manager.handleNotifications();
      await flushTimers();
    }

    expect(h.routeNotification).not.toHaveBeenCalled();
  });
});

