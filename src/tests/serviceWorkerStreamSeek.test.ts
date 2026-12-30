import {afterEach, expect, test, vi} from 'vitest';
import '@/tests/mocks/serviceWorkerCacheMiss';
import deferred from '@/tests/helpers/deferred';
import makeDownloadingFileManager from '@/tests/helpers/downloadingFileManager';
import {AppDocsManager, type MyDocument} from '@appManagers/appDocsManager';
import appManagersManager from '@appManagers/appManagersManager';
import getDocumentURL from '@appManagers/utils/docs/getDocumentURL';
import type {ServiceRequestFilePartTaskPayload} from '@lib/serviceWorker/serviceMessagePort';

vi.mock('@lib/serviceWorker/index.service', async() => {
  const dispatch = (type: 'requestFilePart' | 'prioritizeFilePart', payload: ServiceRequestFilePartTaskPayload) =>
    appManagersManager['serviceMessagePort'].dispatchResultableEvent(type, payload)[0];
  return {
    log: (await import('@/tests/helpers/silentLogger')).default(),
    getMtprotoMessagePort: () => undefined,
    serviceMessagePort: {invoke: dispatch, invokeVoid: dispatch}
  };
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test.each([15, 40])('a seek to %i MiB and continued playback get the next free slots ahead of old preloads', async(targetMiB) => {
  vi.useFakeTimers();
  vi.stubGlobal('self', {clients: {get: async() => ({type: 'window'})}});
  const {default: onStreamFetch} = await import('@lib/serviceWorker/stream');
  const MiB = 1024 * 1024;
  const doc: MyDocument = {
    _: 'document', id: String(targetMiB), access_hash: '1', file_reference: [1], date: 0, dc_id: 2, size: 64 * MiB,
    mime_type: 'video/mp4', attributes: [], pFlags: {}, supportsStreaming: true
  };
  const sent: number[] = [];
  const target = targetMiB * MiB;
  const firstFreeSlot = deferred();
  const release = deferred();
  const apiFileManager = makeDownloadingFileManager({
    apiManager: {
      async invokeApi(method: string, {offset, limit}: {offset: number, limit: number}) {
        expect(method).toBe('upload.getFile');
        sent.push(offset);
        if(offset === MiB) await firstFreeSlot.promise;
        else if(offset !== MiB / 2 && offset !== target) await release.promise;
        return {_: 'upload.file', type: {_: 'storage.fileMp4'}, mtime: 0, bytes: new Uint8Array(limit)};
      }
    }
  });
  const docs = new AppDocsManager();
  Object.assign(docs, {docs: {[doc.id]: doc}, requestingDocParts: {}, apiFileManager});
  Object.assign(appManagersManager, {managersByAccount: {1: {appDocsManager: docs}}});
  appManagersManager.onServiceWorkerPort(new MessageEvent('message'));

  const url = getDocumentURL(doc);
  const read = (offset: number) => {
    let response!: Promise<Response>;
    onStreamFetch({
      request: new Request('https://web.telegram.org/k/' + url, {headers: {Range: `bytes=${offset}-`}}),
      clientId: 'tab',
      respondWith(value) {
        response = Promise.resolve(value);
      }
    } as FetchEvent, url.slice('stream/'.length), '');
    return response;
  };

  expect((await read(MiB / 2)).status).toBe(206);
  expect(apiFileManager.getMemoryStats().queuedPulls).toBeGreaterThan(0);
  const beforeSeek = sent.length;
  const seek = read(target);
  await vi.advanceTimersByTimeAsync(0);
  firstFreeSlot.resolve();
  await vi.advanceTimersByTimeAsync(0);
  expect(sent[beforeSeek], 'first part after the seek').toBe(target);
  expect((await seek).status).toBe(206);

  const beforeNext = sent.length;
  const next = read(target + MiB / 2);
  await vi.advanceTimersByTimeAsync(0);
  release.resolve();
  expect((await next).status).toBe(206);
  expect(sent[beforeNext], 'first part as playback continues').toBe(target + MiB / 2);
  await vi.advanceTimersByTimeAsync(0);
  expect(sent.filter((offset) => offset === target || offset === target + MiB / 2), 'shared with read-ahead').toEqual([target, target + MiB / 2]);
});
