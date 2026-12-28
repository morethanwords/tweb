import '@helpers/peerIdPolyfill';
import deferredPromise from '@helpers/cancellablePromise';
import pause from '@helpers/schedulers/pause';
import collectUnhandledRejections from '@/tests/helpers/collectUnhandledRejections';
import type {Message} from '@layer';
import {makeFileSendingManager, peerId} from '@/tests/helpers/messageSending';

const SENT_AT = 1000;

function setup(typed: () => unknown = () => undefined) {
  const upload = Object.assign(deferredPromise<any>(), {addNotifyListener: vi.fn()});
  const pendingByRandomId: {[randomId: string]: any} = {};
  const {manager, invokeApi} = makeFileSendingManager(() => upload, pendingByRandomId);
  Object.assign(manager as any, {appDraftsManager: {getDraft: typed}, timeManager: {getServerTime: () => SENT_AT}});
  vi.spyOn(manager, 'makeDocumentAndMetaForSendingFile').mockReturnValue({
    document: {_: 'document', id: '1', mime_type: 'text/plain', attributes: []},
    apiFileName: 'a.txt',
    fileType: 'text/plain',
    attachType: 'document',
    attributes: []
  } as any);
  vi.spyOn(manager, 'beforeMessageSending').mockImplementation((message) => {
    pendingByRandomId[message.random_id!] = {peerId, tempId: message.mid};
    void message.send?.(); // * a payment that can be undone has the queue send it
    return undefined;
  });
  const cancelPendingMessage = vi.spyOn(manager, 'cancelPendingMessage').mockImplementation((randomId) => {
    if(randomId !== undefined) delete pendingByRandomId[randomId];
    return true;
  });
  const onMessagesSendError = vi.spyOn(manager as any, 'onMessagesSendError');

  return {manager, invokeApi, upload, cancelPendingMessage, onMessagesSendError};
}

test('a message that failed holds back no next one in slow mode, one on its way does', () => {
  const {manager} = setup();
  const message = {} as {error?: object};
  Object.assign(manager as any, {pendingByRandomId: {'1': {peerId, tempId: 1, storage: {}}}});
  vi.spyOn(manager, 'getMessageFromStorage').mockReturnValue(message as any);
  expect(manager.hasOutgoingMessage(peerId)).toBe(true);
  message.error = {type: 'FILE_PART_INVALID'};
  expect(manager.hasOutgoingMessage(peerId)).toBe(false);
});

test('a lock waits for what is on its way till the server has answered for all of it', async() => {
  vi.useFakeTimers();
  onTestFinished(() => void vi.useRealTimers());
  const {manager} = setup();
  const pendingByRandomId: {[randomId: string]: object} = {'1': {peerId, tempId: 1, storage: {}}, '2': {peerId: peerId + 1, tempId: 2, storage: {}}};
  const pendingAfterMsgs: {[peerId: PeerId]: object} = {[peerId]: {messageId: 'a game'}, [peerId + 1]: {}}; // * the latter a paid forward undone
  const refused = {} as {error?: object};
  const appReactionsManager = {paidReactionsUnanswered: 1};
  Object.assign(manager as any, {pendingByRandomId, pendingAfterMsgs, appReactionsManager});
  vi.spyOn(manager, 'getMessageFromStorage').mockImplementation((_, mid) => (mid === 2 ? refused : {}) as any);
  const whenSent = vi.fn();
  void manager.whenSent().then(whenSent);

  for(const answer of [
    () => delete pendingByRandomId['1'],
    () => refused.error = {type: 'CHAT_WRITE_FORBIDDEN'},
    () => delete pendingAfterMsgs[peerId],
    () => appReactionsManager.paidReactionsUnanswered = 0
  ]) {
    await vi.advanceTimersByTimeAsync(1000);
    expect(whenSent).not.toHaveBeenCalled();
    answer();
  }

  await vi.advanceTimersByTimeAsync(1000);
  expect(whenSent).toHaveBeenCalledOnce();
});

describe('a file whose upload stops', () => {
  async function stop(type: string, before?: (message: Message.message) => void) {
    const {manager, upload, cancelPendingMessage, onMessagesSendError} = setup();
    const unhandled = await collectUnhandledRejections(async() => {
      const {message} = await manager.sendFile({peerId, file: new File(['x'], 'a.txt')}) as {message: Message.message};
      before?.(message);
      upload.reject({type});
      await pause(0);
    });
    expect(unhandled.every((reason) => reason?.type === type)).toBe(true);
    return {cancelPendingMessage, errors: onMessagesSendError.mock.calls.map(([, error]) => error).filter(Boolean)};
  }

  test('cancelled: its message is called off and nothing marks it failed after that', async() => {
    const {cancelPendingMessage, errors} = await stop('UPLOAD_CANCELED');
    expect(cancelPendingMessage).toHaveBeenCalledWith('1');
    expect(errors).toEqual([]);
  });

  test('failed: its message stays, marked failed', async() => {
    const {cancelPendingMessage, errors} = await stop('FILE_PART_INVALID');
    expect(cancelPendingMessage).not.toHaveBeenCalled();
    expect(errors).toEqual([{type: 'FILE_PART_INVALID'}]);
  });

  test('cancelled because another file of its paid album failed: their message stays', async() => {
    const {cancelPendingMessage} = await stop('UPLOAD_CANCELED', (message) => {
      message.uploadingFileName = ['a', 'b'];
      message.error = {type: 'FILE_PART_INVALID'} as any;
    });
    expect(cancelPendingMessage).not.toHaveBeenCalled();
  });

  test('cancelled by the person after another file of its free album failed: its own message is called off', async() => {
    const {cancelPendingMessage} = await stop('UPLOAD_CANCELED', (message) => {
      message.uploadingFileName = ['a'];
      message.error = {type: 'FILE_PART_INVALID'} as any;
    });
    expect(cancelPendingMessage).toHaveBeenCalledWith('1');
  });
});

describe('the stars held for a file that is not sent are let go', () => {
  const confirmedPaymentResult = {reservationId: 'held', starsAmount: 100, canUndo: true};
  const released = (manager: ReturnType<typeof setup>['manager']) => (manager as any).apiUpdatesManager.releaseReservedStars.mock.calls;

  test.each(['UPLOAD_CANCELED', 'FILE_PART_INVALID'])('its upload stopped by %s', async(type) => {
    const {manager, upload} = setup();
    await collectUnhandledRejections(async() => {
      await manager.sendFile({peerId, file: new File(['x'], 'a.txt'), confirmedPaymentResult});
      manager.sendQueuedPaidMessages(peerId);
      upload.reject({type});
      await pause(0);
    });
    expect(released(manager)).toEqual([['held', 100]]);
  });

  test('a photo refused for its dimensions', async() => {
    const {manager, invokeApi, upload, onMessagesSendError} = setup();
    vi.mocked(manager.makeDocumentAndMetaForSendingFile).mockReturnValue({
      photo: {_: 'photo', id: '1', sizes: []},
      apiFileName: 'a.jpg',
      fileType: 'image/jpeg',
      attachType: 'photo',
      attributes: []
    } as any);
    const error = {type: 'PHOTO_INVALID_DIMENSIONS'};
    invokeApi.mockRejectedValue(error);

    await collectUnhandledRejections(async() => {
      await manager.sendFile({peerId, file: new File(['x'], 'a.jpg'), isMedia: true, confirmedPaymentResult});
      manager.sendQueuedPaidMessages(peerId);
      upload.resolve({_: 'inputFile', id: '1', parts: 1, name: 'a.jpg', md5_checksum: ''});
      await pause(0);
    });
    expect(onMessagesSendError).toHaveBeenCalledWith(expect.anything(), error, undefined);
    expect(released(manager)).toEqual([['held', 100]]);
  });
});

describe('a file sent with the draft cleared', () => {
  test.each([
    ['asks the server to clear it when nothing was typed since', undefined, true],
    ['leaves the draft typed while it uploaded', {_: 'draftMessage', message: 'next', date: SENT_AT, pFlags: {}}, false],
    ['clears the older one a reload of the chats brought back', {_: 'draftMessage', message: 'old', date: SENT_AT - 60, pFlags: {}}, true]
  ])('%s', async(_name, typed, clears) => {
    let draft: unknown = undefined;
    const {manager, invokeApi, upload} = setup(() => draft);

    await manager.sendFile({peerId, file: new File(['x'], 'a.txt'), clearDraft: true});
    draft = typed;
    upload.resolve({_: 'inputFile', id: '1', parts: 1, name: 'a.txt', md5_checksum: ''});
    await vi.waitFor(() => expect(invokeApi).toHaveBeenCalledWith('messages.sendMedia', expect.anything()));

    const [, params] = invokeApi.mock.calls.find(([method]) => method === 'messages.sendMedia')!;
    expect(!!params.clear_draft).toBe(clears);
  });

  test('looks for one typed since in the topic made for it meanwhile', async() => {
    const getDraft = vi.fn();
    const {manager, invokeApi, upload} = setup();
    Object.assign((manager as any).appDraftsManager, {getDraft});
    const options: Parameters<typeof manager.sendFile>[0] = {peerId, file: new File(['x'], 'a.txt'), clearDraft: true};

    await manager.sendFile(options);
    options.threadId = 7; // * as `checkSendOptions` does once the topic is there
    upload.resolve({_: 'inputFile', id: '1', parts: 1, name: 'a.txt', md5_checksum: ''});
    await vi.waitFor(() => expect(invokeApi).toHaveBeenCalledWith('messages.sendMedia', expect.anything()));
    expect(getDraft).toHaveBeenLastCalledWith(peerId, 7);
  });
});
