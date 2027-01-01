import {describe, expect, it, vi} from 'vitest';
import '@/tests/mocks/downloadStorage';
import '@helpers/peerIdPolyfill';
import deferredPromise from '@helpers/cancellablePromise';
import noop from '@helpers/noop';
import pause from '@helpers/schedulers/pause';
import makeError from '@helpers/makeError';
import {makeMediaSize} from '@helpers/mediaSize';
import type {LazyLoadElementBase} from '@components/lazyLoadQueueBase';
import {AppMessagesManager} from '@appManagers/appMessagesManager';
import {ApiFileManager} from '@appManagers/apiFileManager';
import collectUnhandledRejections from '@/tests/helpers/collectUnhandledRejections';

function makeManagers() {
  const manager = new AppMessagesManager();
  const queued: LazyLoadElementBase[] = [];
  const uploadPromises: {[fileName: string]: ReturnType<typeof deferredPromise<any>>} = {};
  const upload = vi.fn(({fileName}: {file: Blob, fileName?: string}) => {
    const deferred = deferredPromise<any>();
    deferred.cancel = () => deferred.reject(makeError('UPLOAD_CANCELED'));
    if(fileName) uploadPromises[fileName] = deferred;
    return deferred;
  });
  const cancelPendingMessage = vi.fn(() => true);
  const log = Object.assign(() => {}, {error: vi.fn(), warn: vi.fn()});

  const fileManager = Object.create(ApiFileManager.prototype) as ApiFileManager;
  Object.assign(fileManager as any, {
    downloadPromises: {},
    uploadPromises,
    appMessagesManager: manager
  });

  Object.assign(manager as any, {
    uploadFilePromises: {},
    log,
    rootScope: {dispatchEvent: vi.fn()},
    appPeersManager: {
      getPeerMigratedTo: (): PeerId | undefined => undefined,
      getInputPeerById: () => ({_: 'inputPeerSelf'})
    },
    apiFileManager: {upload},
    sendSmthLazyLoadQueue: {push: (item: LazyLoadElementBase) => queued.push(item)},
    getEphemeralSendContext: (): undefined => undefined,
    checkSendOptions: () => Promise.resolve(),
    generateOutgoingMessage: () => ({
      _: 'message',
      id: 1,
      mid: 1,
      random_id: '7',
      pFlags: {out: true, is_outgoing: true},
      promise: deferredPromise<void>()
    }),
    makeDocumentAndMetaForSendingFile: (): any => ({
      document: {_: 'document', id: '1', attributes: []},
      apiFileName: 'file.bin',
      actionName: 'sendMessageUploadDocumentAction',
      fileType: 'application/octet-stream',
      attachType: 'document',
      attributes: []
    }),
    getInputEntities: (): any[] => [],
    beforeMessageSending: vi.fn(),
    setTyping: vi.fn(() => Promise.resolve()),
    sendUploadAction: vi.fn(),
    cancelPendingMessage
  });

  return {manager, fileManager, queued, upload, cancelPendingMessage};
}

const peerId = (1 as UserId).toPeerId(false);

const videoMeta = {
  document: {_: 'document', id: '1', mime_type: 'video/mp4', attributes: []},
  apiFileName: 'video.mp4',
  actionName: 'sendMessageUploadVideoAction',
  fileType: 'video/mp4',
  attachType: 'video',
  attributes: []
} as any;
const videoWithThumb = (isCover?: boolean) => ({
  file: new File(['video'], 'video.mp4', {type: 'video/mp4'}),
  isMedia: true,
  thumb: {blob: new Blob(['frame'], {type: 'image/jpeg'}), size: makeMediaSize(320, 240), isCover}
});

async function sendQueuedFile(manager: AppMessagesManager, options: Partial<Parameters<AppMessagesManager['sendFile']>[0]> = {}) {
  const result = (await manager.sendFile({peerId, file: new Blob(['x']), ...options}))!;
  result.promise.catch(noop);
  (result.message.promise as Promise<void>).catch(noop);
  result.send();
  return result;
}

describe('a file send waiting its turn to upload', () => {
  it.each([true, false])('only announces uploads from the personal account (as channel: %s)', async(asChannel) => {
    const {manager, queued, upload} = makeManagers();
    await sendQueuedFile(manager, {peerId: (-5).toPeerId(), sendAsPeerId: asChannel ? (-9).toPeerId() : peerId});
    queued[0].load();
    upload.mock.results[0].value.notifyAll({done: 1, total: 5});
    expect((manager as any).sendUploadAction).toHaveBeenCalledTimes(asChannel ? 0 : 1);
  });

  it('is uploaded once its turn comes', async() => {
    const {manager, queued, upload} = makeManagers();
    await sendQueuedFile(manager);

    expect(queued).toHaveLength(1);
    expect(upload).not.toHaveBeenCalled();
    queued[0].load();
    expect(upload).toHaveBeenCalledTimes(1);
  });

  it('is called off by a cancel of its upload, and its turn uploads nothing', async() => {
    const {manager, fileManager, queued, upload, cancelPendingMessage} = makeManagers();
    const {uploadingFileName, promise} = await sendQueuedFile(manager);

    expect(fileManager.cancelDownload(uploadingFileName!)).toBe(true);
    expect(cancelPendingMessage).toHaveBeenCalledWith('7');
    await expect(promise).rejects.toMatchObject({type: 'UPLOAD_CANCELED'});

    await queued[0].load();
    expect(upload).not.toHaveBeenCalled();
    expect(fileManager.cancelDownload(uploadingFileName!)).toBe(false);
  });
});

describe('a video uploading beside its thumbnail', () => {
  it('stops its thumbnail\'s upload with its own when that is cancelled', async() => {
    const {manager, fileManager, queued, upload} = makeManagers();
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    vi.spyOn(manager, 'makeDocumentAndMetaForSendingFile').mockReturnValue(videoMeta);
    const {uploadingFileName} = await sendQueuedFile(manager, videoWithThumb());
    queued[0].load();
    expect(upload).toHaveBeenCalledTimes(2);

    fileManager.cancelDownload(uploadingFileName!);
    await new Promise((resolve) => setTimeout(resolve, 0));
    process.off('unhandledRejection', unhandled);

    const [video, thumb] = upload.mock.results.map(({value}) => value);
    expect(video.isRejected).toBe(true);
    expect(thumb.isRejected).toBe(true);
    expect(unhandled).not.toHaveBeenCalled();
  });
});

describe('a file sent to a chat that charges for messages, undone in its time to undo', () => {
  async function sendPaidFile(options: Partial<Parameters<AppMessagesManager['sendFile']>[0]> = {}, meta?: any, managers = makeManagers()) {
    meta && vi.spyOn(managers.manager, 'makeDocumentAndMetaForSendingFile').mockReturnValue(meta);
    (managers.manager as any).apiFileManager.cancelDownload = (fileName: string) => managers.fileManager.cancelDownload(fileName);
    const result = (await managers.manager.sendFile({peerId, file: new Blob(['x']), confirmedPaymentResult: {canUndo: true, starsAmount: 5}, ...options}))!;
    (result.message.promise as Promise<void>).catch(noop);
    const undo = () => managers.manager.cancelQueuedPaidMessages(peerId);
    const isQueued = () => (managers.manager as any).paidMessagesQueue.queued.has(peerId);
    return {...managers, ...result, undo, isQueued};
  }

  async function sendPaidVideoUploaded(isCover?: boolean, managers?: ReturnType<typeof makeManagers>) {
    const sent = await sendPaidFile(videoWithThumb(isCover), videoMeta, managers);
    const turn = sent.queued[0].load() as Promise<any>;
    const turnEnd: {error?: any} = {};
    turn.catch((error) => turnEnd.error = error);
    const [video] = sent.upload.mock.results.map(({value}) => value);
    video.resolve({_: 'inputFile', id: '1', parts: 1, name: 'video.mp4', md5_checksum: ''});
    return {...sent, turnEnd};
  }

  it('uploads nothing when its turn comes, if it still waited it', async() => {
    const {queued, upload, cancelPendingMessage, undo} = await sendPaidFile();

    const unhandled = await collectUnhandledRejections(async() => {
      undo();
      // * not waited for: an upload begun here would never end
      queued[0].load();
    });

    expect(cancelPendingMessage).toHaveBeenCalledWith('7');
    expect(upload).not.toHaveBeenCalled();
    expect(unhandled).toEqual([]);
  });

  it('stops its upload, and the chat is told no file is being sent', async() => {
    const {manager, queued, upload, undo} = await sendPaidFile();
    queued[0].load();

    const unhandled = await collectUnhandledRejections(async() => undo());

    expect(upload.mock.results[0].value.isRejected).toBe(true);
    expect((manager as any).setTyping).toHaveBeenCalledWith(peerId, {_: 'sendMessageCancelAction'}, undefined, undefined);
    expect(unhandled).toEqual([]);
  });

  it('stops its thumbnail\'s upload once the file itself is up, and gives its turn up at once', async() => {
    const {upload, undo, turnEnd} = await sendPaidVideoUploaded();
    const [, thumb] = upload.mock.results.map(({value}) => value);

    const unhandled = await collectUnhandledRejections(async() => undo());

    expect(thumb.isRejected).toBe(true);
    expect(turnEnd.error).toMatchObject({type: 'UPLOAD_CANCELED'});
    expect(unhandled).toEqual([]);
  });

  it('gives its turn up at once while the cover made of its thumbnail is on its way', async() => {
    const managers = await sendPaidVideoUploaded(true);
    Object.assign(managers.manager as any, {apiManager: {invokeApi: () => new Promise(noop)}});
    const [, thumb] = managers.upload.mock.results.map(({value}) => value);
    thumb.resolve({_: 'inputFile', id: '2', parts: 1, name: 'frame.jpg', md5_checksum: ''});
    await pause(0);

    managers.undo();
    await pause(0);

    expect(managers.turnEnd.error).toMatchObject({type: 'UPLOAD_CANCELED'});
  });

  it('is taken out of the queue though its thumbnail\'s upload was refused before it began', async() => {
    const managers = makeManagers();
    managers.upload.mockImplementation(({fileName}: {fileName?: string}) => {
      const deferred = deferredPromise<any>();
      deferred.addNotifyListener = vi.fn();
      if(fileName) {
        deferred.cancel = () => deferred.reject(makeError('UPLOAD_CANCELED'));
        (managers.fileManager as any).uploadPromises[fileName] = deferred;
      } else {
        deferred.reject(makeError('FILE_EMPTY'));
      }
      return deferred;
    });
    const {queued, undo, isQueued} = await sendPaidFile(videoWithThumb(), videoMeta, managers);
    const turnEnd: {error?: any} = {};
    (queued[0].load() as Promise<any>).catch((error) => turnEnd.error = error);

    const unhandled = await collectUnhandledRejections(async() => expect(undo).not.toThrow());

    expect(isQueued()).toBe(false);
    expect(turnEnd.error).toMatchObject({type: 'UPLOAD_CANCELED'});
    expect(managers.upload.mock.results[0].value.isRejected).toBe(true);
    expect(unhandled).toEqual([]);
  });
});
