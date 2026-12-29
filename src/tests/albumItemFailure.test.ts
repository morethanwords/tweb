import '@helpers/peerIdPolyfill';
import {AppMessagesManager} from '@appManagers/appMessagesManager';
import {Message} from '@layer';
import pause from '@helpers/schedulers/pause';
import {answerSending} from '@/tests/helpers/messageSending';

const peerId = (-77 as ChatId).toPeerId(true);

type Call = {method: string, params: any};

function setup(fail: {upload?: number[], cancel?: number[], uploadMedia?: number[], slow?: number[]}, cover?: object) {
  const manager = new AppMessagesManager();
  const messages: Message.message[] = [];
  vi.spyOn(manager, 'sendFile').mockImplementation(async() => {
    const idx = messages.length;
    const message = {
      _: 'message',
      id: idx + 1,
      mid: idx + 1,
      peerId,
      pFlags: {is_outgoing: true},
      date: 0,
      message: '',
      random_id: 'r' + idx
    } as Message.message;
    messages.push(message);
    // * pending until it is sent or its send is called off, as the real sendFile makes it (beforeMessageSending)
    ((manager as any).pendingByRandomId ??= {})[message.random_id!] = {};
    const send = async() => {
      if(fail.slow?.includes(idx)) await pause(10);
      if(fail.upload?.includes(idx)) throw {type: 'FILE_PART_INVALID'};
      if(fail.cancel?.includes(idx)) {
        // * its pending record goes with it, as in cancelPendingMessage
        delete (manager as any).pendingByRandomId[message.random_id!];
        throw {type: 'UPLOAD_CANCELED'};
      }
      return {_: 'inputMediaUploadedPhoto', file: {name: 'f' + idx}, pFlags: {}, ...(cover && {video_cover: cover})};
    };
    return {message, send} as any;
  });

  const calls: Call[] = [];
  const invokeApi = vi.fn(async(method: string, params: any) => {
    calls.push({method, params});
    if(method === 'messages.uploadMedia') {
      const idx = +params.media.file.name.slice(1);
      if(fail.uploadMedia?.includes(idx)) throw {type: 'PHOTO_INVALID_DIMENSIONS'};
      return {_: 'messageMediaPhoto', pFlags: {}, photo: {_: 'photo', id: '' + (100 + idx), access_hash: '0', file_reference: new Uint8Array(), sizes: []}};
    }

    if(method === 'messages.sendMultiMedia') {
      return answerSending(params.multi_media.map(({random_id}: any) => random_id));
    }

    return undefined;
  });

  Object.assign(manager as any, {
    log: Object.assign(vi.fn(), {bindPrefix: () => Object.assign(vi.fn(), {error: vi.fn()})}),
    apiManager: {invokeApi},
    apiUpdatesManager: {processUpdateMessage: vi.fn(), processPaidMessageUpdate: vi.fn(), releaseReservedStars: vi.fn()},
    appPeersManager: {
      getPeerMigratedTo: (): PeerId | undefined => undefined,
      getInputPeerById: () => ({_: 'inputPeerChannel', channel_id: 77, access_hash: '0'})
    },
    appPhotosManager: {savePhoto: (photo: any) => photo},
    rootScope: {dispatchEvent: vi.fn()}
  });
  vi.spyOn(manager as any, 'getEphemeralSendContext').mockReturnValue(undefined);
  vi.spyOn(manager as any, 'checkSendOptions').mockResolvedValue(undefined);
  vi.spyOn(manager, 'setTyping').mockResolvedValue(true);
  vi.spyOn(manager as any, 'onMessagesSendError').mockImplementation(((failed: Message.message[], error: ApiError) => {
    failed.forEach((message) => message.error = error);
  }) as any);

  return {manager, messages, calls};
}

const files = (count: number) => Array.from({length: count}, () => ({file: new Blob(['x'])} as any));
const sentMedia = (calls: Call[]) => calls.filter(({method}) => method === 'messages.sendMultiMedia')
.map(({params}) => params.multi_media);
const sentRandomIds = (calls: Call[]) => sentMedia(calls).map((multiMedia) => multiMedia.map((media: any) => media.random_id));

describe('an album with a file that cannot be sent', () => {
  test.each([
    ['the server refuses its media', {uploadMedia: [1]}, 'PHOTO_INVALID_DIMENSIONS'],
    ['its upload fails', {upload: [1]}, 'FILE_PART_INVALID']
  ])('%s: the album is not sent, and every file of it shows the failure', async(_name, fail, type) => {
    const {manager, messages, calls} = setup(fail);

    await manager.sendGrouped({peerId, sendFileDetails: files(3)}).catch(() => {});
    await pause(0);

    expect(sentRandomIds(calls)).toEqual([]);
    expect(messages.map((message) => message.error?.type)).toEqual([type, type, type]);
  });

  test('a cancelled file is left out and the rest is sent', async() => {
    const {manager, messages, calls} = setup({cancel: [1]});

    await manager.sendGrouped({peerId, sendFileDetails: files(3)});
    await pause(0);

    expect(sentRandomIds(calls)).toEqual([['r0', 'r2']]);
    expect(messages.map((message) => message.error)).toEqual([undefined, undefined, undefined]);
  });

  test('nothing is sent when every file was cancelled', async() => {
    const {manager, messages, calls} = setup({cancel: [0, 1]});

    await manager.sendGrouped({peerId, sendFileDetails: files(2)});
    await pause(0);

    expect(calls).toEqual([]);
    expect(messages.map((message) => message.error)).toEqual([undefined, undefined]);
  });
});

describe('the stars held for an album', () => {
  test.each([
    ['one file cancelled', {cancel: [1]}, 100],
    ['every file cancelled', {cancel: [0, 1, 2]}, 300],
    ['an upload failed', {upload: [1]}, 300],
    ['all sent', {}, undefined]
  ])('%s: what is not sent is let go', async(_name, fail, released) => {
    const {manager} = setup(fail);

    await manager.sendGrouped({
      peerId,
      sendFileDetails: files(3),
      confirmedPaymentResult: {reservationId: 'held', starsAmount: 100, canUndo: true}
    }).catch(() => {});
    manager.sendQueuedPaidMessages(peerId);
    await pause(0);

    const {releaseReservedStars} = (manager as any).apiUpdatesManager;
    expect(releaseReservedStars.mock.calls).toEqual(released ? [['held', released]] : []);
  });
});

describe('an album sent', () => {
  test('keeps the cover chosen for its video', async() => {
    const cover = {_: 'inputPhoto', id: '9'};
    const {manager, calls} = setup({}, cover);
    const document = {_: 'document', id: '10', access_hash: '0', file_reference: new Uint8Array()};
    Object.assign(manager as any, {
      appDocsManager: {saveDoc: (doc: any) => doc},
      apiManager: {invokeApi: async(method: string, params: any) => {
        calls.push({method, params});
        if(method === 'messages.uploadMedia') return {_: 'messageMediaDocument', pFlags: {}, document};
        if(method === 'messages.sendMultiMedia') return answerSending(params.multi_media.map(({random_id}: any) => random_id));
      }}
    });

    await manager.sendGrouped({peerId, sendFileDetails: files(2)});
    await pause(0);

    expect(sentMedia(calls)[0].map(({media}: any) => media.video_cover)).toEqual([cover, cover]);
  });

  test('with its caption above shows it so to the sender too', async() => {
    const {manager} = setup({});
    await manager.sendGrouped({peerId, sendFileDetails: files(2), caption: 'An album', invertMedia: true});
    expect(vi.mocked(manager.sendFile).mock.calls.map(([options]) => options.invertMedia)).toEqual([true, true]);
  });
});

describe('an album with a caption', () => {
  const sentCaptions = (calls: Call[]) => sentMedia(calls)
  .map((multiMedia) => multiMedia.map((media: any) => [media.random_id, media.message]));

  test.each([
    ['with its first file, though another file is uploaded first', {slow: [0]}, [['r0', 'An album'], ['r1', ''], ['r2', '']]],
    ['with the next file when the first one was cancelled', {cancel: [0], slow: [1]}, [['r1', 'An album'], ['r2', '']]]
  ])('sends it %s', async(_name, fail, captions) => {
    const {manager, calls} = setup(fail);

    await manager.sendGrouped({peerId, sendFileDetails: files(3), caption: 'An album'});
    await pause(0);

    expect(sentCaptions(calls)).toEqual([captions]);
  });
});
