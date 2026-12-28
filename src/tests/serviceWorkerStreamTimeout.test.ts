import {afterEach, expect, test, vi} from 'vitest';
import '@/tests/mocks/serviceWorkerCacheMiss';

vi.mock('@lib/serviceWorker/index.service', async() => ({
  log: (await import('@/tests/helpers/silentLogger')).default(),
  serviceMessagePort: {invoke: () => new Promise(() => {}), invokeVoid: () => {}},
  getMtprotoMessagePort: (): undefined => undefined
}));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test('a part that does not come while there is no connection is a network error, asked for again by the browser', async() => {
  vi.useFakeTimers();
  vi.stubGlobal('self', Object.assign(Object.create(globalThis), {clients: {get: async() => ({type: 'window'})}}));
  const {default: onStreamFetch} = await import('@lib/serviceWorker/stream');

  let response!: Promise<Response>;
  const info = {dcId: 2, location: {_: 'inputDocumentFileLocation', id: '1'}, size: 10 * 1024 * 1024, mimeType: 'video/mp4', fileName: 'file'};
  onStreamFetch({
    request: {mode: 'no-cors', headers: new Headers({Range: 'bytes=0-'})},
    clientId: 'tab',
    respondWith: (promise: Promise<Response>) => response = promise
  } as any, encodeURIComponent(JSON.stringify(info)), '');

  await vi.advanceTimersByTimeAsync(60e3);
  expect((await response).type).toBe('error');
});
