import '@helpers/peerIdPolyfill';
import MTProtoMessagePort from '@lib/mainWorker/mainMessagePort';
import {AppMessagesManager} from '@appManagers/appMessagesManager';
import {AppPollsManager} from '@appManagers/appPollsManager';
import {AppMessagesIdsManager} from '@appManagers/appMessagesIdsManager';
import RepayRequestHandler from '@appManagers/utils/repayRequestHandler';
import {joinDeepPath} from '@helpers/object/setDeepProperty';
import apiError from '@/tests/helpers/apiError';
import dispatchedEvents from '@/tests/helpers/dispatchedEvents';
import {Message} from '@layer';

const userPeerId = (42 as UserId).toPeerId(false);
const groupPeerId = (77 as ChatId).toPeerId(true);
const TEMP_ID = 0.0001;

function setup() {
  const mirror = vi.fn();
  vi.spyOn(MTProtoMessagePort, 'getInstance').mockReturnValue({invokeVoid: mirror} as any);

  const manager = new AppMessagesManager();
  const processLocalUpdate = vi.fn();
  Object.assign(manager as any, {
    messagesStorageByPeerId: {},
    pendingByRandomId: {},
    pendingTopMsgs: {},
    tempFinalizeCallbacks: {},
    appPeersManager: {isChannel: () => false},
    appMessagesIdsManager: new AppMessagesIdsManager(),
    apiManager: {
      getConfig: vi.fn().mockResolvedValue({forwarded_count_max: 100}),
      invokeApi: vi.fn().mockResolvedValue({_: 'messages.affectedMessages', pts: 2, pts_count: 1})
    },
    apiUpdatesManager: {processLocalUpdate},
    rootScope: {dispatchEvent: vi.fn()}
  });
  vi.spyOn(manager, 'getHistoryStorage').mockImplementation(() => ({history: {delete: vi.fn()}}) as any);
  vi.spyOn(manager as any, 'updateMessageContextForDeletion').mockImplementation(() => {});
  vi.spyOn(manager as any, 'onMessageModification').mockImplementation(() => {});
  const handleReleasingMessage = vi.spyOn(manager as any, 'handleReleasingMessage').mockImplementation(() => {});

  const pend = (peerId: PeerId, randomId: string, tempId = TEMP_ID) => {
    const message = {
      _: 'message',
      id: tempId,
      mid: tempId,
      peerId,
      pFlags: {out: true, is_outgoing: true},
      date: 0,
      message: `to ${peerId}`,
      random_id: randomId,
      pending: true
    } as any as Message.message;
    const storage = manager.getHistoryMessagesStorage(peerId);
    manager.setMessageToStorage(storage, message);
    (manager as any).pendingByRandomId[randomId] = {peerId, tempId, storage};
    return message;
  };

  const deletedFromTab = () => mirror.mock.calls
  .filter(([type, payload]) => type === 'mirror' && payload.name === 'messages' && !('value' in payload))
  .map(([, payload]) => payload.key as string);

  return {manager, processLocalUpdate, handleReleasingMessage, pend, deletedFromTab};
}

function served(peerId: PeerId, id: number) {
  return {_: 'message', id, mid: id, peerId, pFlags: {out: true}, date: 0, message: 'served'} as Message.message;
}

describe('pending messages of two chats with the same temporary id', () => {
  test('each is found in its own chat', () => {
    const {manager, pend} = setup();
    const inGroup = pend(groupPeerId, '2');
    const inUser = pend(userPeerId, '1');

    expect(manager.getMessageByPeer(userPeerId, TEMP_ID)).toBe(inUser);
    expect(manager.getMessageByPeer(groupPeerId, TEMP_ID)).toBe(inGroup);
    expect(manager.reloadMessage(groupPeerId, TEMP_ID)).toBe(inGroup);
    expect(manager.getMessageById(TEMP_ID)).toBeUndefined();
    expect((manager as any).findPeerIdByMids([TEMP_ID])).toBeUndefined();
  });

  test('one whose chat was dropped by a difference too long is not on its way there', () => {
    const {manager, pend} = setup();
    pend(groupPeerId, '1');
    expect(manager.hasOutgoingMessage(groupPeerId)).toBe(true);
    expect(manager.hasOutgoingMessage(userPeerId)).toBe(false);

    (manager as any).messagesStorageByPeerId = {};
    expect(manager.hasOutgoingMessage(groupPeerId)).toBe(false);
  });

  test('with no chat named, one on its way in any of them counts, and one that failed does not', () => {
    const {manager, pend} = setup();
    expect(manager.hasOutgoingMessage()).toBe(false);

    const inGroup = pend(groupPeerId, '1');
    const inUser = pend(userPeerId, '2');
    expect(manager.hasOutgoingMessage()).toBe(true);

    inGroup.error = {type: 'CHAT_WRITE_FORBIDDEN'} as any;
    expect(manager.hasOutgoingMessage()).toBe(true);

    inUser.error = {type: 'CHAT_WRITE_FORBIDDEN'} as any;
    expect(manager.hasOutgoingMessage()).toBe(false);
  });

  test('one called off takes only its own message, and leaves the other where both the worker and the tab find it', () => {
    const {manager, handleReleasingMessage, pend, deletedFromTab} = setup();
    const inUser = pend(userPeerId, '1');
    const inGroup = pend(groupPeerId, '2');

    expect(manager.cancelPendingMessage('1')).toBe(true);

    expect(handleReleasingMessage).toHaveBeenCalledOnce();
    expect(handleReleasingMessage.mock.calls[0][0]).toBe(inUser);
    expect(manager.getMessageByPeer(userPeerId, TEMP_ID)).toBeUndefined();
    expect(manager.getMessageByPeer(groupPeerId, TEMP_ID)).toBe(inGroup);
    expect(deletedFromTab()).toEqual([joinDeepPath(`${userPeerId}_history`, TEMP_ID)]);
  });

  test('a chat flushed takes its own from where the tab reads it, and leaves the other chat\'s', () => {
    const {manager, pend, deletedFromTab} = setup();
    (manager as any).clear(true);
    Object.assign(manager as any, {
      appTranslationsManager: {resetPeerTranslations: vi.fn()},
      dialogsStorage: {flushForumTopicsCache: vi.fn()}
    });
    pend(userPeerId, '1');
    pend(groupPeerId, '2');
    const sent = served(userPeerId, 5);
    manager.setMessageToStorage(manager.getHistoryMessagesStorage(userPeerId), sent);

    manager.flushStoragesByPeerId(userPeerId);

    expect(manager.getMessageByPeer(userPeerId, TEMP_ID)).toBeUndefined();
    expect(manager.getMessageByPeer(groupPeerId, TEMP_ID)).toMatchObject({peerId: groupPeerId});
    expect(deletedFromTab().sort()).toEqual([
      joinDeepPath(`${userPeerId}_history`, TEMP_ID),
      joinDeepPath('0_history', sent.mid)
    ].sort());
  });

  test('one sent is replaced by what the server made of it, and the other stays', () => {
    const {manager, pend} = setup();
    const inGroup = pend(groupPeerId, '2');
    const inUser = pend(userPeerId, '1');

    expect(manager.finalizePendingMessage('2', served(groupPeerId, 5))).toBe(inGroup);

    expect(manager.getMessageByPeer(groupPeerId, TEMP_ID)).toBeUndefined();
    expect(manager.getMessageByPeer(userPeerId, TEMP_ID)).toBe(inUser);
  });

  test('one deleted names its chat to the delete, which cannot find it by its id', async() => {
    const {manager, processLocalUpdate, pend} = setup();
    pend(userPeerId, '1');
    pend(groupPeerId, '2');

    await manager.deleteMessages(groupPeerId, [TEMP_ID]);

    expect(processLocalUpdate).toHaveBeenCalledWith(expect.objectContaining({
      _: 'updateDeleteMessages',
      messages: [TEMP_ID],
      peerId: groupPeerId
    }));
  });

  test('an edit made while one is sent waits for that one only', async() => {
    const {manager, pend} = setup();
    const inUser = pend(userPeerId, '1');
    const inGroup = pend(groupPeerId, '2');
    const editInUser = manager.editMessage(inUser, 'edited in the private chat');
    const editInGroup = manager.editMessage(inGroup, 'edited in the group');
    const edit = vi.spyOn(manager, 'editMessage').mockResolvedValue(undefined);

    manager.cancelPendingMessage('2');
    await expect(editInGroup).rejects.toMatchObject({type: 'UPLOAD_CANCELED'});

    const sent = served(userPeerId, 5);
    manager.finalizePendingMessage('1', sent);
    await editInUser;
    expect(edit).toHaveBeenCalledOnce();
    expect(edit).toHaveBeenCalledWith(sent, 'edited in the private chat', {});
  });
});

describe('messages refused until more is paid for them', () => {
  function refuse(count: number, onScreen = true) {
    const {manager, processLocalUpdate, pend} = setup();
    const {rootScope} = manager as any;
    const dropMessages = (mids: number[]) => (manager as any).handleDeletedMessages(userPeerId, manager.getHistoryMessagesStorage(userPeerId), mids);
    Object.assign(manager as any, {appTranslationsManager: {resetMessageTranslations: vi.fn()}});
    Object.assign((manager as any).appPeersManager, {isBotforum: () => false, isForum: () => false, isMonoforum: () => false});
    processLocalUpdate.mockImplementation((update) => dropMessages(update.messages));
    const repay = new RepayRequestHandler({rootScope, apiUpdatesManager: {releaseReservedStars: vi.fn()} as any});
    (manager as any).repayRequestHandler = repay;

    const messages = Array.from({length: count}, (_, idx) => pend(userPeerId, '' + (idx + 1), TEMP_ID * (idx + 1)));
    const repayCallback = vi.fn(() => messages.forEach(({random_id}) => manager.cancelPendingMessage(random_id)));
    const error = RepayRequestHandler.attachInvokeArgsToError(apiError('ALLOW_PAYMENT_REQUIRED_20', 403), ['messages.sendMessage', {} as any]);
    const repayRequest = repay.tryRegisterRequest({error, messageCount: count, repayCallback})!;
    if(onScreen) messages.forEach((message) => Object.assign(message, {error, repayRequest}));

    return {
      repayCallback,
      deleteMessage: (idx: number) => manager.deleteMessages(userPeerId, [messages[idx].mid!]),
      payAgain: () => manager.confirmRepayRequest(repayRequest.id, {starsAmount: 20, canUndo: false}),
      clearHistory: () => {
        (manager as any).cancelRepayRequestsOfPeer(userPeerId);
        messages.forEach(({mid}) => manager.getHistoryMessagesStorage(userPeerId).delete(mid!));
      },
      clearDays: () => dropMessages(messages.map(({mid}) => mid!)),
      ended: () => dispatchedEvents(rootScope.dispatchEvent, 'fulfill_repaid_message')
    };
  }

  test('one deleted is not sent and paid for any more', async() => {
    const {repayCallback, deleteMessage, payAgain, ended} = refuse(1);

    await deleteMessage(0);

    expect(ended()).toEqual([{requestId: 1}]);
    expect(payAgain()).toBe(0);
    expect(repayCallback).not.toHaveBeenCalled();
  });

  test('those sent together can be paid for while one of them is left', async() => {
    const {deleteMessage, payAgain, ended} = refuse(2);

    await deleteMessage(0);
    expect(ended()).toEqual([]);

    await deleteMessage(1);
    expect(ended()).toEqual([{requestId: 1}]);
    expect(payAgain()).toBe(0);
  });

  test('sent with no message on screen, as a game, they are paid for as they were refused', () => {
    const {repayCallback, payAgain} = refuse(1, false);

    expect(payAgain()).toBeGreaterThan(0);
    expect(repayCallback).toHaveBeenCalledOnce();
  });

  test.each(['clearHistory', 'clearDays'] as const)('cleared with the history, whole or by date (%s), they are not sent', (clear) => {
    const refused = refuse(2);
    const {repayCallback, payAgain} = refused;

    refused[clear]();
    expect(payAgain()).toBe(0);
    expect(repayCallback).not.toHaveBeenCalled();
  });

  test('paid for, they go again once, though the refused ones are taken away', () => {
    const {repayCallback, payAgain, ended} = refuse(2);

    expect(payAgain()).toBeGreaterThan(0);
    expect(repayCallback).toHaveBeenCalledOnce();
    expect(ended()).toEqual([{requestId: 1}]);
  });
});

describe('a send waiting for its message in a supergroup', () => {
  const groupId = 50 as ChatId, channelId = 60 as ChatId;
  const supergroupPeerId = groupId.toPeerId(true), channelPeerId = channelId.toPeerId(true);

  function sendWaiting() {
    const context = setup();
    const {manager, pend} = context;
    Object.assign(manager as any, {
      appPeersManager: {isChannel: (peerId: PeerId) => peerId === supergroupPeerId || peerId === channelPeerId}
    });
    vi.spyOn(manager as any, 'adoptStreamedMessageDraft').mockImplementation(() => {});
    const pending = pend(supergroupPeerId, '3');
    (manager as any).onUpdateMessageId({_: 'updateMessageID', id: 31, random_id: '3'});

    const ids = (manager as any).appMessagesIdsManager;
    const mid = ids.generateMessageId(31, groupId);
    expect(ids.generateMessageId(31, channelId)).toBe(mid);
    const message = (peerId: PeerId) => ({...served(peerId, 31), mid});
    return {...context, pending, message};
  }

  test('is not finished by the message with its id in another channel', () => {
    const {manager, message} = sendWaiting();

    expect((manager as any).checkPendingMessage(message(channelPeerId))).toBeUndefined();
    expect(manager.getMessageByPeer(supergroupPeerId, TEMP_ID)).toMatchObject({pending: true});
  });

  test('is finished by its own message, after the other channel\'s came', () => {
    const {manager, pending, message} = sendWaiting();

    (manager as any).checkPendingMessage(message(channelPeerId));
    expect((manager as any).checkPendingMessage(message(supergroupPeerId))).toBe(pending);
    expect(manager.getMessageByPeer(supergroupPeerId, TEMP_ID)).toBeUndefined();
  });
});

test.each([['with', true], ['without', false]])('a message sent at once that the server has scheduled itself leaves the chat, %s the scheduled ones loaded', (_, isLoaded) => {
  const {manager, processLocalUpdate, pend} = setup();
  const dispatchEvent = vi.fn();
  Object.assign(manager as any, {
    rootScope: {dispatchEvent},
    pendingByMessageId: {},
    scheduledMessagesStorage: isLoaded ? {[groupPeerId]: (manager as any).createMessageStorage(groupPeerId, 'scheduled')} : {},
    appPeersManager: {getPeerId: () => groupPeerId, isChannel: () => true}
  });
  vi.spyOn(manager as any, 'adoptStreamedMessageDraft').mockImplementation(() => {});
  vi.spyOn(manager, 'saveMessages').mockImplementation(([message]: any[], {storage}: any) => {
    Object.assign(message, {mid: (manager as any).appMessagesIdsManager.generateMessageId(message.id, 77), peerId: groupPeerId});
    storage.set(message.mid, message);
    return [message];
  });
  pend(groupPeerId, '1');
  (manager as any).pendingByRandomId['1'].threadId = 7;

  (manager as any).onUpdateMessageId({_: 'updateMessageID', id: 5, random_id: '1'});
  const message = {_: 'message', id: 5, peer_id: {_: 'peerChannel', channel_id: 77}, pFlags: {out: true, video_processing_pending: true}, date: 0, message: ''};
  (manager as any).onUpdateNewScheduledMessage({_: 'updateNewScheduledMessage', message});

  expect(manager.getMessageByPeer(groupPeerId, TEMP_ID)).toBeUndefined();
  expect((manager as any).pendingByRandomId).toEqual({});
  expect(processLocalUpdate).toHaveBeenCalledWith(expect.objectContaining({_: 'updateDeleteChannelMessages', messages: [TEMP_ID]}));
  expect(dispatchEvent).toHaveBeenCalledWith('sent_to_scheduled', {peerId: groupPeerId, threadId: 7, isVideoProcessing: true});
  const names = dispatchEvent.mock.calls.map(([name]) => name);
  expect(names).not.toContain('message_sent');
  expect(names.includes('scheduled_new')).toBe(isLoaded);
});

test.each([
  ['a poll forwarded is still known: it is the same poll', 'sent', ['sent']],
  ['a new poll is known by the id the server gave it only', 'temp', ['sent']]
])('once a copy is sent, %s', (_, pendingPollId, known) => {
  const {manager, pend, handleReleasingMessage} = setup();
  handleReleasingMessage.mockRestore();
  for(const method of ['getMessageReferenceContext', 'releaseTemporaryMediaCache', 'invalidateRichMessage']) {
    vi.spyOn(manager as any, method).mockImplementation(() => {});
  }

  const polls = new AppPollsManager();
  for(const method of ['indexPollWebPages', 'unindexPollWebPages']) {
    vi.spyOn(polls as any, method).mockImplementation(() => {});
  }
  Object.assign(manager as any, {appPollsManager: polls});

  const withPoll = (message: Message.message, id: string) => {
    const poll = polls.polls[id] ??= {_: 'poll', id, pFlags: {}, answers: []} as any;
    polls.results[id] ??= {_: 'pollResults', pFlags: {}} as any;
    message.media = {_: 'messageMediaPoll', poll, results: polls.results[id]};
    polls.updatePollToMessage(message, true);
    return message;
  };

  withPoll(pend(groupPeerId, '4'), pendingPollId);
  const sent = withPoll(served(groupPeerId, 6), 'sent');
  manager.finalizePendingMessageCallbacks(manager.getHistoryMessagesStorage(groupPeerId), TEMP_ID, sent);

  expect(Object.keys(polls.polls)).toEqual(known);
  expect(Object.keys(polls.results)).toEqual(known);
});
