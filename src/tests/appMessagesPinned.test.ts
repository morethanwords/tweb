import '@helpers/peerIdPolyfill';
import {AppMessagesManager} from '@appManagers/appMessagesManager';
import {AppMessagesIdsManager} from '@appManagers/appMessagesIdsManager';
import {AppProfileManager} from '@appManagers/appProfileManager';
import {FOLDER_ID_ALL} from '@appManagers/constants';
import pause from '@helpers/schedulers/pause';
import {Message, Update} from '@layer';
import {createDialogsStorage, makeDialog} from '@/tests/helpers/dialogsStorage';
import outputPeer from '@/tests/helpers/outputPeer';
import {stubModifyMessage} from '@/tests/helpers/modifyMessageStub';

describe('pinned messages cache invalidation', () => {
  const PEER_ID = (1523302163 as ChatId).toPeerId(true);
  const OTHER_PEER_ID = (1740023931 as ChatId).toPeerId(true);
  const TOPIC_ID = 42;

  function makeManager() {
    const pushToState = vi.fn();
    const dispatchEvent = vi.fn();
    const manager = new AppMessagesManager();
    const hiddenPinnedMessages: {[key: string]: number} = {
      [PEER_ID]: 100,
      [`${PEER_ID}_${TOPIC_ID}`]: 300,
      [OTHER_PEER_ID]: 700
    };

    Object.assign(manager as any, {
      pinnedMessages: {
        [PEER_ID]: {count: 1, maxId: 100},
        [`${PEER_ID}_${TOPIC_ID}`]: {count: 3, maxId: 300},
        [OTHER_PEER_ID]: {count: 7, maxId: 700},
        [`${OTHER_PEER_ID}_${TOPIC_ID}`]: {count: 9, maxId: 900}
      },
      searchesStorage: {
        [PEER_ID]: {
          undefined: {inputMessagesFilterPinned: {}, inputMessagesFilterPhotos: {}},
          [TOPIC_ID]: {inputMessagesFilterPinned: {}}
        }
      },
      appStateManager: {
        getState: () => Promise.resolve({hiddenPinnedMessages}),
        pushToState
      },
      rootScope: {dispatchEvent}
    });

    return {manager, dispatchEvent, hiddenPinnedMessages};
  }

  it('drops every key of the peer, thread-scoped ones included', async() => {
    const {manager, dispatchEvent} = makeManager();

    (manager as any).resetPinnedMessagesCache(PEER_ID, [200], true);

    expect(Object.keys((manager as any).pinnedMessages).sort()).toEqual(
      [`${OTHER_PEER_ID}`, `${OTHER_PEER_ID}_${TOPIC_ID}`].sort()
    );

    await Promise.resolve();
    await Promise.resolve();
    expect(dispatchEvent).toHaveBeenCalledWith('peer_pinned_messages', {peerId: PEER_ID, mids: [200], pinned: true});
  });

  it('drops the pinned search storage of every thread but keeps other filters', () => {
    const {manager} = makeManager();

    (manager as any).resetPinnedMessagesCache(PEER_ID, [200], false);

    const peerSearches = (manager as any).searchesStorage[PEER_ID];
    expect(peerSearches['undefined'].inputMessagesFilterPinned).toBeUndefined();
    expect(peerSearches['undefined'].inputMessagesFilterPhotos).toBeDefined();
    expect(peerSearches[TOPIC_ID].inputMessagesFilterPinned).toBeUndefined();
  });

  it('drops the hidden-plate state of the peer, thread-scoped ones included', async() => {
    const {manager, hiddenPinnedMessages} = makeManager();

    (manager as any).resetPinnedMessagesCache(PEER_ID, [200], true);

    await Promise.resolve();
    await Promise.resolve();
    expect(Object.keys(hiddenPinnedMessages)).toEqual([`${OTHER_PEER_ID}`]);
  });

  it.each([
    ['newer', 200],
    ['older', 50]
  ])('shows a hidden plate again once the full chat names a pin %s than the hidden one', async(_name, mid) => {
    const {manager, dispatchEvent, hiddenPinnedMessages} = makeManager();
    const profileManager = Object.assign(new AppProfileManager() as any, {
      appMessagesManager: manager,
      appMessagesIdsManager: {generateMessageId: (id: number) => id},
      rootScope: {dispatchEvent: vi.fn()}
    });
    const receiveFullChat = async(pinned_msg_id: number) => {
      profileManager.saveFullPeer(PEER_ID, {_: 'channelFull', id: PEER_ID.toChatId(), pFlags: {}, pinned_msg_id});
      await pause(0);
    };

    await receiveFullChat(100);
    expect(hiddenPinnedMessages[PEER_ID]).toBe(100);

    await receiveFullChat(mid);
    expect(hiddenPinnedMessages[PEER_ID]).toBeUndefined();
    expect(dispatchEvent).toHaveBeenCalledExactlyOnceWith('peer_pinned_messages', {peerId: PEER_ID, mids: [mid], pinned: true});
  });

  it('keeps the plate of a basic group hidden while the full chat names the same pin', async() => {
    const {manager, dispatchEvent, hiddenPinnedMessages} = makeManager();
    const profileManager = Object.assign(new AppProfileManager() as any, {
      appMessagesManager: manager,
      appMessagesIdsManager: new AppMessagesIdsManager(),
      rootScope: {dispatchEvent: vi.fn()}
    });
    profileManager.saveFullPeer(PEER_ID, {_: 'chatFull', id: PEER_ID.toChatId(), pFlags: {}, pinned_msg_id: 100});
    await pause(0);
    expect(hiddenPinnedMessages[PEER_ID]).toBe(100);
    expect(dispatchEvent).not.toHaveBeenCalled();
  });

  it('leaves the cache alone for other peers when flushing storages', () => {
    const {manager} = makeManager();

    (manager as any).flushPinnedMessagesCache(OTHER_PEER_ID);

    expect(Object.keys((manager as any).pinnedMessages).sort()).toEqual(
      [`${PEER_ID}`, `${PEER_ID}_${TOPIC_ID}`].sort()
    );
  });
});

describe('pinned messages update naming a message the client cannot have', () => {
  const peerId = (42 as UserId).toPeerId(false);

  function setup() {
    const manager = new AppMessagesManager();
    const message = {
      _: 'message',
      id: 5,
      mid: 5,
      peerId,
      peer_id: {_: 'peerUser', user_id: 42},
      pFlags: {pinned: true},
      date: 0,
      message: 'kept'
    } as Message.message;
    const storage = new Map<number, Message.message>([[5, message]]) as any;
    storage.key = `${peerId}_history`;

    Object.assign(manager as any, {
      appPeersManager: {getPeerId: () => peerId},
      appMessagesIdsManager: {generateMessageId: (id: number) => id}
    });
    vi.spyOn(manager, 'getHistoryMessagesStorage').mockReturnValue(storage);
    const reloadMessages = vi.spyOn(manager, 'reloadMessages').mockImplementation((_peerId, mids: number[]) => {
      return Promise.resolve(mids.map((mid) => ({_: 'messageEmpty', id: mid, mid} as any)));
    });
    stubModifyMessage(manager);
    const resetPinnedMessagesCache = vi.fn();
    (manager as any).resetPinnedMessagesCache = resetPinnedMessagesCache;

    return {manager, message, reloadMessages, resetPinnedMessagesCache};
  }

  test.each([
    ['unpinned', false],
    ['pinned', true]
  ])('%s: the others change and the pinned messages are asked for again', async(_name, pinned) => {
    const {manager, message, reloadMessages, resetPinnedMessagesCache} = setup();

    const update: Update.updatePinnedMessages = {
      _: 'updatePinnedMessages',
      pFlags: pinned ? {pinned: true} : {},
      peer: {_: 'peerUser', user_id: 42},
      messages: [6, 5],
      pts: 1,
      pts_count: 1
    };
    if(!pinned) message.pFlags.pinned = true;
    else delete message.pFlags.pinned;

    (manager as any).onUpdatePinnedMessages(update);
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(reloadMessages).toHaveBeenCalledWith(peerId, [6]);
    expect(!!message.pFlags.pinned).toBe(pinned);
    expect(resetPinnedMessagesCache).toHaveBeenCalledOnce();
    const [cachePeerId, cacheMids, cachePinned] = resetPinnedMessagesCache.mock.calls[0];
    expect([cachePeerId, cacheMids, !!cachePinned]).toEqual([peerId, [6, 5], pinned]);
  });
});

describe('unpinning all the messages of a chat', () => {
  const peerId = (42 as UserId).toPeerId(false);

  function setup() {
    const manager = new AppMessagesManager();
    const storage = (manager as any).createMessageStorage(peerId, 'history');
    const make = (mid: number, pinned: boolean) => ({_: 'message', id: mid, mid, peerId, pFlags: pinned ? {pinned: true} : {}, date: 0, message: ''} as Message.message);
    [make(1, true), make(2, false), make(3, true)].forEach((message) => storage.set(message.mid, message));

    Object.assign(manager as any, {
      apiManager: {invokeApiSingle: vi.fn().mockResolvedValue({_: 'messages.affectedHistory', pts: 2, pts_count: 1, offset: 0})},
      apiUpdatesManager: {processLocalUpdate: vi.fn()},
      appPeersManager: {getInputPeerById: () => ({_: 'inputPeerUser', user_id: 42, access_hash: '0'})},
      rootScope: {dispatchEvent: vi.fn()}
    });
    vi.spyOn(manager, 'getHistoryMessagesStorage').mockReturnValue(storage);
    vi.spyOn(manager as any, 'flushPinnedMessagesCache').mockImplementation(() => {});
    const setMessageToStorage = vi.spyOn(manager, 'setMessageToStorage').mockImplementation((target: any, message: any) => target.set(message.mid, message));
    vi.spyOn(manager as any, 'setDialogToStateIfMessageIsTop').mockImplementation(() => {});
    vi.spyOn(manager, 'updateMessageContext').mockImplementation(() => {});

    return {manager, storage, setMessageToStorage};
  }

  test('writes every message it unpins back, for the tab', async() => {
    const {manager, storage, setMessageToStorage} = setup();

    await manager.unpinAllMessages(peerId);

    expect([...storage.values()].map((message: Message.message) => !!message.pFlags.pinned)).toEqual([false, false, false]);
    expect(setMessageToStorage.mock.calls.map(([, message]) => message.mid)).toEqual([1, 3]);
  });
});

describe('the pins of one thread', () => {
  const channelPeerId = (42 as ChatId).toPeerId(true);
  const aliceId = (7 as UserId).toPeerId(false);
  const bobId = (8 as UserId).toPeerId(false);
  const topicId = 100;

  function setup(kind: 'monoforum' | 'forum') {
    const manager = new AppMessagesManager();
    const storage = (manager as any).createMessageStorage(channelPeerId, 'history');
    const make = (mid: number, thread: Partial<Message.message>) => {
      storage.set(mid, {_: 'message', id: mid, mid, peerId: channelPeerId, pFlags: {pinned: true}, date: 0, message: '', ...thread} as Message.message);
    };
    if(kind === 'monoforum') {
      make(101, {saved_peer_id: outputPeer(aliceId)});
      make(102, {saved_peer_id: outputPeer(bobId)});
    } else {
      make(101, {reply_to: {_: 'messageReplyHeader', pFlags: {forum_topic: true}, reply_to_msg_id: topicId}});
      make(102, {reply_to: {_: 'messageReplyHeader', pFlags: {forum_topic: true}, reply_to_msg_id: 90}});
    }

    const invokeApiSingle = vi.fn().mockResolvedValue({_: 'messages.affectedHistory', pts: 2, pts_count: 1, offset: 0});
    const dispatchEvent = vi.fn();
    Object.assign(manager as any, {
      pinnedMessages: {},
      apiManager: {invokeApiSingle},
      apiUpdatesManager: {processLocalUpdate: vi.fn()},
      appPeersManager: {
        getInputPeerById: (peerId: PeerId) => ({input: peerId}),
        isMonoforum: () => kind === 'monoforum',
        isForum: () => kind === 'forum',
        isBotforum: () => false
      },
      rootScope: {dispatchEvent}
    });
    vi.spyOn(manager, 'getHistoryMessagesStorage').mockReturnValue(storage);
    stubModifyMessage(manager);
    const getHistory = vi.spyOn(manager, 'getHistory').mockResolvedValue({count: 1, history: [101]} as any);

    const pinnedMids = () => [...storage.values()].filter((message: any) => message.pFlags.pinned).map((message: any) => message.mid);
    return {manager, invokeApiSingle, dispatchEvent, getHistory, pinnedMids};
  }

  test('unpinning all in a thread of a channel\'s direct messages leaves the other threads\' pins', async() => {
    const {manager, invokeApiSingle, dispatchEvent, pinnedMids} = setup('monoforum');

    await manager.unpinAllMessages(channelPeerId, aliceId);

    expect(invokeApiSingle).toHaveBeenCalledExactlyOnceWith('messages.unpinAllMessages', {
      peer: {input: channelPeerId},
      saved_peer_id: {input: aliceId}
    });
    expect(pinnedMids()).toEqual([102]);
    expect(dispatchEvent).toHaveBeenCalledWith('peer_pinned_messages', {peerId: channelPeerId, threadId: aliceId, unpinAll: true});
  });

  test('unpinning all in every thread at once names none', async() => {
    const {manager, invokeApiSingle, pinnedMids} = setup('monoforum');

    await manager.unpinAllMessages(channelPeerId);

    expect(invokeApiSingle).toHaveBeenCalledExactlyOnceWith('messages.unpinAllMessages', {peer: {input: channelPeerId}});
    expect(pinnedMids()).toEqual([]);
  });

  test('a forum topic is still named by its first message', async() => {
    const {manager, invokeApiSingle, getHistory, pinnedMids} = setup('forum');

    await manager.getPinnedMessage(channelPeerId, topicId);
    expect(getHistory).toHaveBeenLastCalledWith(expect.objectContaining({threadId: topicId, monoforumThreadId: undefined}));

    await manager.unpinAllMessages(channelPeerId, topicId);
    expect(invokeApiSingle).toHaveBeenCalledExactlyOnceWith('messages.unpinAllMessages', {
      peer: {input: channelPeerId},
      top_msg_id: topicId
    });
    expect(pinnedMids()).toEqual([102]);
  });

  test('the pins of a thread of direct messages are looked for in it, and kept apart from the channel\'s', async() => {
    const {manager, getHistory} = setup('monoforum');

    await manager.getPinnedMessage(channelPeerId, aliceId);
    expect(getHistory).toHaveBeenLastCalledWith(expect.objectContaining({threadId: undefined, monoforumThreadId: aliceId}));

    getHistory.mockResolvedValue({count: 2, history: [102, 101]} as any);
    await manager.getPinnedMessage(channelPeerId);
    expect(getHistory).toHaveBeenLastCalledWith(expect.objectContaining({threadId: undefined, monoforumThreadId: undefined}));
    expect([aliceId, undefined].map((threadId) => manager.getPinnedMessagesCount(channelPeerId, threadId))).toEqual([1, 2]);
  });
});

describe('pinning a missing dialog', () => {
  const storageWithChats = (...userIds: number[]) => {
    const storage = createDialogsStorage({filtersStorage: {getFilter: (): any => undefined}});
    userIds.forEach((userId) => {
      (storage as any).dialogs[userId] = makeDialog(userId);
    });
    return storage;
  };

  test('a chat that is not among the dialogs is not pinned', () => {
    const storage = storageWithChats(100);

    expect(() => storage.isDialogPinned(999 as PeerId, FOLDER_ID_ALL)).not.toThrow();
    expect(storage.isDialogPinned(999 as PeerId, FOLDER_ID_ALL)).toBe(false);
  });

  test('a bulk pin of chats of which one is gone pins the others', async() => {
    const storage = storageWithChats(100, 200);
    const setDialogPin = vi.fn(async() => {});
    const manager = Object.assign(Object.create(AppMessagesManager.prototype), {
      dialogsStorage: storage,
      assertPinnedLimit: vi.fn(async() => {}),
      setDialogPin
    });

    await expect(manager.setDialogsPinned({peerIds: [100, 999, 200] as PeerId[], pinned: true, filterId: FOLDER_ID_ALL})).resolves.toBeUndefined();

    expect(setDialogPin.mock.calls.map(([{peerId}]: any[]) => peerId)).toEqual([200, 100]);
  });
});
