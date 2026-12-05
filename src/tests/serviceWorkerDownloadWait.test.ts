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
  let events: Record<string, (payload: any, source?: MessageEventSource) => any>;
  const {onDownloadFetch, onPortGone} = handleDownload({addMultipleEventsListeners: (_events: any) => events = _events} as any);

  let response: Promise<Response>;
  onDownloadFetch({respondWith: (promise: Promise<Response>) => response = promise} as any, id);
  return {events, response, onPortGone};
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

  test('fails once the port of the MTProto worker that makes it is gone, while one made through another goes on', async() => {
    const {events, response, onPortGone} = await requestFile('44');
    const other = await requestFile('45');
    const headers = {'Content-Type': 'application/octet-stream'};
    const port = new MessageChannel().port1, otherPort = new MessageChannel().port1;
    void events.download({id: '44', headers}, port).catch(() => {});
    void other.events.download({id: '45', headers}, otherPort).catch(() => {});
    const reader = (await response).body.getReader();
    const otherReader = (await other.response).body.getReader();

    // * no more of it comes through that port: its worker has gone, or the port was taken from it
    onPortGone(port);

    await expect(reader.read()).rejects.toBeDefined();
    void other.events.downloadChunk({id: '45', chunk: new Uint8Array([1])});
    expect((await otherReader.read()).value).toEqual(new Uint8Array([1]));
    port.close();
    otherPort.close();
  });

  test('is read to its end once it has all its parts, though the port they came through goes', async() => {
    const {events, response, onPortGone} = await requestFile('46');
    const port = new MessageChannel().port1;
    void events.download({id: '46', headers: {'Content-Type': 'application/octet-stream'}}, port).catch(() => {});
    const reader = (await response).body.getReader();
    void events.downloadChunk({id: '46', chunk: new Uint8Array([1, 2])});
    void events.downloadFinalize('46');

    // * not read yet by the browser
    onPortGone(port);

    const read = () => reader.read().catch(() => 'failed' as const);
    expect(await read()).toEqual({value: new Uint8Array([1, 2]), done: false});
    expect(await read()).toEqual({value: undefined, done: true});
    port.close();
  });

  test('ends when no download is made for it (the tab saved the file another way)', async() => {
    const {response} = await requestFile('43');

    let ended = false;
    void response.then(() => ended = true);
    await vi.advanceTimersByTimeAsync(10e3);
    expect(ended).toBe(true);
  });
});
