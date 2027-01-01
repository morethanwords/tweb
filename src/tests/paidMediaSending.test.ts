import '@helpers/peerIdPolyfill';
import {makeMediaSize} from '@helpers/mediaSize';
import noop from '@helpers/noop';
import pause from '@helpers/schedulers/pause';
import {AppMessagesManager} from '@appManagers/appMessagesManager';
import {AppPollsManager} from '@appManagers/appPollsManager';
import type {ConfirmedPaymentResult} from '@components/chat/paidMessagesInterceptor';
import type {InputFile, InputMedia, Message, Photo} from '@layer';
import deferred from '@/tests/helpers/deferred';
import {makeFileSendingManager, makeUpdates, peerId as videoPeerId} from '@/tests/helpers/messageSending';
import makePhoto from '@/tests/mocks/photo';

describe('sending an album', () => {
  const peerId = (-77 as ChatId).toPeerId(true);

  function setup() {
    const manager = new AppMessagesManager();
    let nextId = 1;
    const made: Message.message[] = [];
    const cancelDownload = vi.fn();
    const sendFile = vi.spyOn(manager, 'sendFile').mockImplementation(async(options: any) => {
      // * sendFile checks the send options before it makes the message. Not a timer: on a busy machine three in a row outlast the tests' wait
      await Promise.resolve();
      const message = options.groupedMessage || {
        _: 'message',
        id: nextId,
        mid: nextId++,
        peerId,
        pFlags: {is_outgoing: true},
        date: 0,
        message: '',
        random_id: '' + nextId
      } as Message.message;
      if(!options.groupedMessage) made.push(message);
      return {message, send: () => new Promise(noop), uploadingFileName: 'file' + made.length} as any;
    });

    Object.assign(manager as any, {
      log: Object.assign(vi.fn(), {bindPrefix: () => Object.assign(vi.fn(), {error: vi.fn()})}),
      appPeersManager: {
        getPeerMigratedTo: (): PeerId | undefined => undefined,
        getInputPeerById: () => ({_: 'inputPeerChannel', channel_id: 77, access_hash: '0'})
      },
      apiFileManager: {cancelDownload},
      mediaTempMap: {}
    });
    vi.spyOn(manager as any, 'getEphemeralSendContext').mockReturnValue(undefined);
    vi.spyOn(manager as any, 'checkSendOptions').mockResolvedValue(undefined);
    vi.spyOn(manager as any, 'generateOutgoingPaidMedia').mockReturnValue({_: 'messageMediaPaidMedia'});

    return {manager, sendFile, made, cancelDownload};
  }

  const files = (count: number) => Array.from({length: count}, () => ({file: new Blob(['x'])} as any));

  test('a paid album makes one message, and its other files go into it', async() => {
    const {manager, sendFile, made} = setup();

    void manager.sendGrouped({peerId, stars: 10, sendFileDetails: files(3)});
    await pause(10);

    expect(sendFile).toHaveBeenCalledTimes(3);
    expect(made).toHaveLength(1);
    expect(sendFile.mock.calls.map(([options]) => options.groupedMessage)).toEqual([undefined, made[0], made[0]]);
  });

  test('a free album still makes a message for each file', async() => {
    const {manager, sendFile, made} = setup();

    void manager.sendGrouped({peerId, sendFileDetails: files(3)});
    await pause(10);

    expect(sendFile).toHaveBeenCalledTimes(3);
    expect(made.map((message) => message.mid)).toEqual([1, 2, 3]);
  });

  test('leaves the caption\'s entities as they came, to send it again with', async() => {
    const {manager} = setup();
    const entities = [{_: 'messageEntitySpoiler' as const, offset: 13, length: 6}];
    void manager.sendGrouped({peerId, sendFileDetails: files(2), caption: '**bold** and secret', entities});
    await pause(10);
    expect(entities).toEqual([{_: 'messageEntitySpoiler', offset: 13, length: 6}]);
  });

  test('an album to a chat that charges for messages is sent when the time to undo is over, its uploads still on their way', async() => {
    const {manager, sendFile} = setup();
    const {promise: uploaded, resolve: finishUploads} = deferred<void>();
    sendFile.mockImplementation(async() => {
      await Promise.resolve();
      const message = {_: 'message', id: 1, mid: 1, peerId, pFlags: {is_outgoing: true}, date: 0, message: '', random_id: '1'};
      return {message, send: () => uploaded.then(() => ({_: 'inputMediaUploadedPhoto'})), uploadingFileName: 'file'} as any;
    });
    const invokeApi = vi.fn((method: string) => method === 'messages.uploadMedia' ?
      Promise.resolve({_: 'messageMediaEmpty'}) :
      new Promise(noop));
    const cancelPendingMessage = vi.spyOn(manager, 'cancelPendingMessage').mockImplementation(noop as any);
    Object.assign(manager as any, {
      apiManager: {invokeApi},
      setTyping: noop,
      sendSmthLazyLoadQueue: {push: ({load}: {load: () => void}) => load()}
    });

    vi.useFakeTimers();
    try {
      void manager.sendGrouped({
        peerId,
        sendFileDetails: files(2),
        confirmedPaymentResult: {starsAmount: 5, canUndo: true}
      });
      await vi.advanceTimersByTimeAsync(0);

      manager.sendQueuedPaidMessages(peerId);
      await vi.advanceTimersByTimeAsync(1_000);
      finishUploads();
      await vi.advanceTimersByTimeAsync(10_000);

      expect(invokeApi.mock.calls.map(([method]) => method)).toContain('messages.sendMultiMedia');
      expect(cancelPendingMessage).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  test('an album to a chat that charges for messages, undone before its uploads are done, is never sent, and its uploads stop', async() => {
    const {manager, cancelDownload} = setup();
    const invokeApi = vi.fn(() => new Promise(noop));
    const cancelPendingMessage = vi.spyOn(manager, 'cancelPendingMessage').mockImplementation(noop as any);
    Object.assign(manager as any, {apiManager: {invokeApi}});

    void manager.sendGrouped({
      peerId,
      sendFileDetails: files(2),
      confirmedPaymentResult: {starsAmount: 5, canUndo: true}
    });
    await pause(10);

    manager.cancelQueuedPaidMessages(peerId);
    expect(cancelPendingMessage).toHaveBeenCalledTimes(2);
    expect(cancelDownload.mock.calls).toEqual([['file1'], ['file2']]);
  });

  test('an album to a chat that charges for messages, undone while it uploads, does not come back as failed when an upload fails', async() => {
    const {manager, sendFile} = setup();
    const {promise: uploaded, reject: failUpload} = deferred<void>();
    const message = {_: 'message', id: 1, mid: 1, peerId, pFlags: {is_outgoing: true}, date: 0, message: '', random_id: '1'};
    sendFile.mockImplementation(async() => {
      await Promise.resolve();
      return {message, send: () => uploaded, uploadingFileName: 'file'} as any;
    });
    const pendingByRandomId: Record<string, object> = {[message.random_id]: {}};
    vi.spyOn(manager, 'cancelPendingMessage').mockImplementation(((randomId: string) => {
      delete pendingByRandomId[randomId];
    }) as any);
    const onMessagesSendError = vi.spyOn(manager as any, 'onMessagesSendError').mockImplementation(noop);
    Object.assign(manager as any, {
      pendingByRandomId,
      apiManager: {invokeApi: vi.fn(() => new Promise(noop))},
      rootScope: {dispatchEvent: vi.fn()}
    });

    manager.sendGrouped({
      peerId,
      sendFileDetails: files(2),
      confirmedPaymentResult: {starsAmount: 5, canUndo: true}
    }).catch(noop);
    await pause(10);

    manager.cancelQueuedPaidMessages(peerId);
    failUpload({type: 'FILE_PART_INVALID'});
    await pause(10);

    expect(onMessagesSendError).not.toHaveBeenCalled();
  });

  test('two paid albums sent at once keep their files\' ids each in one run', async() => {
    const {manager, sendFile} = setup();
    const first = (manager as any).mediaTempId as number;

    void manager.sendGrouped({peerId, stars: 10, sendFileDetails: files(3)});
    void manager.sendGrouped({peerId, stars: 20, sendFileDetails: files(2)});
    await pause(10);

    const idsOf = (stars: number) => sendFile.mock.calls
    .filter(([options]) => options.stars === stars)
    .map(([options]) => options.mediaTempId);
    expect(idsOf(10)).toEqual([first, first + 1, first + 2]);
    expect(idsOf(20)).toEqual([first + 3, first + 4]);
  });
});

describe('a paid file that can be undone', () => {
  const peerId = (42 as UserId).toPeerId(false);

  function sendFile(clearDraft: boolean, canUndo: boolean) {
    const manager = new AppMessagesManager();
    const clearDraftSpy = vi.fn();
    const queued: string[] = [];
    const message = {_: 'message', id: 1, mid: 1, peerId, pFlags: {is_outgoing: true}, date: 0, message: '', random_id: '1'};
    Object.assign(manager as any, {
      log: Object.assign(vi.fn(), {error: vi.fn()}),
      appPeersManager: {
        getPeerMigratedTo: (): PeerId | undefined => undefined,
        getInputPeerById: () => ({_: 'inputPeerUser', user_id: 42, access_hash: '0'})
      },
      appDocsManager: {getDoc: (): undefined => undefined},
      appDraftsManager: {clearDraft: clearDraftSpy},
      timeManager: {getServerTime: () => 0},
      paidMessagesQueue: {add: () => queued.push('queued')},
      apiManager: {invokeApi: vi.fn(() => new Promise(noop))},
      apiFileManager: {invokeApiWithReference: vi.fn(() => new Promise(noop))},
      setTyping: () => Promise.resolve()
    });
    vi.spyOn(manager as any, 'getEphemeralSendContext').mockReturnValue(undefined);
    vi.spyOn(manager as any, 'checkSendOptions').mockResolvedValue(undefined);
    vi.spyOn(manager as any, 'generateOutgoingMessage').mockReturnValue(message);
    vi.spyOn(manager as any, 'beforeMessageSending').mockImplementation(noop);
    vi.spyOn(manager as any, 'getInputEntities').mockReturnValue(undefined);
    vi.spyOn(manager as any, 'makeDocumentAndMetaForSendingFile').mockReturnValue({attachType: 'voice'});

    void manager.sendFile({
      peerId,
      file: {_: 'document', id: '1', access_hash: '0', file_reference: new Uint8Array()} as any,
      isVoiceMessage: true,
      isMedia: true,
      clearDraft,
      confirmedPaymentResult: {starsAmount: 5, canUndo}
    } as any);

    return {clearDraftSpy, queued};
  }

  test('clears the draft kept here as it is queued, not when it goes', async() => {
    const {clearDraftSpy, queued} = sendFile(true, true);
    await pause(10);
    expect(queued).toEqual(['queued']);
    expect(clearDraftSpy).toHaveBeenCalledTimes(1);
    expect(clearDraftSpy).toHaveBeenCalledWith(expect.objectContaining({peerId}));
  });

  test('one sent without clearing the draft leaves it', async() => {
    const {clearDraftSpy, queued} = sendFile(false, true);
    await pause(10);
    expect(queued).toEqual(['queued']);
    expect(clearDraftSpy).not.toHaveBeenCalled();
  });
});

describe('a video with a thumbnail and a cover', () => {
  const COVER = makePhoto(9);

  function setup() {
    const uploaded: InputFile.inputFile[] = [];
    const upload = vi.fn(({file}: {file: Blob}) => {
      const inputFile: InputFile.inputFile = {_: 'inputFile', id: uploaded.length, parts: 1, name: file.type, md5_checksum: ''};
      uploaded.push(inputFile);
      return Object.assign(Promise.resolve(inputFile), {addNotifyListener: vi.fn()});
    });

    const {manager, invokeApi} = makeFileSendingManager(upload);
    invokeApi.mockImplementation(async(method: string) => {
      return method === 'messages.uploadMedia' ? {_: 'messageMediaPhoto', pFlags: {}, photo: COVER} : makeUpdates();
    });

    Object.assign(manager as any, {appPhotosManager: {savePhoto: (photo: Photo.photo) => photo}});
    vi.spyOn(manager as any, 'generateOutgoingPaidMedia').mockReturnValue({_: 'messageMediaPaidMedia'});
    vi.spyOn(manager, 'makeDocumentAndMetaForSendingFile').mockReturnValue({
      document: {_: 'document', id: '1', mime_type: 'video/mp4', attributes: []},
      apiFileName: 'video.mp4',
      fileType: 'video/mp4',
      attachType: 'video',
      actionName: 'sendMessageUploadVideoAction',
      attributes: []
    } as any);
    vi.spyOn(manager as any, 'sendUploadAction').mockImplementation(noop);

    return {manager, invokeApi, uploaded};
  }

  async function sendVideo(manager: ReturnType<typeof setup>['manager'], stars?: number) {
    await manager.sendFile({
      peerId: videoPeerId,
      file: new File(['video'], 'video.mp4', {type: 'video/mp4'}),
      isMedia: true,
      stars,
      thumb: {blob: new Blob(['cover'], {type: 'image/jpeg'}), size: makeMediaSize(320, 240), isCover: true}
    });
  }

  async function getSentMedia(invokeApi: ReturnType<typeof setup>['invokeApi']) {
    await vi.waitFor(() => expect(invokeApi).toHaveBeenCalledWith('messages.sendMedia', expect.anything()));
    return invokeApi.mock.calls.find(([method]) => method === 'messages.sendMedia')![1].media as InputMedia;
  }

  test('sent for Stars, carries both in the paid media\'s document', async() => {
    const {manager, invokeApi, uploaded} = setup();

    await sendVideo(manager, 10);

    const media = await getSentMedia(invokeApi) as InputMedia.inputMediaPaidMedia;
    expect(media._).toBe('inputMediaPaidMedia');
    expect(media).not.toHaveProperty('thumb');
    expect(media).not.toHaveProperty('video_cover');
    const [thumbFile] = uploaded.filter((file) => file.name === 'image/jpeg');
    expect(media.extended_media[0]).toMatchObject({
      _: 'inputMediaUploadedDocument',
      thumb: thumbFile,
      video_cover: {_: 'inputPhoto', id: COVER.id}
    });
  });

  test('sent for free, carries both as before', async() => {
    const {manager, invokeApi} = setup();

    await sendVideo(manager);

    const media = await getSentMedia(invokeApi);
    expect(media).toMatchObject({
      _: 'inputMediaUploadedDocument',
      thumb: {_: 'inputFile'},
      video_cover: {_: 'inputPhoto', id: COVER.id}
    });
  });
});

describe('A paid poll', () => {
  const peerId = (42 as UserId).toPeerId(false);
  const payload = {pollOptions: [] as object[]};

  function makePolls(appMessagesManager: object) {
    const polls = new AppPollsManager() as any;
    Object.assign(polls, {
      appPeersManager: {getPeerMigratedTo: (): PeerId | undefined => undefined},
      appMessagesManager: {
        stripEphemeralReply: vi.fn(),
        checkSendOptions: vi.fn(),
        releaseTemporaryMediaCache: vi.fn(),
        ...appMessagesManager
      },
      startUploadingAllPollMedia: (): object => ({pollOptions: new Map()}),
      parseAllPollMarkdown: (): object => ({description: {text: '', entities: []}}),
      makePollMedia: (): object => ({messageMedia: {_: 'messageMediaPoll', poll: {id: '1'}}})
    });
    return polls;
  }

  it('that can be undone waits for its undo like any paid message', async() => {
    const payment: ConfirmedPaymentResult = {starsAmount: 100, canUndo: true};
    const message = {_: 'message', mid: 1, random_id: '1'};
    const beforeMessageSending = vi.fn();
    const polls = makePolls({generateOutgoingMessage: () => message, beforeMessageSending});

    await polls.sendPollMessage({peerId, confirmedPaymentResult: payment}, payload);

    expect(beforeMessageSending.mock.calls.map(([sent, options]) => [sent === message, options.confirmedPaymentResult])).toEqual([[true, payment]]);
  });

  it('paid for again after its price went up leaves one message in the chat, not the refused one too', async() => {
    const inChat = new Set<string>();
    const tryRegisterRequest = vi.fn();
    const cancelPendingMessage = vi.fn((randomId: string, _keepsMedia?: boolean) => inChat.delete(randomId));
    let nextId = 1;
    const polls = makePolls({
      generateOutgoingMessage: () => ({_: 'message', mid: nextId, random_id: '' + nextId++}),
      beforeMessageSending: (message: Message.message) => {
        inChat.add(message.random_id!);
        void message.send!();
      },
      cancelPendingMessage,
      repayRequestHandler: {tryRegisterRequest},
      toggleError: vi.fn()
    });
    polls.invokeSendPoll = vi.fn().mockRejectedValueOnce({code: 403, type: 'ALLOW_PAYMENT_REQUIRED_20'}).mockResolvedValue(undefined);

    await polls.sendPollMessage({peerId, confirmedPaymentResult: {starsAmount: 10, canUndo: false}}, payload);
    await pause(0);
    expect([...inChat]).toEqual(['1']);

    tryRegisterRequest.mock.calls[0][0].repayCallback({confirmedPaymentResult: {starsAmount: 20, canUndo: false}});
    await pause(0);

    expect(polls.invokeSendPoll).toHaveBeenCalledTimes(2);
    expect([...inChat]).toEqual(['2']);
    expect(cancelPendingMessage).toHaveBeenCalledExactlyOnceWith('1', true);
  });
});
