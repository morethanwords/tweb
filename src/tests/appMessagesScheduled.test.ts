import '@helpers/peerIdPolyfill';
import pause from '@helpers/schedulers/pause';
import {SliceEnd} from '@helpers/slicedArray';
import {AppMessagesIdsManager} from '@appManagers/appMessagesIdsManager';
import {AppMessagesManager, MessagesStorage} from '@appManagers/appMessagesManager';
import {AppPhotosManager} from '@appManagers/appPhotosManager';
import {MESSAGE_ID_OFFSET, SEND_WHEN_ONLINE_TIMESTAMP} from '@appManagers/constants';
import {makeFullMid} from '@appManagers/utils/messages/fullMid';
import type {Message, MessagesMessages, Peer, Photo} from '@layer';
import type {Mock} from 'vitest';
import {ONE_DAY} from '@helpers/date';
import {oneHourInSeconds as HOUR} from '@lib/constants';
import {logger, LogTypes} from '@lib/logger';
import MTProtoMessagePort from '@lib/mainWorker/mainMessagePort';
import {ReferencesStorage} from '@lib/storages/references';
import {makeTimeManager, SERVER_NOW} from '@/tests/helpers/deviceClock';
import {makeMessagesManager} from '@/tests/helpers/messageSending';
import photo from '@/tests/helpers/referencePhoto';
import makeSpyLogger from '@/tests/helpers/spyLogger';

describe('a scheduled message deleted or sent', () => {
  const channelId = 77 as ChatId;
  const peerId = channelId.toPeerId(true);
  const mid = MESSAGE_ID_OFFSET + 5;

  function setup() {
    const manager = new AppMessagesManager();
    const scheduled = (manager as any).createMessageStorage(peerId, 'scheduled');
    scheduled.set(mid, {
      _: 'message',
      id: 5,
      mid,
      peerId,
      pFlags: {out: true, is_scheduled: true},
      date: 0,
      message: 'later',
      reply_to: {_: 'messageReplyHeader', pFlags: {}, reply_to_msg_id: MESSAGE_ID_OFFSET + 2, reply_to_top_id: MESSAGE_ID_OFFSET + 2}
    } as Message.message);

    const dispatchEvent = vi.fn();
    Object.assign(manager as any, {
      rootScope: {dispatchEvent},
      scheduledMessagesStorage: {[peerId]: scheduled},
      deletedMessages: new Set(),
      missingMessages: new Set(),
      appMessagesIdsManager: new AppMessagesIdsManager(),
      appPeersManager: {getPeerId: () => peerId}
    });
    for(const method of ['invalidateRichMessage', 'handleReleasingMessage', 'getThreadKey']) {
      vi.spyOn(manager as any, method).mockImplementation(() => {});
    }
    const updateMessageRepliesIfNeeded = vi.spyOn(manager as any, 'updateMessageRepliesIfNeeded').mockImplementation(() => {});
    vi.spyOn(manager, 'getMessageFromStorage').mockImplementation((target: any, id: number) => target.get(id));
    vi.spyOn(manager, 'deleteMessageFromStorage').mockImplementation((target: any, id: number) => target.delete(id));

    return {manager, scheduled, dispatchEvent, updateMessageRepliesIfNeeded};
  }

  test('one that failed to be sent is called off here: its number is of no message on the server', async() => {
    const {manager, scheduled} = setup();
    const failedMid = MESSAGE_ID_OFFSET + 5.0001;
    scheduled.set(failedMid, {_: 'message', id: failedMid, mid: failedMid, peerId, pFlags: {is_outgoing: true}, error: {type: 'UNKNOWN'}, random_id: '9'});
    const cancelPendingMessage = vi.spyOn(manager, 'cancelPendingMessage').mockReturnValue(true);
    const invokeApi = vi.fn(async() => ({}));
    Object.assign(manager as any, {apiManager: {invokeApi}, apiUpdatesManager: {processUpdateMessage: vi.fn()}});
    Object.assign((manager as any).appPeersManager, {getInputPeerById: vi.fn()});

    await manager.deleteScheduledMessages(peerId, [failedMid]);
    expect(cancelPendingMessage).toHaveBeenCalledWith('9');
    expect(invokeApi).not.toHaveBeenCalled();

    // * called off in another tab first
    cancelPendingMessage.mockReturnValue(false);
    await manager.deleteScheduledMessages(peerId, [failedMid, mid]);
    expect(invokeApi).toHaveBeenCalledWith('messages.deleteScheduledMessages', expect.objectContaining({id: [5]}));
  });

  test('takes nothing of the history message with the same id', () => {
    const {manager, scheduled, dispatchEvent, updateMessageRepliesIfNeeded} = setup();

    (manager as any).onUpdateDeleteScheduledMessages({
      _: 'updateDeleteScheduledMessages',
      peer: {_: 'peerChannel', channel_id: channelId},
      messages: [5]
    });

    expect(scheduled.has(mid)).toBe(false);
    expect(dispatchEvent).toHaveBeenCalledWith('scheduled_delete', {peerId, mids: [mid]});
    expect((manager as any).deletedMessages.has(`${peerId}_${mid}`)).toBe(false);
    expect(updateMessageRepliesIfNeeded).not.toHaveBeenCalled();
  });
});

describe('the media of a scheduled message', () => {
  const PEER: Peer = {_: 'peerUser', user_id: 42};
  const PEER_ID = (42 as UserId).toPeerId(false);
  const ID = 7;

  const message = (media: Photo.photo): Message.message => ({
    _: 'message', pFlags: {}, id: ID, peer_id: PEER, date: 0, message: '',
    media: {_: 'messageMediaPhoto', pFlags: {}, photo: media}
  });

  function setup() {
    const manager = new AppMessagesManager();
    const references = new ReferencesStorage();
    const photos = new AppPhotosManager();
    const log = makeSpyLogger();

    const scheduledNow: MessagesMessages = {
      _: 'messages.messages', messages: [message(photo('scheduled', [4, 5, 6]))], chats: [], users: [], topics: []
    };
    const invokeApiSingle = vi.fn(async(method: string): Promise<MessagesMessages> => {
      if(method === 'messages.getScheduledMessages') return scheduledNow;
      throw new Error('unexpected ' + method);
    });

    Object.assign(references, {log, appMessagesManager: manager, apiFileManager: {cancelDownloadByReference: vi.fn()}});
    Object.assign(photos, {photos: {}, referencesStorage: references});
    Object.assign(manager as any, {
      appMessagesIdsManager: new AppMessagesIdsManager(),
      appPhotosManager: photos,
      referencesStorage: references,
      apiManager: {invokeApiSingle},
      appChatsManager: {isBroadcast: () => false},
      appPeersManager: {
        peerId: (1 as UserId).toPeerId(false),
        getPeerId: () => PEER_ID,
        getInputPeerById: () => ({_: 'inputPeerUser', user_id: 42, access_hash: '0'}),
        registerMessagePeers: vi.fn(),
        saveApiPeers: vi.fn()
      },
      timeManager: {getServerTimeOffset: () => 0, getServerTime: () => 0},
      setMessageUnreadByDialog: vi.fn(),
      setMessageToStorage: (storage: MessagesStorage, message: Message.message) => storage.set(message.mid!, message),
      scheduledMessagesStorage: {}
    });

    const history = (manager as any).createMessageStorage(PEER_ID, 'history') as MessagesStorage;
    manager.saveMessage(message(photo('sent', [9, 9, 9])), {storage: history});

    const scheduled = manager.getScheduledMessagesStorage(PEER_ID);
    manager.saveMessage(message(photo('scheduled', [1, 2, 3])), {storage: scheduled, isScheduled: true});

    return {manager, references, photos, history, scheduled, invokeApiSingle};
  }

  it('renews its expired file reference from the scheduled messages', async() => {
    const {references, photos, scheduled, invokeApiSingle} = setup();
    const stored = photos.getPhoto('scheduled');

    const renewed = await references.refreshReference([1, 2, 3]);

    expect([...renewed]).toEqual([4, 5, 6]);
    expect(invokeApiSingle).toHaveBeenCalledOnce();
    expect(invokeApiSingle).toHaveBeenCalledWith('messages.getScheduledMessages', {
      peer: {_: 'inputPeerUser', user_id: 42, access_hash: '0'},
      id: [ID]
    });
    expect(photos.getPhoto('scheduled')).toBe(stored);
    expect([...stored.file_reference]).toEqual([4, 5, 6]);
    expect((scheduled.get(ID) as Message.message).pFlags.is_scheduled).toBe(true);
    expect([...photos.getPhoto('sent').file_reference]).toEqual([9, 9, 9]);
  });

  it('is not brought back by a late answer once sent or deleted, or once the cache is cleared', async() => {
    for(const goAway of ['delete', 'clear'] as const) {
      const {manager, scheduled, invokeApiSingle} = setup();
      let answer!: () => void;
      invokeApiSingle.mockImplementationOnce(() => new Promise((resolve) => answer = () => resolve({
        _: 'messages.messages', messages: [message(photo('scheduled', [4, 5, 6]))], chats: [], users: [], topics: []
      })));

      const promise = manager.reloadScheduledMessage(PEER_ID, ID);
      await Promise.resolve();
      expect(invokeApiSingle).toHaveBeenCalledOnce();
      if(goAway === 'delete') scheduled.delete(ID);
      else (manager as any).scheduledMessagesStorage = {};
      answer();

      expect(await promise).toBeUndefined();
      expect(manager.getScheduledMessagesStorage(PEER_ID).has(ID)).toBe(false);
    }
  });

  it('keeps an edit saved while the request is on its way, newer than the answer', async() => {
    const {manager, photos, scheduled, invokeApiSingle} = setup();
    let answer!: () => void;
    invokeApiSingle.mockImplementationOnce(() => new Promise((resolve) => answer = () => resolve({
      _: 'messages.messages', messages: [message(photo('scheduled', [4, 5, 6]))], chats: [], users: [], topics: []
    })));

    const promise = manager.reloadScheduledMessage(PEER_ID, ID);
    await Promise.resolve();
    manager.saveMessage({...message(photo('scheduled', [7, 7, 7])), message: 'edited'}, {storage: scheduled, isScheduled: true});
    const edited = scheduled.get(ID);
    answer();

    expect(await promise).toBe(edited);
    expect(scheduled.get(ID)).toBe(edited);
    expect((edited as Message.message).message).toBe('edited');
    expect([...photos.getPhoto('scheduled').file_reference]).toEqual([7, 7, 7]);
  });

  it('asks nothing for a message no longer kept', async() => {
    const {manager, scheduled, invokeApiSingle} = setup();
    scheduled.delete(ID);

    expect(await manager.reloadScheduledMessage(PEER_ID, ID)).toBeUndefined();
    expect(invokeApiSingle).not.toHaveBeenCalled();
  });

  it('lets go of its own references only, once it is gone', () => {
    const {manager, references, scheduled} = setup();

    (manager as any).handleReleasingMessage(scheduled.get(ID), scheduled);

    expect(references.getContexts([1, 2, 3])[0]).toBeUndefined();
    expect([...references.getContexts([9, 9, 9])[0]!]).toEqual([{type: 'message', peerId: PEER_ID, messageId: ID}]);
  });
});

const getAskedSchedules = (invokeApi: Mock) => invokeApi.mock.calls.map(([method, {schedule_date, schedule_repeat_period}]) => [
  method,
  schedule_date,
  ...(schedule_repeat_period ? [schedule_repeat_period] : [])
]);

describe('the time a message is scheduled for, with the device\'s clock off the server\'s', () => {
  const PEER_ID = (42 as UserId).toPeerId(false);

  function setup(serverTimeOffset: number, date: number) {
    const {manager, invokeApi} = makeMessagesManager();
    Object.assign((manager as any).appPeersManager, {peerId: (1 as UserId).toPeerId(false), getPeerId: () => PEER_ID});
    Object.assign(manager as any, {
      appMessagesIdsManager: new AppMessagesIdsManager(),
      timeManager: makeTimeManager(serverTimeOffset),
      setMessageUnreadByDialog: vi.fn(),
      setMessageToStorage: (storage: MessagesStorage, message: Message.message) => storage.set(message.mid!, message),
      scheduledMessagesStorage: {},
      pendingEditingMessages: new Map()
    });

    const message = manager.saveMessage({
      _: 'message', pFlags: {}, id: 7, peer_id: {_: 'peerUser', user_id: 42}, date, message: ''
    }, {storage: manager.getScheduledMessagesStorage(PEER_ID), isScheduled: true}) as Message.message;

    const editText = (scheduleDate?: number) => manager.editMessage(message, 'without the typo', {scheduleDate});
    const editMedia = () => (manager as any).invokeEditMessageMedia({message, inputMedia: {_: 'inputMediaEmpty'}, entities: []});
    return {message, editText, editMedia, askedFor: () => getAskedSchedules(invokeApi)};
  }

  test.each([HOUR, -HOUR, 1, -1])('stays when the text or the media is edited (the server is %i s ahead)', async(serverTimeOffset) => {
    const scheduledFor = SERVER_NOW + 2 * HOUR;
    const {message, editText, editMedia, askedFor} = setup(serverTimeOffset, scheduledFor);
    expect(message.date, 'shown by the device\'s clock').toBe(scheduledFor - serverTimeOffset);

    await editText();
    await editMedia();

    expect(askedFor()).toEqual([['messages.editMessage', scheduledFor], ['messages.editMessage', scheduledFor]]);
  });

  test('is sent as it was picked when it is changed', async() => {
    const {editText, askedFor} = setup(HOUR, SERVER_NOW + 2 * HOUR);
    await editText(SERVER_NOW + 3 * HOUR);
    expect(askedFor()).toEqual([['messages.editMessage', SERVER_NOW + 3 * HOUR]]);
  });

  test('is still "when online" however far the clocks are, before and after an edit', async() => {
    const {message, editText, editMedia, askedFor} = setup(-1, SEND_WHEN_ONLINE_TIMESTAMP);
    expect(message.date).toBe(SEND_WHEN_ONLINE_TIMESTAMP);

    await editText();
    await editMedia();

    expect(askedFor()).toEqual([
      ['messages.editMessage', SEND_WHEN_ONLINE_TIMESTAMP],
      ['messages.editMessage', SEND_WHEN_ONLINE_TIMESTAMP]
    ]);
  });
});

describe('an edit of a scheduled message', () => {
  const PEER_ID = (42 as UserId).toPeerId(false);
  const makeMessage = (date: number) => ({
    _: 'message', id: 7, mid: 7, peerId: PEER_ID, pFlags: {is_scheduled: true}, date, message: 'a tpyo'
  }) as any as Message.message;

  function setup() {
    const {manager, invokeApi} = makeMessagesManager();
    Object.assign(manager as any, {scheduledMessagesStorage: {}, timeManager: makeTimeManager(0)});
    const storage = manager.getScheduledMessagesStorage(PEER_ID);
    storage.set(7, makeMessage(2000));
    const document = {_: 'document', id: '1', access_hash: '2', file_reference: []};
    Object.assign(manager as any, {
      pendingEditingMessages: new Map(),
      appDocsManager: {getDoc: () => document},
      makeDocumentAndMetaForSendingFile: () => ({}),
      runTempUpdateForMessageEdit: (message: Message.message) => storage.set(7, message)
    });
    vi.spyOn(MTProtoMessagePort, 'getInstance').mockReturnValue({invoke: vi.fn()} as any);
    return {manager, storage, askedFor: () => getAskedSchedules(invokeApi), document};
  }

  afterEach(() => vi.restoreAllMocks());

  test('keeps the new time as its text or its media is saved', async() => {
    const {manager, askedFor, document} = setup();

    await manager.editMessage(makeMessage(1000), 'a typo');
    await manager.editMessageMedia({message: makeMessage(1000), text: 'a typo', sendFileDetails: {file: document} as any});

    expect(askedFor()).toEqual([['messages.editMessage', 2000], ['messages.editMessage', 2000]]);
  });

  test('goes by the time picked in that very edit', async() => {
    const {manager, askedFor} = setup();
    await manager.editMessage(makeMessage(1000), 'a typo', {scheduleDate: 3000});
    expect(askedFor()).toEqual([['messages.editMessage', 3000]]);
  });

  test.each([
    ['its date and its period', {}, [2000, ONE_DAY]],
    ['a newly picked date and period', {scheduleDate: 3000, scheduleRepeatPeriod: 7 * ONE_DAY}, [3000, 7 * ONE_DAY]],
    ['a newly picked date, repeated no more', {scheduleDate: 3000}, [3000]]
  ])('of a repeating one goes with %s', async(_, picked, schedule) => {
    const {manager, storage, askedFor, document} = setup();
    const makeRepeating = () => ({...makeMessage(2000), schedule_repeat_period: ONE_DAY}) as Message.message;
    storage.set(7, makeRepeating());

    await manager.editMessage(makeRepeating(), 'a typo', picked);
    await manager.editMessageMedia({message: makeRepeating(), text: 'a typo', sendFileDetails: {file: document} as any, options: picked});

    expect(askedFor()).toEqual([['messages.editMessage', ...schedule], ['messages.editMessage', ...schedule]]);
  });

  test('schedules nothing once the message is out', async() => {
    const {manager, askedFor} = setup();
    await manager.editMessage({...makeMessage(2000), pFlags: {}} as Message.message, 'a typo');
    expect(askedFor()).toEqual([['messages.editMessage', undefined]]);
  });
});

describe('scheduled messages partial storage', () => {
  const PEER_ID = (100 as ChatId).toPeerId(true);

  function setup() {
    const manager = new AppMessagesManager();
    const invokeApiSingle = vi.fn(async() => ({
      _: 'messages.messages',
      messages: [{_: 'message', id: 1, pFlags: {}}, {_: 'message', id: 2, pFlags: {}}],
      users: [],
      chats: []
    }));
    Object.assign(manager as any, {
      scheduledMessagesStorage: {},
      apiManager: {invokeApiSingle},
      appPeersManager: {isMonoforum: () => false, getInputPeerById: () => ({_: 'inputPeerChannel', channel_id: 100, access_hash: '1'})},
      appUsersManager: {saveApiUsers: () => {}},
      appChatsManager: {saveApiChats: () => {}}
    });
    vi.spyOn(manager as any, 'canSendToPeer').mockResolvedValue(true);
    vi.spyOn(manager, 'saveMessages').mockImplementation((messages: any[], {storage}: any) => {
      messages.forEach((message) => storage.set(message.mid = message.id, Object.assign(message, {peerId: PEER_ID})));
      return messages;
    });
    return {manager, invokeApiSingle};
  }

  test('asks for the scheduled messages a storage holds only some of', async() => {
    const {manager, invokeApiSingle} = setup();
    manager.getScheduledMessagesStorage(PEER_ID).set(5, {_: 'message', id: 5} as any);

    const mids = await manager.getScheduledMessages(PEER_ID);

    expect(invokeApiSingle).toHaveBeenCalledWith('messages.getScheduledHistory', expect.anything());
    expect(mids).toEqual(expect.arrayContaining([1, 2, 5]));
  });

  test('does not ask again once the list is loaded', async() => {
    const {manager, invokeApiSingle} = setup();
    await manager.getScheduledMessages(PEER_ID);

    expect(await manager.getScheduledMessages(PEER_ID)).toEqual([1, 2]);
    expect(invokeApiSingle).toHaveBeenCalledTimes(1);
  });

  test('gives a topic its own scheduled messages only', async() => {
    const {manager} = setup();
    Object.assign((manager as any).appPeersManager, {isForum: () => true, isBotforum: () => false});
    const message = (id: number, topicId: number) => ({
      _: 'message', id, mid: id, pFlags: {}, reply_to: {_: 'messageReplyHeader', pFlags: {forum_topic: true}, reply_to_msg_id: topicId}
    }) as any;
    const storage = manager.getScheduledMessagesStorage(PEER_ID);
    storage.set(5, message(5, 77));
    storage.set(6, message(6, 78));

    expect(await manager.getScheduledMessagesOfThread(PEER_ID, 77)).toEqual([5]);
    expect(await manager.getScheduledMessagesOfThread(PEER_ID)).toEqual(expect.arrayContaining([1, 2, 5, 6]));
  });

  describe('a list opened again a minute later', () => {
    const msg = (id: number, message = 'text', date = 1000) => ({_: 'message', id, pFlags: {}, message, date});

    async function reopen(answer: object[] | undefined, whileAsking?: (storage: MessagesStorage) => void, before: any[] = [msg(1), msg(2)]) {
      const {manager, invokeApiSingle} = setup();
      const dispatchEvent = vi.fn();
      Object.assign(manager as any, {
        rootScope: {dispatchEvent},
        appPeersManager: {
          ...(manager as any).appPeersManager,
          isChannel: () => true,
          saveApiPeers: () => {},
          getPeerId: () => PEER_ID,
          getOutputPeer: () => ({_: 'peerChannel', channel_id: 100})
        },
        appMessagesIdsManager: {generateMessageId: (id: number) => id},
        // * this computer's clock is 100 seconds behind the server's
        timeManager: {toServerTime: (time: number) => time + 100},
        pendingEditingMessages: new Map()
      });
      vi.spyOn(manager as any, 'getMessagePeer').mockReturnValue(PEER_ID);
      vi.spyOn(manager as any, 'checkPendingMessage').mockReturnValue(undefined);
      vi.spyOn(manager as any, 'releaseEditedMessageRichMedia').mockReturnValue(false);
      vi.spyOn(manager as any, 'handleEditedMessage').mockImplementation(() => {});
      vi.spyOn(manager as any, 'handleDeletedMessages').mockImplementation((_peerId: any, storage: any, mids: any) => {
        mids.forEach((mid: number) => storage.delete(mid));
      });
      vi.mocked(manager.saveMessages).mockImplementation((messages: any[], {storage}: any) => {
        messages.forEach((message) => storage.set(message.mid = message.id, Object.assign(message, {peerId: PEER_ID, date: message.date - 100})));
        return messages;
      });
      invokeApiSingle.mockResolvedValueOnce({_: 'messages.messages', messages: before as any, users: [], chats: []});

      const now = vi.spyOn(Date, 'now').mockReturnValue(1e12);
      await manager.getScheduledMessages(PEER_ID);
      const storage = manager.getScheduledMessagesStorage(PEER_ID);
      storage.set(0.5, {_: 'message', id: 0.5} as any);
      invokeApiSingle.mockImplementationOnce(async() => {
        await Promise.resolve();
        whileAsking?.(storage);
        return answer ? {_: 'messages.messages', messages: answer as any, users: [], chats: []} : {_: 'messages.messagesNotModified'} as any;
      });

      now.mockReturnValue(1e12 + 61e3);
      await manager.getScheduledMessages(PEER_ID);
      now.mockRestore();
      await pause(0);
      expect(invokeApiSingle).toHaveBeenCalledTimes(2);
      return {storage, events: dispatchEvent.mock.calls.map(([name, {mid, mids, id}]) => [name, mids ?? mid ?? id])};
    }

    test('loses what is no longer there and gains what is new', async() => {
      const {storage, events} = await reopen([msg(2), msg(3)]);
      expect([...storage.keys()].sort()).toEqual([0.5, 2, 3]);
      expect(events).toEqual([['scheduled_new', 3], ['scheduled_delete', [1]]]);
    });

    test('takes over an edited one and one moved to another time, and redraws nothing else', async() => {
      expect((await reopen([msg(1), msg(2)])).events).toEqual([]);
      expect((await reopen([msg(1), {...msg(2, 'edited'), edit_date: 900}])).events).toEqual([['message_edit', 2]]);
      expect((await reopen([msg(1), msg(2, 'text', 1060)])).events).toEqual([['message_edit', 2]]);
    });

    test('is empty once the server has none, and says so by "not modified"', async() => {
      const {storage, events} = await reopen(undefined);
      expect([...storage.keys()]).toEqual([0.5]);
      expect(events).toEqual([['scheduled_delete', [1, 2]]]);
    });

    test('an answer late for an edit or a deletion does not undo it', async() => {
      const edited = {...msg(2, 'newer'), mid: 2};
      const {storage, events} = await reopen([msg(1), msg(2)], (storage) => {
        storage.delete(1);
        storage.set(2, edited as any);
      });
      expect(storage.has(1)).toBe(false);
      expect(storage.get(2)).toBe(edited);
      expect(events).toEqual([]);
    });
  });

  test('finishes a scheduled send whose message the list brought first', async() => {
    const {manager} = setup();
    const dispatchEvent = vi.fn();
    Object.assign(manager as any, {
      rootScope: {dispatchEvent},
      appPeersManager: {...(manager as any).appPeersManager, isChannel: () => true},
      appMessagesIdsManager: {generateMessageId: (id: number) => id},
      pendingByMessageId: {[makeFullMid(PEER_ID, 1)]: 'random'},
      pendingByRandomId: {random: {peerId: PEER_ID, tempId: 0.001, storage: manager.getScheduledMessagesStorage(PEER_ID)}}
    });
    vi.spyOn(manager as any, 'getMessagePeer').mockReturnValue(PEER_ID);
    vi.spyOn(manager as any, 'releaseEditedMessageRichMedia').mockReturnValue(false);
    vi.spyOn(manager as any, 'handleEditedMessage').mockImplementation(() => {});
    vi.spyOn(manager as any, 'adoptStreamedMessageDraft').mockImplementation(() => {});
    const finalize = vi.spyOn(manager, 'finalizePendingMessage').mockReturnValue({} as any);
    await manager.getScheduledMessages(PEER_ID);

    (manager as any).onUpdateNewScheduledMessage({_: 'updateNewScheduledMessage', message: {_: 'message', id: 1, pFlags: {}}});

    expect(finalize).toHaveBeenCalledWith('random', expect.objectContaining({id: 1}));
    expect(dispatchEvent).not.toHaveBeenCalledWith('message_edit', expect.anything());
  });
});

describe('scheduled send failures and cancellations', () => {
  const peerId = (42 as UserId).toPeerId(false);
  const PHOTOS = {_: 'inputMessagesFilterPhotos'} as const;

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function putPending(manager: AppMessagesManager, storage: MessagesStorage, randomId: string, fields: Partial<Message.message>) {
    const tempId = manager.generateTempMessageId(peerId);
    const message = {
      _: 'message',
      id: tempId,
      mid: tempId,
      peerId,
      date: 0,
      message: '',
      random_id: randomId,
      storageKey: storage.key,
      pFlags: {out: true, is_outgoing: true},
      ...fields
    } as any as Message.message & {mid: number};
    manager.setMessageToStorage(storage, message);
    (manager as any).pendingByRandomId[randomId] = {peerId, tempId, storage};
    return message;
  }

  function setup() {
    vi.spyOn(MTProtoMessagePort, 'getInstance').mockReturnValue({invokeVoid: vi.fn()} as any);

    const manager = new AppMessagesManager();
    manager.clear(true);
    const dispatchEvent = vi.fn();
    const processLocalUpdate = vi.fn();
    Object.assign(manager as any, {
      log: logger('MESSAGES', LogTypes.None),
      pendingByRandomId: {},
      pendingTopMsgs: {},
      tempMids: {},
      appMessagesIdsManager: new AppMessagesIdsManager(),
      apiUpdatesManager: {processLocalUpdate},
      appPeersManager: {isChannel: () => false, isBroadcast: () => false, isMonoforum: () => false, isForum: () => false, isBotforum: () => false},
      appChatsManager: {isForum: () => false},
      rootScope: {dispatchEvent}
    });
    vi.spyOn(manager, 'getDialogOnly').mockReturnValue(undefined);
    const handleReleasingMessage = vi.spyOn(manager as any, 'handleReleasingMessage').mockImplementation(() => {});

    const photos = manager.getSearchStorage({peerId, inputFilter: PHOTOS});
    photos.history.first.setEnd(SliceEnd.Both);
    photos.count = 0;

    const scheduled = manager.getScheduledMessagesStorage(peerId);
    const schedule = (randomId: string, groupedId?: string) => {
      const message = putPending(manager, scheduled, randomId, {
        grouped_id: groupedId,
        pFlags: {out: true, is_outgoing: true, is_scheduled: true},
        media: {_: 'messageMediaPhoto', pFlags: {}, photo: {_: 'photo', id: randomId, sizes: []} as any}
      });
      if(groupedId) {
        const album = (manager as any).groupedMessagesStorage[groupedId] ??= (manager as any).createMessageStorage(peerId, 'grouped');
        manager.setMessageToStorage(album, message);
      }

      return message;
    };

    const message = schedule('7');
    return {manager, dispatchEvent, processLocalUpdate, handleReleasingMessage, photos, scheduled, schedule, message, tempId: message.mid};
  }

  describe('a scheduled message', () => {
    test('whose send fails stays in the scheduled list only', () => {
      const {manager, photos, scheduled, tempId, message} = setup();

      (manager as any).onMessagesSendError([message], {type: 'SCHEDULE_TOO_MUCH'});

      expect(scheduled.get(tempId)?.error).toEqual({type: 'SCHEDULE_TOO_MUCH'});
      expect(manager.getHistoryMessagesStorage(peerId).has(tempId)).toBe(false);
      expect([...photos.history.first]).toEqual([]);
    });

    test('whose send is called off leaves the scheduled list, and nothing else is told of it', () => {
      const {manager, dispatchEvent, processLocalUpdate, scheduled, tempId, message} = setup();

      expect(manager.cancelPendingMessage(message.random_id)).toBe(true);

      expect(scheduled.has(tempId)).toBe(false);
      expect(dispatchEvent).toHaveBeenCalledWith('scheduled_delete', {peerId, mids: [tempId]});
      expect(processLocalUpdate).not.toHaveBeenCalled();
    });

    test('of an album whose send is called off leaves it, the album told what is left of it first', () => {
      const {manager, dispatchEvent, scheduled, schedule} = setup();
      const first = schedule('8', '100');
      const second = schedule('9', '100');

      manager.cancelPendingMessage(first.random_id);

      expect(scheduled.has(second.mid)).toBe(true);
      const events = dispatchEvent.mock.calls.filter(([name]) => name === 'grouped_edit' || name === 'scheduled_delete');
      expect(events.map(([name, details]) => [name, details.deletedMids ?? details.mids, details.messages?.map((message: Message.message) => message.mid)])).toEqual([
        ['grouped_edit', [first.mid], [second.mid]],
        ['scheduled_delete', [first.mid], undefined]
      ]);
    });

    test('whose send is called off to be sent again is released once, keeping its media', () => {
      const {manager, handleReleasingMessage, tempId, message} = setup();

      manager.cancelPendingMessage(message.random_id, true);

      expect(handleReleasingMessage.mock.calls.map(([released, , preserveMedia]: any[]) => [released.mid, preserveMedia])).toEqual([[tempId, true]]);
    });

    test('whose send is called off is not put back by its send failing afterwards', () => {
      const {manager, scheduled, tempId, message} = setup();

      manager.cancelPendingMessage(message.random_id);
      manager.toggleError(message, {type: 'UPLOAD_CANCELED'});

      expect(scheduled.has(tempId)).toBe(false);
      expect(manager.getHistoryMessagesStorage(peerId).has(tempId)).toBe(false);
    });
  });

  describe('a message whose send fails', () => {
    test('is marked failed where it is, and not put back once its send is called off', () => {
      const {manager} = setup();
      const history = manager.getHistoryMessagesStorage(peerId);
      const sending = (randomId: string) => putPending(manager, history, randomId, {message: 'hi'});

      const failed = sending('10');
      const calledOff = sending('11');
      vi.spyOn(manager, 'processLocalDeleteMessages').mockImplementation(() => {});
      manager.cancelPendingMessage(calledOff.random_id);
      manager.toggleError(failed, {type: 'SLOWMODE_WAIT_10'});
      manager.toggleError(calledOff, {type: 'SLOWMODE_WAIT_10'});

      expect(history.get(failed.mid)?.error).toEqual({type: 'SLOWMODE_WAIT_10'});
      expect(history.has(calledOff.mid)).toBe(false);
    });
  });
});

test('a scheduled reply loads the message it answers, not the one its namesake in the chat answers, and is told when that is gone', async() => {
  const peerId = (100 as ChatId).toPeerId(true);
  const manager = new AppMessagesManager();
  const reply = (replyTo: number, pFlags = {}) => ({
    _: 'message', id: 10, mid: 10, peerId, pFlags, date: 0, message: '',
    reply_to: {_: 'messageReplyHeader', pFlags: {}, reply_to_msg_id: replyTo}, reply_to_mid: replyTo
  } as any as Message.message);
  const scheduled = reply(3, {is_scheduled: true});
  const namesake = reply(4);
  Object.assign(manager as any, {scheduledMessagesStorage: {}});
  manager.getScheduledMessagesStorage(peerId).set(10, scheduled);
  vi.spyOn(manager, 'getMessageByPeerOrFromLogs').mockReturnValue(namesake);
  vi.spyOn(manager as any, 'getReplyToPeerId').mockReturnValue(peerId);
  vi.spyOn(manager as any, 'isMessageIdUnavailableByChannelCutoff').mockReturnValue(false);
  const modified: Message.message[] = [];
  vi.spyOn(manager as any, 'modifyMessage').mockImplementation((message: any, change: any) => {
    modified.push(message);
    change(message);
  });
  vi.spyOn(manager, 'getHistoryMessagesStorage').mockReturnValue(new Map() as any);
  const reloadMessage = vi.spyOn(manager, 'reloadMessage').mockResolvedValue(undefined as any);

  await manager.fetchMessageReplyTo(scheduled);

  expect(reloadMessage).toHaveBeenCalledWith(peerId, 3);
  expect(modified).toEqual([scheduled]);
  expect((namesake.reply_to as any).reply_to_msg_deleted).toBeUndefined();

  // * one that answers another scheduled message finds it among them, not in the history
  (scheduled.reply_to as any).pFlags.reply_to_scheduled = true;
  const original = {...reply(1, {is_scheduled: true}), id: 3, mid: 3} as Message.message;
  manager.getScheduledMessagesStorage(peerId).set(3, original);
  reloadMessage.mockClear();
  expect(await manager.fetchMessageReplyTo(scheduled)).toBe(original);

  // * and is told when it is not among them any more
  const dispatchMessageEditEvent = vi.spyOn(manager, 'dispatchMessageEditEvent').mockImplementation(() => {});
  delete (scheduled.reply_to as any).reply_to_msg_deleted;
  manager.getScheduledMessagesStorage(peerId).delete(3);
  expect(await manager.fetchMessageReplyTo(scheduled)).toBeUndefined();
  expect((scheduled.reply_to as any).reply_to_msg_deleted).toBe(true);
  expect(dispatchMessageEditEvent).toHaveBeenCalledExactlyOnceWith(scheduled, manager.getScheduledMessagesStorage(peerId).key);
  expect(reloadMessage).not.toHaveBeenCalled();
});
