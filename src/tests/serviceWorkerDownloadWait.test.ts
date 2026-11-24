/*
 * A file saved to disk is streamed by the service worker: the tab opens its URL in a hidden frame, and the
 * download it streams is made by the MTProto worker once the tab has heard that the request came. That is two
 * threads away and back, and a busy tab or worker takes its time: the request waits for the download however long
 * that takes, rather than giving up on it after a moment and leaving the file unsaved.
 */
import {afterEach, beforeEach, describe, expect, test, vi} from 'vitest';

const invokeVoidAll = vi.fn();
vi.mock('@lib/serviceWorker/index.service', async() => ({
  invokeVoidAll,
  log: (await import('@/tests/helpers/silentLogger')).default()
}));

// * the service worker asked for the file of download `id`
async function requestFile(id: string) {
  const {default: handleDownload} = await import('@lib/serviceWorker/download');
  let events: Record<string, (payload: any) => any>;
  const {onDownloadFetch} = handleDownload({addMultipleEventsListeners: (_events: any) => events = _events} as any);

  let response: Promise<Response>;
  onDownloadFetch({respondWith: (promise: Promise<Response>) => response = promise} as any, id);
  return {events, response};
}

describe('a save to disk streamed by the service worker', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test('gets its file when the download is made a while after the request', async() => {
    const {events, response} = await requestFile('42');
    expect(invokeVoidAll).toHaveBeenCalledWith('downloadRequestReceived', '42');

    // * the tab and the MTProto worker are busy
    await vi.advanceTimersByTimeAsync(1000);
    void events.download({id: '42', headers: {'Content-Type': 'application/octet-stream'}}).catch(() => {});

    const result = await response;
    expect(result?.status).toBe(200);
  });

  test('ends when no download is made for it (the tab saved the file another way)', async() => {
    const {response} = await requestFile('43');

    let ended = false;
    void response.then(() => ended = true);
    await vi.advanceTimersByTimeAsync(10e3);
    expect(ended).toBe(true);
  });
});
