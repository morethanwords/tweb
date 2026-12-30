// @vitest-environment ./src/tests/domEnv.ts
import {afterEach, beforeEach, expect, test, vi} from 'vitest';
import deferredPromise from '@helpers/cancellablePromise';
import noop from '@helpers/noop';
import {AppDownloadManager} from '@lib/appDownloadManager';
import handleDownload from '@lib/serviceWorker/download';
import makeDownloadingFileManager from '@/tests/helpers/downloadingFileManager';
import type {MyDocument} from '@appManagers/appDocsManager';

const media: MyDocument = {
  _: 'document',
  id: '17',
  mime_type: 'application/octet-stream',
  file_name: 'example.zip',
  size: 2 * 1024 * 1024,
  access_hash: '1',
  file_reference: [1],
  date: 0,
  dc_id: 2,
  attributes: [],
  pFlags: {}
};

const bridge = vi.hoisted(() => {
  const handlers: Record<string, (payload: any) => any> = {};
  const listeners = new Set<(id: string) => void>();
  const port = {
    addEventListener: (_: string, fn: (id: string) => void) => listeners.add(fn),
    removeEventListener: (_: string, fn: (id: string) => void) => listeners.delete(fn),
    invoke: async(name: string, payload: any) => handlers[name](payload),
    invokeVoid: (name: string, payload: any) => handlers[name](payload)
  };
  return {port, handlers, listeners};
});
vi.mock('@appManagers/appManagersManager', () => ({default: {
  getServiceMessagePort: () => bridge.port, getServiceWorkerPort: () => undefined
}}));
vi.mock('@lib/apiManagerProxy', () => ({default: {
  serviceMessagePort: bridge.port, pingServiceWorkerWithIframe: async() => {}
}}));
vi.mock('@lib/serviceWorker/index.service', async() => ({
  invokeVoidAll: (_: string, id: string) => bridge.listeners.forEach((fn) => fn(id)),
  log: (await import('@/tests/helpers/silentLogger')).default()
}));

async function prepareSave() {
  const {default: DownloadStorage} = await vi.importActual<typeof import('@lib/files/downloadStorage')>('@lib/files/downloadStorage');
  const {onDownloadFetch} = handleDownload({
    addMultipleEventsListeners: (events: any) => Object.assign(bridge.handlers, events)
  } as any);
  const parts = deferredPromise<void>();
  let requested = 0;
  const worker = makeDownloadingFileManager({
    appDocsManager: {getDoc: () => media},
    downloadStorage: new DownloadStorage(),
    requestFilePart: async({limit}: {limit: number}) => {
      requested += limit;
      await parts;
      return {_: 'upload.file', bytes: new Uint8Array(limit)};
    }
  });
  const tab = new AppDownloadManager();
  tab.construct({
    appPollsManager: {getRandomIdByUploadingFileName: async() => undefined},
    apiFileManager: {
      downloadMedia: worker.downloadMedia.bind(worker),
      cancelDownload: worker.cancelDownload.bind(worker)
    }
  } as any);
  const save = async() => {
    const saved = tab.downloadToDisc({media});
    await vi.advanceTimersByTimeAsync(0);
    const id = document.querySelector('iframe')!.src.split('/').pop()!;
    let response!: Promise<Response>;
    onDownloadFetch({respondWith: (p: Promise<Response>) => response = p} as any, id);
    await vi.advanceTimersByTimeAsync(0);
    return {saved, response};
  };
  return {tab, parts, save, requestedBytes: () => requested};
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

test('Download from Files delivers the archive while the chat is downloading it automatically', async() => {
  const {tab, parts, save, requestedBytes} = await prepareSave();
  const localSave = vi.spyOn(tab, 'saveBlobToDisc').mockImplementation(noop);
  const automatic = tab.downloadToDisc({media}, true);
  await vi.advanceTimersByTimeAsync(0);
  expect(document.querySelector('iframe')).toBeNull();

  const {saved, response} = await save();
  parts.resolve();
  await vi.advanceTimersByTimeAsync(10001);
  await Promise.all([automatic, saved]);
  const delivered = localSave.mock.calls[0]?.[1].size ?? (await (await response).arrayBuffer()).byteLength;
  expect(delivered).toBe(media.size);
  expect(requestedBytes()).toBe(media.size);
});

test.each(['FILE_ID_INVALID', 'DOWNLOAD_CANCELED'])('%s stops the shared save without fetching the archive again', async(type) => {
  const {tab, parts, save, requestedBytes} = await prepareSave();
  const automatic = tab.downloadToDisc({media}, true);
  await vi.advanceTimersByTimeAsync(0);
  const {saved, response} = await save();
  if(type === 'DOWNLOAD_CANCELED') automatic.cancel!();
  else parts.reject({type});
  await expect(automatic).rejects.toMatchObject({type});
  parts.resolve();
  await expect(saved).rejects.toMatchObject({type});
  expect(await (await response).arrayBuffer().catch(() => null)).toBeNull();
  expect(requestedBytes()).toBe(media.size);
});
