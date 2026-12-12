import {afterEach, beforeEach, describe, expect, test, vi} from 'vitest';

const invokeVoidAll = vi.fn();
vi.mock('@lib/serviceWorker/index.service', async() => ({
  invokeVoidAll,
  log: (await import('@/tests/helpers/silentLogger')).default()
}));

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
