import deferredPromise from '@helpers/cancellablePromise';
import noop from '@helpers/noop';
import pause from '@helpers/schedulers/pause';
import type {InputFile} from '@layer';
import {answerSending, makeFileSendingManager, peerId} from '@/tests/helpers/messageSending';

function selection(groupSizes: number[], paid = false) {
  const files = Array.from({length: groupSizes.reduce((a, b) => a + b)}, (_, i) => new File(['x'], (i + 1) + '.txt'));
  const uploads = files.map(() => deferredPromise<InputFile>());
  const pending: Record<string, object> = {};
  const upload = vi.fn(({file}: {file: Blob}) => uploads[files.indexOf(file as File)]);
  const {manager, invokeApi} = makeFileSendingManager(upload, pending);
  vi.spyOn(manager, 'makeDocumentAndMetaForSendingFile').mockImplementation(({file}) => ({
    attachType: 'document', apiFileName: (file as File).name, fileType: 'text/plain', attributes: []
  } as any));
  let next = 0;
  vi.mocked(manager.beforeMessageSending).mockImplementation((message, options) => {
    message.random_id = String(++next);
    pending[message.random_id] = {};
    message.promise?.catch(noop);
    if(!options?.isGroupedItem) message.send?.();
    return undefined;
  });
  vi.spyOn(manager, 'cancelPendingMessage').mockReturnValue(true);
  const sent: string[][] = [];
  invokeApi.mockImplementation(async(method, params) => {
    if(method === 'messages.uploadMedia') return {_: 'messageMediaEmpty'};
    const parts = params.multi_media || [params];
    sent.push(parts.map((part: any) => part.media.file.name));
    return answerSending(parts.map((part: any) => part.random_id));
  });
  const finish = (index: number) => uploads[index].resolve({
    _: 'inputFile', id: String(index + 1), parts: 1, name: files[index].name, md5_checksum: ''
  });
  manager.sendGrouped({
    peerId, groupSizes, sendFileDetails: files.map((file) => ({file})),
    confirmedPaymentResult: paid ? {starsAmount: 5, canUndo: true, reservationId: 'held'} : undefined
  }).catch(noop);
  return {manager, sent, uploads, upload, finish, pending};
}

test.each([
  [1, 1],
  [10, 1],
  [1, 2],
  [10, 2]
])('a selection split into %i + %i uploads in parallel and sends in order', async(first, last) => {
  const {sent, upload, uploads, finish} = selection([first, last]);
  await pause(0);
  expect(upload).toHaveBeenCalledTimes(first + last);
  for(let i = uploads.length - 1; i >= 1; --i) finish(i);
  await pause(0);
  expect(sent).toEqual([]);
  finish(0);
  await pause(0);
  const names = uploads.map((_, i) => (i + 1) + '.txt');
  expect(sent).toEqual([names.slice(0, first), names.slice(first)]);
});

test.each(['UPLOAD_CANCELED', 'FILE_PART_INVALID'])('a middle upload ending early (%s) does not let the last file pass the first', async(type) => {
  const {sent, uploads, finish} = selection([1, 1, 1]);
  await pause(0);
  uploads[1].reject({type});
  finish(2);
  await pause(0);
  expect(sent).toEqual([]);
  finish(0);
  await pause(0);
  expect(sent).toEqual([['1.txt'], ['3.txt']]);
});

test('a failed album in a paid selection lets the next file through in order after the undo period', async() => {
  const {manager, sent, uploads, finish} = selection([1, 2, 1], true);
  await pause(0);
  uploads[1].reject({type: 'FILE_PART_INVALID'});
  finish(2);
  finish(3);
  await pause(0);
  expect(sent).toEqual([]);
  manager.sendQueuedPaidMessages(peerId);
  await pause(0);
  expect(sent).toEqual([]);
  finish(0);
  await pause(0);
  expect(sent).toEqual([['1.txt'], ['4.txt']]);
  expect((manager as any).apiUpdatesManager.releaseReservedStars).toHaveBeenCalledExactlyOnceWith('held', 10);
});

test('a later album and file leave out messages deleted while waiting for an earlier upload', async() => {
  const {manager, sent, pending, finish} = selection([1, 3, 1], true);
  await pause(0);
  manager.sendQueuedPaidMessages(peerId);
  for(let i = 1; i < 5; ++i) finish(i);
  await pause(0);
  delete pending['2'];
  delete pending['5'];
  finish(0);
  await pause(0);
  expect(sent).toEqual([['1.txt'], ['3.txt', '4.txt']]);
  expect((manager as any).apiUpdatesManager.releaseReservedStars.mock.calls).toEqual([['held', 5], ['held', 5]]);
});
