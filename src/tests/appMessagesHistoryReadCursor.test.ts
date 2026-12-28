import '@helpers/peerIdPolyfill';
import deferredPromise, {CancellablePromise} from '@helpers/cancellablePromise';
import pause from '@helpers/schedulers/pause';
import SlicedArray, {SliceEnd} from '@helpers/slicedArray';
import {AppMessagesIdsManager} from '@appManagers/appMessagesIdsManager';
import {AppMessagesManager, HistoryStorage} from '@appManagers/appMessagesManager';
import {MESSAGE_ID_OFFSET} from '@appManagers/constants';
import getServerMessageId from '@appManagers/utils/messageId/getServerMessageId';
import createHistoryStorage from '@appManagers/utils/messages/createHistoryStorage';
import isUnreadByReadCursor from '@appManagers/utils/messages/isUnreadByReadCursor';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import type {Message, MessagesMessages, Update} from '@layer';
import {logger, LogTypes} from '@lib/logger';
import {makeChannelIds} from '@/tests/helpers/channelIds';
import createDeferredCalls from '@/tests/helpers/deferredCalls';
import makeChannelHistoryManager from '@/tests/helpers/channelHistoryManager';
import outputPeer from '@/tests/helpers/outputPeer';
import {stubModifyMessage} from '@/tests/helpers/modifyMessageStub';

describe('history fill that extends the bottom-end slice', () => {
  const CHAT_ID = 4675771418 as ChatId;
  const PEER_ID = CHAT_ID.toPeerId(true);

  function makeMessage(mid: number): Message.message {
    return {
      _: 'message',
      pFlags: {},
      id: mid,
      mid,
      date: mid,
      message: 'text ' + mid,
      peer_id: {_: 'peerChat', chat_id: CHAT_ID},
      peerId: PEER_ID
    } as Message.message;
  }

  it('raises maxId when a result that is not the bottom end extends the bottom-end slice', async() => {
    const historyStorage: HistoryStorage = createHistoryStorage({type: 'history', peerId: PEER_ID});
    historyStorage.history = new SlicedArray();
    historyStorage.history.insertSlice([153, 152, 151]);
    historyStorage.history.first.setEnd(SliceEnd.Bottom);
    historyStorage._maxId = 153;

    const reloaded: PeerId[] = [];
    const manager = new AppMessagesManager() as any;
    Object.assign(manager, {
      appPeersManager: {getPeerMigratedTo: (): PeerId | undefined => undefined},
      middleware: {get: () => () => true},
      getChannelAvailableMinIdGeneration: () => 0,
      mergeReplyKeyboard: () => false,
      reloadConversation: (peerId: PeerId) => reloaded.push(peerId)
    });

    const result = {
      _: 'messages.messagesSlice',
      pFlags: {},
      count: 2147483647,
      // A live basic group returned offset_id_offset 5 with only four newer messages, so the offset alone misses the history end.
      offset_id_offset: 5,
      messages: [160, 159, 158, 157, 153, 152].map(makeMessage),
      chats: [],
      users: [],
      topics: []
    } as MessagesMessages.messagesMessagesSlice;
    manager.requestHistory = () => Promise.resolve(result);

    await manager.fillHistoryStorage({
      peerId: PEER_ID,
      historyStorage,
      offsetId: 153,
      addOffset: -4,
      limit: 6,
      recursion: true
    });

    expect(historyStorage.history.first[0]).toBe(160);
    expect(historyStorage.history.first.isEnd(SliceEnd.Bottom)).toBe(true);
    expect(historyStorage.maxId).toBe(160);
    expect(reloaded).toEqual([PEER_ID]);
  });
});

describe('inbox read cursor', () => {
  const CHAT_ID = 555 as ChatId;
  const PEER_ID = CHAT_ID.toPeerId(true);
  const THREAD_ID = MESSAGE_ID_OFFSET + 10;

  type StorageSpec = {readMaxId?: number, maxId?: number};

  type ManagerOptions = {
    chat: StorageSpec,
    thread?: StorageSpec,
    isForum?: boolean,
    isBotforum?: boolean,
    isMonoforum?: boolean,
    topMessageOut?: boolean,
    unreadCount?: number
  };

  function makeManager(options: ManagerOptions) {
    const manager = new AppMessagesManager();

    const build = (spec: StorageSpec) => {
      const storage: HistoryStorage = createHistoryStorage({type: 'history', peerId: PEER_ID});
      storage.readMaxId = spec.readMaxId;
      storage._maxId = spec.maxId;
      return storage;
    };

    const chatStorage = build(options.chat);
    const threadStorage = options.thread ? build(options.thread) : undefined;

    Object.assign(manager as any, {
      appChatsManager: {
        isForum: () => !!options.isForum
      },
      appPeersManager: {
        isBotforum: () => !!options.isBotforum,
        isMonoforum: () => !!options.isMonoforum
      },
      dialogsStorage: {getAnyDialog: () => options.isMonoforum ? undefined : {unread_count: options.unreadCount ?? 0}},
      monoforumDialogsStorage: {getDialogByParentIfExists: () => ({unread_count: options.unreadCount ?? 0})},
      getHistoryStorage: (_peerId: PeerId, threadId?: number) => threadId ? threadStorage : chatStorage,
      getMessageByPeer: () => options.topMessageOut === undefined ?
        undefined :
        {_: 'message', pFlags: {out: options.topMessageOut}}
    });

    return manager;
  }

  // The implementation as it was before getInboxReadMaxId was extracted — the reference
  // getReadMaxIdIfUnread must keep matching it for every input, since the unread delimiter,
  // the "jump to unread" target and the sponsored-message cursor all read its answer.
  function legacyGetReadMaxIdIfUnread(manager: any, peerId: PeerId, threadId?: number) {
    const historyStorage = manager.getHistoryStorage(peerId, threadId);
    const isAnyForum = manager.appChatsManager.isForum(peerId.toChatId()) || manager.appPeersManager.isBotforum(peerId);
    if(threadId && !isAnyForum) {
      const chatHistoryStorage = manager.getHistoryStorage(peerId);
      const readMaxId = Math.max(chatHistoryStorage.readMaxId ?? 0, historyStorage.readMaxId);
      const message = manager.getMessageByPeer(peerId, historyStorage.maxId);
      return !message?.pFlags?.out && readMaxId < historyStorage.maxId ? readMaxId : 0;
    } else {
      const message = manager.getMessageByPeer(peerId, historyStorage.maxId);
      const readMaxId = historyStorage.readMaxId;
      return !message?.pFlags?.out && readMaxId < historyStorage.maxId && getServerMessageId(readMaxId) ? readMaxId : 0;
    }
  }

  describe('getInboxReadMaxId', () => {
    it('returns the cursor of a fully read chat instead of collapsing to 0', () => {
      const readMaxId = MESSAGE_ID_OFFSET + 40;
      const manager = makeManager({chat: {readMaxId, maxId: readMaxId}});

      expect(manager.getReadMaxIdIfUnread(PEER_ID)).toBe(0);
      expect(manager.getInboxReadMaxId(PEER_ID)).toBe(readMaxId);
    });

    it('keeps the cursor below the messages of a chat with unread ones', () => {
      const manager = makeManager({chat: {readMaxId: MESSAGE_ID_OFFSET + 40, maxId: MESSAGE_ID_OFFSET + 42}});
      expect(manager.getInboxReadMaxId(PEER_ID)).toBe(MESSAGE_ID_OFFSET + 40);
    });

    it('uses the topic cursor for a forum topic, without merging the parent chat', () => {
      const manager = makeManager({
        chat: {readMaxId: MESSAGE_ID_OFFSET + 90, maxId: MESSAGE_ID_OFFSET + 90},
        thread: {readMaxId: MESSAGE_ID_OFFSET + 20, maxId: MESSAGE_ID_OFFSET + 25},
        isForum: true
      });

      expect(manager.getInboxReadMaxId(PEER_ID, THREAD_ID)).toBe(MESSAGE_ID_OFFSET + 20);
    });

    it('uses the topic cursor for a botforum topic as well', () => {
      const manager = makeManager({
        chat: {readMaxId: MESSAGE_ID_OFFSET + 90, maxId: MESSAGE_ID_OFFSET + 90},
        thread: {readMaxId: MESSAGE_ID_OFFSET + 20, maxId: MESSAGE_ID_OFFSET + 25},
        isBotforum: true
      });

      expect(manager.getInboxReadMaxId(PEER_ID, THREAD_ID)).toBe(MESSAGE_ID_OFFSET + 20);
    });

    it('merges the parent cursor for a legacy reply thread in a plain channel', () => {
      const manager = makeManager({
        chat: {readMaxId: MESSAGE_ID_OFFSET + 90, maxId: MESSAGE_ID_OFFSET + 90},
        thread: {readMaxId: MESSAGE_ID_OFFSET + 20, maxId: MESSAGE_ID_OFFSET + 25}
      });

      expect(manager.getInboxReadMaxId(PEER_ID, THREAD_ID)).toBe(MESSAGE_ID_OFFSET + 90);
    });

    it('reports an unknown cursor for a peer whose dialog has not been loaded', () => {
      const manager = makeManager({chat: {maxId: MESSAGE_ID_OFFSET + 40}});
      expect(manager.getInboxReadMaxId(PEER_ID)! >= 0).toBe(false);
    });
  });

  describe('an own message on top', () => {
    const chat = {readMaxId: MESSAGE_ID_OFFSET + 40, maxId: MESSAGE_ID_OFFSET + 90};

    it('leaves the chat read when nothing is unread', () => {
      expect(makeManager({chat, topMessageOut: true, unreadCount: 0}).getReadMaxIdIfUnread(PEER_ID)).toBe(0);
    });

    it('does not hide the unread messages above it', () => {
      expect(makeManager({chat, topMessageOut: true, unreadCount: 50}).getReadMaxIdIfUnread(PEER_ID)).toBe(chat.readMaxId);
    });

    it('is what the chat goes to while it is being sent', () => {
      const manager = makeManager({chat: {...chat, maxId: chat.maxId + 0.0001}, topMessageOut: true, unreadCount: 50});
      expect(manager.getReadMaxIdIfUnread(PEER_ID)).toBe(0);
    });

    it('does not hide them in a conversation of a channel\'s direct messages', () => {
      const manager = makeManager({chat, thread: chat, isMonoforum: true, topMessageOut: true, unreadCount: 2});
      expect(manager.getReadMaxIdIfUnread(PEER_ID, THREAD_ID)).toBe(chat.readMaxId);
    });
  });

  describe('isUnreadByReadCursor', () => {
    const mid = MESSAGE_ID_OFFSET + 40;

    it('marks a message above the cursor as unread', () => {
      expect(isUnreadByReadCursor(MESSAGE_ID_OFFSET + 39, mid)).toBe(true);
    });

    it('marks the cursor message itself and everything below it as read', () => {
      expect(isUnreadByReadCursor(mid, mid)).toBe(false);
      expect(isUnreadByReadCursor(MESSAGE_ID_OFFSET + 41, mid)).toBe(false);
    });

    it('treats a chat where nothing has been read as fully unread', () => {
      expect(isUnreadByReadCursor(0, mid)).toBe(true);
    });

    it('stays conservative for an unknown cursor', () => {
      expect(isUnreadByReadCursor(undefined as any, mid)).toBe(true);
      expect(isUnreadByReadCursor(NaN, mid)).toBe(true);
    });
  });

  describe('getReadMaxIdIfUnread stays byte-for-byte compatible', () => {
    const cursors = [
      undefined,
      0,
      MESSAGE_ID_OFFSET,
      MESSAGE_ID_OFFSET + 5,
      MESSAGE_ID_OFFSET + 40,
      MESSAGE_ID_OFFSET + 100
    ];
    const maxIds = [undefined, MESSAGE_ID_OFFSET + 40];
    const topMessages: ManagerOptions['topMessageOut'][] = [undefined, false, true];
    const threadModes: {name: string, isForum?: boolean, isBotforum?: boolean}[] = [
      {name: 'legacy reply thread'},
      {name: 'forum topic', isForum: true},
      {name: 'botforum topic', isBotforum: true}
    ];

    it('matches the previous implementation without a thread', () => {
      const answers = new Set<number>();
      for(const readMaxId of cursors) {
        for(const maxId of maxIds) {
          for(const topMessageOut of topMessages) {
            const options: ManagerOptions = {chat: {readMaxId, maxId}, topMessageOut};
            const manager = makeManager(options);
            const answer = manager.getReadMaxIdIfUnread(PEER_ID);
            answers.add(answer);
            expect(
              answer,
              JSON.stringify({readMaxId, maxId, topMessageOut})
            ).toBe(legacyGetReadMaxIdIfUnread(makeManager(options), PEER_ID));
          }
        }
      }

      expect(answers.size, 'the matrix must exercise both "nothing unread" and a real cursor').toBeGreaterThan(1);
    });

    it('matches the previous implementation inside every kind of thread', () => {
      const answers = new Set<number>();
      for(const mode of threadModes) {
        for(const readMaxId of cursors) {
          for(const threadReadMaxId of cursors) {
            for(const maxId of maxIds) {
              for(const topMessageOut of topMessages) {
                const options: ManagerOptions = {
                  chat: {readMaxId, maxId},
                  thread: {readMaxId: threadReadMaxId, maxId},
                  isForum: mode.isForum,
                  isBotforum: mode.isBotforum,
                  topMessageOut
                };
                const manager = makeManager(options);
                const answer = manager.getReadMaxIdIfUnread(PEER_ID, THREAD_ID);
                answers.add(answer);
                expect(
                  answer,
                  JSON.stringify({mode: mode.name, readMaxId, threadReadMaxId, maxId, topMessageOut})
                ).toBe(legacyGetReadMaxIdIfUnread(makeManager(options), PEER_ID, THREAD_ID));
              }
            }
          }
        }
      }

      expect(answers.size, 'the matrix must exercise both "nothing unread" and a real cursor').toBeGreaterThan(1);
    });
  });
});

/** A manager with one channel's dialog, read up to 40 of 70, that takes read updates */
function makeReadManager({peerId, idsManager, mid}: ReturnType<typeof makeChannelIds>, unreadCount: number, peers: object) {
  const manager = makeChannelHistoryManager(idsManager, peers);
  const histories: {[key: string]: any} = {};
  const storage = new Map<number, any>();
  const dialog = {
    _: 'dialog',
    peerId,
    top_message: mid(70),
    read_inbox_max_id: mid(40),
    read_outbox_max_id: mid(40),
    unread_count: unreadCount,
    unread_mentions_count: 0,
    pFlags: {}
  } as any;

  Object.assign(manager as any, {
    threadsToReplies: {},
    dialogsStorage: {
      getForumTopic: (): undefined => undefined,
      prepareDialogUnreadCountModifying: () => () => {},
      processDialogForFilters: () => {},
      setDialogToState: () => {}
    }
  });
  vi.spyOn(manager, 'getDialogOnly').mockImplementation((_peerId) => _peerId === peerId ? dialog : undefined);
  vi.spyOn(manager, 'getHistoryMessagesStorage').mockReturnValue(storage as any);
  const {threadsStorage} = manager as any;
  vi.spyOn(manager, 'getHistoryStorage').mockImplementation((peerId, threadId) => threadId ?
    (threadsStorage[peerId] ??= {})[threadId] ??= {} :
    histories[`${peerId}_${threadId}`] ??= {});
  vi.spyOn(manager, 'getMessageByPeer').mockReturnValue(undefined);
  const reload = vi.spyOn(manager, 'reloadConversation').mockResolvedValue(undefined);
  stubModifyMessage(manager);

  return {manager, dialog, histories, storage, reload};
}

describe('a read update that reads less than the chat is read', () => {
  const ids = makeChannelIds();
  const {channelId, peerId, mid} = ids;

  function setup({isBroadcast = true}: {isBroadcast?: boolean} = {}) {
    const {calls, invokeApi} = createDeferredCalls();
    const {manager, dialog, histories, storage} = makeReadManager(ids, 30, {
      isBroadcast: () => isBroadcast,
      getInputPeerById: (peerId: PeerId) => ({_: 'inputPeer', peerId}),
      getOutputPeer: (peerId: PeerId) => ({_: 'peerChannel', channel_id: peerId.toChatId()}),
      getPeerString: (peerId: PeerId) => '' + peerId
    });

    Object.assign(manager as any, {
      apiManager: {invokeApi},
      apiUpdatesManager: {processLocalUpdate: (update: Update) => (manager as any).onUpdateReadHistory(update)},
      appChatsManager: {
        isForum: () => false,
        isMonoforum: () => false,
        getChannelInput: (chatId: ChatId) => ({_: 'inputChannel', channel_id: chatId})
      }
    });
    vi.spyOn(manager, 'getReadMaxIdIfUnread').mockImplementation(() => dialog.read_inbox_max_id < dialog.top_message ? dialog.read_inbox_max_id : 0);

    const historyStorage = () => histories[`${peerId}_undefined`];
    return {manager, calls, dialog, historyStorage, storage};
  }

  const readInbox = (maxId: number, stillUnreadCount: number | undefined): Update.updateReadChannelInbox => ({
    _: 'updateReadChannelInbox',
    channel_id: channelId,
    max_id: maxId,
    still_unread_count: stillUnreadCount as number,
    pts: 1
  });

  test('takes the unread flag off what it reads and leaves the counters', () => {
    const {manager, dialog, storage} = setup();
    (manager as any).onUpdateReadHistory(readInbox(70, 0));
    const message = {_: 'message', mid: mid(45), peerId, pFlags: {unread: true}};
    storage.set(message.mid, message);

    (manager as any).onUpdateReadHistory(readInbox(50, undefined));
    expect(message.pFlags.unread).toBeUndefined();
    expect(dialog.unread_count).toBe(0);
    expect(dialog.read_inbox_max_id).toBe(mid(70));
  });

  test('leaves the inbox cursor and the unread count', () => {
    const {manager, dialog, historyStorage} = setup();
    (manager as any).onUpdateReadHistory(readInbox(70, 0));
    expect(dialog.read_inbox_max_id).toBe(mid(70));
    expect(dialog.unread_count).toBe(0);

    (manager as any).onUpdateReadHistory(readInbox(50, 20));
    expect(dialog.read_inbox_max_id).toBe(mid(70));
    expect(historyStorage().readMaxId).toBe(mid(70));
    expect(dialog.unread_count).toBe(0);
  });

  test('leaves the outbox cursor, and still marks the messages it reads as read', () => {
    const {manager, dialog, historyStorage, storage} = setup();
    const readOutbox = (maxId: number): Update.updateReadChannelOutbox => ({_: 'updateReadChannelOutbox', channel_id: channelId, max_id: maxId});
    (manager as any).onUpdateReadHistory(readOutbox(70));
    const message = {_: 'message', mid: mid(45), peerId, pFlags: {out: true, unread: true}};
    storage.set(message.mid, message);

    (manager as any).onUpdateReadHistory(readOutbox(50));
    expect(dialog.read_outbox_max_id).toBe(mid(70));
    expect(historyStorage().readOutboxMaxId).toBe(mid(70));
    expect(message.pFlags.unread).toBeUndefined();
  });

  test('of a group that is no forum, whose cursors a read of a thread moves too, is applied as before', () => {
    const {manager, dialog, historyStorage} = setup({isBroadcast: false});
    dialog.read_inbox_max_id = mid(70);
    dialog.read_outbox_max_id = mid(70);

    (manager as any).onUpdateReadHistory(readInbox(50, 20));
    expect(dialog.read_inbox_max_id).toBe(mid(50));
    expect(dialog.unread_count).toBe(20);

    (manager as any).onUpdateReadHistory({_: 'updateReadChannelOutbox', channel_id: channelId, max_id: 50});
    expect(historyStorage().readOutboxMaxId).toBe(mid(50));
  });

  test('the echo of a read overtaken by a later one does not keep the later one from the server', async() => {
    const {manager, calls, dialog} = setup();

    void manager.readHistory({peerId, maxId: mid(50)});
    void manager.readHistory({peerId, maxId: mid(70)});
    expect(calls.map(({params}) => params.max_id)).toEqual([50]);
    expect(dialog.unread_count).toBe(0);

    (manager as any).onUpdateReadHistory(readInbox(50, 20));
    expect(dialog.read_inbox_max_id).toBe(mid(70));
    expect(dialog.unread_count).toBe(0);

    calls[0].deferred.resolve(true);
    await pause(0);
    expect(calls.map(({params}) => params.max_id)).toEqual([50, 70]);
  });
});

describe('a read of one thread of a channel\'s direct messages', () => {
  const ids = makeChannelIds();
  const {channelId, peerId, mid} = ids;
  const ANNA = 1 as PeerId, BORIS = 2 as PeerId;

  function setup() {
    const {calls, invokeApi} = createDeferredCalls();
    const {manager, dialog, storage, reload} = makeReadManager(ids, 2, {
      isMonoforum: () => true,
      getPeerId,
      getInputPeerById: (peerId: PeerId) => ({_: 'inputPeer', peerId}),
      getOutputPeer: outputPeer,
      getPeerString: (peerId: PeerId) => '' + peerId
    });
    const add = (id: number, savedPeerId: PeerId) => {
      const message = {_: 'message', mid: mid(id), peerId, pFlags: {}, saved_peer_id: outputPeer(savedPeerId)} as Message.message;
      manager.setMessageUnreadByDialog(message);
      storage.set(mid(id), message);
      return message;
    };

    Object.assign(manager as any, {
      apiManager: {invokeApi},
      appChatsManager: {isForum: () => false, isMonoforum: () => true},
      monoforumDialogsStorage: {getDialogByParentIfExists: (): undefined => undefined}
    });

    const read = (monoforumThreadId: PeerId, id: number) => void manager.readHistory({peerId, monoforumThreadId, maxId: mid(id), force: true});
    return {manager, calls, dialog, reload, add, read};
  }

  test('of the newest message leaves the messages of the others, also of one loaded later', () => {
    const {dialog, add, read} = setup();
    add(70, ANNA);
    read(ANNA, 70);
    expect(dialog.unread_count).toBe(1);
    add(60, BORIS);
    read(BORIS, 60);
    expect(dialog.unread_count).toBe(0);
  });

  test('takes nothing off again for messages loaded anew', () => {
    const {dialog, add, read} = setup();
    add(70, ANNA);
    read(ANNA, 70);
    expect(add(70, ANNA).pFlags.unread).toBeUndefined();
    read(ANNA, 70);
    expect(dialog.unread_count).toBe(1);
  });

  test('has the server asked what is left once it took the read', async() => {
    const {calls, reload, add, read} = setup();
    add(70, ANNA);
    read(ANNA, 70);
    expect(calls.map(({params}) => params.max_id)).toEqual([70]);
    expect(reload).not.toHaveBeenCalled();
    calls[0].deferred.resolve(true);
    await pause(0);
    expect(reload).toHaveBeenCalledExactlyOnceWith(peerId);
  });

  test('on another device has the server asked too', () => {
    const {manager, dialog, reload} = setup();
    (manager as any).onUpdateReadMonoForumInbox({
      _: 'updateReadMonoForumInbox', channel_id: channelId, saved_peer_id: outputPeer(ANNA), read_max_id: 70
    } as Update.updateReadMonoForumInbox);
    expect(dialog.unread_count).toBe(2);
    expect(reload).toHaveBeenCalledExactlyOnceWith(peerId);
  });
});

describe('reading a chat\'s history', () => {
  type Call = {method: string, params: any, deferred: CancellablePromise<any>};

  function setup(channel: boolean) {
    const manager = new AppMessagesManager();
    const calls: Call[] = [];
    const invokeApi = vi.fn((method: string, params: any) => {
      const deferred = deferredPromise<any>();
      calls.push({method, params, deferred});
      return deferred;
    });
    const histories: {[key: string]: any} = {};

    Object.assign(manager as any, {
      log: logger('MESSAGES', LogTypes.None),
      apiManager: {invokeApi},
      apiUpdatesManager: {processLocalUpdate: vi.fn()},
      onUpdateReadHistory: vi.fn(),
      appPeersManager: {
        isChannel: () => channel,
        isMonoforum: () => channel,
        getInputPeerById: (peerId: PeerId) => ({_: 'inputPeer', peerId}),
        getOutputPeer: (peerId: PeerId) => ({_: 'peer', peerId}),
        getPeerString: (peerId: PeerId) => '' + peerId
      },
      appChatsManager: {getChannelInput: (chatId: ChatId) => ({_: 'inputChannel', channel_id: chatId})},
      rootScope: {dispatchEvent: vi.fn()}
    });
    vi.spyOn(manager, 'getHistoryStorage').mockImplementation((peerId, threadId) => histories[`${peerId}_${threadId}`] ??= {});
    vi.spyOn(manager, 'getReadMaxIdIfUnread').mockReturnValue(1);
    vi.spyOn(manager, 'getMessageByPeer').mockReturnValue(undefined);
    vi.spyOn(manager, 'getDialogOnly').mockReturnValue(undefined);

    return {manager, calls, histories};
  }

  test('a read of a direct messages thread made meanwhile is sent for that thread', async() => {
    const {manager, calls, histories} = setup(true);
    const peerId = (77 as ChatId).toPeerId(true);
    const monoforumThreadId = (5 as UserId).toPeerId(false);
    const idsManager = new AppMessagesIdsManager();
    const mid = (id: number) => idsManager.generateMessageId(id, peerId.toChatId());

    void manager.readHistory({peerId, maxId: mid(100), monoforumThreadId});
    expect(calls.map(({method}) => method)).toEqual(['messages.readSavedHistory']);

    histories[`${peerId}_${monoforumThreadId}`].readMaxId = mid(120);
    calls[0].deferred.resolve(undefined);
    await pause(0);

    expect(calls.map(({method}) => method)).toEqual(['messages.readSavedHistory', 'messages.readSavedHistory']);
    expect(calls[1].params).toMatchObject({max_id: 120});
  });

  test('a read made while another is on its way is sent once that one is answered', async() => {
    const {manager, calls, histories} = setup(false);
    const peerId = (42 as UserId).toPeerId(false);

    void manager.readHistory({peerId, maxId: 100, force: true});
    void manager.readHistory({peerId, maxId: 150, force: true});
    expect(calls.map(({method}) => method)).toEqual(['messages.readHistory']);

    histories[`${peerId}_undefined`].readMaxId = 150;
    calls[0].deferred.resolve({pts: 0, pts_count: 0});
    await pause(0);

    expect(calls.map(({method}) => method)).toEqual(['messages.readHistory', 'messages.readHistory']);
    expect(calls[1].params).toMatchObject({max_id: 150});
  });

  test('a read the server refused is sent again by the next one', async() => {
    const {manager, calls} = setup(false);
    const peerId = (42 as UserId).toPeerId(false);

    const first = manager.readHistory({peerId, maxId: 100});
    calls[0].deferred.reject({type: 'NETWORK_BAD_REQUEST'});
    await expect(first).rejects.toMatchObject({type: 'NETWORK_BAD_REQUEST'});
    await pause(0);

    void manager.readHistory({peerId, maxId: 100});
    expect(calls.map(({method}) => method)).toEqual(['messages.readHistory', 'messages.readHistory']);
  });
});

describe('a message sent while its chat\'s history was flushed', () => {
  const peerId = (42 as UserId).toPeerId(false);

  function setup() {
    const manager = new AppMessagesManager();
    const storage = (manager as any).createMessageStorage(peerId, 'history');
    const dispatchEvent = vi.fn();
    Object.assign(manager as any, {
      rootScope: {dispatchEvent},
      messagesStorageByPeerId: {},
      pendingByRandomId: {'7': {peerId, tempId: 1.0001, storage}},
      tempFinalizeCallbacks: {},
      mediaTempMap: {}
    });
    vi.spyOn(manager, 'getHistoryStorage').mockReturnValue({history: {delete: vi.fn()}} as any);
    vi.spyOn(manager, 'deleteMessageFromStorage').mockImplementation(() => true);
    const handleReleasingMessage = vi.spyOn(manager as any, 'handleReleasingMessage').mockImplementation(() => {});

    const sent = {
      _: 'message',
      id: 2,
      mid: 2,
      peerId,
      pFlags: {out: true},
      date: 0,
      message: 'sent',
      reply_markup: {_: 'replyKeyboardHide', pFlags: {}}
    } as Message.message;

    return {manager, dispatchEvent, handleReleasingMessage, sent};
  }

  test('is finished without its temporary copy', () => {
    const {manager, dispatchEvent, handleReleasingMessage, sent} = setup();

    expect(() => manager.finalizePendingMessage('7', sent)).not.toThrow();

    expect((manager as any).pendingByRandomId['7']).toBeUndefined();
    expect(handleReleasingMessage).not.toHaveBeenCalled();
    expect(dispatchEvent).not.toHaveBeenCalledWith('message_sent', expect.anything());
  });

  test('a widget\'s: what its widget kept under the temporary id goes under the server\'s all the same', () => {
    const {manager, dispatchEvent, sent} = setup();
    const onWidgetMessageSent = vi.fn();
    (manager as any).appWidgetsManager = {onWidgetMessageSent};
    sent.media = {_: 'messageMediaWidget', pFlags: {}} as any;

    manager.finalizePendingMessage('7', sent);

    expect(onWidgetMessageSent).toHaveBeenCalledWith(peerId, 1.0001, 2);
    expect(dispatchEvent).not.toHaveBeenCalledWith('message_sent', expect.anything());
  });
});
