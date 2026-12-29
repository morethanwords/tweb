import '@helpers/peerIdPolyfill';
import {ONE_DAY} from '@helpers/date';
import indexOfAndSplice from '@helpers/array/indexOfAndSplice';
import {AppMessagesIdsManager} from '@appManagers/appMessagesIdsManager';
import {AppMessagesManager} from '@appManagers/appMessagesManager';
import {SERVICE_PEER_ID} from '@appManagers/constants';
import {Message} from '@layer';
import MTProtoMessagePort from '@lib/mainWorker/mainMessagePort';
import {makeChannelIds} from '@/tests/helpers/channelIds';
import {makeTimeManager, SERVER_NOW} from '@/tests/helpers/deviceClock';
import dispatchedEvents from '@/tests/helpers/dispatchedEvents';
import {makeLocalTranscriptionsStorages} from '@/tests/helpers/localTranscriptionsStorage';

describe('deleting messages of albums', () => {
  const peerId = (-77 as ChatId).toPeerId(true);

  function setup(albums: {[groupedId: string]: number[]}) {
    const manager = new AppMessagesManager();
    const storage = (manager as any).createMessageStorage(peerId, 'history');
    const groupedMessagesStorage: {[groupedId: string]: any} = {};
    for(const groupedId in albums) {
      const grouped = groupedMessagesStorage[groupedId] = (manager as any).createMessageStorage(peerId, 'grouped');
      for(const mid of albums[groupedId]) {
        const message = {_: 'message', id: mid, mid, peerId, pFlags: {}, date: 0, message: '', grouped_id: groupedId} as Message.message;
        storage.set(mid, message);
        grouped.set(mid, message);
      }
    }

    const dispatchEvent = vi.fn();
    Object.assign(manager as any, {
      rootScope: {dispatchEvent},
      groupedMessagesStorage,
      deletedMessages: new Set(),
      missingMessages: new Set(),
      appPeersManager: {},
      appTranslationsManager: {resetMessageTranslations: vi.fn()}
    });
    for(const method of [
      'forgetAnchoredEphemeralsAtMids',
      'invalidateRichMessage',
      'handleReleasingMessage',
      'updateMessageRepliesIfNeeded',
      'updateMessageContextForDeletion',
      'getThreadKey'
    ]) {
      vi.spyOn(manager as any, method).mockImplementation(() => {});
    }
    vi.spyOn(manager, 'getMessageFromStorage').mockImplementation((target: any, mid: number) => target.get(mid));
    vi.spyOn(manager, 'deleteMessageFromStorage').mockImplementation((target: any, mid: number) => target.delete(mid));

    const groupedEdits = () => dispatchEvent.mock.calls
    .filter(([name]) => name === 'grouped_edit')
    .map(([, {groupedId, deletedMids, messages}]) => ({groupedId, deletedMids, left: messages.map((message: Message.message) => message.mid)}));

    return {manager, storage, groupedEdits};
  }

  test.each([
    ['the album deleted whole comes last', [11, 20, 21]],
    ['the album deleted whole comes first', [20, 21, 11]]
  ])('%s: the other album is told what is left', (_name, mids) => {
    const {manager, storage, groupedEdits} = setup({a: [10, 11, 12], b: [20, 21]});

    (manager as any).handleDeletedMessages(peerId, storage, mids);

    expect(groupedEdits()).toEqual([{groupedId: 'a', deletedMids: [11], left: [10, 12]}]);
  });

  test('the item that was not sent is deleted once the others are, kept by their new ids', () => {
    const {manager, storage, groupedEdits} = setup({a: [10, 11]});
    storage.delete(10);

    const {msgs} = (manager as any).handleDeletedMessages(peerId, storage, [11]);

    expect([...msgs]).toEqual([11]);
    expect(groupedEdits()).toEqual([]);
  });

  test('a message not sent yet takes nothing from the counts it was not in', () => {
    const tempMid = new AppMessagesIdsManager().generateTempMessageId(12, undefined as any);
    const {manager, storage} = setup({a: [10, 11, 12, tempMid]});

    const deleted = (manager as any).handleDeletedMessages(peerId, storage, [12, tempMid]);

    expect(deleted.count).toBe(1);
    expect([...deleted.msgs]).toEqual([12, tempMid]);
    expect((manager as any).updateMessageRepliesIfNeeded.mock.calls.map(([message]: [Message.message]) => message.mid)).toEqual([12]);
  });
});

describe('an updateDeleteMessages that names messages of several chats', () => {
  // Private-chat and basic-group server IDs are account-wide. Clearing the call log can return IDs from several chats in one batch.
  const alicePeerId = (41 as UserId).toPeerId(false);
  const bobPeerId = (42 as UserId).toPeerId(false);
  const groupPeerId = (77 as ChatId).toPeerId(true);

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function setup() {
    vi.spyOn(MTProtoMessagePort, 'getInstance').mockReturnValue({invokeVoid: vi.fn()} as any);

    const manager = new AppMessagesManager();
    const dispatchEvent = vi.fn();
    Object.assign(manager as any, {
      messagesStorageByPeerId: {},
      groupedMessagesStorage: {},
      deletedMessages: new Set(),
      missingMessages: new Set(),
      pendingByRandomId: {},
      appPeersManager: {isChannel: () => false, isForum: () => false, isMonoforum: () => false, isBotforum: () => false},
      appChatsManager: {isForum: () => false, isBotforum: () => false},
      appMessagesIdsManager: new AppMessagesIdsManager(),
      appWidgetsManager: {deleteWidgetStorageByLegacyMids: vi.fn()},
      appStoragesManager: makeLocalTranscriptionsStorages(),
      appGroupCallsManager: {onMessagesDeleted: vi.fn()},
      appTranslationsManager: {resetMessageTranslations: vi.fn()},
      monoforumDialogsStorage: {getDialogByParent: (): undefined => undefined},
      dialogsStorage: {getAnyDialog: (): undefined => undefined},
      rootScope: {dispatchEvent}
    });
    vi.spyOn(manager as any, 'getDialogOnly').mockReturnValue(undefined);
    vi.spyOn(manager as any, 'clearSearchCountersCache').mockImplementation(() => {});
    vi.spyOn(manager as any, 'forgetAnchoredEphemeralsAtMids').mockImplementation(() => {});
    vi.spyOn(manager as any, 'invalidateRichMessage').mockImplementation(() => {});
    vi.spyOn(manager as any, 'fixDialogUnreadMentionsIfNoMessage').mockImplementation(() => {});
    vi.spyOn(manager as any, 'updateMessageRepliesIfNeeded').mockImplementation(() => {});
    vi.spyOn(manager as any, 'updateMessageContextForDeletion').mockImplementation(() => {});

    const histories = new Map<PeerId, number[]>();
    const historyOf = (peerId: PeerId) => {
      let history = histories.get(peerId);
      if(!history) histories.set(peerId, history = []);
      return history;
    };
    vi.spyOn(manager, 'getHistoryStorage').mockImplementation((peerId: PeerId) => {
      return {history: {delete: (mid: number) => indexOfAndSplice(historyOf(peerId), mid)}} as any;
    });

    const call = (peerId: PeerId, id: number) => {
      const message = {
        _: 'messageService',
        id,
        mid: id,
        peerId,
        pFlags: {out: true},
        date: 0,
        action: {_: 'messageActionPhoneCall', call_id: id, pFlags: {}}
      } as any as Message.messageService;
      manager.setMessageToStorage(manager.getHistoryMessagesStorage(peerId), message);
      historyOf(peerId).push(id);
      return message;
    };

    const deletedIn = () => dispatchedEvents(dispatchEvent, 'history_delete')
    .map(({peerId, msgs}) => [peerId, [...msgs].sort((a: number, b: number) => a - b)]);

    return {manager, call, histories, deletedIn};
  }

  test('each chat loses its own messages', () => {
    const {manager, call, histories, deletedIn} = setup();
    call(alicePeerId, 5);
    call(bobPeerId, 6);
    call(alicePeerId, 7);
    call(groupPeerId, 8);

    (manager as any).onUpdateDeleteMessages({_: 'updateDeleteMessages', messages: [5, 6, 7, 8], pts: 1, pts_count: 4});

    expect(manager.getMessageByPeer(alicePeerId, 5)).toBeUndefined();
    expect(manager.getMessageByPeer(alicePeerId, 7)).toBeUndefined();
    expect(manager.getMessageByPeer(bobPeerId, 6)).toBeUndefined();
    expect(manager.getMessageByPeer(groupPeerId, 8)).toBeUndefined();
    expect(histories.get(alicePeerId)).toEqual([]);
    expect(histories.get(bobPeerId)).toEqual([]);
    expect(histories.get(groupPeerId)).toEqual([]);
    expect(deletedIn().sort(([a], [b]) => +a - +b)).toEqual([
      [groupPeerId, [8]],
      [alicePeerId, [5, 7]],
      [bobPeerId, [6]]
    ]);
  });

  test('the ids of messages not loaded anywhere still go with the batch, and the widgets are told of it once', () => {
    const {manager, call, deletedIn} = setup();
    call(alicePeerId, 5);
    call(bobPeerId, 6);

    const deleted = (manager as any).onUpdateDeleteMessages({_: 'updateDeleteMessages', messages: [5, 6, 9], pts: 1, pts_count: 3});

    expect([...deleted].sort()).toEqual([5, 6]);
    expect(deletedIn().map(([peerId]) => peerId).sort()).toEqual([alicePeerId, bobPeerId].sort());
    const widgets = (manager as any).appWidgetsManager.deleteWidgetStorageByLegacyMids;
    expect(widgets).toHaveBeenCalledOnce();
    expect(widgets.mock.calls[0][0]).toEqual([5, 6, 9]);
  });
});

describe('deleting failed and local changelog messages', () => {
  const peerId = (-77 as ChatId).toPeerId(true);

  function setupManager(messages: {[mid: number]: Message.message}, idsManager: AppMessagesIdsManager, isChannel: boolean) {
    const manager = new AppMessagesManager();
    const invokeApi = vi.fn().mockResolvedValue({_: 'messages.affectedMessages', pts: 2, pts_count: 1});
    const processLocalUpdate = vi.fn();
    Object.assign(manager as any, {
      apiManager: {invokeApi, getConfig: vi.fn().mockResolvedValue({forwarded_count_max: 100})},
      apiUpdatesManager: {processLocalUpdate},
      appMessagesIdsManager: idsManager,
      appPeersManager: {isChannel: () => isChannel},
      appChatsManager: {
        getChat: () => ({_: 'channel', pFlags: {creator: true}}),
        getChannelInput: () => ({_: 'inputChannel', channel_id: 77, access_hash: '0'})
      }
    });
    vi.spyOn(manager, 'getMessageByPeer').mockImplementation((_peerId, mid) => messages[mid]);
    return {manager, invokeApi, processLocalUpdate};
  }

  describe('deleting a message whose send failed', () => {
    function setup(kind: 'message' | 'messageService' = 'message') {
      const idsManager = new AppMessagesIdsManager();
      const sentMid = idsManager.generateMessageId(10, 77 as ChatId);
      const failedMid = idsManager.generateTempMessageId(10, 77 as ChatId);
      const messages: {[mid: number]: Message.message} = {
        [sentMid]: {_: 'message', id: 10, mid: sentMid, peerId, pFlags: {out: true}, date: 0, message: 'sent'} as Message.message,
        [failedMid]: {
          _: kind,
          id: failedMid,
          mid: failedMid,
          peerId,
          pFlags: {out: true, is_outgoing: true},
          date: 0,
          message: 'failed',
          random_id: '5',
          error: {type: 'SLOWMODE_WAIT_10'}
        } as any as Message.message
      };

      const {manager, invokeApi} = setupManager(messages, idsManager, true);
      const cancelPendingMessage = vi.spyOn(manager, 'cancelPendingMessage').mockReturnValue(true);

      return {manager, invokeApi, cancelPendingMessage, sentMid, failedMid};
    }

    test.each([
      'message',
      // * a transfer of Grams
      'messageService'
    ] as const)('calls the send off and asks the server for nothing (%s)', async(kind) => {
      const {manager, invokeApi, cancelPendingMessage, failedMid} = setup(kind);

      await manager.deleteMessages(peerId, [failedMid]);

      expect(cancelPendingMessage).toHaveBeenCalledWith('5');
      expect(invokeApi).not.toHaveBeenCalled();
    });

    test('with a sent one, deletes the sent one on the server', async() => {
      const {manager, invokeApi, cancelPendingMessage, sentMid, failedMid} = setup();

      await manager.deleteMessages(peerId, [sentMid, failedMid]);

      expect(cancelPendingMessage).toHaveBeenCalledOnce();
      expect(invokeApi).toHaveBeenCalledWith('channels.deleteMessages', expect.objectContaining({id: [10]}));
    });
  });

  describe('deleting the changelog put into the service chat', () => {
    function setupChangelog() {
      const idsManager = new AppMessagesIdsManager();
      const mid = idsManager.generateTempMessageId(10, undefined as any);
      const message = {
        _: 'message',
        id: mid,
        mid,
        peerId: SERVICE_PEER_ID,
        pFlags: {unread: true, is_outgoing: true},
        date: 0,
        message: 'changelog'
      } as any as Message.message;
      return {...setupManager({[mid]: message}, idsManager, false), message, mid};
    }

    test('is allowed, while a send still waited for is not', () => {
      const {manager, message} = setupChangelog();

      expect(manager.canDeleteMessage(message)).toBe(true);
      expect(manager.canDeleteMessage({...message, random_id: '6'} as Message.message)).toBe(false);
    });

    test('deletes it here and asks the server for nothing', async() => {
      const {manager, invokeApi, processLocalUpdate, mid} = setupChangelog();

      await manager.deleteMessages(SERVICE_PEER_ID, [mid]);

      expect(invokeApi).not.toHaveBeenCalled();
      expect(processLocalUpdate).toHaveBeenCalledWith(expect.objectContaining({_: 'updateDeleteMessages', messages: [mid], peerId: SERVICE_PEER_ID}));
    });
  });
});

/** A manager whose requests to delete a history are answered with these offsets, one a round: `offset > 0` while there is more to delete */
function createFlushingManager(offsets: number[], messages: {mid: number, fromId?: PeerId, date?: number}[]) {
  const manager = Object.create(AppMessagesManager.prototype) as any;
  const calls: {method: string, params: any}[] = [];
  manager.apiManager = {
    invokeApiSingleProcess: vi.fn(({method, params, processResult}) => {
      calls.push({method, params});
      return Promise.resolve(processResult({pts: calls.length, pts_count: 1, offset: offsets[calls.length - 1] ?? 0}));
    })
  };
  manager.apiUpdatesManager = {processLocalUpdate: vi.fn()};
  manager.appWidgetsManager = {deleteWidgetStorageOf: vi.fn()};
  manager.appStoragesManager = makeLocalTranscriptionsStorages();
  manager.appPeersManager = {
    isSavedDialog: () => false,
    isBotforum: () => false,
    isForum: () => false,
    getInputPeerById: (peerId: PeerId) => ({_: 'inputPeer', peerId})
  };
  manager.appChatsManager = {getChannelInput: (chatId: ChatId) => ({_: 'inputChannel', chatId})};
  manager.getHistoryMessagesStorage = () => new Map(messages.map((message) => [message.mid, message]));
  manager.isEphemeralMessage = () => false;
  manager.processLocalDeleteMessages = vi.fn();
  return {manager, calls};
}

describe('Deleting a participant\'s history', () => {
  const channelPeerId = (100 as ChatId).toPeerId(true);
  const participantPeerId = (200 as UserId).toPeerId(false);
  const otherPeerId = (201 as UserId).toPeerId(false);

  // * a round that forgot the participant would delete the whole chat's messages
  it('asks for the same participant\'s messages in every round', async() => {
    const {manager, calls} = createFlushingManager([5, 3, 0], [{mid: 1, fromId: participantPeerId}, {mid: 2, fromId: otherPeerId}]);
    await manager.doFlushHistory({peerId: channelPeerId, participantPeerId});

    expect(calls.map(({method}) => method)).toEqual([
      'channels.deleteParticipantHistory',
      'channels.deleteParticipantHistory',
      'channels.deleteParticipantHistory'
    ]);
    for(const {params} of calls) {
      expect(params.participant).toEqual({_: 'inputPeer', peerId: participantPeerId});
    }

    expect(manager.processLocalDeleteMessages).toHaveBeenCalledTimes(1);
    expect(manager.processLocalDeleteMessages).toHaveBeenCalledWith(channelPeerId, [1]);
  });
});

describe('Deleting the days picked in the calendar', () => {
  const peerId = (200 as UserId).toPeerId(false);

  it('asks for them by the server\'s clock in every round, and takes away here what is shown under them', async() => {
    const serverTimeOffset = -3600;
    const minDate = SERVER_NOW;
    const maxDate = minDate + ONE_DAY - 1;
    const {manager, calls} = createFlushingManager(
      [5, 0],
      [minDate - 1, minDate, maxDate, maxDate + 1].map((date, idx) => ({mid: idx + 1, date}))
    );
    manager.timeManager = makeTimeManager(serverTimeOffset);

    await manager.doFlushHistory({peerId, justClear: true, minDate, maxDate});

    expect(calls.map(({method, params}) => [method, params.min_date, params.max_date])).toEqual([
      ['messages.deleteHistory', minDate + serverTimeOffset, maxDate + serverTimeOffset + 1],
      ['messages.deleteHistory', minDate + serverTimeOffset, maxDate + serverTimeOffset + 1]
    ]);
    expect(manager.processLocalDeleteMessages).toHaveBeenLastCalledWith(peerId, [2, 3]);
  });
});

describe('deleted messages that are not loaded here', () => {
  const {peerId, mid} = makeChannelIds();

  function setup() {
    const manager = new AppMessagesManager();
    Object.assign(manager as any, {
      deletedMessages: new Set(),
      missingMessages: new Set(),
      appTranslationsManager: {resetMessageTranslations: vi.fn()}
    });
    vi.spyOn(manager, 'getDialogOnly').mockReturnValue({_: 'dialog', peerId, read_inbox_max_id: mid(50), unread_count: 30} as any);
    vi.spyOn(manager as any, 'forgetAnchoredEphemeralsAtMids').mockImplementation(() => {});
    vi.spyOn(manager as any, 'invalidateRichMessage').mockImplementation(() => {});
    vi.spyOn(manager as any, 'fixDialogUnreadMentionsIfNoMessage').mockImplementation(() => {});
    const reloadConversation = vi.spyOn(manager, 'reloadConversation').mockReturnValue(undefined as any);
    const storage = (manager as any).createMessageStorage(peerId, 'history');
    const deleteUnknown = (ids: number[]) => (manager as any).handleDeletedMessages(peerId, storage, ids.map(mid));

    return {reloadConversation, deleteUnknown};
  }

  test('above the read cursor have the chat asked for again, once', () => {
    const {reloadConversation, deleteUnknown} = setup();
    deleteUnknown([60, 61, 62]);
    expect(reloadConversation).toHaveBeenCalledOnce();
    expect(reloadConversation).toHaveBeenCalledWith(peerId);
  });

  test('below the read cursor leave the chat as it is', () => {
    const {reloadConversation, deleteUnknown} = setup();
    deleteUnknown([40, 50]);
    expect(reloadConversation).not.toHaveBeenCalled();
  });
});
