import {describe, expect, test, vi} from 'vitest';
import type {Message, MessageReplyHeader, MessagesMessages} from '@layer';
import '@helpers/peerIdPolyfill';
import {AppMessagesManager, HistoryStorage, HistoryType, MyMessage} from '@appManagers/appMessagesManager';
import createHistoryStorage from '@appManagers/utils/messages/createHistoryStorage';
import {SliceEnd} from '@helpers/slicedArray';
import {MESSAGE_ID_OFFSET} from '@appManagers/constants';
import {stubModifyMessage} from '@/tests/helpers/modifyMessageStub';

const GROUP_ID = 1000000001 as ChatId;
const GROUP_PEER_ID = GROUP_ID.toPeerId(true);
const ROOT = 472;
const COMMENT = 475;
const SERVICE = 472.0001;

function makeMessage(mid: number, extra: Partial<Message.message> = {}): Message.message {
  return {
    _: 'message',
    pFlags: {},
    id: mid,
    mid,
    date: mid,
    message: 'text ' + mid,
    peer_id: {_: 'peerChannel', channel_id: GROUP_ID},
    peerId: GROUP_PEER_ID,
    ...extra
  } as Message.message;
}

function makeThreadStorage(): HistoryStorage {
  return createHistoryStorage({type: 'replies', peerId: GROUP_PEER_ID, threadId: ROOT});
}

function makeManager(root: Message.message | null = makeMessage(ROOT)) {
  const manager = new AppMessagesManager() as any;
  Object.assign(manager, {
    appPeersManager: {getPeerMigratedTo: (): PeerId | undefined => undefined, isPeerRestricted: () => false, isMonoforum: () => false},
    middleware: {get: () => () => true},
    getChannelAvailableMinIdGeneration: () => 0,
    mergeReplyKeyboard: () => false,
    reloadConversation: vi.fn(),
    groupedMessagesStorage: {},
    getMessageByPeer: (peerId: PeerId, mid: number) => mid === ROOT ? root : undefined,
    generateThreadServiceStartMessage: vi.fn(() => SERVICE),
    getMidsByMessage: (message: Message.message) => [message.mid],
    log: () => {}
  });
  return manager;
}

function countless(mids: number[]) {
  return {
    _: 'messages.messages',
    messages: mids.map((mid) => makeMessage(mid)),
    chats: [],
    users: [],
    topics: []
  } as MessagesMessages.messagesMessages;
}

function counted(mids: number[], count: number) {
  return {
    _: 'messages.channelMessages',
    pFlags: {},
    pts: 1,
    count,
    messages: mids.map((mid) => makeMessage(mid)),
    chats: [],
    users: [],
    topics: []
  } as MessagesMessages.messagesChannelMessages;
}

function fill(manager: any, historyStorage: HistoryStorage, result: any, options: {offsetId?: number, addOffset?: number, limit?: number}) {
  manager.requestHistory = () => Promise.resolve(result);
  return manager.fillHistoryStorage({
    peerId: GROUP_PEER_ID,
    threadId: ROOT,
    historyType: HistoryType.Thread,
    historyStorage,
    offsetId: 0,
    addOffset: 0,
    limit: 20,
    recursion: true,
    ...options
  });
}

describe('the count of a discussion thread', () => {
  test('is the server\'s count, without the post or the "Discussion started" line', async() => {
    const historyStorage = makeThreadStorage();
    await fill(makeManager(), historyStorage, counted([COMMENT], 1), {});

    expect(historyStorage.count).toBe(1);
    expect([...historyStorage.history.first]).toEqual([COMMENT, SERVICE, ROOT]);
  });

  test('is the length of a page without a count that holds the whole thread', async() => {
    const historyStorage = makeThreadStorage();
    await fill(makeManager(), historyStorage, countless([COMMENT]), {});

    expect(historyStorage.count).toBe(1);
  });

  test('is kept by an empty page without a count below the newest comment', async() => {
    const historyStorage = makeThreadStorage();
    historyStorage.count = 1;
    await fill(makeManager(), historyStorage, countless([]), {offsetId: COMMENT});

    expect(historyStorage.count).toBe(1);
  });

  test('stays unknown, not zero, after an empty page without a count below the newest comment', async() => {
    const historyStorage = makeThreadStorage();
    await fill(makeManager(), historyStorage, countless([]), {offsetId: COMMENT});

    expect(historyStorage.count).toBeNull();
  });

  test('is not lowered by a part of the thread without a count', async() => {
    const historyStorage = makeThreadStorage();
    historyStorage.count = 5;
    await fill(makeManager(), historyStorage, countless([COMMENT, COMMENT - 1]), {offsetId: COMMENT + 10, limit: 2});

    expect(historyStorage.count).toBe(5);
  });

  test('is the length of a page without a count that reaches both ends around a message', async() => {
    const historyStorage = makeThreadStorage();
    await fill(makeManager(), historyStorage, countless([COMMENT + 1, COMMENT, COMMENT - 1]), {offsetId: COMMENT, addOffset: -10, limit: 20});

    expect(historyStorage.count).toBe(3);
  });

  test('stays unknown after a page without a count that reaches only one end', async() => {
    const historyStorage = makeThreadStorage();
    await fill(makeManager(), historyStorage, countless([COMMENT, COMMENT - 1]), {offsetId: COMMENT + 10, limit: 2});

    expect(historyStorage.count).toBeNull();
  });
});

describe('the start of a discussion thread', () => {
  test('is the root even when the server left its replies out', async() => {
    const historyStorage = makeThreadStorage();
    const manager = makeManager(makeMessage(ROOT));
    await fill(manager, historyStorage, counted([COMMENT], 1), {});

    expect(manager.generateThreadServiceStartMessage).toHaveBeenCalledWith(expect.objectContaining({mid: ROOT}));
    expect([...historyStorage.history.first]).toEqual([COMMENT, SERVICE, ROOT]);
  });

  test('is left out, without failing the load, when the root is gone', async() => {
    const historyStorage = makeThreadStorage();
    const manager = makeManager(null);
    await fill(manager, historyStorage, counted([COMMENT], 1), {});

    expect(manager.generateThreadServiceStartMessage).not.toHaveBeenCalled();
    expect(historyStorage.count).toBe(1);
    expect([...historyStorage.history.first]).toEqual([COMMENT]);
  });
});

describe('a thread first opened without comments', () => {
  const slices = (historyStorage: HistoryStorage) => historyStorage.history.slices.map((slice) => [...slice]);

  async function openEmpty() {
    const historyStorage = makeThreadStorage();
    const manager = makeManager();
    await fill(manager, historyStorage, counted([], 0), {});
    expect(slices(historyStorage)).toEqual([[SERVICE, ROOT]]);

    // getDiscussionMessage has heard of newer comments
    historyStorage.history.first.unsetEnd(SliceEnd.Bottom);
    return {historyStorage, manager};
  }

  test('shows the ones written since when it is opened again', async() => {
    const {historyStorage, manager} = await openEmpty();
    await fill(manager, historyStorage, counted([COMMENT], 1), {offsetId: ROOT, addOffset: -20, limit: 40});

    expect(slices(historyStorage)).toEqual([[COMMENT, SERVICE, ROOT]]);
  });

  test('is one with its start when it is read from the newest comments up', async() => {
    const {historyStorage, manager} = await openEmpty();
    await fill(manager, historyStorage, counted([COMMENT + 5, COMMENT + 4], 3), {limit: 2});
    expect(slices(historyStorage)).toEqual([[COMMENT + 5, COMMENT + 4], [SERVICE, ROOT]]);

    await fill(manager, historyStorage, counted([COMMENT], 3), {offsetId: COMMENT + 4});
    expect(slices(historyStorage)).toEqual([[COMMENT + 5, COMMENT + 4, COMMENT, SERVICE, ROOT]]);
  });

  test('is one with its start when the last page of the comments comes empty', async() => {
    const {historyStorage, manager} = await openEmpty();
    await fill(manager, historyStorage, counted([COMMENT + 5, COMMENT + 4], 3), {limit: 2});
    await fill(manager, historyStorage, counted([], 2), {offsetId: COMMENT + 4});
    expect(slices(historyStorage)).toEqual([[COMMENT + 5, COMMENT + 4, SERVICE, ROOT]]);
  });
});

describe('a comment that came or went', () => {
  const CHANNEL_ID = 1000000002 as ChatId;
  const CHANNEL_PEER_ID = CHANNEL_ID.toPeerId(true);
  const POST = 153;

  const makeReplies = (replies: number) => ({_: 'messageReplies' as const, pFlags: {}, replies, replies_pts: 1});

  function setup({linked, postLoaded = true}: {linked: boolean, postLoaded?: boolean}) {
    const post = makeMessage(POST, {replies: makeReplies(0)});
    const root = makeMessage(ROOT, {
      replies: makeReplies(3),
      fwd_from: {
        _: 'messageFwdHeader', pFlags: {}, date: 0, channel_post: POST,
        saved_from_peer: {_: 'peerChannel', channel_id: CHANNEL_ID}, saved_from_msg_id: POST
      }
    });
    const manager = makeManager(root);
    const dispatchEvent = vi.fn(), updateMessage = vi.fn();
    Object.assign(manager, {
      appPeersManager: {getPeerId: () => CHANNEL_PEER_ID},
      getMessageByPeer: (peerId: PeerId, mid: number) => {
        if(peerId === GROUP_PEER_ID && mid === ROOT) return root;
        if(postLoaded && peerId === CHANNEL_PEER_ID && mid === POST) return post;
      },
      getThreadKey: () => GROUP_PEER_ID + '_' + ROOT,
      threadsToReplies: linked ? {[GROUP_PEER_ID + '_' + ROOT]: CHANNEL_PEER_ID + '_' + POST} : {},
      rootScope: {dispatchEvent},
      updateMessage
    });
    stubModifyMessage(manager);
    const change = (add: boolean, mid = COMMENT, replyTo: Partial<MessageReplyHeader.messageReplyHeader> = {}) => {
      const comment = makeMessage(mid, {reply_to: {_: 'messageReplyHeader', pFlags: {}, reply_to_msg_id: ROOT, ...replyTo}});
      manager.updateMessageRepliesIfNeeded(comment, add);
    };
    return {root, post, dispatchEvent, updateMessage, change};
  }

  test.each([
    ['came', true, 4],
    ['went', false, 2]
  ])('%s: the post and its copy in the group both count it', (_, add, count) => {
    const {root, dispatchEvent, updateMessage, change} = setup({linked: true});
    change(add);
    expect(root.replies!.replies).toBe(count);
    expect(dispatchEvent).toHaveBeenCalledExactlyOnceWith('replies_short_update', root);
    expect(updateMessage).toHaveBeenCalledExactlyOnceWith(CHANNEL_PEER_ID, POST, 'replies_updated');
  });

  test('the post counts it though the server has not linked the two', () => {
    const {root, post, dispatchEvent, updateMessage, change} = setup({linked: false});
    change(true);
    expect(root.replies!.replies).toBe(4);
    expect(post.replies!.replies).toBe(1);
    expect(dispatchEvent).toHaveBeenCalledWith('replies_updated', post);
    expect(updateMessage, 'the server is not asked at every comment').not.toHaveBeenCalled();
  });

  test('a post that is not loaded is not asked for', () => {
    const {root, updateMessage, change} = setup({linked: false, postLoaded: false});
    change(true);
    expect(root.replies!.replies).toBe(4);
    expect(updateMessage).not.toHaveBeenCalled();
  });

  test('a quote from another chat is no comment, unless it is written in the thread', () => {
    const {root, post, change} = setup({linked: false});
    const reply_to_peer_id = {_: 'peerChannel' as const, channel_id: CHANNEL_ID};
    change(true, COMMENT, {reply_to_peer_id});
    expect(root.replies!.replies).toBe(3);
    expect(post.replies!.replies).toBe(0);

    change(true, COMMENT, {reply_to_peer_id, reply_to_msg_id: 7, reply_to_top_id: ROOT});
    expect(root.replies!.replies).toBe(4);
    expect(post.replies!.replies).toBe(1);
  });

  test('a comment whose sending is cancelled was never counted, and takes nothing away', () => {
    const {root, post, change} = setup({linked: false});
    post.replies!.replies = 3;
    change(false, COMMENT + 0.0001);
    expect(root.replies!.replies).toBe(3);
    expect(post.replies!.replies).toBe(3);
  });
});

describe('a discussion root asked for a post', () => {
  function getDiscussionMessage(messages: Message.message[], grouped?: Message.message[]) {
    const manager = new AppMessagesManager() as any;
    const historyStorage = makeThreadStorage();
    Object.assign(manager, {
      getChannelAvailableMinIdGeneration: () => 0,
      appPeersManager: {getInputPeerById: () => ({_: 'inputPeerChannel'})},
      appMessagesIdsManager: {generateMessageId: (id: number) => id},
      saveApiResult: () => {},
      getHistoryStorage: () => historyStorage,
      groupedMessagesStorage: grouped ? {g: new Map(grouped.map((message) => [message.mid, message]))} : {},
      threadsToReplies: {},
      log: () => {},
      apiManager: {
        invokeApiSingleProcess: ({processResult}: any) => Promise.resolve(processResult({
          _: 'messages.discussionMessage',
          messages,
          chats: [],
          users: [],
          max_id: COMMENT,
          unread_count: 3
        }))
      }
    });
    return manager.getDiscussionMessage((1 as ChatId).toPeerId(true), 153).then((message: MyMessage | undefined) => {
      message && expect(historyStorage.unreadCount).toBe(3);
      return message;
    });
  }

  test('is the first message returned, with or without its replies', async() => {
    await expect(getDiscussionMessage([makeMessage(ROOT)])).resolves.toMatchObject({mid: ROOT});
    await expect(getDiscussionMessage([makeMessage(ROOT, {replies: {_: 'messageReplies', pFlags: {}, replies: 1, replies_pts: 1}})]))
    .resolves.toMatchObject({mid: ROOT});
  });

  test('of an album is the part that carries the replies, else its main one', async() => {
    const withReplies = [
      makeMessage(ROOT, {grouped_id: 'g'}),
      makeMessage(ROOT + 1, {grouped_id: 'g', replies: {_: 'messageReplies', pFlags: {}, replies: 1, replies_pts: 1}})
    ];
    await expect(getDiscussionMessage([withReplies[0]], withReplies)).resolves.toMatchObject({mid: ROOT + 1});

    const without = [makeMessage(ROOT, {grouped_id: 'g'}), makeMessage(ROOT + 1, {grouped_id: 'g'})];
    await expect(getDiscussionMessage([without[1]], without)).resolves.toMatchObject({mid: ROOT});
  });

  test('is nothing when the server returns none', async() => {
    await expect(getDiscussionMessage([])).resolves.toBeUndefined();
  });
});

describe('entering a discussion thread again', () => {
  function getHistory(historyStorage: HistoryStorage) {
    const manager = makeManager();
    manager.fillHistoryStorage = vi.fn(async() => {
      historyStorage.count = 1;
      return counted([COMMENT], 1);
    });
    const result = manager.getHistory({
      peerId: GROUP_PEER_ID,
      threadId: ROOT,
      historyType: HistoryType.Thread,
      historyStorage,
      offsetId: 0,
      limit: 20
    });
    return {manager, result};
  }

  function makeCompleteSlice() {
    const historyStorage = makeThreadStorage();
    historyStorage.history.insertSlice([COMMENT, SERVICE, ROOT]);
    historyStorage.history.first.setEnd(SliceEnd.Both);
    return historyStorage;
  }

  test('takes the cached thread when its count is known', async() => {
    const historyStorage = makeCompleteSlice();
    historyStorage.count = 1;
    const {manager, result} = getHistory(historyStorage);

    expect(manager.fillHistoryStorage).not.toHaveBeenCalled();
    expect(await result).toMatchObject({count: 1, history: [COMMENT, SERVICE, ROOT]});
  });

  test('loads it again when the cached slice has no known count', async() => {
    const historyStorage = makeCompleteSlice();
    const {manager, result} = getHistory(historyStorage);

    expect(manager.fillHistoryStorage).toHaveBeenCalledTimes(1);
    expect(await result).toMatchObject({count: 1});
  });
});

describe('a channel cutoff', () => {
  test('makes unknown only the counts of threads it reaches', () => {
    const manager = new AppMessagesManager() as any;
    const mid = (id: number) => MESSAGE_ID_OFFSET + id;
    const above = createHistoryStorage({type: 'replies', peerId: GROUP_PEER_ID, threadId: mid(ROOT)});
    const below = createHistoryStorage({type: 'replies', peerId: GROUP_PEER_ID, threadId: mid(100)});
    const emptied = createHistoryStorage({type: 'replies', peerId: GROUP_PEER_ID, threadId: mid(ROOT + 1)});
    above.count = below.count = emptied.count = 1;
    above.wasFetched = below.wasFetched = emptied.wasFetched = true;
    Object.assign(manager, {
      appPeersManager: {isMonoforum: () => false},
      historiesStorage: {},
      searchesStorage: {},
      threadsStorage: {[GROUP_PEER_ID]: {[mid(ROOT)]: above, [mid(100)]: below, [mid(ROOT + 1)]: emptied}}
    });

    manager.markChannelCutoffHistoryCountsUnknown(GROUP_PEER_ID, mid(200), new Set([emptied]));

    expect(above).toMatchObject({count: 1, wasFetched: true});
    expect(below).toMatchObject({count: null, wasFetched: false});
    expect(emptied).toMatchObject({count: null, wasFetched: false});
  });
});
